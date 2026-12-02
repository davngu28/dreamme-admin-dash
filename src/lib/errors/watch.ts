/**
 * Server-only: is error reporting working, and tell Dan when it isn't.
 *
 * - loadErrorWatch: issues, heartbeats and Mixpanel users per version, turned
 *   into the Overview's alerts and its two Pipeline health rows.
 * - runErrorWatch (pg_cron 'err-watch', every 15 min, /api/cron/error-watch):
 *   sends the self-test through the app's own ingest URL, refreshes users per
 *   version from Mixpanel (at most every 3 hours) and the release canary
 *   (hourly, ./canary-store.ts), and emails the alerts that
 *   are urgent (emailable in ./view.ts) and haven't been emailed before
 *   (err_alerts_sent).
 *
 * Rules are pure, in ./view.ts (computeHealth, errorUrgents). Migration 0125.
 */
import { randomUUID } from "node:crypto";
import { MissingTableError, sbGet, sbUpsert } from "@/lib/revenue-plan/db";
import { mixpanelConfigured, segmentationOn } from "@/lib/vendors/mixpanel";
import { easternDateOffset } from "@/lib/socialViews";
import { mailerConfigured, sendOperationalAlert } from "@/lib/support/mailer";
import { BUG_ALARM_HOURS, BUG_ALARM_MIN, bugAlarmEntries, bugThreadAlarm, type BugAlarmThread } from "@/lib/support/bug-alarm";
import { fetchFeedbackById } from "@/lib/support/consumer-db";
import { parseFeedbackContext } from "@/lib/support/feedback-context";
import type { OpsCheck } from "@/lib/overview";
import type { UrgentAlert } from "@/lib/overview-alerts";
import { errorsConfig } from "./ingest";
import { canaryStaleOf, canaryStaleUrgent, canaryUrgents, judgeCanary, type CanaryStale, type CanaryVersion } from "./canary";
import { listCanary, loadCanaryRefresh, refreshCanary } from "./canary-store";
import { listCrashFree, listCrashFreePlatforms, listIssueReach, listIssues, listVersionUsers, loadUsersRefresh, saveUsersRefresh } from "./store";
import { gradeIssues, versionUsersMap } from "./urgency";
import {
  buildIssueViews,
  computeHealth,
  errorUrgents,
  MIN_REPORTING_VERSION,
  overviewOnly,
  SELF_TEST_STALE_MINUTES,
  type ErrorHealth,
  type Heartbeat,
  type IssueView,
  type PlatformCrashFree,
  type VersionHealth,
  type VersionUsers,
} from "./view";

export interface ErrorWatch {
  views: IssueView[];
  health: ErrorHealth;
  /** Crash-free users per version, newest first (empty before migration 0126). */
  crashFree: VersionHealth[];
  /** The same per phone platform (empty before migration 0135). */
  crashFreePlatforms: PlatformCrashFree;
  /** Release canary rows, and why they are stale when they are. */
  canary: { versions: CanaryVersion[]; stale: CanaryStale | null };
  alerts: UrgentAlert[];
}

/** A side input that must not take the whole watch down: log, and carry on without it. */
async function soft<T>(what: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[errors] ${what} failed`, e instanceof Error ? e.message : e);
    return fallback;
  }
}

/** Release canary rows and verdicts (./canary.ts). Shared by the watch and the Errors tab. */
export async function loadCanary(now = new Date()): Promise<ErrorWatch["canary"]> {
  const [rows, refresh] = await Promise.all([listCanary(now), loadCanaryRefresh()]);
  return { versions: judgeCanary(rows, now), stale: canaryStaleOf(refresh, now) };
}

/**
 * Threads flagged as bug reports in the last day, for the bug-thread alarm.
 * Only when there are enough to raise it does it read the in-app form rows
 * (platform and app version), so the usual run costs one query.
 */
export async function loadBugAlarm(now = new Date()): Promise<UrgentAlert | null> {
  const since = new Date(now.getTime() - BUG_ALARM_HOURS * 3_600_000).toISOString();
  const threads = await sbGet<(BugAlarmThread & { feedback_id: string | null })[]>(
    "internal",
    `support_threads?select=id,created_at,category,triage,counterpart_email,resolved_store,user_context,feedback_id&created_at=gte.${encodeURIComponent(since)}&triage->>bug_report=eq.true&order=created_at.desc&limit=100`,
  );
  if (bugAlarmEntries(threads, now).length < BUG_ALARM_MIN) return null;
  await Promise.all(
    threads
      .filter((t) => t.feedback_id)
      .slice(0, 20)
      .map(async (t) => {
        const row = await fetchFeedbackById(t.feedback_id as string).catch(() => null);
        if (!row) return;
        t.feedbackPlatform = row.platform ?? null;
        const v = parseFeedbackContext(row.context)?.v;
        t.feedbackVersion = typeof v === "string" ? v : null;
      }),
  );
  return bugThreadAlarm(threads, now);
}

export async function loadErrorWatch(now = new Date()): Promise<ErrorWatch> {
  const [{ issues, daily }, heartbeats, versionUsers, usersRefresh, reach] = await Promise.all([
    listIssues(now),
    sbGet<Heartbeat[]>("internal", "err_heartbeat?select=source,last_at,last_release,events"),
    listVersionUsers(now),
    loadUsersRefresh(),
    listIssueReach(),
  ]);
  const [crashFree, crashFreePlatforms, canary, bugAlarm] = await Promise.all([
    listCrashFree(now, versionUsers),
    soft("crash-free by platform", () => listCrashFreePlatforms(now), {} as PlatformCrashFree),
    soft("release canary", () => loadCanary(now), { versions: [], stale: null } as ErrorWatch["canary"]),
    soft("bug-thread alarm", () => loadBugAlarm(now), null),
  ]);
  const health = computeHealth({ heartbeats, versionUsers, daily, usersRefresh }, now);
  // Every issue gets its urgency grade; a stale user count can't give a share of a version's users.
  const views = gradeIssues(buildIssueViews(issues, daily, now), { now, reach, versionUsers: usersRefresh.lastAt && !health.usersStale ? versionUsersMap(crashFree) : undefined });
  // Crash-free alerts need fresh Mixpanel counts; the panel still shows what there is.
  // health.usersStale raises its own alert, so the pause is never silent.
  const judge = usersRefresh.lastAt && !health.usersStale ? crashFree : undefined;
  // The canary is judged only on fresh numbers. When it can't read Mixpanel it
  // says so, unless the users-per-version alert is already saying the same thing.
  const canaryStale = canaryStaleUrgent(canary.stale, now);
  const extra: UrgentAlert[] = [
    ...(canary.stale ? [] : canaryUrgents(canary.versions)),
    ...(canaryStale && !health.usersStale ? [canaryStale] : []),
    ...(bugAlarm ? [bugAlarm] : []),
  ];
  return {
    views,
    health,
    crashFree,
    crashFreePlatforms,
    canary,
    alerts: errorUrgents(views, health, now, { mailer: mailerConfigured(), crashFree: judge, crashFreePlatforms, extra }),
  };
}

// ---------------------------------------------------------------------------
// Overview: two rows in Pipeline health. They never raise the generic "isn't
// running" alert; errorUrgents words their alerts.

const ago = (now: Date, iso: string) => {
  const m = (now.getTime() - Date.parse(iso)) / 60_000;
  if (m < 60) return `${Math.max(1, Math.round(m))} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)} days ago`;
};

export function errorOpsRows(h: ErrorHealth, now: Date): OpsCheck[] {
  const hours = (iso: string | null) => (iso ? Math.round(((now.getTime() - Date.parse(iso)) / 3_600_000) * 10) / 10 : null);
  const users = h.users.count;
  const usersNote =
    users == null ? "users on the new version not counted yet" : `${users.toLocaleString("en-US")} ${users === 1 ? "person" : "people"} a day on ${MIN_REPORTING_VERSION}+`;
  const reports = h.store.reportsYesterday;
  // A stale count is said first: the number after it is frozen, and the silence check is paused.
  const staleNote = h.usersStale ? `user counts stale (Mixpanel last read ${ago(now, h.usersStale.lastAt)}): the no-reports check is paused · ` : "";
  const storeNote = `${staleNote}from store phones: ${reports.toLocaleString("en-US")} yesterday · ${usersNote}`;
  return [
    {
      key: "errors-self-test",
      label: "Error tracker self-test",
      lastAt: h.selfTest.lastAt,
      ageHours: hours(h.selfTest.lastAt),
      expectHours: SELF_TEST_STALE_MINUTES / 60,
      state: !h.selfTest.lastAt ? "missing" : h.selfTest.ok ? "ok" : "late",
      note: !h.selfTest.lastAt
        ? "hasn't run yet"
        : h.selfTest.ok
          ? "test report every 15 min gets through"
          : `failing since ${ago(now, h.selfTest.lastAt)}: app reports are being lost`,
      urgent: false,
    },
    {
      key: "errors-store",
      label: "App error reports",
      lastAt: h.store.lastAt,
      ageHours: hours(h.store.lastAt),
      expectHours: 24,
      state: h.silence?.level || h.usersStale ? "late" : "ok",
      note: storeNote,
      urgent: false,
    },
  ];
}

// ---------------------------------------------------------------------------
// The 15-minute job.

/**
 * POST one self-test event to the same URL and key the app uses, then check
 * err_ingest recorded it. A failure here shows up as the self-test going
 * stale (alerted after SELF_TEST_STALE_MINUTES), so one blip doesn't email.
 */
export async function sendSelfTest(origin: string): Promise<{ ok: boolean; detail: string }> {
  const cfg = errorsConfig();
  if (!cfg.publicKey) return { ok: false, detail: "ERRORS_DSN_PUBLIC_KEY not set" };
  const base = (process.env.ERRORS_SELF_TEST_ORIGIN?.trim() || origin).replace(/\/$/, "");
  const id = randomUUID().replace(/-/g, "");
  const sentAt = new Date();
  const event = {
    event_id: id,
    timestamp: sentAt.getTime() / 1000,
    platform: "javascript",
    level: "info",
    environment: "dad-canary",
    release: "dad-self-test",
    message: "DAD error tracker self-test",
  };
  const body = [JSON.stringify({ event_id: id, sent_at: sentAt.toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
  const res = await fetch(`${base}/api/${cfg.projectId}/envelope/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${cfg.publicKey}, sentry_client=dad-self-test/1` },
    body,
    cache: "no-store",
  });
  if (!res.ok) return { ok: false, detail: `ingest answered ${res.status}: ${(await res.text()).slice(0, 200)}` };
  const hb = await sbGet<Heartbeat[]>("internal", "err_heartbeat?select=source,last_at,last_release,events&source=eq.canary");
  const landed = !!hb[0] && Date.parse(hb[0].last_at) >= sentAt.getTime() - 5_000;
  return landed ? { ok: true, detail: "accepted and recorded" } : { ok: false, detail: "accepted but not recorded (err_ingest / migration 0125?)" };
}

/** Mixpanel users per app_version for yesterday and today (Eastern), at most every 3 hours. */
export async function refreshVersionUsers(now = new Date()): Promise<{ refreshed: boolean; detail: string }> {
  if (!mixpanelConfigured()) return { refreshed: false, detail: "Mixpanel not configured" };
  const newest = await sbGet<{ fetched_at: string }[]>("internal", "err_version_users?select=fetched_at&order=fetched_at.desc&limit=1");
  if (newest[0] && now.getTime() - Date.parse(newest[0].fetched_at) < 3 * 3_600_000) return { refreshed: false, detail: "fresh" };
  const from = easternDateOffset(1, now);
  const to = easternDateOffset(0, now);
  const byVersion = await segmentationOn("app_session_started", from, to, 'properties["app_version"]');
  const fetched_at = now.toISOString();
  const rows: (VersionUsers & { fetched_at: string })[] = [];
  for (const [version, days] of byVersion) {
    if (!/^\d+\.\d+/.test(version)) continue;
    for (const [day, users] of days) rows.push({ day, version, users, fetched_at });
  }
  await sbUpsert("err_version_users", rows, "day,version");
  const split = await refreshPlatformUsers(from, to, fetched_at);
  return { refreshed: true, detail: `${rows.length} rows${split ? `, ${split}` : ""}` };
}

/**
 * The same counts per phone platform, for crash-free by platform (migration
 * 0135). Two more Mixpanel queries every 3 hours. Never fails the refresh
 * above: without it the platform rows are simply missing.
 */
async function refreshPlatformUsers(from: string, to: string, fetched_at: string): Promise<string> {
  try {
    const rows: { day: string; version: string; platform: string; users: number; fetched_at: string }[] = [];
    for (const platform of ["ios", "android"]) {
      const byVersion = await segmentationOn("app_session_started", from, to, 'properties["app_version"]', `properties["platform"] == "${platform}"`);
      for (const [version, days] of byVersion) {
        if (!/^\d+\.\d+/.test(version)) continue;
        for (const [day, users] of days) rows.push({ day, version, platform, users, fetched_at });
      }
    }
    await sbUpsert("err_version_platform_users", rows, "day,version,platform");
    return `${rows.length} platform rows`;
  } catch (e) {
    if (e instanceof MissingTableError) return "";
    console.error("[errors] users per platform refresh failed", e instanceof Error ? e.message : e);
    return "platform split failed";
  }
}

/**
 * Email alerts not emailed before, as one message. Recorded only after the
 * send succeeds, so a mail failure retries on the next run.
 */
export async function emailNewAlerts(alerts: UrgentAlert[], dashUrl: string, dry = false): Promise<{ sent: string[]; skipped: string }> {
  const candidates = alerts.filter((a) => !overviewOnly(a));
  if (!candidates.length) return { sent: [], skipped: "nothing to send" };
  const ids = candidates.map((a) => `"${a.id.replace(/"/g, "")}"`).join(",");
  const done = await sbGet<{ alert_id: string; fingerprint: string }[]>("internal", `err_alerts_sent?select=alert_id,fingerprint&alert_id=in.(${encodeURIComponent(ids)})`);
  const seen = new Set(done.map((d) => `${d.alert_id}|${d.fingerprint}`));
  const fresh = candidates.filter((a) => !seen.has(`${a.id}|${a.fingerprint}`));
  if (!fresh.length) return { sent: [], skipped: "already emailed" };
  if (dry) return { sent: fresh.map((a) => a.id), skipped: "dry run" };
  if (!mailerConfigured()) return { sent: [], skipped: "mailer not configured (DREAMME_SMTP_PASS)" };

  const worst = fresh.find((a) => a.level === "critical") ?? fresh[0];
  const subject = `Errors: ${worst.title}${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ""}`;
  const bodyText = [
    ...fresh.map((a) => `${a.level === "critical" ? "CRITICAL" : "Warning"}: ${a.title}\n${a.detail}`),
    "",
    fresh.some((a) => a.id === "errors:bug-threads") ? `Open the Support Inbox (Bugs filter): ${dashUrl}/?tab=support\n\nOpen the Errors tab: ${dashUrl}/?tab=errors` : `Open the Errors tab: ${dashUrl}/?tab=errors`,
    "",
    "Sent by the DreamMe dashboard's error watch (every 15 minutes). Only urgent problems are emailed, each one once; everything else is on the Errors tab and in Monday's digest.",
  ].join("\n\n");
  await sendOperationalAlert({ subject, bodyText });
  await sbUpsert(
    "err_alerts_sent",
    fresh.map((a) => ({ alert_id: a.id, fingerprint: a.fingerprint, sent_at: new Date().toISOString() })),
    "alert_id,fingerprint",
  );
  return { sent: fresh.map((a) => a.id), skipped: "" };
}

export async function runErrorWatch(origin: string, opts: { dry?: boolean } = {}) {
  const step = async <T>(fn: () => Promise<T>): Promise<T | { error: string }> => {
    try {
      return await fn();
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  };
  const selfTest = await step(() => sendSelfTest(origin));
  const versionUsers = await step(() => refreshVersionUsers());
  // Keep the outcome, so a refresh that keeps failing can say why (Overview, alert, Errors tab).
  // "fresh" means no attempt was made, so there is nothing to record.
  if ("error" in versionUsers) await saveUsersRefresh({ ok: false, error: versionUsers.error });
  else if (versionUsers.refreshed) await saveUsersRefresh({ ok: true });
  else if (versionUsers.detail !== "fresh") await saveUsersRefresh({ ok: false, error: versionUsers.detail });
  // Release canary: its own hourly Mixpanel read, recorded in err_watch_state by refreshCanary.
  const canary = await step(() => refreshCanary());
  const now = new Date();
  const watch = await step(() => loadErrorWatch(now));
  if ("error" in watch) return { ok: false, selfTest, versionUsers, canary, error: watch.error };
  const email = await step(() => emailNewAlerts(watch.alerts, origin, opts.dry));
  return { ok: true, selfTest, versionUsers, canary, health: watch.health, alerts: watch.alerts.map((a) => `${a.level}: ${a.title}`), email };
}
