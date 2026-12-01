/**
 * Weekly errors email, Mondays from pg_cron ('err-digest', migration 0131):
 * crash-free users per version, the week's biggest issues, new ones, ones
 * that came back, server failures and whether reporting works
 * (src/lib/errors/digest.ts). Sent once per ISO week, recorded in
 * err_alerts_sent, so a second call the same week does nothing.
 *
 *   GET ?dry=1     build it and return the text; nothing is sent or recorded
 *   GET ?force=1   send even if this week's already went out
 */
import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { internalConfigured, sbGet, sbUpsert } from "@/lib/revenue-plan/db";
import { mailerConfigured, sendOperationalAlert } from "@/lib/support/mailer";
import { buildErrorDigest } from "@/lib/errors/digest";
import { loadErrorWatch } from "@/lib/errors/watch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALERT_ID = "errors:digest";

export async function GET(req: Request) {
  if (!checkCronAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const force = url.searchParams.get("force") === "1";
  try {
    const now = new Date();
    const watch = await loadErrorWatch(now);
    const digest = buildErrorDigest({ views: watch.views, crashFree: watch.crashFree, health: watch.health, now, dashUrl: url.origin });
    if (dry) return NextResponse.json({ ok: true, sent: false, reason: "dry run", ...digest });
    if (!force) {
      const done = await sbGet<{ alert_id: string }[]>("internal", `err_alerts_sent?select=alert_id&alert_id=eq.${encodeURIComponent(ALERT_ID)}&fingerprint=eq.${digest.weekKey}`);
      if (done.length) return NextResponse.json({ ok: true, sent: false, reason: "already sent this week", weekKey: digest.weekKey });
    }
    if (!mailerConfigured()) return NextResponse.json({ ok: false, sent: false, error: "mailer not configured (DREAMME_SMTP_PASS)" }, { status: 500 });
    await sendOperationalAlert({ subject: digest.subject, bodyText: digest.bodyText });
    // Recorded only after the send, so a mail failure is retried by the next call.
    await sbUpsert("err_alerts_sent", [{ alert_id: ALERT_ID, fingerprint: digest.weekKey, sent_at: now.toISOString() }], "alert_id,fingerprint");
    return NextResponse.json({ ok: true, sent: true, weekKey: digest.weekKey, subject: digest.subject });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
