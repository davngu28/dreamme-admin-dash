/**
 * Pure view logic for the Errors tab and its Overview alerts. Tested in
 * tests/error-tracker.test.ts. Days are UTC (err_issue_daily is UTC).
 */
import type { UrgentAlert } from "@/lib/overview-alerts";
import { easternWindow } from "@/lib/socialViews";

/** How urgent an issue is (graded in ./urgency.ts). Only "urgent" ever emails. */
export type Urgency = "urgent" | "soon" | "later" | "none";

export interface UrgencyGrade {
  grade: Urgency;
  /** One line saying why, e.g. "12 people crashed in 24h, 1.4% of 1.6.0 users". */
  reason: string;
}

export interface IssueLike {
  id: number;
  title: string;
  culprit: string | null;
  platform: string | null;
  /** The newest release that reported it; its version gives "share of that version's users". */
  last_release?: string | null;
  status: "unresolved" | "resolved" | "ignored";
  /** "regression", "snooze ended", or who changed it by hand. */
  status_changed_by?: string | null;
  regressed_at: string | null;
  /** Migration 0127: resolved until a version newer than this one reports it. */
  resolved_in_version?: string | null;
  /** Migration 0127: ignored until this time / until user_count reaches this. */
  snooze_until?: string | null;
  snooze_until_users?: number | null;
  first_seen: string;
  last_seen: string;
  event_count: number;
  user_count: number;
  handled: boolean | null;
  mechanism: string | null;
  /** From real phones on a store build (migration 0125). Missing = treat everything as store. */
  store_events?: number;
  store_users?: number;
  store_first_seen?: string | null;
  store_last_seen?: string | null;
}

/** Where events came from (err_source_of, migrations 0125 and 0128). */
export type EventSource = "store" | "server" | "prerelease" | "simulator" | "canary";
/** Production sources: real phones on a store build, and the DAD's own server. Alerts count these. */
const PRODUCTION = new Set<string>(["store", "server"]);
/** A DAD server issue (server-report.ts sends platform "node"). */
export const isServerIssue = (i: Pick<IssueLike, "platform">) => i.platform === "node";

export interface DailyLike {
  issue_id: number;
  day: string;
  events: number;
  /** Missing on rows read before 0125; counted as store. */
  source?: string;
}

export const SERIES_DAYS = 14;
const DAY = 86_400_000;
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

export interface IssueView<T extends IssueLike = IssueLike> {
  issue: T;
  /** Events per UTC day, oldest first, ending today. */
  series: number[];
  today: number;
  last7: number;
  isNew: boolean;
  regressed: boolean;
  spiking: boolean;
  crash: boolean;
  /** Production events (store phones, DAD server) per UTC day, same days as series. */
  storeSeries: number[];
  storeSpiking: boolean;
  /** Never seen on a store build: only test builds, simulators or emulators. */
  testOnly: boolean;
  /** Seen on a test build on a real phone (not a simulator) today or yesterday. */
  onTestPhone: boolean;
  /** Set by gradeIssues (./urgency.ts); missing when the views were not graded. */
  urgency?: UrgencyGrade;
}

/** A crash ended the app; handled=false from a native mechanism, or a fatal JS error. */
export function isCrash(i: Pick<IssueLike, "handled" | "mechanism" | "platform">): boolean {
  if (i.handled !== false || isServerIssue(i)) return false;
  const m = (i.mechanism ?? "").toLowerCase();
  return i.platform !== "javascript" || m === "onerror" || m === "globalhandlererrors";
}

/** Spike: today at least 20 events and 5x the daily average of the 7 days before. */
export function isSpiking(series: number[]): boolean {
  const today = series.at(-1) ?? 0;
  const prior = series.slice(-8, -1);
  const avg = prior.length ? prior.reduce((s, n) => s + n, 0) / prior.length : 0;
  return today >= 20 && today >= 5 * Math.max(avg, 1);
}

export function buildIssueViews<T extends IssueLike>(issues: T[], daily: DailyLike[], now: Date): IssueView<T>[] {
  const days = Array.from({ length: SERIES_DAYS }, (_, k) => dayKey(now.getTime() - (SERIES_DAYS - 1 - k) * DAY));
  const index = new Map(days.map((d, k) => [d, k]));
  const blank = () => new Array<number>(SERIES_DAYS).fill(0);
  const byIssue = new Map<number, number[]>();
  const storeByIssue = new Map<number, number[]>();
  const testPhone = new Set<number>();
  for (const r of daily) {
    const k = index.get(r.day);
    if (k == null) continue;
    let s = byIssue.get(r.issue_id);
    if (!s) byIssue.set(r.issue_id, (s = blank()));
    s[k] += r.events;
    const source = r.source ?? "store";
    if (PRODUCTION.has(source)) {
      let st = storeByIssue.get(r.issue_id);
      if (!st) storeByIssue.set(r.issue_id, (st = blank()));
      st[k] += r.events;
    } else if (source === "prerelease" && k >= SERIES_DAYS - 2) {
      testPhone.add(r.issue_id);
    }
  }
  return issues.map((issue) => {
    const series = byIssue.get(issue.id) ?? blank();
    const storeSeries = storeByIssue.get(issue.id) ?? blank();
    return {
      issue,
      series,
      today: series.at(-1) ?? 0,
      last7: series.slice(-7).reduce((s, n) => s + n, 0),
      isNew: now.getTime() - Date.parse(issue.first_seen) <= 7 * DAY,
      regressed: !!issue.regressed_at && now.getTime() - Date.parse(issue.regressed_at) <= 7 * DAY && issue.status === "unresolved",
      spiking: issue.status !== "ignored" && isSpiking(series),
      crash: isCrash(issue),
      storeSeries,
      storeSpiking: issue.status !== "ignored" && isSpiking(storeSeries),
      testOnly: issue.store_events === 0,
      onTestPhone: testPhone.has(issue.id),
    };
  });
}

/** One user's link to an issue (err_issue_users). last_seen and events come with migration 0130. */
export interface UserIssueLink {
  issue_id: number;
  first_seen: string;
  last_seen?: string | null;
  events?: number | null;
}

export interface UserIssue {
  id: number;
  title: string;
  culprit: string | null;
  platform: string | null;
  status: IssueLike["status"];
  crash: boolean;
  /** When this user last hit it (their first time, before migration 0130). */
  lastHit: string;
  /** How many times this user hit it; null when not counted yet. */
  times: number | null;
}

/** A user's issues for the Support Inbox, most recently hit first. Ignored issues are left out. */
export function userIssueList(links: UserIssueLink[], issues: Pick<IssueLike, "id" | "title" | "culprit" | "platform" | "status" | "handled" | "mechanism">[]): UserIssue[] {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const out: UserIssue[] = [];
  for (const l of links) {
    const i = byId.get(l.issue_id);
    if (!i || i.status === "ignored") continue;
    out.push({ id: i.id, title: i.title, culprit: i.culprit, platform: i.platform, status: i.status, crash: isCrash(i), lastHit: l.last_seen ?? l.first_seen, times: l.events ?? null });
  }
  return out.sort((a, b) => b.lastHit.localeCompare(a.lastHit));
}

/** Events per issue per release / os / device (err_issue_tags, migration 0129). */
export interface TagRow {
  key: string;
  value: string;
  events: number;
}

export interface TagBreakdown {
  total: number;
  /** Biggest first; `share` is of this key's total. */
  top: { value: string; events: number; share: number }[];
  /** Everything past the top rows, added up; null when there is none. */
  other: { values: number; events: number; share: number } | null;
}

/** The top values of one tag key, with the rest folded into "other". */
export function tagBreakdown(rows: TagRow[], key: string, limit = 5): TagBreakdown {
  const mine = rows.filter((r) => r.key === key && r.events > 0).sort((a, b) => b.events - a.events || a.value.localeCompare(b.value));
  const total = mine.reduce((s, r) => s + r.events, 0);
  const top = mine.slice(0, limit).map((r) => ({ value: r.value, events: r.events, share: r.events / total }));
  const rest = mine.slice(limit);
  const restEvents = rest.reduce((s, r) => s + r.events, 0);
  return { total, top, other: rest.length ? { values: rest.length, events: restEvents, share: restEvents / total } : null };
}

/** How an issue was put aside, in words, or null for a plain status. */
export function statusNote(i: Pick<IssueLike, "status" | "resolved_in_version" | "snooze_until" | "snooze_until_users" | "user_count">, now: Date): string | null {
  if (i.status === "resolved" && i.resolved_in_version) return `Resolved for versions after ${i.resolved_in_version}`;
  if (i.status !== "ignored") return null;
  const parts: string[] = [];
  if (i.snooze_until) {
    parts.push(
      Date.parse(i.snooze_until) <= now.getTime()
        ? "Snooze over, reopens on the next report"
        : `Snoozed until ${new Date(i.snooze_until).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}`,
    );
  }
  if (i.snooze_until_users != null) {
    const more = Math.max(0, i.snooze_until_users - i.user_count);
    parts.push(`${parts.length ? "or" : "Ignored"} until ${more.toLocaleString("en-US")} more ${more === 1 ? "user hits" : "users hit"} it`);
  }
  return parts.length ? parts.join(" ") : null;
}

/** What a status change asks for (PATCH /api/errors/issue/:id). */
export type StatusAction =
  | { status: "unresolved" }
  | { status: "resolved"; nextVersion?: boolean }
  | { status: "ignored"; days?: number; moreUsers?: number };

export const SNOOZE_DAYS = [1, 7, 30] as const;
export const SNOOZE_USERS = [10, 100] as const;

/** Read a PATCH body into a StatusAction, or null when it is not one. */
export function parseStatusAction(body: unknown): StatusAction | null {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (b.status === "unresolved") return { status: "unresolved" };
  if (b.status === "resolved") return b.nextVersion === true ? { status: "resolved", nextVersion: true } : { status: "resolved" };
  if (b.status !== "ignored") return null;
  const whole = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : null);
  if (b.days !== undefined && whole(b.days, 365) == null) return null;
  if (b.moreUsers !== undefined && whole(b.moreUsers, 100_000) == null) return null;
  const out: StatusAction = { status: "ignored" };
  if (b.days !== undefined) out.days = b.days as number;
  if (b.moreUsers !== undefined) out.moreUsers = b.moreUsers as number;
  return out;
}

/**
 * The columns a status change writes. Every change clears the fields of the
 * other kinds, so a reopened or re-resolved issue carries nothing stale.
 * `newestVersion` is the newest app version known right now (null = unknown,
 * which turns "next version" into a plain resolve).
 */
export function statusPatch(action: StatusAction, ctx: { now: Date; by: string; userCount: number; newestVersion: string | null; newestKey: number[] | null }) {
  const base = {
    status: action.status,
    status_changed_at: ctx.now.toISOString(),
    status_changed_by: ctx.by,
    resolved_in_version: null as string | null,
    resolved_version_key: null as number[] | null,
    snooze_until: null as string | null,
    snooze_until_users: null as number | null,
  };
  if (action.status === "resolved" && action.nextVersion && ctx.newestVersion && ctx.newestKey) {
    base.resolved_in_version = ctx.newestVersion;
    base.resolved_version_key = ctx.newestKey;
  }
  if (action.status === "ignored") {
    if (action.days) base.snooze_until = new Date(ctx.now.getTime() + action.days * DAY).toISOString();
    if (action.moreUsers) base.snooze_until_users = ctx.userCount + action.moreUsers;
  }
  return base;
}

/** The newest of some version strings, by number. Null when none is a plain version. */
export function newestVersion(versions: (string | null | undefined)[]): string | null {
  const ok = versions.filter((v): v is string => !!v && /^\d+(\.\d+){0,3}$/.test(v));
  return ok.sort(compareVersionsDesc)[0] ?? null;
}

export type Connection =
  | { state: "waiting" }
  | { state: "receiving"; lastEventAt: string }
  | { state: "quiet"; lastEventAt: string; hours: number };

/** "Gone quiet" = events used to arrive and none has in 24 hours. */
export function connectionState(issues: Pick<IssueLike, "last_seen">[], now: Date): Connection {
  if (!issues.length) return { state: "waiting" };
  const last = issues.reduce((m, i) => (i.last_seen > m ? i.last_seen : m), issues[0].last_seen);
  const hours = (now.getTime() - Date.parse(last)) / 3_600_000;
  return hours >= 24 ? { state: "quiet", lastEventAt: last, hours } : { state: "receiving", lastEventAt: last };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Is reporting working? (Overview rows, alerts and the alert emails.)

/** The first app version whose reports come here (DreamMe PR #77). */
export const MIN_REPORTING_VERSION = "1.6.0";
/**
 * Reports a store user sends a day, on average. Sentry, Oct 23 - Nov 8 2026:
 * about 30 events a day besides DREAMME-H, from ~2,300 daily users (0.013).
 * Rounded down so a quiet day doesn't cry wolf.
 */
export const EXPECTED_REPORTS_PER_USER_DAY = 0.01;
/** The self-test runs every 15 minutes; two misses in a row is a failure. */
export const SELF_TEST_STALE_MINUTES = 40;
/** Silence is judged over at most this long; 24 h when no store report ever came. */
const SILENCE_WINDOW_HOURS = 48;
const NEVER_SEEN_WINDOW_HOURS = 24;

export interface Heartbeat {
  source: string;
  last_at: string;
  last_release: string | null;
  events: number;
}

export interface VersionUsers {
  day: string;
  version: string;
  users: number;
  /** When Mixpanel was last read for this row (the watch refreshes every 3 h). */
  fetched_at?: string;
}

/** Users per version are refreshed every 3 h; two missed refreshes and they are stale. */
export const VERSION_USERS_STALE_HOURS = 6;

/** What the watch knows about its Mixpanel refresh (err_version_users.fetched_at, err_watch_state). */
export interface UsersRefresh {
  /** Newest fetched_at over all rows; null when Mixpanel was never read. */
  lastAt: string | null;
  /** The error of the last failed refresh, when the newest attempt failed. */
  error: string | null;
}

/** Users per version that are too old to divide by. */
export interface UsersStale {
  lastAt: string;
  hours: number;
  error: string | null;
}

/**
 * Stale = Mixpanel was read at some point, but not in the last
 * VERSION_USERS_STALE_HOURS. Never read at all is not "stale": that is the
 * "not counted yet" state the watch already words.
 */
export function usersStaleOf(refresh: UsersRefresh | null | undefined, now: Date): UsersStale | null {
  if (!refresh?.lastAt) return null;
  const hours = (now.getTime() - Date.parse(refresh.lastAt)) / 3_600_000;
  if (!(hours > VERSION_USERS_STALE_HOURS)) return null;
  return { lastAt: refresh.lastAt, hours, error: refresh.error };
}

/**
 * Were the Mixpanel counts read recently? Crash users keep counting in real
 * time, so when the refresh has stopped the denominator freezes low and a
 * healthy version would look like it is crashing. No alert is raised then.
 */
export function versionUsersFresh(rows: VersionUsers[], now: Date): boolean {
  const newest = rows.reduce<string | null>((m, r) => (r.fetched_at && (!m || r.fetched_at > m) ? r.fetched_at : m), null);
  return !!newest && now.getTime() - Date.parse(newest) <= VERSION_USERS_STALE_HOURS * 3_600_000;
}

export interface ErrorHealth {
  selfTest: { lastAt: string | null; ok: boolean };
  store: { lastAt: string | null; reportsYesterday: number };
  /** People a day on reporting versions (bigger of Mixpanel's two newest days; null = not fetched yet). */
  users: { day: string | null; count: number | null };
  /** Reports expected during the current silence; null while reports are arriving, or while user counts are stale. */
  silence: { hours: number; expected: number; level: "critical" | "warning" | null } | null;
  /** Set when Mixpanel users per version stopped refreshing: crash-free and silence checks are paused. */
  usersStale?: UsersStale | null;
}

/** "1.6.0" >= "1.5.10" and so on. Non-numeric parts count as 0. */
export function versionAtLeast(v: string, min: string): boolean {
  const a = v.split(".").map((x) => parseInt(x, 10) || 0);
  const b = min.split(".").map((x) => parseInt(x, 10) || 0);
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    if ((a[k] ?? 0) !== (b[k] ?? 0)) return (a[k] ?? 0) > (b[k] ?? 0);
  }
  return true;
}

export function computeHealth(inp: { heartbeats: Heartbeat[]; versionUsers: VersionUsers[]; daily: DailyLike[]; usersRefresh?: UsersRefresh | null }, now: Date): ErrorHealth {
  const hb = (s: EventSource) => inp.heartbeats.find((h) => h.source === s) ?? null;
  const canary = hb("canary");
  const store = hb("store");
  const yesterday = dayKey(now.getTime() - DAY);
  const reportsYesterday = inp.daily
    .filter((r) => r.day === yesterday && (r.source ?? "store") === "store")
    .reduce((s, r) => s + r.events, 0);

  // Today is partial, so take the bigger of the two newest days.
  const perDay = new Map<string, number>();
  for (const r of inp.versionUsers) {
    if (!perDay.has(r.day)) perDay.set(r.day, 0);
    if (versionAtLeast(r.version, MIN_REPORTING_VERSION)) perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.users);
  }
  const newest = [...perDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 2);
  const best = newest.reduce<[string, number] | null>((m, e) => (!m || e[1] > m[1] ? e : m), null);
  const newestDay = best?.[0] ?? null;
  const count = best ? best[1] : null;

  const sinceStore = store ? (now.getTime() - Date.parse(store.last_at)) / 3_600_000 : Infinity;
  // A frozen user count can't say how many reports to expect, so silence is not judged on it.
  const usersStale = usersStaleOf(inp.usersRefresh, now);
  let silence: ErrorHealth["silence"] = null;
  if (count != null && sinceStore >= 1 && !usersStale) {
    const hours = Math.min(sinceStore, store ? SILENCE_WINDOW_HOURS : NEVER_SEEN_WINDOW_HOURS);
    const expected = (count * EXPECTED_REPORTS_PER_USER_DAY * hours) / 24;
    silence = { hours, expected, level: expected >= 15 ? "critical" : expected >= 5 ? "warning" : null };
  }

  return {
    selfTest: {
      lastAt: canary?.last_at ?? null,
      ok: !!canary && now.getTime() - Date.parse(canary.last_at) <= SELF_TEST_STALE_MINUTES * 60_000,
    },
    store: { lastAt: store?.last_at ?? null, reportsYesterday },
    users: { day: newestDay, count },
    silence,
    usersStale,
  };
}

// ---------------------------------------------------------------------------
// Crash-free users per app version (migration 0126). Sentry's release health
// needs sessions, which the app keeps off, so: people who crashed on a version
// that day (err_crash_daily) over people who used it (err_version_users).

/** People who crashed, per Eastern day per app version. */
export interface CrashDaily {
  day: string;
  version: string;
  users: number;
}

/** Days shown (Eastern, ending today). Multi-day rates are per user-day. */
export const CRASH_FREE_DAYS = 7;
/** Days an alert judges: yesterday and today so far. */
const CRASH_JUDGED_DAYS = 2;
/** Fewer user-days than this and a rate is shown but never alerted on. */
export const CRASH_MIN_USER_DAYS = 200;
/** A healthy version keeps 99% of its daily users crash-free (Play's bad-behaviour line is 1.09%). */
export const CRASH_FREE_WARN = 0.99;
export const CRASH_FREE_CRITICAL = 0.97;

export interface VersionHealth {
  version: string;
  /** False for versions that still report to sentry.io: nothing to judge here. */
  reporting: boolean;
  /** Oldest first, CRASH_FREE_DAYS Eastern days ending today (today is partial). */
  days: { day: string; users: number; crashed: number }[];
  /** User-days and crashed user-days over those days. */
  users: number;
  crashed: number;
  /** 0..1, null with no users. */
  crashFree: number | null;
  /** People on the newest full-looking day (the bigger of the last two). */
  latestUsers: number;
  /** Share of everyone on that day; null when nobody was counted. */
  share: number | null;
  /** Enough user-days to trust the rate. */
  enough: boolean;
}

const versionParts = (v: string) => v.split(".").map((x) => parseInt(x, 10) || 0);

/** Sort helper: newest version first. */
export function compareVersionsDesc(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let k = 0; k < Math.max(x.length, y.length); k++) {
    if ((x[k] ?? 0) !== (y[k] ?? 0)) return (y[k] ?? 0) - (x[k] ?? 0);
  }
  return 0;
}

const freeRate = (crashed: number, users: number) => (users > 0 ? Math.max(0, 1 - crashed / users) : null);

/** One row per version that had users in the window, newest version first. */
export function crashFreeByVersion(versionUsers: VersionUsers[], crashDaily: CrashDaily[], now: Date): VersionHealth[] {
  const days = easternWindow(CRASH_FREE_DAYS, now);
  const index = new Map(days.map((d, k) => [d, k]));
  const byVersion = new Map<string, { users: number[]; crashed: number[] }>();
  const slot = (v: string) => {
    let s = byVersion.get(v);
    if (!s) byVersion.set(v, (s = { users: new Array<number>(days.length).fill(0), crashed: new Array<number>(days.length).fill(0) }));
    return s;
  };
  for (const r of versionUsers) {
    const k = index.get(r.day);
    if (k != null) slot(r.version).users[k] += r.users;
  }
  for (const r of crashDaily) {
    const k = index.get(r.day);
    if (k != null) slot(r.version).crashed[k] += r.users;
  }
  const lastTwo = (a: number[]) => Math.max(a.at(-1) ?? 0, a.at(-2) ?? 0);
  const everyone = lastTwo(days.map((_, k) => [...byVersion.values()].reduce((s, v) => s + v.users[k], 0)));
  const out: VersionHealth[] = [];
  for (const [version, s] of byVersion) {
    const users = s.users.reduce((a, b) => a + b, 0);
    const crashed = s.crashed.reduce((a, b) => a + b, 0);
    if (users === 0 && crashed === 0) continue;
    const latestUsers = lastTwo(s.users);
    out.push({
      version,
      reporting: versionAtLeast(version, MIN_REPORTING_VERSION),
      days: days.map((day, k) => ({ day, users: s.users[k], crashed: s.crashed[k] })),
      users,
      crashed,
      crashFree: freeRate(crashed, users),
      latestUsers,
      share: everyone > 0 ? latestUsers / everyone : null,
      enough: users >= CRASH_MIN_USER_DAYS,
    });
  }
  return out.sort((a, b) => compareVersionsDesc(a.version, b.version));
}

/** Mixpanel users per Eastern day, app version and phone platform (err_version_platform_users, migration 0135). */
export interface PlatformUsers {
  day: string;
  version: string;
  platform: string;
  users: number;
  fetched_at?: string;
}

/** People who crashed per Eastern day, app version and phone OS (view err_crash_daily_os, migration 0135). */
export interface CrashDailyOs {
  day: string;
  version: string;
  os: string;
  users: number;
}

export type CrashPlatform = "ios" | "android";
export const CRASH_PLATFORMS: CrashPlatform[] = ["ios", "android"];
export const CRASH_PLATFORM_LABEL: Record<CrashPlatform, string> = { ios: "iOS", android: "Android" };
/** Crash-free rows per platform; a platform is missing until it has user counts. */
export type PlatformCrashFree = Partial<Record<CrashPlatform, VersionHealth[]>>;

/**
 * crashFreeByVersion once per phone platform. Before 0135 the tracker did not
 * record which OS a crash came from, so those crashes are in no platform's
 * count (they stay in the all-platforms rows).
 */
export function crashFreeByPlatform(platformUsers: PlatformUsers[], crashDaily: CrashDailyOs[], now: Date): PlatformCrashFree {
  const out: PlatformCrashFree = {};
  for (const p of CRASH_PLATFORMS) {
    const users = platformUsers.filter((r) => r.platform === p);
    if (!users.length) continue;
    out[p] = crashFreeByVersion(
      users,
      crashDaily.filter((r) => r.os === p),
      now,
    );
  }
  return out;
}

/** "99.4%", rounded down so 99.96% never reads as 100%. */
export function pct(v: number): string {
  const p = Math.floor(v * 1000 + 1e-6) / 10;
  return `${p === 100 || p === 0 ? p.toFixed(0) : p.toFixed(1)}%`;
}

/**
 * Crash-free alerts, judged on yesterday plus today so far:
 *  - a reporting version with 200+ user-days and 5+ people crashed is under
 *    99% crash-free (critical under 97% with 10+ crashed);
 *  - or the newest such version crashes at least twice as often as the
 *    version before it (and at least half a point worse).
 * Versions below MIN_REPORTING_VERSION report to sentry.io, so they are never
 * a baseline: they would read 100% here.
 *
 * With `platform`, the rows are one phone platform's (crashFreeByPlatform) and
 * the alerts say so. The same floors apply, so a platform with few users (Android
 * has about 65 a day) is shown but never alerted on.
 */
export function crashFreeUrgents(health: VersionHealth[], platform?: CrashPlatform): UrgentAlert[] {
  const link = { tab: "errors", label: "Errors" };
  const idFor = (version: string) => (platform ? `errors:crash-free:${platform}:${version}` : `errors:crash-free:${version}`);
  const name = (version: string) => (platform ? `${CRASH_PLATFORM_LABEL[platform]} ${version}` : version);
  const judged = health
    .filter((v) => v.reporting)
    .map((v) => {
      const d = v.days.slice(-CRASH_JUDGED_DAYS);
      const users = d.reduce((s, x) => s + x.users, 0);
      const crashed = d.reduce((s, x) => s + x.crashed, 0);
      return { version: v.version, users, crashed, free: freeRate(crashed, users) ?? 1 };
    })
    .filter((v) => v.users >= CRASH_MIN_USER_DAYS);
  const out: UrgentAlert[] = [];
  const said = new Set<string>();
  for (const v of judged) {
    if (v.crashed < 5 || v.free >= CRASH_FREE_WARN) continue;
    const critical = v.free < CRASH_FREE_CRITICAL && v.crashed >= 10;
    said.add(v.version);
    out.push({
      id: idFor(v.version),
      fingerprint: critical ? "critical" : "warning",
      level: critical ? "critical" : "warning",
      title: `${platform ? name(v.version) : `Version ${v.version}`} is crashing: ${pct(v.free)} crash-free`,
      detail: `${plural(v.crashed, "person", "people")} of ${v.users.toLocaleString("en-US")} on ${name(v.version)} crashed since yesterday. A healthy version stays above ${pct(CRASH_FREE_WARN)}.`,
      link,
    });
  }
  const [newest, previous] = judged;
  if (newest && previous && !said.has(newest.version) && newest.crashed >= 5) {
    const worse = 1 - newest.free;
    const base = 1 - previous.free;
    if (worse >= 2 * base && worse - base >= 0.005) {
      out.push({
        id: idFor(newest.version),
        fingerprint: `worse-than:${previous.version}`,
        level: "warning",
        title: `${platform ? name(newest.version) : `Version ${newest.version}`} crashes more than ${previous.version}`,
        detail: `${pct(newest.free)} crash-free against ${pct(previous.free)} on ${previous.version}, since yesterday (${plural(newest.crashed, "person", "people")} of ${newest.users.toLocaleString("en-US")} crashed).`,
        link,
      });
    }
  }
  return out.slice(0, 2);
}

/**
 * Crash-free alerts for every platform and for all platforms together. A
 * platform's alert replaces the all-platforms one for the same version (it
 * says the same thing with more detail), so one problem is one alert.
 */
export function crashFreeAlerts(all: VersionHealth[], platforms: PlatformCrashFree = {}): UrgentAlert[] {
  const split = CRASH_PLATFORMS.flatMap((p) => (platforms[p] ? crashFreeUrgents(platforms[p] ?? [], p) : []));
  const covered = new Set(split.map((a) => a.id.split(":").pop()));
  return [...split, ...crashFreeUrgents(all).filter((a) => !covered.has(a.id.split(":").pop()))];
}

/**
 * Alerts for the Overview "Needs attention" panel and the alert emails. Store
 * phones only, except the test-build line (Overview only, never emailed):
 *  - the self-test failing (the DAD isn't accepting reports);
 *  - a new issue on store phones in the last 24 h, hitting 3+ users or 10+
 *    events (critical at 25 users, or a crash with 3+ users);
 *  - a resolved issue that came back on store phones;
 *  - an issue spiking on store phones today;
 *  - silence: store phones should have sent 5+ reports by now and sent none
 *    (critical at 15);
 *  - a new issue seen on a test build on a real phone (ahead of release);
 *  - a version crashing more than it should, per platform when the platform
 *    split is there (crashFreeAlerts);
 *  - a new version whose users log once and stop (release canary, ./canary.ts),
 *    or the canary unable to read Mixpanel;
 *  - several people reporting a bug in a day (support/bug-alarm.ts);
 *  - Mixpanel users per version gone stale (the two checks above that divide
 *    by them are paused, and this says so);
 *  - an issue graded Urgent (./urgency.ts), in place of its other lines.
 * Only some of these are emailed: see emailable().
 */
export function errorUrgents(
  views: IssueView[],
  health: ErrorHealth,
  now: Date,
  opts: {
    mailer?: boolean;
    crashFree?: VersionHealth[];
    /** Crash-free rows per platform (migration 0135); judged only together with crashFree. */
    crashFreePlatforms?: PlatformCrashFree;
    /** Built elsewhere and placed with the other release alerts: canary and bug-thread alarm. */
    extra?: UrgentAlert[];
  } = {},
): UrgentAlert[] {
  const out: UrgentAlert[] = [];
  // The Overview opens tabs by id only; the Errors tab lists new, regressed
  // and spiking issues first, so the one named here is at the top.
  const link = { tab: "errors", label: "Errors" };
  const live = views.filter((v) => v.issue.status !== "ignored");
  // Issues read before migration 0125 have no store columns: count them whole.
  const legacy = (v: IssueView) => v.issue.store_events === undefined;
  const storeUsers = (v: IssueView) => (legacy(v) ? v.issue.user_count : v.issue.store_users ?? 0);
  const storeEvents = (v: IssueView) => (legacy(v) ? v.issue.event_count : v.issue.store_events ?? 0);
  const storeFirst = (v: IssueView) => (legacy(v) ? v.issue.first_seen : v.issue.store_first_seen ?? null);
  const within = (iso: string | null | undefined, ms: number) => !!iso && now.getTime() - Date.parse(iso) <= ms;
  /** App issues ahead of server issues, order otherwise kept. */
  const appFirst = (list: IssueView[]) => [...list.filter((v) => !isServerIssue(v.issue)), ...list.filter((v) => isServerIssue(v.issue))];

  if (!health.selfTest.lastAt) {
    out.push({
      id: "errors:watch-not-running",
      fingerprint: "never",
      level: "warning",
      title: "The error watch hasn't run yet",
      detail: "It should run every 15 minutes (pg_cron 'err-watch'). Until it does, nothing checks the tracker or emails error alerts.",
      link,
    });
  } else if (!health.selfTest.ok) {
    out.push({
      id: "errors:self-test",
      fingerprint: health.selfTest.lastAt,
      level: "critical",
      title: "The error tracker isn't accepting reports",
      detail: `Its self-test last got through ${relAgo(now, health.selfTest.lastAt)}. App crashes and errors are being lost until it's fixed.`,
      link,
    });
  }

  // Issues graded Urgent: the only issue alerts that are emailed. One alert per
  // issue, in place of its new / came back / spiking lines.
  const isUrgent = (v: IssueView) => v.urgency?.grade === "urgent";
  for (const v of appFirst(live.filter(isUrgent)).slice(0, 5)) {
    const kind = isServerIssue(v.issue) ? "server error" : v.crash ? "crash" : "error";
    const reason = v.urgency?.reason ?? "";
    out.push({
      id: `errors:urgent:${v.issue.id}`,
      // Emailed once; again only after it was resolved and came back.
      fingerprint: `urgent|${v.issue.regressed_at ?? ""}`,
      level: "critical",
      title: `Urgent ${kind}: ${v.issue.title.slice(0, 90)}`,
      detail: `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.${isServerIssue(v.issue) && v.issue.culprit ? ` Route: ${v.issue.culprit}.` : ""}`,
      link,
    });
  }

  // A server issue has no users and each one is a failing route or cron, so one event is enough.
  const fresh = live.filter(
    (v) =>
      !isUrgent(v) &&
      within(storeFirst(v), DAY) &&
      v.issue.status === "unresolved" &&
      (storeUsers(v) >= 3 || storeEvents(v) >= 10 || (isServerIssue(v.issue) && storeEvents(v) >= 1)),
  );
  // App and server issues are capped separately, worst app issue first: three
  // failing crons must not use up the slots a new app crash needs.
  const isCritical = (v: IssueView) => storeUsers(v) >= 25 || (v.crash && storeUsers(v) >= 3);
  const freshApp = fresh.filter((v) => !isServerIssue(v.issue)).sort((a, b) => Number(isCritical(b)) - Number(isCritical(a)) || storeUsers(b) - storeUsers(a));
  const freshServer = fresh.filter((v) => isServerIssue(v.issue));
  for (const v of [...freshApp.slice(0, 3), ...freshServer.slice(0, 3)]) {
    if (isServerIssue(v.issue)) {
      out.push({
        id: `errors:new:${v.issue.id}`,
        fingerprint: "warning",
        level: "warning",
        title: `New server error: ${v.issue.title.slice(0, 90)}`,
        detail: `${plural(storeEvents(v), "time")} on the dashboard's server since it first appeared${v.issue.culprit ? ` (${v.issue.culprit})` : ""}.`,
        link,
      });
      continue;
    }
    const critical = isCritical(v);
    out.push({
      id: `errors:new:${v.issue.id}`,
      fingerprint: critical ? "critical" : "warning",
      level: critical ? "critical" : "warning",
      title: `New ${v.crash ? "crash" : "error"}: ${v.issue.title.slice(0, 90)}`,
      detail: `${plural(storeUsers(v), "user")}, ${plural(storeEvents(v), "event")} on store phones since it first appeared.`,
      link,
    });
  }

  const cameBack = live.filter(
    (v) =>
      !isUrgent(v) &&
      within(v.issue.regressed_at, DAY) &&
      v.issue.status === "unresolved" &&
      (legacy(v) || Date.parse(v.issue.store_last_seen ?? "1970-01-01") >= Date.parse(v.issue.regressed_at ?? "")),
  );
  for (const v of appFirst(cameBack).slice(0, 3)) {
    out.push({
      id: `errors:regressed:${v.issue.id}`,
      fingerprint: v.issue.regressed_at ?? "",
      level: "warning",
      title: `${v.issue.status_changed_by === "snooze ended" ? "Back after a snooze" : "Came back after it was resolved"}: ${v.issue.title.slice(0, 80)}`,
      detail: `${plural(v.storeSeries.at(-1) ?? 0, "event")} ${isServerIssue(v.issue) ? "on the dashboard's server" : "on store phones"} today.`,
      link,
    });
  }

  for (const v of appFirst(live.filter((v) => v.storeSpiking && !isUrgent(v))).slice(0, 3)) {
    out.push({
      id: `errors:spike:${v.issue.id}`,
      fingerprint: dayKey(now.getTime()),
      level: "warning",
      title: `Error spiking: ${v.issue.title.slice(0, 90)}`,
      detail: `${plural(v.storeSeries.at(-1) ?? 0, "event")} today, against ${Math.round(v.storeSeries.slice(-8, -1).reduce((s, n) => s + n, 0) / 7)} a day the week before.`,
      link,
    });
  }

  if (opts.crashFree) out.push(...crashFreeAlerts(opts.crashFree, opts.crashFreePlatforms));
  if (opts.extra) out.push(...opts.extra);

  const silenceLevel = health.silence?.level;
  if (health.silence && silenceLevel) {
    const s = health.silence;
    out.push({
      id: "errors:silent",
      fingerprint: `${health.store.lastAt ?? "never"}|${silenceLevel}`,
      level: silenceLevel,
      title: "No error reports from store phones",
      detail:
        `${health.store.lastAt ? `Last one ${relAgo(now, health.store.lastAt)}` : "None yet"}, while ${plural(health.users.count ?? 0, "person", "people")} used ${MIN_REPORTING_VERSION} or later. ` +
        `About ${Math.round(s.expected)} were expected in that time, so the app has probably stopped sending.`,
      link,
    });
  }

  if (health.usersStale) {
    const u = health.usersStale;
    out.push({
      id: "errors:users-stale",
      // The time of the last good read: one alert (and one email) per outage.
      fingerprint: u.lastAt,
      level: "warning",
      title: "User counts per app version are stale",
      detail:
        `Mixpanel was last read ${relAgo(now, u.lastAt)} (it should refresh every 3 hours). ` +
        (u.error ? `Last error: ${u.error.slice(0, 220)}. ` : "") +
        "Crash-free alerts and the no-reports check are paused until it works again.",
      link,
    });
  }

  if (opts.mailer === false) {
    out.push({
      id: "errors:no-mailer",
      fingerprint: "unset",
      level: "warning",
      title: "Error alerts can't be emailed",
      detail: "DREAMME_SMTP_PASS isn't set on the dashboard, so these alerts only show here.",
      link,
    });
  }

  const preview = live.filter((v) => v.testOnly && v.onTestPhone && within(v.issue.first_seen, DAY) && v.issue.status === "unresolved");
  for (const v of preview.slice(0, 3)) {
    out.push({
      id: `errors:prerelease:${v.issue.id}`,
      fingerprint: v.issue.first_seen,
      level: "warning",
      title: `New in a test build: ${v.issue.title.slice(0, 90)}`,
      detail: `Seen on a test phone before release (${plural(v.issue.event_count, "event")}). Not on store phones yet.`,
      link,
    });
  }
  return out;
}

/**
 * Which alerts email Dan: only what is actually urgent (his rule, Dec 2 2026).
 *  - an issue graded Urgent;
 *  - the tracker not accepting reports (self-test failing);
 *  - store phones gone silent, at the critical level;
 *  - a version under the crash-free line (99%), on all phones or one platform;
 *  - a new version far below the one before it on the release canary;
 *  - several people reporting a bug within a day.
 * Everything else (new issues, came back, spiking, server errors that are not
 * urgent, stale user counts, test-build issues) stays on the Overview, the
 * Errors tab and the Monday digest.
 */
export function emailable(a: Pick<UrgentAlert, "id" | "level" | "fingerprint">): boolean {
  if (a.id.startsWith("errors:urgent:")) return true;
  if (a.id === "errors:self-test") return true;
  if (a.id === "errors:silent") return a.level === "critical";
  if (a.id.startsWith("errors:crash-free:")) return !a.fingerprint.startsWith("worse-than:");
  if (a.id.startsWith("errors:canary:")) return true;
  if (a.id === "errors:bug-threads") return true;
  return false;
}

/** Alerts that only show on the Overview and are never emailed. */
export const overviewOnly = (a: Pick<UrgentAlert, "id" | "level" | "fingerprint">) => !emailable(a);

function relAgo(now: Date, iso: string): string {
  const h = (now.getTime() - Date.parse(iso)) / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min ago`;
  if (h < 48) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)} days ago`;
}
