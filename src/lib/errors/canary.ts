/**
 * Release canary: does a new app version behave like the one before it?
 *
 * Android 1.6.0 (Dec 2 2026) froze after the first log. Nothing was thrown,
 * so the Errors tab saw nothing. What changed within hours was behaviour: of
 * the people who logged a meal on it, none logged a second one within 45
 * seconds, against about 1 in 6 on the Android version before.
 *
 * Per Eastern day, platform and app version this counts, from Mixpanel:
 *   - people who logged a meal, and how many of them logged two meals within
 *     RELOG_WINDOW_SECONDS of each other (the judged measure: it is the one
 *     replayed against Nov 22 - Dec 2 2026);
 *   - the same over every log type (shown, not judged yet: no replay);
 *   - sessions per person (shown, not judged: Android before 1.5.6 sent no
 *     session event, so Android 1.6.0 had nothing to compare with).
 *
 * Pure: no server imports. Tested in tests/release-canary.test.ts. The
 * Mixpanel read and the table live in ./canary-store.ts.
 */
import type { UrgentAlert } from "@/lib/overview-alerts";
import { easternDate, easternDateOffset } from "@/lib/socialViews";
import { compareVersionsDesc } from "./view";

/**
 * Two logs this close together count as "logged again straight away". 45 s,
 * not 60: on the frozen build three people did log again 50-54 s later
 * (after a restart), which at 60 s read as 3 of 18 and looked healthy.
 */
export const RELOG_WINDOW_SECONDS = 45;
export const MEAL_EVENT = "meal_logged";
export const SESSION_EVENT = "app_session_started";
/** Every "the user logged something" event the app sends (DreamMe lib/analytics/events.ts). */
export const LOG_EVENTS = [
  MEAL_EVENT,
  "weight_logged",
  "shot_logged",
  "treatment_logged",
  "activity_logged",
  "side_effect_logged",
  "photo_logged",
  "stat_logged",
] as const;

/** Days kept in view: today, yesterday (judged) and the week before (the earlier version's baseline). */
export const CANARY_DAYS = 9;
/** Days a new version is judged on: yesterday and today so far (Eastern). */
const JUDGED_DAYS = 2;
/** A version is "new" for this long after its first user. */
export const CANARY_NEW_DAYS = 7;
/** Fewer people than this logged a meal on the new version: no verdict yet. */
export const CANARY_MIN_LOGGERS = 15;
/** The earlier version needs this many logger-days to be a baseline. */
export const CANARY_MIN_BASELINE = 60;
/** "Far below": under half the earlier version's share... */
export const CANARY_RATIO = 0.5;
/**
 * ...and unlikely by chance. How unlikely depends on whether ANYONE logged
 * again straight away. Nobody at all is what a freeze looks like (Android
 * 1.6.0: 0 of 16), so 1 in 20 is enough. One person who did shows the app can
 * still do it, so it takes 1 in 100: iOS 1.6.1 was emailed at 1 of 16 (about 1
 * in 23) on Dec 8 2026, was healthy, and read 11 of 63 five hours later.
 * The watch looks every hour, so a loose limit gets many chances to be wrong.
 */
export const CANARY_P_NONE = { warn: 0.05, critical: 0.01 };
export const CANARY_P_SOME = { warn: 0.01, critical: 0.001 };
/** The watch reads Mixpanel hourly; three missed reads and the numbers are stale. */
export const CANARY_REFRESH_MINUTES = 55;
export const CANARY_STALE_HOURS = 3;

export type CanaryPlatform = "ios" | "android";
export const CANARY_PLATFORM_LABEL: Record<string, string> = { ios: "iOS", android: "Android" };

/** One row of release_canary_daily (migration 0135). */
export interface CanaryDaily {
  day: string;
  platform: string;
  version: string;
  loggers: number;
  relog: number;
  meal_loggers: number;
  meal_relog: number;
  session_users: number;
  sessions: number;
  fetched_at?: string;
}

/** One person on one platform and version, as the Mixpanel query returns it. Times are UTC ms. */
export interface CanaryUserRow {
  platform: string | null;
  version: string | null;
  meals: number[];
  others: number[];
  sessions: number[];
}

const VERSION_RE = /^\d+\.\d+(\.\d+)*$/;

function hasQuickPair(times: number[]): boolean {
  const sorted = [...times].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] <= RELOG_WINDOW_SECONDS * 1000) return true;
  }
  return false;
}

/**
 * Per-person rows into per-day, platform and version counts. A person counts
 * once per day per version they used that day. Only days in `days` are kept
 * (the query's edges are partial days).
 */
export function aggregateCanary(rows: CanaryUserRow[], days: string[], fetchedAt?: string): CanaryDaily[] {
  const keep = new Set(days);
  const out = new Map<string, CanaryDaily>();
  const slot = (day: string, platform: string, version: string) => {
    const key = `${day}|${platform}|${version}`;
    let s = out.get(key);
    if (!s) {
      s = { day, platform, version, loggers: 0, relog: 0, meal_loggers: 0, meal_relog: 0, session_users: 0, sessions: 0, ...(fetchedAt ? { fetched_at: fetchedAt } : {}) };
      out.set(key, s);
    }
    return s;
  };
  const byDay = (times: number[] | null | undefined) => {
    const m = new Map<string, number[]>();
    for (const t of times ?? []) {
      if (typeof t !== "number" || !Number.isFinite(t)) continue;
      const day = easternDate(new Date(t));
      if (!keep.has(day)) continue;
      const list = m.get(day);
      if (list) list.push(t);
      else m.set(day, [t]);
    }
    return m;
  };
  for (const r of rows) {
    const platform = (r.platform ?? "").toLowerCase();
    const version = r.version ?? "";
    if ((platform !== "ios" && platform !== "android") || !VERSION_RE.test(version)) continue;
    const meals = byDay(r.meals);
    const others = byDay(r.others);
    const sessions = byDay(r.sessions);
    for (const day of new Set([...meals.keys(), ...others.keys(), ...sessions.keys()])) {
      const s = slot(day, platform, version);
      const m = meals.get(day) ?? [];
      const all = [...m, ...(others.get(day) ?? [])];
      if (all.length) {
        s.loggers++;
        if (hasQuickPair(all)) s.relog++;
      }
      if (m.length) {
        s.meal_loggers++;
        if (hasQuickPair(m)) s.meal_relog++;
      }
      const n = sessions.get(day)?.length ?? 0;
      if (n) {
        s.session_users++;
        s.sessions += n;
      }
    }
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day) || a.platform.localeCompare(b.platform) || compareVersionsDesc(a.version, b.version));
}

/** P(X <= k) for X ~ Binomial(n, p): how likely a count this low is by chance. */
export function binomialAtMost(k: number, n: number, p: number): number {
  if (n <= 0 || k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  // Terms built up in log space so n in the thousands cannot underflow.
  let logTerm = n * Math.log(1 - p);
  let sum = Math.exp(logTerm);
  for (let i = 1; i <= k; i++) {
    logTerm += Math.log((n - i + 1) / i) + Math.log(p / (1 - p));
    sum += Math.exp(logTerm);
  }
  return Math.min(1, sum);
}

export interface CanaryTotals {
  /** People who logged a meal (person-days over the days counted). */
  loggers: number;
  /** ...of whom logged two meals within the window. */
  relog: number;
  share: number | null;
  /** The same over every log type. */
  allLoggers: number;
  allRelog: number;
  allShare: number | null;
  sessionUsers: number;
  sessions: number;
  sessionsPerUser: number | null;
}

export type CanaryVerdict =
  /** Far below the earlier version: an alert. */
  | "low"
  | "ok"
  /** New, but too few people logged to say. */
  | "few"
  /** New, but no earlier version on this platform has enough people to compare with. */
  | "no-baseline"
  /** Not new: shown for reference, never judged. */
  | "not-new";

export interface CanaryVersion extends CanaryTotals {
  platform: CanaryPlatform;
  version: string;
  /** First day (Eastern) anyone used it, when that is inside the days we hold. */
  firstDay: string | null;
  isNew: boolean;
  /** The version it is compared with, pooled over CANARY_DAYS. */
  previous: ({ version: string } & CanaryTotals) | null;
  /** Chance of a share this low if it behaved like `previous`; null when not judged. */
  p: number | null;
  verdict: CanaryVerdict;
  level: "critical" | "warning" | null;
}

const share = (k: number, n: number) => (n > 0 ? k / n : null);

function totals(rows: CanaryDaily[]): CanaryTotals {
  const sum = (f: (r: CanaryDaily) => number) => rows.reduce((s, r) => s + f(r), 0);
  const loggers = sum((r) => r.meal_loggers);
  const relog = sum((r) => r.meal_relog);
  const allLoggers = sum((r) => r.loggers);
  const allRelog = sum((r) => r.relog);
  const sessionUsers = sum((r) => r.session_users);
  const sessions = sum((r) => r.sessions);
  return { loggers, relog, share: share(relog, loggers), allLoggers, allRelog, allShare: share(allRelog, allLoggers), sessionUsers, sessions, sessionsPerUser: sessionUsers > 0 ? sessions / sessionUsers : null };
}

/**
 * One row per platform and version used yesterday or today, newest version
 * first within a platform. A version is judged only when it is new:
 *  - its first user is inside the last CANARY_NEW_DAYS days, and the days we
 *    hold start before that (so a first run on an empty table calls nothing new);
 *  - CANARY_MIN_LOGGERS people logged a meal on it since yesterday;
 *  - an earlier version on the same platform has CANARY_MIN_BASELINE logger-days.
 * It is "low" when its share is under CANARY_RATIO of the earlier version's
 * and that is unlikely by chance (CANARY_P_NONE when nobody logged again,
 * the stricter CANARY_P_SOME when somebody did).
 */
export function judgeCanary(rows: CanaryDaily[], now: Date): CanaryVersion[] {
  const today = easternDate(now);
  const oldest = easternDateOffset(CANARY_DAYS - 1, now);
  const judgedFrom = easternDateOffset(JUDGED_DAYS - 1, now);
  const newFrom = easternDateOffset(CANARY_NEW_DAYS - 1, now);
  const inView = rows.filter((r) => r.day >= oldest && r.day <= today);
  const out: CanaryVersion[] = [];
  for (const platform of ["ios", "android"] as const) {
    const mine = inView.filter((r) => r.platform === platform);
    if (!mine.length) continue;
    // Do we hold days from before the "new" window? Without them nothing can be called new.
    const covered = mine.some((r) => r.day < newFrom);
    const byVersion = new Map<string, CanaryDaily[]>();
    for (const r of mine) {
      const list = byVersion.get(r.version);
      if (list) list.push(r);
      else byVersion.set(r.version, [r]);
    }
    const versions = [...byVersion.keys()].sort(compareVersionsDesc);
    for (const version of versions) {
      const all = byVersion.get(version) ?? [];
      const judged = all.filter((r) => r.day >= judgedFrom);
      if (!judged.length) continue;
      const t = totals(judged);
      const firstDay = all.reduce((m, r) => (r.day < m ? r.day : m), all[0].day);
      const isNew = covered && firstDay >= newFrom;
      // The earlier version: the newest lower version with enough people to compare with.
      const earlier = versions
        .filter((v) => compareVersionsDesc(v, version) > 0)
        .map((v) => ({ version: v, ...totals(byVersion.get(v) ?? []) }))
        .find((v) => v.loggers >= CANARY_MIN_BASELINE);
      let verdict: CanaryVerdict = "not-new";
      let p: number | null = null;
      let level: CanaryVersion["level"] = null;
      if (isNew) {
        if (!earlier || earlier.share == null || earlier.share <= 0) verdict = "no-baseline";
        else if (t.loggers < CANARY_MIN_LOGGERS) verdict = "few";
        else {
          p = binomialAtMost(t.relog, t.loggers, earlier.share);
          const limit = t.relog === 0 ? CANARY_P_NONE : CANARY_P_SOME;
          const low = (t.share ?? 0) < CANARY_RATIO * earlier.share && p < limit.warn;
          verdict = low ? "low" : "ok";
          if (low) level = p < limit.critical ? "critical" : "warning";
        }
      }
      out.push({ platform, version, firstDay: covered || firstDay > oldest ? firstDay : null, isNew, previous: earlier ?? null, p, verdict, level, ...t });
    }
  }
  return out;
}

/** "17%", whole numbers: these are small samples. */
export const sharePct = (v: number | null) => (v == null ? "n/a" : `${Math.round(v * 100)}%`);

const oneIn = (p: number) => {
  const k = Math.round(1 / Math.max(p, 1e-9));
  return k >= 1000 ? "less than 1 in 1,000" : `about 1 in ${k}`;
};

/** What the watch knows about its own Mixpanel reads (release_canary_daily.fetched_at, err_watch_state). */
export interface CanaryRefresh {
  /** Newest fetched_at; null when Mixpanel was never read. */
  lastAt: string | null;
  /** The error of the last failed read, when the newest attempt failed. */
  error: string | null;
}

export interface CanaryStale {
  lastAt: string | null;
  hours: number | null;
  error: string | null;
}

/**
 * Stale = read before but not in the last CANARY_STALE_HOURS, or never read
 * and the last attempt failed. Never read and never tried is not stale: that
 * is "not set up yet" (before migration 0135 or the first run).
 */
export function canaryStaleOf(refresh: CanaryRefresh | null | undefined, now: Date): CanaryStale | null {
  if (!refresh) return null;
  if (!refresh.lastAt) return refresh.error ? { lastAt: null, hours: null, error: refresh.error } : null;
  const hours = (now.getTime() - Date.parse(refresh.lastAt)) / 3_600_000;
  return hours > CANARY_STALE_HOURS ? { lastAt: refresh.lastAt, hours, error: refresh.error } : null;
}

/**
 * Overview alerts (and emails) for versions judged "low". One per platform
 * and version; the fingerprint is the level, so it is emailed once as a
 * warning and once more if it becomes critical.
 */
export function canaryUrgents(versions: CanaryVersion[]): UrgentAlert[] {
  const out: UrgentAlert[] = [];
  for (const v of versions) {
    if (v.verdict !== "low" || !v.level || !v.previous || v.p == null) continue;
    const name = `${CANARY_PLATFORM_LABEL[v.platform]} ${v.version}`;
    const sessions =
      v.sessionsPerUser == null
        ? ""
        : ` Sessions per person: ${v.sessionsPerUser.toFixed(1)}${v.previous.sessionsPerUser == null ? ` (${v.previous.version} sent no session counts)` : `, against ${v.previous.sessionsPerUser.toFixed(1)}`}.`;
    out.push({
      id: `errors:canary:${v.platform}:${v.version}`,
      fingerprint: v.level,
      level: v.level,
      title: `${name} may be broken: people log once and stop`,
      detail:
        `${v.relog} of ${v.loggers} people who logged a meal on ${name} since yesterday logged another within ${RELOG_WINDOW_SECONDS} seconds (${sharePct(v.share)}). ` +
        `On ${v.previous.version} it was ${v.previous.relog} of ${v.previous.loggers} (${sharePct(v.previous.share)}). ` +
        `A drop like that happens by chance ${oneIn(v.p)}.${sessions} No error has to be thrown for this: check the new build on a phone.`,
      link: { tab: "errors", label: "Errors" },
    });
  }
  return out;
}

/** Shown when the canary cannot read Mixpanel, so a paused check is never silent. */
export function canaryStaleUrgent(stale: CanaryStale | null, now: Date): UrgentAlert | null {
  if (!stale) return null;
  const since = stale.lastAt ? `last read ${Math.round((now.getTime() - Date.parse(stale.lastAt)) / 3_600_000)}h ago` : "never read";
  return {
    id: "errors:canary-stale",
    fingerprint: stale.lastAt ?? "never",
    level: "warning",
    title: "The release canary can't read Mixpanel",
    detail: `Usage per app version was ${since} (it should refresh every hour). ${stale.error ? `Last error: ${stale.error.slice(0, 220)}. ` : ""}Until it works, a new version that stops working without throwing errors would not be noticed here.`,
    link: { tab: "errors", label: "Errors" },
  };
}
