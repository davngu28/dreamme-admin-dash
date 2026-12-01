/**
 * Direct (no-trial) buys → Meta Conversions API StartTrial.
 *
 * Every 15 min (pg_cron, migration 0124): find production first purchases
 * with no free trial of DreamMeLifeSubscriptionMonthlyNoTrial (the no-trial
 * monthly test, RevenueCat exp2dac310194) and send Meta a StartTrial for each,
 * so the iOS campaigns, which bid on StartTrial, learn from these buyers too.
 * Built on the capi-trial-engaged pattern: hashed-email match, one log row
 * per original_transaction_id, send_failed retried by the next tick.
 *
 * Not confirmed counted: Meta accepts server events for ATT-off users, but we
 * have no case where a server-only event was proven to reach campaign
 * optimization (trial_engaged is also logged on device). At 3-4 a day the
 * effect can't be isolated either.
 *
 * Query params: ?dry_run=1, ?test_event_code=XX, ?hours=N (default 8, max 72).
 * Off switch: select cron.unschedule('capi-direct-buy');
 */
import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { resolveMeta } from "@/lib/meta-resolve";
import { DIRECT_BUY_PRODUCTS, eligibleDirectBuys, startTrialEvent, type DirectBuyRow } from "@/lib/capi-direct-buy";
import { withErrorReport } from "@/lib/errors/server-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const INTERNAL_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const INTERNAL_KEY = (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";
const CONSUMER_URL = process.env.CONSUMER_SUPABASE_URL ?? "";
const CONSUMER_KEY = process.env.CONSUMER_SERVICE_ROLE_KEY ?? "";
const META_DATASET_ID = process.env.META_DATASET_ID ?? "1777837186267557";
const META_API_VERSION = process.env.META_API_VERSION ?? "v21.0";

async function sbGet<T>(base: string, key: string, path: string): Promise<T> {
  const res = await fetch(`${base}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

async function sbInsert(base: string, key: string, table: string, rows: unknown[]): Promise<void> {
  if (!rows.length) return;
  const res = await fetch(`${base}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`insert ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

const inList = (vals: string[]) => `in.(${vals.map((v) => `"${v.replace(/"/g, "")}"`).join(",")})`;

const logRow = (r: DirectBuyRow, status: string, metaResponse: unknown = null) => ({
  original_transaction_id: r.original_transaction_id,
  app_user_id: r.app_user_id,
  product_id: r.product_id,
  purchased_at: r.event_at,
  status,
  meta_response: metaResponse,
});

async function handleGET(req: Request) {
  if (!checkCronAuth(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!INTERNAL_URL || !INTERNAL_KEY || !CONSUMER_URL || !CONSUMER_KEY) {
    return NextResponse.json({ ok: false, error: "internal/consumer Supabase env missing" }, { status: 500 });
  }

  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dry_run") === "1";
  const testEventCode = url.searchParams.get("test_event_code") ?? undefined;
  const hoursParam = Number(url.searchParams.get("hours") ?? "8");
  const lookbackH = Number.isFinite(hoursParam) ? Math.min(Math.max(hoursParam, 1), 72) : 8;
  const since = new Date(Date.now() - lookbackH * 3_600_000).toISOString();

  // 1. Recent production direct buys of the listed products.
  const rows = await sbGet<DirectBuyRow[]>(
    INTERNAL_URL,
    INTERNAL_KEY,
    `rc_events?select=original_transaction_id,app_user_id,product_id,store,event_at` +
      `&type=eq.INITIAL_PURCHASE&period_type=eq.NORMAL&environment=eq.PRODUCTION` +
      `&product_id=${inList([...DIRECT_BUY_PRODUCTS])}` +
      `&event_at=gte.${since}&order=event_at.asc&limit=1000`,
  );

  // 2. Drop transactions already decided (send_failed stays retryable).
  const oids = [...new Set(rows.map((r) => r.original_transaction_id).filter(Boolean))];
  const decided = oids.length
    ? await sbGet<Array<{ original_transaction_id: string }>>(
        INTERNAL_URL,
        INTERNAL_KEY,
        `capi_direct_buy_log?select=original_transaction_id&status=neq.send_failed&original_transaction_id=${inList(oids)}`,
      )
    : [];
  const pending = eligibleDirectBuys(rows, new Set(decided.map((d) => d.original_transaction_id)));
  if (!pending.length) {
    return NextResponse.json({ ok: true, dry_run: dryRun, lookback_hours: lookbackH, rows_seen: rows.length, pending: 0, sent: 0 });
  }

  // 3. rc app_user_id → consumer user → email (same mapping as capi-trial-engaged).
  const appUserIds = [...new Set(pending.map((r) => r.app_user_id))];
  const subMap = await sbGet<Array<{ rc_app_user_id: string; user_id: string | null }>>(
    CONSUMER_URL,
    CONSUMER_KEY,
    `subscriptions?select=rc_app_user_id,user_id&rc_app_user_id=${inList(appUserIds)}`,
  );
  const toUser = new Map<string, string>();
  for (const s of subMap) if (s.user_id) toUser.set(s.rc_app_user_id, s.user_id);
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const id of appUserIds) if (!toUser.has(id) && uuidRe.test(id)) toUser.set(id, id);
  const userIds = [...new Set(toUser.values())];
  const users = userIds.length
    ? await sbGet<Array<{ id: string; email: string | null }>>(CONSUMER_URL, CONSUMER_KEY, `users?select=id,email&id=${inList(userIds)}`)
    : [];
  const emailOf = new Map(users.map((u) => [u.id, u.email]));

  // 4. Decide. A buy whose user row hasn't landed yet waits for a later tick,
  //    up to 4h, so a slow sign-up sync doesn't lose it.
  const toSend: Array<{ r: DirectBuyRow; email: string }> = [];
  const toLog: Array<Record<string, unknown>> = [];
  let waiting = 0;
  for (const r of pending) {
    const userId = toUser.get(r.app_user_id);
    const email = userId ? emailOf.get(userId) : null;
    if (email) {
      toSend.push({ r, email });
      continue;
    }
    if (Date.now() - Date.parse(r.event_at) < 4 * 3_600_000) {
      waiting++;
      continue;
    }
    toLog.push(logRow(r, userId ? "no_email" : "no_user_map"));
  }

  // 5. Send one batch and log the outcome.
  let sent = 0;
  let sendError: string | null = null;
  if (toSend.length && !dryRun) {
    const meta = await resolveMeta();
    if (!meta) {
      sendError = "no Meta token (OAuth connection or META_ACCESS_TOKEN)";
    } else {
      const body: Record<string, unknown> = { data: toSend.map(({ r, email }) => startTrialEvent(r, email)) };
      if (testEventCode) body.test_event_code = testEventCode;
      const res = await fetch(
        `https://graph.facebook.com/${META_API_VERSION}/${META_DATASET_ID}/events?access_token=${encodeURIComponent(meta.token)}`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      );
      const resBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const okSend = res.ok && !resBody.error;
      if (okSend) sent = toSend.length;
      else sendError = JSON.stringify(resBody).slice(0, 300);
      // A test-event send is not the real send: don't mark it decided.
      if (!testEventCode) for (const { r } of toSend) toLog.push(logRow(r, okSend ? "sent" : "send_failed", resBody));
    }
  }
  if (!dryRun) await sbInsert(INTERNAL_URL, INTERNAL_KEY, "capi_direct_buy_log", toLog);

  return NextResponse.json({
    ok: !sendError,
    dry_run: dryRun,
    lookback_hours: lookbackH,
    rows_seen: rows.length,
    pending: pending.length,
    would_send: dryRun ? toSend.length : undefined,
    sent,
    waiting_for_user: waiting,
    closed: toLog.length,
    ...(sendError ? { send_error: sendError } : {}),
    ...(testEventCode ? { test_event_code: testEventCode } : {}),
  });
}

export const GET = withErrorReport("/api/cron/capi-direct-buy", handleGET);
