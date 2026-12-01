/**
 * Error watch, every 15 minutes from pg_cron ('err-watch', migration 0125):
 * self-test through the app's ingest URL, Mixpanel users per version (every
 * 3 h), then email any error alert not emailed before. src/lib/errors/watch.ts.
 *
 *   GET ?dry=1   everything but the email; returns what would be sent
 */
import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { internalConfigured } from "@/lib/revenue-plan/db";
import { runErrorWatch } from "@/lib/errors/watch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request) {
  if (!checkCronAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  const url = new URL(req.url);
  const result = await runErrorWatch(url.origin, { dry: url.searchParams.get("dry") === "1" });
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
