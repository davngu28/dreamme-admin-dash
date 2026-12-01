/**
 * The Overview's Paid section: today, yesterday, the same day last week and
 * the last 7 complete days, side by side.
 *
 * Sources, and why:
 *  - Spend, installs, Meta-reported trials: a LIVE Meta insights read
 *    (campaign level, one row per campaign-day). ad_insights_daily is only
 *    synced once a day at 07:00 UTC, so it can't show today, and yesterday's
 *    row is frozen at 3am even though Meta keeps adding late conversions.
 *    The ad account runs on America/New_York, the same day boundary as the
 *    rest of the Overview. If the live read fails, past days fall back to
 *    ad_insights_daily and today shows "—".
 *  - Trials: RevenueCat (rc_trial_starts_daily, Eastern days), the same
 *    number as the hero tile. This is the source of truth. Meta's count is
 *    shown next to it because it is what Meta optimizes on, but it claims
 *    view-through and organic trials, so it can exceed the real total.
 *  - Revenue: rc_events charges minus support refunds, the April Plan
 *    scorecard's definition (within 0.5% of RC "Revenue"), bucketed by
 *    Eastern day. Gross: before Apple/Google take their cut.
 */
import { resolveMetaToken } from "@/lib/meta-oauth";
import { fetchCharges } from "@/lib/revenue-plan/value-per-trial-data";
import { fetchRefunds } from "@/lib/revenue-plan/experiments-data";
import { easternDate, easternDateOffset } from "@/lib/socialViews";

const API_VERSION = process.env.META_API_VERSION ?? "v22.0";
/** Days back from today the panel needs: today (0) through 7 days ago. */
export const PAID_DAYS = 8;
const LIVE_TTL_MS = 60_000;

export interface PaidCounts {
  spend: number | null;
  installs: number | null;
  metaTrials: number | null;
}

/**
 * Singular's read for a set of days: the trials it tied to a Meta ad, and
 * Meta's spend on those same days. This is the cost per trial to quote for
 * Meta (Dan, 2026-11-24): Meta's own count runs high.
 *
 * Only days Singular has finished syncing are in it. The sync runs once a day
 * around noon Eastern, so a day's row is partial until the run after that day
 * ends, and "today" is never covered.
 *
 * Trials are counted by install day and keep arriving for a week, so a fresh
 * day reads high. A multi-day window therefore uses only days at least
 * SINGULAR_MATURE_DAYS old ("matured windows only", vault meta-ads rule): on
 * 2026-11-25 one day-old day at a new, higher budget moved the 7-day figure
 * from $18.60 to $25.93. A single-day cell still shows a fresh day, marked
 * `early`, because yesterday is the day Dan acts on.
 */
export interface SingularRead {
  trials: number;
  /** Meta spend on the covered days only, so both sides share the same days. */
  spend: number;
  costPerTrial: number | null;
  /** Covered days, out of the days in the window. */
  days: number;
  of: number;
  /** A single day younger than SINGULAR_MATURE_DAYS: still filling in, reads high. */
  early: boolean;
}

/** A day's Singular trials are treated as settled once it is this many days old. */
export const SINGULAR_MATURE_DAYS = 3;

/** One singular_campaign_daily row (source = facebook). */
export interface SingularDayRow {
  date: string;
  campaignId: string;
  trials: number;
  syncedAt: string | null;
}

export interface PaidDay extends PaidCounts {
  date: string;
  /** null = Singular has no finished day in this window (or its read failed). */
  singular?: SingularRead | null;
  /** RevenueCat trial starts, every source. */
  trials: number | null;
  /** RevenueCat first purchases with no free trial (the no-trial monthly test); null = read failed. */
  directStarts?: number | null;
  /** Gross revenue, net of refunds, before store fees. */
  revenue: number | null;
  /** spend / RevenueCat trials (all sources, so it flatters paid). */
  costPerTrial: number | null;
  /** spend / Meta-reported trials, what Ads Manager calls cost per trial. */
  metaCostPerTrial: number | null;
  /** spend / (trials + direct buys): every new paying relationship, trial or not. */
  costPerStart?: number | null;
  cpi: number | null;
}

export interface PaidCampaign {
  id: string;
  name: string;
  today: PaidCounts;
  yesterday: PaidCounts;
  last7: PaidCounts;
  /** Singular over the last 7 complete days, this campaign only. */
  singular7?: SingularRead | null;
}

export interface PaidDaily {
  today: PaidDay;
  yesterday: PaidDay;
  weekAgo: PaidDay;
  /** The 7 complete days, yesterday back to 7 days ago. */
  last7: PaidDay;
  campaigns: PaidCampaign[];
  /** "live" = Meta read just now; "synced" = ad_insights_daily fallback. */
  metaSource: "live" | "synced" | null;
  metaError: string | null;
  /** Revenue query failed; revenue cells read "—", not $0. */
  revenueError: string | null;
  /** When Singular last synced; null when it has no rows in the window. */
  singularSyncedAt?: string | null;
  /** Singular read failed; its cells read "—". */
  singularError?: string | null;
  fetchedAt: string;
}

/** One campaign-day from Meta (or one ad-day from the synced table). */
export interface MetaDayRow {
  date: string;
  campaignId: string;
  campaignName: string;
  spend: number;
  installs: number;
  metaTrials: number;
}

const ratio = (a: number | null, b: number | null) =>
  a != null && b != null && b > 0 ? a / b : null;

function sumCounts(rows: MetaDayRow[]): PaidCounts {
  return {
    spend: rows.reduce((s, r) => s + r.spend, 0),
    installs: rows.reduce((s, r) => s + r.installs, 0),
    metaTrials: rows.reduce((s, r) => s + r.metaTrials, 0),
  };
}

const UNKNOWN: PaidCounts = { spend: null, installs: null, metaTrials: null };

/**
 * Pure: assemble the panel from already-fetched rows. `meta` null means the
 * Meta read failed for that day range entirely (cells read "—"); a day that
 * is in range but has no rows had genuinely zero spend.
 */
export function buildPaidDaily(input: {
  todayDate: string;
  meta: MetaDayRow[] | null;
  /** Dates the meta rows actually cover; days outside it read "—". */
  metaDates: Set<string> | null;
  trialsByDay: Map<string, number> | null;
  /** Direct (no-trial) first purchases per Eastern day; null = read failed, undefined = not read. */
  directByDay?: Map<string, number> | null;
  revenueByDay: Map<string, number> | null;
  metaSource: PaidDaily["metaSource"];
  metaError: string | null;
  revenueError: string | null;
  /** Singular's Meta rows; null = the read failed. */
  singular?: SingularDayRow[] | null;
  singularError?: string | null;
  now?: Date;
}): PaidDaily {
  const dayAt = (n: number) => {
    const d = new Date(`${input.todayDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  const dates = Array.from({ length: PAID_DAYS }, (_, i) => dayAt(i));
  const covered = (d: string) => input.meta != null && (input.metaDates?.has(d) ?? false);

  const metaFor = (ds: string[]): PaidCounts => {
    if (!ds.every(covered)) return UNKNOWN;
    const set = new Set(ds);
    return sumCounts((input.meta ?? []).filter((r) => set.has(r.date)));
  };
  const sumMap = (m: Map<string, number> | null, ds: string[]) =>
    m == null ? null : ds.reduce((s, d) => s + (m.get(d) ?? 0), 0);

  // Singular: a day counts only once a sync has run after that Eastern day
  // ended. Every run re-upserts the whole window, so the newest synced_at is
  // the run's time.
  const sngRows = input.singular ?? null;
  const singularSyncedAt =
    sngRows?.reduce<string | null>((m, r) => (r.syncedAt && (!m || r.syncedAt > m) ? r.syncedAt : m), null) ?? null;
  const syncedDay = singularSyncedAt ? easternDate(new Date(singularSyncedAt)) : null;
  const singularFor = (ds: string[], campaignId?: string): SingularRead | null => {
    if (!sngRows || !syncedDay) return null;
    const matureBy = dayAt(SINGULAR_MATURE_DAYS);
    const single = ds.length === 1;
    const days = ds.filter((d) => d < syncedDay && covered(d) && (single || d <= matureBy));
    if (days.length === 0) return null;
    const set = new Set(days);
    const mine = <T extends { date: string }>(rows: T[], id: (r: T) => string) =>
      rows.filter((r) => set.has(r.date) && (campaignId == null || id(r) === campaignId));
    const trials = mine(sngRows, (r) => r.campaignId).reduce((s, r) => s + r.trials, 0);
    const spend = mine(input.meta ?? [], (r) => r.campaignId).reduce((s, r) => s + r.spend, 0);
    return {
      trials,
      spend,
      costPerTrial: trials > 0 ? spend / trials : null,
      days: days.length,
      of: ds.length,
      early: single && days[0] > matureBy,
    };
  };

  const makeDay = (label: string, ds: string[]): PaidDay => {
    const c = metaFor(ds);
    const trials = sumMap(input.trialsByDay, ds);
    const directStarts = input.directByDay === undefined ? undefined : sumMap(input.directByDay, ds);
    const starts = trials != null && directStarts != null ? trials + directStarts : null;
    return {
      date: label,
      ...c,
      trials,
      ...(directStarts === undefined ? {} : { directStarts, costPerStart: ratio(c.spend, starts) }),
      revenue: sumMap(input.revenueByDay, ds),
      costPerTrial: ratio(c.spend, trials),
      metaCostPerTrial: ratio(c.spend, c.metaTrials),
      cpi: ratio(c.spend, c.installs),
      singular: singularFor(ds),
    };
  };

  const complete = dates.slice(1); // yesterday .. 7 days ago

  // Campaigns: anything that spent in the window, biggest 7-day spend first.
  const byCampaign = new Map<string, MetaDayRow[]>();
  for (const r of input.meta ?? []) {
    const list = byCampaign.get(r.campaignId);
    if (list) list.push(r);
    else byCampaign.set(r.campaignId, [r]);
  }
  const campaigns: PaidCampaign[] = [...byCampaign.entries()]
    .map(([id, rows]) => {
      const pick = (ds: string[]) => {
        if (!ds.every(covered)) return UNKNOWN;
        const set = new Set(ds);
        return sumCounts(rows.filter((r) => set.has(r.date)));
      };
      return {
        id,
        name: rows[rows.length - 1].campaignName,
        today: pick([dates[0]]),
        yesterday: pick([dates[1]]),
        last7: pick(complete),
        singular7: singularFor(complete, id),
      };
    })
    .filter((c) => (c.last7.spend ?? 0) > 0 || (c.today.spend ?? 0) > 0)
    .sort((a, b) => (b.last7.spend ?? 0) - (a.last7.spend ?? 0));

  return {
    today: makeDay(dates[0], [dates[0]]),
    yesterday: makeDay(dates[1], [dates[1]]),
    weekAgo: makeDay(dates[7], [dates[7]]),
    last7: makeDay(`${complete[complete.length - 1]}..${complete[0]}`, complete),
    campaigns,
    metaSource: input.metaSource,
    metaError: input.metaError,
    revenueError: input.revenueError,
    singularSyncedAt,
    singularError: input.singularError ?? null,
    fetchedAt: (input.now ?? new Date()).toISOString(),
  };
}

/** Pure: charges/refunds (UTC timestamps) into Eastern-day revenue. */
export function revenueByEasternDay(
  rows: { at: string; priceUsd: number }[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const day = easternDate(new Date(r.at));
    out.set(day, (out.get(day) ?? 0) + r.priceUsd);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Meta live read

type Action = { action_type: string; value: string };
type InsightRow = {
  date_start?: string;
  campaign_id?: string;
  campaign_name?: string;
  spend?: string;
  actions?: Action[];
  conversions?: Action[];
};

// Same action types as vendors/meta-ads.ts (the ad_insights_daily sync), so
// the live and synced numbers mean the same thing. start_trial_total already
// rolls up the channels; adding the per-channel keys would double count.
const INSTALL_TYPES = new Set(["mobile_app_install", "app_install"]);
const TRIAL_TYPES = new Set(["start_trial_total"]);
const sumOf = (list: Action[] | undefined, types: Set<string>) =>
  (list ?? []).reduce(
    (s, a) => s + (types.has(a.action_type) ? Number(a.value) || 0 : 0),
    0,
  );

let liveCache: { at: number; key: string; rows: MetaDayRow[] } | null = null;

async function fetchMetaLive(since: string, until: string): Promise<MetaDayRow[]> {
  const key = `${since}..${until}`;
  if (liveCache && liveCache.key === key && Date.now() - liveCache.at < LIVE_TTL_MS) {
    return liveCache.rows;
  }
  const meta = await resolveMetaToken();
  if (!meta) throw new Error("no Meta connection (reconnect on Integrations)");
  const account = meta.account.startsWith("act_") ? meta.account : `act_${meta.account}`;
  const qs = new URLSearchParams({
    level: "campaign",
    fields: "campaign_id,campaign_name,spend,actions,conversions",
    time_range: JSON.stringify({ since, until }),
    time_increment: "1",
    limit: "500",
  });
  let next: string | null =
    `https://graph.facebook.com/${API_VERSION}/${account}/insights?${qs}`;
  const rows: MetaDayRow[] = [];
  for (let page = 0; next && page < 10; page++) {
    const res: Response = await fetch(next, {
      headers: { Authorization: `Bearer ${meta.token}` },
      cache: "no-store",
    });
    const body = (await res.json()) as {
      data?: InsightRow[];
      paging?: { next?: string };
      error?: { message?: string };
    };
    if (!res.ok || body.error) {
      throw new Error(`Meta ${res.status}: ${body.error?.message ?? "request failed"}`);
    }
    for (const r of body.data ?? []) {
      rows.push({
        date: String(r.date_start ?? ""),
        campaignId: String(r.campaign_id ?? ""),
        campaignName: String(r.campaign_name ?? ""),
        spend: Number(r.spend ?? 0) || 0,
        installs: sumOf(r.actions, INSTALL_TYPES),
        metaTrials: sumOf(r.conversions, TRIAL_TYPES),
      });
    }
    next = body.paging?.next ?? null;
  }
  liveCache = { at: Date.now(), key, rows };
  return rows;
}

// ---------------------------------------------------------------------------

export interface PaidDailyDeps {
  /** rc_trial_starts_daily rows the Overview already fetched; null = failed. */
  trialStarts: { date: string; trial_starts: number }[] | null;
  /** rc_direct_starts_daily reader. Optional: without it the direct-buy rows are left out. */
  directStarts?: (since: string) => Promise<{ date: string; direct_starts: number }[]>;
  /** ad_insights_daily reader for the fallback path. */
  syncedInsights: (since: string) => Promise<
    { date: string; campaign_id: string | null; campaign_name: string | null; spend: number | null; installs: number | null; trial_starts: number | null }[]
  >;
  /** singular_campaign_daily reader (source = facebook). Optional: without it the Singular cells read "—". */
  singularRows?: (since: string) => Promise<
    { date: string; campaign_id: string | null; trial_starts: number | null; synced_at: string | null }[]
  >;
}

export async function fetchPaidDaily(deps: PaidDailyDeps, now = new Date()): Promise<PaidDaily> {
  const todayDate = easternDate(now);
  const since = easternDateOffset(PAID_DAYS - 1, now);
  const allDates = Array.from({ length: PAID_DAYS }, (_, i) => easternDateOffset(i, now));

  let meta: MetaDayRow[] | null = null;
  let metaDates: Set<string> | null = null;
  let metaSource: PaidDaily["metaSource"] = null;
  let metaError: string | null = null;
  try {
    meta = await fetchMetaLive(since, todayDate);
    metaDates = new Set(allDates);
    metaSource = "live";
  } catch (e) {
    metaError = e instanceof Error ? e.message : String(e);
    try {
      const synced = await deps.syncedInsights(since);
      meta = synced.map((r) => ({
        date: r.date,
        campaignId: r.campaign_id ?? "unknown",
        campaignName: r.campaign_name ?? "Unknown campaign",
        spend: Number(r.spend) || 0,
        installs: Number(r.installs) || 0,
        metaTrials: Number(r.trial_starts) || 0,
      }));
      // The sync runs once a day, so today is never in it. A past day with no
      // rows at all is treated as not synced rather than as $0.
      metaDates = new Set(meta.filter((r) => r.date !== todayDate).map((r) => r.date));
      metaSource = "synced";
    } catch {
      meta = null;
    }
  }

  // Charges from 8 Eastern days back, with a day of slack for the UTC offset.
  const revenueSince = `${easternDateOffset(PAID_DAYS, now)}T00:00:00Z`;
  let revenueByDay: Map<string, number> | null = null;
  let revenueError: string | null = null;
  try {
    const [charges, refunds] = await Promise.all([
      fetchCharges(revenueSince),
      fetchRefunds(revenueSince),
    ]);
    revenueByDay = revenueByEasternDay([...charges, ...refunds]);
  } catch (e) {
    revenueError = e instanceof Error ? e.message : String(e);
  }

  const trialsByDay = deps.trialStarts
    ? new Map(deps.trialStarts.map((r) => [r.date, Number(r.trial_starts) || 0]))
    : null;

  // Direct buys: a failure blanks only those cells.
  let directByDay: Map<string, number> | null | undefined;
  if (deps.directStarts) {
    try {
      directByDay = new Map((await deps.directStarts(since)).map((r) => [r.date, Number(r.direct_starts) || 0]));
    } catch {
      directByDay = null;
    }
  }

  // A Singular failure blanks its own cells, never the panel.
  let singular: SingularDayRow[] | null = null;
  let singularError: string | null = null;
  if (deps.singularRows) {
    try {
      singular = (await deps.singularRows(since)).map((r) => ({
        date: r.date,
        campaignId: r.campaign_id ?? "unknown",
        trials: Number(r.trial_starts) || 0,
        syncedAt: r.synced_at,
      }));
    } catch (e) {
      singularError = e instanceof Error ? e.message : String(e);
    }
  }

  return buildPaidDaily({
    todayDate,
    meta,
    metaDates,
    trialsByDay,
    directByDay,
    revenueByDay,
    metaSource,
    metaError,
    revenueError,
    singular,
    singularError,
    now,
  });
}
