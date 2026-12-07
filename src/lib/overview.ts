/**
 * Overview tab data assembly — everything the landing screen shows, fetched
 * server-side with the service role and returned as one payload.
 *
 * Design rule: no section may take down the page. Each fetcher is wrapped by
 * section(), which swallows the failure into `errors[]` and returns null, so a
 * dead RevenueCat sync still leaves you looking at support and today's batch.
 *
 * Per-file PostgREST helper, same convention as clippers.ts and support/db.ts.
 */
import { SUPABASE_URL } from "@/lib/supabase";
import {
  liveDoublespeedPosts,
  syncBatchPostState,
  syncMorningPostState,
} from "@/lib/batchState";
import {
  EXPECTED_MORNING,
  MORNING_ACCOUNTS,
  buildMorningSection,
  type MorningPostRow,
  type MorningSection,
} from "@/lib/morningPosts";
import {
  discoverMorningRows,
  mergeMorningRows,
} from "@/lib/morningDiscovery";
import type { TilePost } from "@/lib/batchDisplay";
import {
  doublespeedConfigured,
  dsAccounts,
  dsPosts,
} from "@/lib/viewsources/doublespeed";
import { DOUBLESPEED_PAUSED } from "@/lib/doublespeedPause";
import { fetchPaidDaily, type PaidDaily } from "@/lib/overview-paid";
import { collectUrgentAlerts, type UrgentAlert } from "@/lib/overview-alerts";
import { errorOpsRows, loadErrorWatch } from "@/lib/errors/watch";
import { buildMrr, MRR_HISTORY_DAYS, type MrrRow, type MrrSection } from "@/lib/overview-mrr";
import { buildQueueCoverage, type QueueCoverage } from "@/lib/queueCoverage";
import { dailyUniques, mixpanelConfigured } from "@/lib/vendors/mixpanel";
import {
  PAGE_SIZE,
  countFromContentRange,
  fetchAllPages,
} from "@/lib/pagedFetch";
import {
  consumerDbConfigured,
  fetchJoinDatesByIds,
  fetchReferralSourcesSince,
  type ReferralSourceRow,
} from "@/lib/support/consumer-db";
import { fetchCompetitorSection, type CompetitorSection } from "@/lib/competitor-digest";
import { fetchExperimentsSection, type ExperimentsSection } from "@/lib/overview-experiments";
import {
  dateWindow,
  easternDate,
  easternDateOffset,
  gainedSeries,
  isoDate,
  pickDailyMode,
  publishedSeries,
  sumSeries,
  VIEW_SOURCES,
  type DailyMode,
  type DailyPoint,
  type DailyViewsRow,
  type PublishDateRow,
} from "@/lib/socialViews";

const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY) ??
  "";

export function overviewDbConfigured(): boolean {
  return !!SUPABASE_URL && !!SERVICE_ROLE;
}

async function sbGet<T>(path: string): Promise<T> {
  if (!overviewDbConfigured()) throw new Error("Supabase env missing");
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      apikey: SERVICE_ROLE,
      Authorization: `Bearer ${SERVICE_ROLE}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

/** Exact row count without transferring rows (PostgREST Content-Range). */
async function sbCount(path: string): Promise<number> {
  if (!overviewDbConfigured()) throw new Error("Supabase env missing");
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: "HEAD",
    headers: {
      apikey: SERVICE_ROLE,
      Authorization: `Bearer ${SERVICE_ROLE}`,
      Prefer: "count=exact",
      Range: "0-0",
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${res.status} counting ${path}`);
  const total = res.headers.get("content-range")?.split("/")[1];
  const n = Number(total);
  return Number.isFinite(n) ? n : 0;
}

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const WINDOW_DAYS = 30;
/** Days the attribution stepper can walk back through. */
export const HISTORY_DAYS = 30;

// ---------------------------------------------------------------------------
// Payload

export interface NorthStar {
  date: string | null;
  trialStartsYesterday: number | null;
  trialStartsToday: number | null;
  /**
   * Unique users who began onboarding today (Mixpanel `onboarding_started`,
   * Eastern day). null when Mixpanel isn't configured or the query failed —
   * the trial count still renders without it.
   */
  onboardingStartsToday: number | null;
  /** trialStartsToday / onboardingStartsToday, as a percentage. */
  trialStartRatePct: number | null;
  /** Sum over the last 7 COMPLETE days — today is excluded. */
  last7d: number | null;
  avg7d: number | null;
  deltaPct: number | null;
  spark: number[];
  /** RevenueCat's nightly rollup hasn't produced yesterday's row yet. */
  stale: boolean;
}

export interface RevenueSnapshot {
  date: string | null;
  mrr: number | null;
  activeSubscriptions: number | null;
}

export interface AttributionRow {
  /** raw referral_source value, e.g. "tiktok" */
  source: string;
  today: number;
  prior7dTotal: number;
  /** prior7dTotal / 7, one decimal — comparable to a COMPLETE day */
  avgPerDay: number;
  /** share of today's answered signups */
  todaySharePct: number | null;
  /** share of the prior 7 days' answered signups */
  priorSharePct: number | null;
  /**
   * Of this day's signups from this source, how many started a trial.
   * null means the trial query failed — NOT that nobody converted. Rendering
   * a failed lookup as 0 would be indistinguishable from a real zero.
   */
  trials: number | null;
  /** trials / signups for this source on this day */
  trialRatePct: number | null;
}

export interface AttributionSection {
  rows: AttributionRow[];
  /** answered signups only — the share denominators */
  todayTotal: number;
  prior7dTotal: number;
  /** users who skipped the question, today */
  unansweredToday: number;
  /** answered / all signups today, as a percentage */
  coveragePct: number | null;
  /** trials from this day's whole cohort; null when the query failed */
  trialsTotal: number | null;
  /** trialsTotal / all signups that day */
  trialRatePct: number | null;
  /**
   * Reconciliation against the "Trials today" tile, which counts trial
   * EVENTS on the date across every cohort. The two numbers answer different
   * questions and will rarely match — surfacing the split is what stops the
   * difference from reading as a bug (which is exactly how it read on
   * 2026-08-07: tile 46, cohort 37, and the missing 9 were 8 earlier-day
   * signups plus 1 event with no consumer account).
   */
  trialEventsOnDay: number | null;
  /** of trialEventsOnDay, those whose signup predates this day */
  trialEventsFromEarlierCohorts: number | null;
  /** of trialEventsOnDay, events with no consumer user in the window */
  trialEventsUnattributed: number | null;
}

export interface ViewsSection {
  /** false = no posts synced yet; the UI shows a "waiting for sync" state. */
  configured: boolean;
  mode: DailyMode;
  modeReason: string;
  cumulative: number;
  bySource: { source: string; views: number; posts: number }[];
  daily: DailyPoint[];
  snapshotSince: string | null;
  accounts: { active: number; total: number };
  platforms: string[];
}

export interface SupportSection {
  unreadCount: number;
  recent: {
    id: string;
    subject: string | null;
    from: string | null;
    at: string | null;
    category: string | null;
    urgency: string | null;
    unread: boolean;
  }[];
}

/** Live Doublespeed state for one batch post. */
export type BatchPostState =
  | "queued"
  | "posted"
  | "draft"
  | "failed"
  | "unknown";

export interface TodaySection {
  batchKey: string | null;
  batchDate: string | null;
  status: string | null;
  experiment: string | null;
  isToday: boolean;
  posts: TilePost[];
  /** Personas expected today, from the recent-batch roster. */
  expected: number;
  /** Never drafted, or drafted then reverted — both need someone to act. */
  needsQueueing: number;
}

export interface TopPost {
  id: string;
  title: string | null;
  persona: string | null;
  platform: string | null;
  handle: string | null;
  source: string | null;
  views: number;
  postedAt: string | null;
  url: string | null;
}

export interface PaidSection {
  /** Today / yesterday / a week ago / last 7 days; null when it failed. */
  daily: PaidDaily | null;
  date: string | null;
  spend: number | null;
  installs: number | null;
  cpi: number | null;
  trialStarts: number | null;
  costPerTrial: number | null;
  alerts: {
    id: string;
    severity: string;
    message: string;
    metric: string | null;
    campaignName: string | null;
  }[];
}

export interface OpsCheck {
  key: string;
  label: string;
  lastAt: string | null;
  ageHours: number | null;
  expectHours: number;
  state: "ok" | "late" | "missing";
  /** Shown instead of the age, e.g. "passed 4 min ago". */
  note?: string;
  /** false = never raise the generic "isn't running" alert (the row's owner words its own). */
  urgent?: false;
}

export type { MrrSection };

export interface OverviewPayload {
  generatedAt: string;
  /** Urgent items from every alert source, worst first; null if collection failed. */
  urgent: UrgentAlert[] | null;
  northStar: NorthStar | null;
  revenue: RevenueSnapshot | null;
  /** Daily MRR changes and growth rate; null on section failure. */
  mrr: MrrSection | null;
  views: ViewsSection | null;
  support: SupportSection | null;
  today: TodaySection | null;
  /** This morning's routine posts on the FB/IG sets; null on section failure. */
  morning: MorningSection | null;
  /** Fleet-wide queue coverage; null when the Doublespeed key isn't set. */
  queue: QueueCoverage | null;
  topPosts: TopPost[] | null;
  paid: PaidSection | null;
  ops: OpsCheck[] | null;
  /** Self-reported "how did you hear about us?" mix; null when unavailable. */
  attribution: AttributionSection | null;
  /** Newest experiment check; null until the digest cron has run once. */
  experiments: ExperimentsSection | null;
  /** Today's competitor ad notice; null until its cron has run once. */
  competitors: CompetitorSection | null;
  errors: string[];
}

// ---------------------------------------------------------------------------
// Section fetchers

interface RcDailyRow {
  date: string;
  mrr: number | null;
  revenue: number | null;
  active_trials: number | null;
  active_subscriptions: number | null;
  trial_starts: number | null;
  trial_conversion_rate: number | null;
}

/**
 * North star + revenue share one read of rc_account_metrics_daily, so they're
 * fetched together and split afterwards.
 */
async function fetchRcDaily(): Promise<RcDailyRow[]> {
  const since = dateWindow(WINDOW_DAYS)[0];
  return sbGet<RcDailyRow[]>(
    `rc_account_metrics_daily?select=date,mrr,revenue,active_trials,active_subscriptions,trial_starts,trial_conversion_rate` +
      `&date=gte.${since}&order=date.asc&limit=${WINDOW_DAYS + 1}`,
  );
}

/**
 * MRR history for the growth card. Longer than WINDOW_DAYS because the
 * 30-day growth trend needs 30 days of history behind each charted day.
 */
async function fetchMrrHistory(): Promise<MrrSection | null> {
  const since = dateWindow(MRR_HISTORY_DAYS)[0];
  const rows = await sbGet<MrrRow[]>(
    `rc_account_metrics_daily?select=date,mrr,active_subscriptions,synced_at` +
      `&date=gte.${since}&mrr=not.is.null&order=date.asc&limit=${MRR_HISTORY_DAYS + 1}`,
  );
  return buildMrr(rows);
}

interface TrialStartsRow {
  date: string;
  trial_starts: number;
}

/**
 * Daily trial starts from the RevenueCat webhook feed (see migration 0058 for
 * why the rc_account_metrics_daily rollup can't be trusted for this — its
 * newest row is a mid-day snapshot and reads as a ~60% crash).
 */
async function fetchTrialStarts(): Promise<TrialStartsRow[]> {
  // Eastern, to match how migration 0060 buckets the view.
  const since = easternDateOffset(WINDOW_DAYS - 1);
  const path = `rc_trial_starts_daily?select=date,trial_starts&date=gte.${since}&order=date.asc&limit=${WINDOW_DAYS + 1}`;
  // One retry on a statement timeout: under load this read used to cross
  // PostgREST's 8 s limit and blank the hero card and the Paid table's trials
  // (2026-11-10). Migration 0108's index makes that rare; the retry covers
  // the rest.
  try {
    return await sbGet<TrialStartsRow[]>(path);
  } catch (e) {
    if (!/57014|statement timeout/.test(e instanceof Error ? e.message : String(e))) throw e;
    return sbGet<TrialStartsRow[]>(path);
  }
}

// ---------------------------------------------------------------------------
// Source attribution — self-reported "how did you hear about us?"

/**
 * Today's mix by referral source against the prior 7 complete days.
 *
 * Pure so the day-bucketing and share math are testable without a network.
 *
 * Compares SHARE, not counts. Today is a partial day: at 3pm Eastern every
 * raw count sits well below a full-day average, so a count-vs-count read
 * makes every source look like it is collapsing, every afternoon — the same
 * false alarm migration 0060 was written to kill on the trials tile. Share of
 * mix is unaffected by how much of the day has elapsed. Counts are still
 * carried for volume, they just aren't what the comparison is built on.
 */
/**
 * A trial start, keyed by the user who started it.
 *
 * Definition lifted verbatim from the rc_trial_starts_daily view so the panel
 * and the Trials tile can never drift apart on what a trial IS:
 *   type = 'INITIAL_PURCHASE' AND period_type = 'TRIAL' AND environment <> 'SANDBOX'
 *
 * Deliberately NOT the consumer `subscriptions` table, which looks like the
 * obvious source and is wrong twice over: original_purchased_at is populated
 * on barely 40% of rows, and period_type holds CURRENT state, so a trial that
 * converted now reads NORMAL and would silently vanish from the count.
 */
export interface TrialStartRow {
  app_user_id: string;
  event_at: string;
}

interface DayBucket {
  bySource: Map<string, number>;
  /** signups that answered the question — the share denominator */
  answered: number;
  /** every signup that day, answered or not */
  total: number;
  /** of that day's signups, those who went on to start a trial */
  trialsBySource: Map<string, number>;
  trials: number;
}

/** Trial EVENTS that fired on one Eastern day, split by whose they were. */
interface DayTrialEvents {
  events: number;
  /** signup predates the event day — the Trials tile counts these, cohorts don't */
  fromEarlierCohorts: number;
  /** no consumer user in the window (web-checkout orphans, ~2%) */
  unattributed: number;
}

export interface DayBuckets {
  byDay: Map<string, DayBucket>;
  /** keyed by the EVENT day — a different axis from the signup-day buckets */
  eventsByDay: Map<string, DayTrialEvents>;
  /**
   * false when the trial query failed — rendered as "—", never as 0. This
   * belongs to the bucketing run, not to a bucket: a day with no signups has
   * no bucket at all, and would otherwise lose the distinction between "no
   * trials" and "couldn't ask".
   */
  trialsKnown: boolean;
}

const pct = (n: number, total: number) =>
  total > 0 ? Math.round((n / total) * 1000) / 10 : null;

/** ISO day `n` days before `day` (both Eastern calendar days). */
function dayOffset(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * One pass over the raw rows, bucketed by Eastern calendar day. Every view
 * (today, a stepped-back day, the 30-day series) is derived from this, so the
 * day-boundary rule lives in exactly one place.
 */
export function bucketByEasternDay(
  rows: ReferralSourceRow[],
  trials: TrialStartRow[] | null = null,
  /**
   * joined_at for trial users whose signup predates `rows`' window. Only used
   * to classify trial events (earlier-cohort vs accountless); deliberately
   * NOT folded into the day buckets, since those days are outside the window
   * and a partial bucket would poison any baseline that touched it.
   */
  extraJoinDates: Map<string, string> | null = null,
): DayBuckets {
  // Trials are attributed to the user's SIGNUP day, not the day the trial
  // fired: the panel row is "74 TikTok signups on Aug 5", so the number beside
  // it must answer "…of whom N started a trial". About 10% start on a later
  // day (99 of 976 over 30 days), which is why the cohort is the right unit
  // and why recent days keep maturing for a couple of days.
  const trialsKnown = trials != null;
  const trialUsers = new Set((trials ?? []).map((t) => t.app_user_id));

  const buckets = new Map<string, DayBucket>();
  for (const r of rows) {
    const day = easternDate(new Date(r.joined_at));
    let b = buckets.get(day);
    if (!b) {
      b = {
        bySource: new Map(),
        answered: 0,
        total: 0,
        trialsBySource: new Map(),
        trials: 0,
      };
      buckets.set(day, b);
    }
    b.total++;
    const startedTrial = trialUsers.has(r.id);
    if (startedTrial) b.trials++;
    const source = r.referral_source?.trim().toLowerCase() || "";
    if (!source) continue; // skipped: counts for coverage, not for shares
    b.bySource.set(source, (b.bySource.get(source) ?? 0) + 1);
    b.answered++;
    if (startedTrial) {
      b.trialsBySource.set(source, (b.trialsBySource.get(source) ?? 0) + 1);
    }
  }

  // Second axis: trial EVENTS per event day, so a day's view can reconcile
  // itself against the "Trials today" tile (which counts events, not
  // cohorts). Dedupe per user keeping the earliest event — a user starts a
  // trial once, and the earliest fire is the one the tile counted.
  const signupDay = new Map<string, string>();
  for (const [id, joinedAt] of extraJoinDates ?? []) {
    signupDay.set(id, easternDate(new Date(joinedAt)));
  }
  for (const r of rows) signupDay.set(r.id, easternDate(new Date(r.joined_at)));
  const firstEvent = new Map<string, string>();
  for (const t of trials ?? []) {
    const eventDay = easternDate(new Date(t.event_at));
    const prev = firstEvent.get(t.app_user_id);
    if (!prev || eventDay < prev) firstEvent.set(t.app_user_id, eventDay);
  }
  const eventsByDay = new Map<string, DayTrialEvents>();
  for (const [userId, eventDay] of firstEvent) {
    let e = eventsByDay.get(eventDay);
    if (!e) {
      e = { events: 0, fromEarlierCohorts: 0, unattributed: 0 };
      eventsByDay.set(eventDay, e);
    }
    e.events++;
    const joined = signupDay.get(userId);
    if (!joined) e.unattributed++;
    else if (joined < eventDay) e.fromEarlierCohorts++;
  }

  return { byDay: buckets, eventsByDay, trialsKnown };
}

/**
 * One day's mix against the 7 days IMMEDIATELY BEFORE IT.
 *
 * The baseline is anchored to `day`, never to today: comparing Aug 1 against
 * a trailing week that contains Aug 1 would fold the day into its own
 * baseline and mute exactly the move being looked for.
 */
export function attributionForDay(
  buckets: DayBuckets,
  day: string,
): AttributionSection {
  const target = buckets.byDay.get(day);
  const priorBy = new Map<string, number>();
  let prior7dTotal = 0;
  for (let i = 1; i <= 7; i++) {
    const b = buckets.byDay.get(dayOffset(day, i));
    if (!b) continue;
    for (const [source, n] of b.bySource) {
      priorBy.set(source, (priorBy.get(source) ?? 0) + n);
    }
    prior7dTotal += b.answered;
  }

  const todayBy = target?.bySource ?? new Map<string, number>();
  const todayTotal = target?.answered ?? 0;
  const trialsKnown = buckets.trialsKnown;
  const events = buckets.eventsByDay.get(day);

  // Union of both windows — a source can be brand new on the day (youtube,
  // seen 2026-08-07 with 1 and 0 before) or have dried up entirely.
  const sources = [...new Set([...todayBy.keys(), ...priorBy.keys()])];
  const out = sources.map((source) => {
    const todayN = todayBy.get(source) ?? 0;
    const priorN = priorBy.get(source) ?? 0;
    const trials = trialsKnown ? (target?.trialsBySource.get(source) ?? 0) : null;
    return {
      source,
      today: todayN,
      prior7dTotal: priorN,
      avgPerDay: Math.round((priorN / 7) * 10) / 10,
      todaySharePct: pct(todayN, todayTotal),
      priorSharePct: pct(priorN, prior7dTotal),
      trials,
      trialRatePct: trials == null ? null : pct(trials, todayN),
    };
  });

  // Volume first — that's what the panel is scanned for. Ties break on the
  // baseline so the order is stable across refreshes.
  out.sort((a, b) => b.today - a.today || b.prior7dTotal - a.prior7dTotal);

  return {
    rows: out,
    todayTotal,
    prior7dTotal,
    unansweredToday: (target?.total ?? 0) - todayTotal,
    coveragePct: pct(todayTotal, target?.total ?? 0),
    // Cohort-wide, so it includes signups who skipped the source question —
    // otherwise the headline rate would silently exclude ~1% of the funnel.
    trialsTotal: trialsKnown ? (target?.trials ?? 0) : null,
    trialRatePct: trialsKnown ? pct(target?.trials ?? 0, target?.total ?? 0) : null,
    trialEventsOnDay: trialsKnown ? (events?.events ?? 0) : null,
    trialEventsFromEarlierCohorts: trialsKnown
      ? (events?.fromEarlierCohorts ?? 0)
      : null,
    trialEventsUnattributed: trialsKnown ? (events?.unattributed ?? 0) : null,
  };
}

export function buildAttribution(
  rows: ReferralSourceRow[] | null,
  now = new Date(),
  trials: TrialStartRow[] | null = null,
  extraJoinDates: Map<string, string> | null = null,
): AttributionSection {
  if (!rows) {
    return {
      rows: [],
      todayTotal: 0,
      prior7dTotal: 0,
      unansweredToday: 0,
      coveragePct: null,
      trialsTotal: null,
      trialRatePct: null,
      trialEventsOnDay: null,
      trialEventsFromEarlierCohorts: null,
      trialEventsUnattributed: null,
    };
  }
  return attributionForDay(
    bucketByEasternDay(rows, trials, extraJoinDates),
    easternDate(now),
  );
}

export interface AttributionSeries {
  /** Eastern days, oldest first, newest (today) last. */
  days: string[];
  byDay: Record<string, AttributionSection>;
  /**
   * Share % per source per day, index-aligned to `days`. null on a day with
   * no answered signups — a gap, not a zero, so the sparkline doesn't draw a
   * cliff to the floor for a day we simply have nothing for.
   */
  shareHistory: Record<string, (number | null)[]>;
}

/**
 * The last `days` Eastern days, each with its own anchored baseline, plus the
 * per-source share history the sparklines draw.
 */
export function buildAttributionSeries(
  rows: ReferralSourceRow[] | null,
  now = new Date(),
  days = HISTORY_DAYS,
  trials: TrialStartRow[] | null = null,
  extraJoinDates: Map<string, string> | null = null,
): AttributionSeries {
  if (!rows) return { days: [], byDay: {}, shareHistory: {} };
  const buckets = bucketByEasternDay(rows, trials, extraJoinDates);
  const today = easternDate(now);

  const dayList: string[] = [];
  for (let i = days - 1; i >= 0; i--) dayList.push(dayOffset(today, i));

  const byDay: Record<string, AttributionSection> = {};
  for (const day of dayList) byDay[day] = attributionForDay(buckets, day);

  // Every source seen anywhere in the window gets a full-length series, so
  // rows line up across days and a source that vanishes reads as a decline
  // rather than disappearing from the chart.
  const sources = new Set<string>();
  for (const day of dayList) {
    for (const r of byDay[day].rows) if (r.today > 0) sources.add(r.source);
  }

  const shareHistory: Record<string, (number | null)[]> = {};
  for (const source of sources) {
    shareHistory[source] = dayList.map((day) => {
      const b = buckets.byDay.get(day);
      if (!b || b.answered === 0) return null;
      return pct(b.bySource.get(source) ?? 0, b.answered);
    });
  }

  return { days: dayList, byDay, shareHistory };
}

/**
 * Trial starts since `sinceIso`, from the INTERNAL project's rc_events.
 *
 * The window deliberately has no upper bound: a user who signed up on the
 * oldest day in the attribution window may have started their trial
 * yesterday, and the cohort would lose them if the trial query stopped where
 * the signup query does.
 *
 * Returns [] rather than throwing when the query fails, so trials degrade to
 * zero on a panel that still shows signups and shares. Callers that need to
 * distinguish "no trials" from "couldn't ask" should check the errors array.
 */
async function fetchTrialStartUsers(sinceIso: string): Promise<TrialStartRow[]> {
  const filter =
    `rc_events?select=app_user_id,event_at` +
    `&type=eq.INITIAL_PURCHASE&period_type=eq.TRIAL` +
    `&or=(environment.is.null,environment.neq.SANDBOX)` +
    `&event_at=gte.${encodeURIComponent(sinceIso)}`;
  return fetchAllPages<TrialStartRow>({
    count: async () => {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${filter}`, {
        method: "HEAD",
        headers: {
          apikey: SERVICE_ROLE,
          Authorization: `Bearer ${SERVICE_ROLE}`,
          Prefer: "count=exact",
          Range: "0-0",
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      return countFromContentRange(res.headers.get("content-range"));
    },
    page: (offset) =>
      sbGet<TrialStartRow[]>(
        `${filter}&order=event_at.asc&limit=${PAGE_SIZE}&offset=${offset}`,
      ),
  });
}

/**
 * joined_at for trial users the signup window didn't cover. Best-effort: a
 * failure leaves those events classified as accountless, which is the same
 * state as not looking — never worse.
 */
async function resolveTrialJoinDates(
  rows: ReferralSourceRow[],
  trials: TrialStartRow[] | null,
): Promise<Map<string, string> | null> {
  if (!trials?.length) return null;
  const known = new Set(rows.map((r) => r.id));
  const missing = [...new Set(trials.map((t) => t.app_user_id))].filter(
    (id) => !known.has(id),
  );
  if (missing.length === 0) return null;
  return fetchJoinDatesByIds(missing).catch(() => null);
}

/** 8-day window: today plus the 7 complete days it is compared against. */
async function fetchAttribution(): Promise<AttributionSection> {
  if (!consumerDbConfigured()) {
    throw new Error("Consumer Supabase env missing");
  }
  // Fetch from UTC midnight one day EARLIER than needed and let the pure
  // builder do the exact Eastern-day filtering. Deriving a precise Eastern
  // boundary here would mean hardcoding an offset that is wrong for half the
  // year (EDT -04:00 vs EST -05:00); over-fetching ~250 rows is the cheaper
  // way to be right in both.
  const since = `${easternDateOffset(8)}T00:00:00Z`;
  const [rows, trials] = await Promise.all([
    fetchReferralSourcesSince(since),
    // Trials must not take signups down with them — a failure here shows as
    // zero trials on a panel whose mix data is still correct.
    // null, not [] — a failed lookup must render as "—", never as zero trials.
    fetchTrialStartUsers(since).catch(() => null),
  ]);
  const extra = await resolveTrialJoinDates(rows, trials);
  return buildAttribution(rows, new Date(), trials, extra);
}

/**
 * The full history for the panel's day stepper.
 *
 * Fetches HISTORY_DAYS + 7 + 1 days: the OLDEST day shown still needs the 7
 * days before it for its own baseline, so a 30-day fetch would leave the far
 * end of the window comparing against a silently truncated week.
 */
export async function fetchAttributionSeries(): Promise<AttributionSeries> {
  if (!consumerDbConfigured()) {
    throw new Error("Consumer Supabase env missing");
  }
  const since = `${easternDateOffset(HISTORY_DAYS + 8)}T00:00:00Z`;
  const [rows, trials] = await Promise.all([
    fetchReferralSourcesSince(since),
    // null, not [] — a failed lookup must render as "—", never as zero trials.
    fetchTrialStartUsers(since).catch(() => null),
  ]);
  const extra = await resolveTrialJoinDates(rows, trials);
  return buildAttributionSeries(rows, new Date(), HISTORY_DAYS, trials, extra);
}

/**
 * Today's onboarding starts from Mixpanel — the denominator RevenueCat can't
 * provide. Returns null rather than throwing when Mixpanel isn't configured,
 * so a missing credential degrades the chip instead of filling errors[] on
 * every page load.
 */
async function fetchOnboardingStartsToday(): Promise<number | null> {
  if (!mixpanelConfigured()) return null;
  const today = easternDate();
  const byDate = await dailyUniques("onboarding_started", today, today);
  return byDate.get(today) ?? 0;
}

export function buildNorthStar(
  rows: TrialStartsRow[] | null,
  now = new Date(),
  /**
   * Today's Mixpanel onboarding starts. Optional and last so every existing
   * caller keeps working; null simply means the chip shows no ratio.
   */
  onboardingStartsToday: number | null = null,
): NorthStar {
  // Must be Eastern: the view groups by America/New_York, so asking for the UTC
  // date would read the wrong bucket for the last 4-5 hours of every day.
  const today = easternDate(now);
  const yesterday = easternDateOffset(1, now);

  if (!rows) {
    return {
      date: null,
      trialStartsYesterday: null,
      trialStartsToday: null,
      onboardingStartsToday,
      trialStartRatePct: null,
      last7d: null,
      avg7d: null,
      deltaPct: null,
      spark: [],
      stale: true,
    };
  }

  const byDate = new Map(rows.map((r) => [r.date.slice(0, 10), Number(r.trial_starts)]));
  // Today is still accumulating, so it never enters the headline, the average,
  // or the sparkline — it only gets its own explicitly-live tile.
  const complete = rows
    .map((r) => ({ date: r.date.slice(0, 10), n: Number(r.trial_starts) }))
    .filter((r) => r.date < today);

  const value = byDate.get(yesterday) ?? null;

  // Compare against the 7 days before yesterday, not a window containing it —
  // otherwise a spike partly cancels itself out of its own baseline.
  const prior7 = complete.filter((r) => r.date < yesterday).slice(-7);
  const avg7d =
    prior7.length > 0 ? prior7.reduce((a, b) => a + b.n, 0) / prior7.length : null;

  const last7 = complete.slice(-7);
  const trialsToday = byDate.get(today) ?? 0;

  return {
    date: value != null ? yesterday : (complete[complete.length - 1]?.date ?? null),
    trialStartsYesterday: value,
    trialStartsToday: trialsToday,
    onboardingStartsToday,
    // Guard the zero denominator: early in the Eastern morning both numbers
    // can be 0, and 0/0 rendering as a percentage looks like a dead funnel.
    trialStartRatePct:
      onboardingStartsToday != null && onboardingStartsToday > 0
        ? Math.round((trialsToday / onboardingStartsToday) * 1000) / 10
        : null,
    last7d: last7.length > 0 ? last7.reduce((a, b) => a + b.n, 0) : null,
    avg7d: avg7d == null ? null : Math.round(avg7d * 10) / 10,
    deltaPct:
      value != null && avg7d != null && avg7d > 0
        ? Math.round(((value - avg7d) / avg7d) * 1000) / 10
        : null,
    spark: complete.slice(-14).map((r) => r.n),
    // No webhook events landed for yesterday at all — that's a broken pipeline,
    // not a quiet day.
    stale: value == null,
  };
}

/**
 * Only the STOCK measures are taken from rc_account_metrics_daily. MRR and the
 * active-subscription count are true at whatever moment RC was asked, so the
 * newest row is fine even though it's a mid-day snapshot (see 0058).
 *
 * Its other columns are deliberately NOT surfaced. The same row that carries a
 * correct $25,685 MRR reports active_trials = 0, and trial_conversion_rate
 * comes back as 8.75% — a figure that disagrees with the trial→paid rate the
 * team actually tracks (~38%), because RC computes it over a different cohort.
 * A number that looks authoritative and means something else is worse on a
 * landing screen than no number, so trial volume is shown instead, sourced
 * from rc_trial_starts_daily where the definition is ours and unambiguous.
 */
function buildRevenue(rows: RcDailyRow[]): RevenueSnapshot {
  const latest = rows[rows.length - 1] ?? null;
  return {
    date: latest?.date ?? null,
    mrr: num(latest?.mrr),
    activeSubscriptions: num(latest?.active_subscriptions),
  };
}

interface SocialPostRow {
  id: string;
  hook: string | null;
  persona: string | null;
  platform: string | null;
  handle: string | null;
  source: string | null;
  views: number | null;
  posted_at: string | null;
  post_url: string | null;
}

/**
 * Missing-table tolerance. Vercel serves the new bundle the moment the deploy
 * finishes, but the db-migrate workflow applies 0057 on its own schedule — so
 * there is a real window where this code runs against a schema without the
 * social_* tables. That window should read as "no views yet", which is true,
 * not as a red error banner.
 */
async function soft<T>(path: string, fallback: T): Promise<T> {
  try {
    return await sbGet<T>(path);
  } catch {
    return fallback;
  }
}

async function fetchViews(): Promise<ViewsSection> {
  const window = dateWindow(WINDOW_DAYS);
  const since = window[0];

  const [accounts, snapshotFirst, publishRows, dailyRows, windowPosts] =
    await Promise.all([
      soft<{ platform: string; active: boolean }[]>(
        `social_accounts?select=platform,active&limit=500`,
        [],
      ),
      soft<{ date: string }[]>(
        `social_post_views?select=date&order=date.asc&limit=1`,
        [],
      ),
      soft<PublishDateRow[]>(
        `social_posts_by_publish_date?select=date,source,views,posts&date=gte.${since}&order=date.asc&limit=500`,
        [],
      ),
      soft<DailyViewsRow[]>(
        `social_daily_views?select=date,source,cumulative_views,posts&date=gte.${since}&order=date.asc&limit=500`,
        [],
      ),
      soft<{ source: string; views: number | null }[]>(
        `social_posts?select=source,views&posted_at=gte.${since}T00:00:00Z&limit=5000`,
        [],
      ),
    ]);

  const snapshotSince = snapshotFirst[0]?.date?.slice(0, 10) ?? null;
  const { mode, reason } = pickDailyMode(snapshotSince, WINDOW_DAYS);
  const daily =
    mode === "gained"
      ? gainedSeries(dailyRows, window)
      : publishedSeries(publishRows, window);

  // Cumulative is always the sum of lifetime totals on posts published in the
  // window — a true "reach of the last 30 days of content" number that does
  // not depend on how much snapshot history exists.
  const bySource = VIEW_SOURCES.map((source) => {
    const rows = windowPosts.filter((p) => p.source === source);
    return {
      source,
      views: rows.reduce((s, p) => s + (Number(p.views) || 0), 0),
      posts: rows.length,
    };
  });

  const activeAccounts = accounts.filter((a) => a.active);
  return {
    configured: windowPosts.length > 0,
    mode,
    modeReason: reason,
    cumulative: bySource.reduce((s, b) => s + b.views, 0),
    bySource,
    daily,
    snapshotSince,
    accounts: { active: activeAccounts.length, total: accounts.length },
    platforms: [...new Set(activeAccounts.map((a) => a.platform))].sort(),
  };
}

/**
 * This morning's routine posts. Rows exist once the routines' publish step
 * (claude/scripts/publish-morning-posts.py) has run, so an empty read before
 * ~6am ET is a normal state — buildMorningSection renders it as a full grid
 * of "missing" tiles, which before the routines have run is simply true.
 * soft(): the table postdates deploys that may still be serving (0064).
 */
async function fetchMorning(): Promise<MorningSection> {
  const today = easternDate();

  // One live pull, shared with the sync below and reused by discovery. A
  // Doublespeed outage degrades to "DB rows only", never a blank panel.
  const live = doublespeedConfigured()
    ? await liveDoublespeedPosts(new Date(Date.now() - 2 * 86_400_000)).catch(
        () => null,
      )
    : null;

  const [, dbRows] = await Promise.all([
    syncMorningPostState({ batchDate: today, live: live ?? undefined }),
    soft<MorningPostRow[]>(
      `morning_posts?select=batch_date,routine,set_key,platform,username,` +
        `doublespeed_post_id,post_kind,caption,sound,thumb_url,video_url,` +
        `created_status,post_status,posted_at,public_post_url` +
        `&batch_date=eq.${today}&order=set_key.asc,platform.asc&limit=100`,
      [],
    ),
  ]);

  // Safe to read the DB concurrently with its own sync: the merge below takes
  // live state from discovery for any row describing the same post, so a
  // pre-sync read cannot leave a stale status on screen.
  const discovered = live
    ? discoverMorningRows(
        [...live.values()],
        MORNING_ACCOUNTS,
        EXPECTED_MORNING,
        today,
      )
    : [];

  // Full roster both times: buildMorningSection works out per-set whether it
  // is due today, so every two-beat persona keeps a tile while only the one
  // whose turn it is counts toward the morning's obligation.
  return buildMorningSection(
    mergeMorningRows(dbRows, discovered),
    EXPECTED_MORNING,
    today,
  );
}

interface SupportThreadLite {
  id: string;
  subject: string | null;
  counterpart_name: string | null;
  counterpart_email: string | null;
  category: string | null;
  urgency: string | null;
  unread: boolean;
  last_inbound_at: string | null;
}

async function fetchSupport(): Promise<SupportSection> {
  // Same filter as the sidebar badge in /api/support/threads, so the Overview
  // count and the nav count can never disagree.
  const [unread, recent] = await Promise.all([
    sbCount(`support_threads?select=id&unread=eq.true&status=not.in.(closed,ignored)`),
    sbGet<SupportThreadLite[]>(
      `support_threads?select=id,subject,counterpart_name,counterpart_email,category,urgency,unread,last_inbound_at` +
        `&status=not.in.(closed,ignored)&last_inbound_at=not.is.null` +
        `&order=last_inbound_at.desc&limit=5`,
    ),
  ]);

  return {
    unreadCount: unread,
    recent: recent.map((t) => ({
      id: t.id,
      subject: t.subject,
      from: t.counterpart_name || t.counterpart_email,
      at: t.last_inbound_at,
      category: t.category,
      urgency: t.urgency,
      unread: t.unread,
    })),
  };
}

interface BatchRow {
  batch_key: string;
  batch_date: string;
  status: string | null;
  experiment: string | null;
}

interface BatchPostRow {
  batch_key: string;
  persona: string;
  hook: string | null;
  second_line: string | null;
  tier: string | null;
  engine: string | null;
  sound: string | null;
  cta: string | null;
  caption: string | null;
  caption_chars: number | null;
  image_url: string | null;
  review_url: string | null;
  doublespeed_post_id: string | null;
  post_status: string | null;
  posted_at: string | null;
  public_post_url: string | null;
  sort_order: number;
}

/**
 * Map Doublespeed's status vocabulary onto the four states the UI shows.
 * A row with an id but no synced status is UNKNOWN, never "queued" — that
 * conflation is what made a published batch report as still queued.
 */
function toBatchPostState(row: BatchPostRow): BatchPostState {
  if (!row.doublespeed_post_id) return "unknown";
  switch ((row.post_status ?? "").toLowerCase()) {
    case "scheduled":
    case "pending":
    case "queued":
      return "queued";
    case "posted":
    case "succeeded":
      return "posted";
    case "draft":
      // Queued then reverted to draft: it is NOT going out and never will
      // without intervention. Distinct from "failed" and from "unknown".
      return "draft";
    case "failed":
    case "error":
      return "failed";
    default:
      return "unknown";
  }
}

/**
 * Today's outgoing content. The batch row only exists once
 * claude/scripts/publish-batch-to-dash.py has run, so "no batch yet" is a
 * normal morning state, not an error — but the age of the newest batch is
 * exactly the signal worth surfacing, so we return it either way and let the
 * UI say whether it's today's.
 */
/** How many recent batches define the expected daily persona roster. */
const ROSTER_LOOKBACK = 7;

async function fetchToday(): Promise<TodaySection> {
  // Pull a few batches, not one: the older ones define the roster we expect
  // today to contain, which is the only way to say which personas are still
  // missing rather than just counting what happens to be there.
  const batches = await sbGet<BatchRow[]>(
    `slideshow_batches?select=batch_key,batch_date,status,experiment` +
      `&order=batch_date.desc,batch_no.desc&limit=${ROSTER_LOOKBACK + 1}`,
  );
  const batch = batches[0];
  if (!batch) {
    return {
      batchKey: null,
      batchDate: null,
      status: null,
      experiment: null,
      isToday: false,
      posts: [],
      expected: 0,
      needsQueueing: 0,
    };
  }

  // Refresh live state before reading it. Non-fatal and rate-limited inside:
  // if Doublespeed is down or slow this returns an error and the rows simply
  // read as their last known state (or "unknown"), which is the honest answer.
  await syncBatchPostState({ batchKey: batch.batch_key });

  const posts = await sbGet<BatchPostRow[]>(
    `slideshow_batch_posts?select=batch_key,persona,hook,second_line,tier,engine,sound,cta,caption,caption_chars,image_url,review_url,doublespeed_post_id,post_status,posted_at,public_post_url,sort_order` +
      `&batch_key=eq.${encodeURIComponent(batch.batch_key)}&order=sort_order.asc&limit=50`,
  );

  // The expected roster, derived from previous batches rather than hardcoded,
  // so retiring or adding a persona needs no code change. Falls back to
  // today's own line-up when there is no history (the very first batch).
  const priorKeys = batches.slice(1).map((b) => b.batch_key);
  let roster: string[] = [];
  if (priorKeys.length > 0) {
    const list = priorKeys.map((k) => `"${k.replace(/"/g, "")}"`).join(",");
    const rows = await soft<{ persona: string }[]>(
      `slideshow_batch_posts?select=persona&batch_key=in.(${encodeURIComponent(list)})&limit=1000`,
      [],
    );
    roster = [...new Set(rows.map((r) => r.persona))];
  }
  if (roster.length === 0) roster = [...new Set(posts.map((p) => p.persona))];

  const views = await fetchBatchViews(posts);

  const present = posts.map((p) => ({
    persona: p.persona,
    hook: p.hook,
    secondLine: p.second_line,
    tier: p.tier,
    engine: p.engine,
    sound: p.sound,
    cta: p.cta,
    caption: p.caption,
    captionChars: p.caption_chars,
    imageUrl: p.image_url,
    views: p.doublespeed_post_id
      ? (views.get(p.doublespeed_post_id) ?? null)
      : null,
    reviewUrl: p.review_url,
    postUrl: p.public_post_url,
    state: toBatchPostState(p),
    postedAt: p.posted_at,
  }));

  // A persona on the roster with no post at all. Appended as an explicit
  // "missing" slot rather than left out: a grid of eight tiles reads as a
  // complete grid of eight, and the whole question here is what is absent.
  const have = new Set(posts.map((p) => p.persona));
  const missing = roster
    .filter((p) => !have.has(p))
    .sort()
    .map((persona) => ({
      persona,
      hook: null,
      secondLine: null,
      tier: null,
      engine: null,
      sound: null,
      cta: null,
      caption: null,
      captionChars: null,
      imageUrl: null,
      views: null,
      reviewUrl: null,
      postUrl: null,
      state: "missing" as const,
      postedAt: null,
    }));

  const all = [...present, ...missing];

  return {
    batchKey: batch.batch_key,
    batchDate: batch.batch_date,
    status: batch.status,
    experiment: batch.experiment,
    // >= not ===: batches are routinely built the night before and carry the
    // NEXT day's batch_date. Treating that as "nothing queued today" would
    // report a healthy pipeline as a miss.
    isToday: batch.batch_date >= isoDate(new Date()),
    posts: all,
    expected: Math.max(roster.length, all.length),
    // Still to be queued = never drafted, plus drafted-then-reverted. Both
    // need someone to act; neither is going out on its own.
    needsQueueing: all.filter((p) => p.state === "missing" || p.state === "draft")
      .length,
  };
}

/**
 * Queue coverage across the whole Doublespeed fleet.
 *
 * Reads the vendor API directly rather than our tables: slideshow_batch_posts
 * only knows about the nine-persona TikTok batch, and the other 45 accounts
 * have no representation in our schema at all. Two calls — what's scheduled,
 * and what's already posted today — because an account that has already gone
 * out is covered just as much as one still queued.
 */
async function fetchQueueCoverage(): Promise<QueueCoverage | null> {
  if (!doublespeedConfigured()) return null;
  const today = easternDate(new Date());
  const [accounts, scheduled, posted] = await Promise.all([
    dsAccounts(),
    dsPosts("scheduled"),
    // date_from bounds the posted pull; the Eastern-vs-UTC edge is re-checked
    // per post inside buildQueueCoverage, so a day either side is harmless.
    dsPosts("posted", easternDateOffset(1)),
  ]);
  return buildQueueCoverage(accounts, [...scheduled, ...posted], today);
}

/** Lifetime views for a set of batch posts, keyed by doublespeed_post_id. */
async function fetchBatchViews(
  posts: { doublespeed_post_id: string | null }[],
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const ids = [
    ...new Set(posts.map((p) => p.doublespeed_post_id).filter(Boolean)),
  ] as string[];
  if (ids.length === 0) return out;
  const list = ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
  const rows = await soft<{ source_post_id: string; views: number | null }[]>(
    `social_posts?select=source_post_id,views&source=eq.doublespeed` +
      `&source_post_id=in.(${encodeURIComponent(list)})&limit=200`,
    [],
  );
  for (const r of rows) out.set(r.source_post_id, r.views);
  return out;
}

interface TikTokPostRow {
  id?: string;
  post_url: string;
  persona: string | null;
  view_count: number | null;
  posted_at: string | null;
  caption?: string | null;
}

/**
 * Best posts of the last 7 days. Prefers social_posts (all sources, all
 * platforms); falls back to tiktok_posts so the card says something real
 * before the view sync exists. The fallback is TikTok-only and its counts are
 * whatever the last scrape saw — flagged in the UI as such.
 */
async function fetchTopPosts(): Promise<TopPost[]> {
  const since = dateWindow(7)[0];
  // soft(): social_posts may not exist yet on a fresh deploy — fall through to
  // the TikTok scrape rather than blanking the card.
  const rows = await soft<SocialPostRow[]>(
    `social_posts?select=id,hook,persona,platform,handle,source,views,posted_at,post_url` +
      `&posted_at=gte.${since}T00:00:00Z&views=not.is.null&order=views.desc&limit=5`,
    [],
  );
  if (rows.length > 0) {
    return rows.map((r) => ({
      id: r.id,
      title: r.hook,
      persona: r.persona,
      platform: r.platform,
      handle: r.handle,
      source: r.source,
      views: Number(r.views) || 0,
      postedAt: r.posted_at,
      url: r.post_url,
    }));
  }

  const fallback = await sbGet<TikTokPostRow[]>(
    `tiktok_posts?select=post_url,persona,view_count,posted_at,caption` +
      `&posted_at=gte.${since}T00:00:00Z&order=view_count.desc&limit=5`,
  );
  return fallback.map((r) => ({
    id: r.post_url,
    title: r.caption?.split("\n")[0]?.slice(0, 120) ?? null,
    persona: r.persona,
    platform: "tiktok",
    handle: null,
    source: null,
    views: Number(r.view_count) || 0,
    postedAt: r.posted_at,
    url: r.post_url,
  }));
}

interface AdInsightRow {
  date: string;
  spend: number | null;
  installs: number | null;
  trial_starts: number | null;
}

interface AlertRow {
  id: string;
  severity: string;
  message: string;
  metric: string | null;
  campaign_name: string | null;
}

async function fetchPaid(
  rcTrialStarts: Promise<TrialStartsRow[] | null>,
): Promise<PaidSection> {
  const since = dateWindow(3)[0];
  const [insights, alerts, daily] = await Promise.all([
    sbGet<AdInsightRow[]>(
      `ad_insights_daily?select=date,spend,installs,trial_starts&date=gte.${since}&order=date.desc&limit=1000`,
    ),
    sbGet<AlertRow[]>(
      `marketing_alerts?select=id,severity,message,metric,campaign_name` +
        `&resolved_at=is.null&order=created_at.desc&limit=5`,
    ),
    rcTrialStarts
      .then((ts) =>
        fetchPaidDaily({
          trialStarts: ts,
          directStarts: (from) =>
            sbGet(`rc_direct_starts_daily?select=date,direct_starts&date=gte.${from}&order=date.asc&limit=40`),
          syncedInsights: (from) =>
            sbGet(
              `ad_insights_daily?select=date,campaign_id,campaign_name,spend,installs,trial_starts` +
                `&date=gte.${from}&order=date.desc&limit=5000`,
            ),
          singularRows: (from) =>
            sbGet(
              `singular_campaign_daily?select=date,campaign_id,trial_starts,synced_at` +
                `&source=eq.facebook&date=gte.${from}&order=date.desc&limit=2000`,
            ),
        }),
      )
      .catch(() => null),
  ]);

  // ad_insights_daily is one row per ad per day; roll up the most recent day
  // that actually has spend so a partially-synced today doesn't read as a
  // collapse in spend.
  const byDate = new Map<string, AdInsightRow[]>();
  for (const r of insights) {
    const list = byDate.get(r.date);
    if (list) list.push(r);
    else byDate.set(r.date, [r]);
  }
  const day = [...byDate.keys()]
    .sort()
    .reverse()
    .find((d) => (byDate.get(d) ?? []).some((r) => Number(r.spend) > 0));

  const rows = day ? (byDate.get(day) ?? []) : [];
  const spend = rows.reduce((s, r) => s + (Number(r.spend) || 0), 0);
  const installs = rows.reduce((s, r) => s + (Number(r.installs) || 0), 0);
  const trialStarts = rows.reduce((s, r) => s + (Number(r.trial_starts) || 0), 0);

  return {
    daily,
    date: day ?? null,
    spend: day ? spend : null,
    installs: day ? installs : null,
    cpi: installs > 0 ? spend / installs : null,
    trialStarts: day ? trialStarts : null,
    costPerTrial: trialStarts > 0 ? spend / trialStarts : null,
    alerts: alerts.map((a) => ({
      id: a.id,
      severity: a.severity,
      message: a.message,
      metric: a.metric,
      campaignName: a.campaign_name,
    })),
  };
}

/**
 * Pipeline health, derived from data freshness rather than a cron_runs table.
 *
 * The trade-off is deliberate: this detects "the job produced nothing", not
 * "the job threw an exception" — but in practice those overlap, and it costs
 * zero changes to the 17 existing cron routes. The failure this is really
 * guarding against is nothing going out and nobody noticing.
 */
const OPS_CHECKS: {
  key: string;
  label: string;
  path: string;
  field: string;
  expectHours: number;
}[] = [
  {
    key: "batch",
    label: "Daily batch published",
    path: "slideshow_batches?select=published_at&order=published_at.desc&limit=1",
    field: "published_at",
    expectHours: 30,
  },
  {
    key: "morning",
    // Measures MANIFEST freshness, not whether posts exist — the Overview
    // discovers those live now. Named accordingly so a green light here is
    // never read as "the morning ran".
    label: "Morning manifest written",
    path: "morning_posts?select=created_at&order=created_at.desc&limit=1",
    field: "created_at",
    expectHours: 30,
  },
  {
    key: "views",
    label: "Post view sync",
    path: "social_post_views?select=date&order=date.desc&limit=1",
    field: "date",
    expectHours: 30,
  },
  {
    key: "tiktok",
    label: "TikTok profile scrape",
    path: "tiktok_posts?select=last_scraped_at&order=last_scraped_at.desc&limit=1",
    field: "last_scraped_at",
    expectHours: 30,
  },
  {
    key: "support",
    label: "Support inbox poll",
    path: "support_messages?select=created_at&order=created_at.desc&limit=1",
    field: "created_at",
    expectHours: 48,
  },
  {
    key: "ads",
    label: "Meta ad insights",
    path: "ad_insights_daily?select=synced_at&order=synced_at.desc&limit=1",
    field: "synced_at",
    expectHours: 30,
  },
  {
    key: "rc",
    label: "RevenueCat sync",
    path: "rc_account_metrics_daily?select=synced_at&order=synced_at.desc&limit=1",
    field: "synced_at",
    expectHours: 30,
  },
];

/** These only ever measured the Doublespeed pipeline, so they'd read late forever. */
const DOUBLESPEED_OPS_CHECKS = new Set(["batch", "morning", "views"]);

async function fetchOps(): Promise<OpsCheck[]> {
  const now = Date.now();
  const checks = DOUBLESPEED_PAUSED
    ? OPS_CHECKS.filter((c) => !DOUBLESPEED_OPS_CHECKS.has(c.key))
    : OPS_CHECKS;
  return Promise.all(
    checks.map(async (c) => {
      let lastAt: string | null = null;
      try {
        const rows = await sbGet<Record<string, string | null>[]>(c.path);
        lastAt = rows[0]?.[c.field] ?? null;
      } catch {
        // A missing column or table is itself a "we don't know" answer, not a
        // reason to fail the whole Overview.
        lastAt = null;
      }
      if (!lastAt) {
        return { ...c, lastAt: null, ageHours: null, state: "missing" as const };
      }
      // Date-only fields (a `date` column) parse as UTC midnight, which reads
      // as up to 24h stale on the day it was written. Expected intervals above
      // are set wide enough (30h) to absorb that.
      const ts = new Date(
        lastAt.length === 10 ? `${lastAt}T00:00:00Z` : lastAt,
      ).getTime();
      const ageHours = (now - ts) / 3_600_000;
      return {
        key: c.key,
        label: c.label,
        expectHours: c.expectHours,
        lastAt,
        ageHours: Math.round(ageHours * 10) / 10,
        state: (ageHours <= c.expectHours ? "ok" : "late") as "ok" | "late",
      };
    }),
  );
}

// ---------------------------------------------------------------------------

async function section<T>(
  name: string,
  errors: string[],
  fn: () => Promise<T>,
): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

export async function buildOverview(): Promise<OverviewPayload> {
  const errors: string[] = [];
  // Shared: the hero tile and the Paid section must count trials the same way.
  const trialStartsP = section("trial-starts", errors, fetchTrialStarts);

  const [
    rc,
    trialStarts,
    onboardingToday,
    views,
    support,
    today,
    morning,
    queue,
    topPosts,
    paid,
    ops,
    attribution,
    mrr,
    experiments,
    competitors,
    errorWatch,
  ] = await Promise.all([
      section("revenuecat", errors, fetchRcDaily),
      trialStartsP,
      section("mixpanel-onboarding", errors, fetchOnboardingStartsToday),
      section("views", errors, fetchViews),
      section("support", errors, fetchSupport),
      DOUBLESPEED_PAUSED ? null : section("today", errors, fetchToday),
      DOUBLESPEED_PAUSED ? null : section("morning", errors, fetchMorning),
      DOUBLESPEED_PAUSED ? null : section("queue", errors, fetchQueueCoverage),
      section("top-posts", errors, fetchTopPosts),
      section("paid", errors, () => fetchPaid(trialStartsP)),
      section("ops", errors, fetchOps),
      section("attribution", errors, fetchAttribution),
      section("mrr", errors, fetchMrrHistory),
      section("experiments", errors, fetchExperimentsSection),
      section("competitors", errors, fetchCompetitorSection),
      // Errors tab: alerts for "Needs attention" and two Pipeline health rows.
      // Before migrations 0123/0125 the tables are missing; say nothing then.
      // Any other failure becomes a "Couldn't load errors" item, never an all-clear.
      loadErrorWatch().catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        if (!/does not exist/.test(msg)) errors.push(`errors: ${msg}`);
        return null;
      }),
    ]);
  const now = new Date();
  const opsAll = ops && errorWatch ? [...ops, ...errorOpsRows(errorWatch.health, now)] : ops;

  const northStar = buildNorthStar(trialStarts, new Date(), onboardingToday);
  let urgent: UrgentAlert[] | null = null;
  try {
    urgent = await collectUrgentAlerts({
      ops: opsAll,
      errorAlerts: errorWatch?.alerts ?? [],
      sectionErrors: [...errors],
      northStar,
      paid: paid?.daily ?? null,
      experiments: experiments ?? null,
    });
  } catch (e) {
    errors.push(`urgent alerts: ${e instanceof Error ? e.message : String(e)}`);
  }

  return {
    generatedAt: new Date().toISOString(),
    urgent,
    northStar,
    revenue: rc ? buildRevenue(rc) : null,
    mrr: mrr ?? null,
    views,
    support,
    today,
    morning,
    queue: queue ?? null,
    topPosts,
    paid,
    ops: opsAll,
    attribution,
    experiments: experiments ?? null,
    competitors: competitors ?? null,
    errors,
  };
}

export { sumSeries };
