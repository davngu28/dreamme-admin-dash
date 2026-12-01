/**
 * Direct (no-trial) buys → Meta StartTrial, the pure part of
 * /api/cron/capi-direct-buy. See migration 0124 for the why.
 */
import { createHash } from "node:crypto";

/** Products whose first purchase counts as a trial start for Meta. */
export const DIRECT_BUY_PRODUCTS = ["DreamMeLifeSubscriptionMonthlyNoTrial"] as const;

/**
 * Nothing bought before this is sent (Dan's go, 2026-12-01). Earlier buyers
 * are past Meta's 1-day click window anyway, and a clean start date keeps the
 * step in Meta-reported trials readable.
 */
export const DIRECT_BUY_GO_LIVE = "2026-12-01T00:00:00Z";

export interface DirectBuyRow {
  original_transaction_id: string;
  app_user_id: string;
  product_id: string;
  store: string | null;
  event_at: string;
}

/** One row per transaction, App Store only, listed products only, on or after go-live. */
export function eligibleDirectBuys(rows: DirectBuyRow[], alreadyDecided: Set<string>): DirectBuyRow[] {
  const allowed = new Set<string>(DIRECT_BUY_PRODUCTS);
  const goLive = Date.parse(DIRECT_BUY_GO_LIVE);
  const seen = new Set<string>();
  const out: DirectBuyRow[] = [];
  for (const r of rows) {
    const oid = r.original_transaction_id;
    if (!oid || seen.has(oid) || alreadyDecided.has(oid)) continue;
    seen.add(oid);
    if (r.store !== "APP_STORE") continue;
    if (!allowed.has(r.product_id)) continue;
    if (!(Date.parse(r.event_at) >= goLive)) continue;
    out.push(r);
  }
  return out;
}

const sha256 = (s: string) => createHash("sha256").update(s.trim().toLowerCase()).digest("hex");

/** Same placeholder extinfo as capi-trial-engaged (CAPI rejects empty version fields). */
const IOS_EXTINFO = ["i2", "com.dreamme.app", "1", "1.0", "17.0", "", "", "", "", "0", "0", "0", "0", "0", "0", ""];

/**
 * The CAPI event. Same shape and match key (hashed email) as trial_engaged.
 * No value: RevenueCat's Subscribe for the same purchase already carries the
 * price. event_id is prefixed so it can never collide with another sender's
 * StartTrial for a real trial.
 */
export function startTrialEvent(r: DirectBuyRow, email: string) {
  return {
    event_name: "StartTrial",
    event_time: Math.floor(Date.parse(r.event_at) / 1000),
    event_id: `direct-buy:${r.original_transaction_id}`,
    action_source: "app",
    user_data: { em: [sha256(email)] },
    custom_data: { direct_buy: true, product_id: r.product_id },
    app_data: {
      advertiser_tracking_enabled: false,
      application_tracking_enabled: false,
      extinfo: IOS_EXTINFO,
    },
  };
}
