/**
 * How urgent is each issue? One grade per issue, with a one-line reason, so
 * the Errors tab can be read top down and only "Urgent" ever emails Dan.
 * Pure: tested in tests/error-urgency.test.ts. Thresholds are the constants
 * below; docs/error-tracker.md ("Urgency grades") explains them in words.
 *
 *   urgent  fix now      a crash (or a very widespread error) hitting a real
 *                        share of users, or a server route that keeps failing
 *   soon    this week    3+ people this week, spiking, or back after a fix
 *   later   roadmap      1 or 2 people (Dan: "we can't fix all these errors
 *                        for just one or two people")
 *   none    nothing      test builds only, resolved, ignored or snoozed
 *
 * Counts are production only: store phones, and the DAD's own server.
 */
import { isServerIssue, pct, type IssueView, type Urgency, type UrgencyGrade, type VersionHealth } from "./view";

/** People on store phones who hit an issue lately (view err_issue_reach, migration 0133). */
export interface IssueReach {
  issue_id: number;
  users_24h: number;
  users_7d: number;
}

export const URGENT = {
  /** A crash that hit this many people in 24 hours. */
  crashUsers24h: 10,
  /** Or this share of the version's daily users (with at least crashShareMinUsers people). */
  crashShare: 0.01,
  crashShareMinUsers: 3,
  /** A share only means something when the version has this many people a day. */
  shareMinVersionUsers: 100,
  /** An error that is not a crash needs to be much wider to be urgent. */
  errorUsers24h: 50,
  errorShare: 0.05,
  errorShareMinUsers: 10,
  /** Server: a route users or money depend on, failing this often since yesterday and still failing. */
  serverCriticalFailures: 3,
  /** Server: any route failing this often since yesterday, still failing, for at least serverForHours. */
  serverFailures: 12,
  serverForHours: 6,
  /** "Still failing" = the last failure was within this many hours. */
  serverStillFailingHours: 2,
} as const;

export const SOON = {
  /** This many people in 7 days. */
  users7d: 3,
  /** Server: this many failures in 7 days. */
  serverFailures7d: 3,
} as const;

/**
 * Server routes users or money depend on: trial emails and pings, the ad
 * signal senders (Meta / TikTok conversions), install attribution, the
 * support inbox, RevenueCat sync, and the public link and install pages.
 * A failure anywhere else is the dashboard's own bookkeeping.
 */
export const CRITICAL_SERVER_ROUTES = /^\/api\/cron\/(trial-emails|trial-pings|capi-|attr-|support-poll|sync-revenuecat|drain-tiktok-events)|^\/api\/(attr|support)\/|^\/(l|i)(\/|$)/;

const HOUR = 3_600_000;
const n = (v: number) => v.toLocaleString("en-US");
const people = (v: number) => `${n(v)} ${v === 1 ? "person" : "people"}`;
const times = (v: number) => (v === 1 ? "once" : v === 2 ? "twice" : `${n(v)} times`);
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

/** "com.dreamme.app@1.6.0+1.0.94" -> "1.6.0" (same reading as appVersionOf, without node:crypto's module). */
export function releaseVersion(release: string | null | undefined): string | null {
  if (!release) return null;
  const v = (release.includes("@") ? release.slice(release.lastIndexOf("@") + 1) : release).split("+")[0].trim();
  return /^\d+(\.\d+){0,3}$/.test(v) ? v : null;
}

export interface UrgencyContext {
  now: Date;
  /** Recent people per issue. null = not available (before migration 0133): fall back to all-time counts. */
  reach: IssueReach[] | null;
  /** People a day per app version, for "share of the version's users". Left out when the counts are stale. */
  versionUsers?: Map<string, number>;
}

function gradeServer(v: IssueView, now: Date): UrgencyGrade {
  const i = v.issue;
  const sinceYesterday = sum(v.storeSeries.slice(-2));
  const week = sum(v.storeSeries.slice(-7));
  const hoursSinceLast = i.store_last_seen ? (now.getTime() - Date.parse(i.store_last_seen)) / HOUR : Infinity;
  const since = i.regressed_at ?? i.store_first_seen ?? i.first_seen;
  const forHours = (now.getTime() - Date.parse(since)) / HOUR;
  const stillFailing = hoursSinceLast <= URGENT.serverStillFailingHours;
  const critical = CRITICAL_SERVER_ROUTES.test(i.culprit ?? "");

  if (critical && stillFailing && sinceYesterday >= URGENT.serverCriticalFailures) {
    return { grade: "urgent", reason: `failed ${times(sinceYesterday)} since yesterday and still failing; users or money depend on this route` };
  }
  if (stillFailing && sinceYesterday >= URGENT.serverFailures && forHours >= URGENT.serverForHours) {
    return { grade: "urgent", reason: `failing for ${Math.round(forHours)} hours: ${times(sinceYesterday)} since yesterday, and still failing` };
  }
  if (v.regressed) return { grade: "soon", reason: `came back after it was resolved (failed ${times(Math.max(1, week))} this week)` };
  if (v.storeSpiking) return { grade: "soon", reason: `spiking: failed ${times(v.storeSeries.at(-1) ?? 0)} today` };
  if (week >= SOON.serverFailures7d) return { grade: "soon", reason: `failed ${times(week)} this week${stillFailing ? "" : ", not right now"}` };
  if (week === 0) return { grade: "later", reason: "no failure in the last 7 days" };
  return { grade: "later", reason: `failed ${times(week)} this week` };
}

export function gradeIssue(v: IssueView, ctx: UrgencyContext): UrgencyGrade {
  const i = v.issue;
  if (i.status === "resolved") return { grade: "none", reason: i.resolved_in_version ? `resolved for versions after ${i.resolved_in_version}` : "resolved" };
  if (i.status === "ignored") return { grade: "none", reason: i.snooze_until || i.snooze_until_users != null ? "snoozed" : "ignored" };
  if (v.testOnly) return { grade: "none", reason: "test builds only, never on a store phone" };
  if (isServerIssue(i)) return gradeServer(v, ctx.now);

  const within = (iso: string | null | undefined, ms: number) => !!iso && ctx.now.getTime() - Date.parse(iso) <= ms;
  const row = ctx.reach?.find((r) => r.issue_id === i.id);
  const exact = ctx.reach != null;
  // Without the reach view, the best we know is everyone who ever hit it, if it is still happening.
  const all = i.store_users ?? i.user_count;
  const u24 = exact ? (row?.users_24h ?? 0) : within(i.store_last_seen, 24 * HOUR) ? all : 0;
  const u7 = exact ? (row?.users_7d ?? 0) : within(i.store_last_seen, 7 * 24 * HOUR) ? all : 0;

  const version = releaseVersion(i.last_release);
  const versionUsers = version ? ctx.versionUsers?.get(version) : undefined;
  const share = versionUsers && versionUsers >= URGENT.shareMinVersionUsers ? u24 / versionUsers : null;
  const shareText = share != null && share >= 0.001 ? `, ${pct(Math.min(1, share))} of ${version} users` : "";
  const in24 = exact ? "in 24h" : "so far";
  const what = v.crash ? "crashed" : "hit it";

  if (v.crash) {
    if (u24 >= URGENT.crashUsers24h || (share != null && share >= URGENT.crashShare && u24 >= URGENT.crashShareMinUsers)) {
      return { grade: "urgent", reason: `${people(u24)} crashed ${in24}${shareText}` };
    }
  } else if (u24 >= URGENT.errorUsers24h || (share != null && share >= URGENT.errorShare && u24 >= URGENT.errorShareMinUsers)) {
    return { grade: "urgent", reason: `${people(u24)} hit it ${in24}${shareText}` };
  }

  if (v.regressed && u7 >= 1) return { grade: "soon", reason: `came back after it was resolved (${people(u7)} this week)` };
  if (v.storeSpiking) return { grade: "soon", reason: `spiking: ${n(v.storeSeries.at(-1) ?? 0)} reports today (${people(u7)} this week)` };
  if (u7 >= SOON.users7d) return { grade: "soon", reason: `${people(u7)} ${what} this week${u24 > 0 ? `, ${n(u24)} of them in 24h` : ""}` };
  if (u7 === 0) return { grade: "later", reason: "no one in the last 7 days" };
  return { grade: "later", reason: `${people(u7)} this week` };
}

/** People a day per version, from the crash-free rows. */
export function versionUsersMap(crashFree: VersionHealth[]): Map<string, number> {
  return new Map(crashFree.map((v) => [v.version, v.latestUsers]));
}

/** Every view with its grade attached. */
export function gradeIssues<T extends IssueView>(views: T[], ctx: UrgencyContext): (T & { urgency: UrgencyGrade })[] {
  return views.map((v) => ({ ...v, urgency: gradeIssue(v, ctx) }));
}

export const URGENCY_ORDER: Urgency[] = ["urgent", "soon", "later", "none"];
export const URGENCY_LABEL: Record<Urgency, string> = { urgent: "Urgent", soon: "Soon", later: "Later", none: "None" };
/** What each grade asks of Dan. */
export const URGENCY_MEANING: Record<Urgency, string> = { urgent: "fix now", soon: "this week", later: "roadmap", none: "nothing to do" };
export const urgencyRank = (g: Urgency | undefined) => (g ? URGENCY_ORDER.indexOf(g) : URGENCY_ORDER.length);
