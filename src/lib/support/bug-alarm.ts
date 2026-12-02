/**
 * Support Inbox: several bug reports in one day is a release problem, not a
 * support queue. On 2026-12-02 four people wrote in about the Android 1.6.0
 * freeze within hours; each thread was answered on its own and nothing said
 * "these are the same thing".
 *
 * The alarm counts threads the triage model flagged as a bug report
 * (`triage.bug_report === true`, never the keyword fallback), created in the
 * last BUG_ALARM_HOURS hours. Refund and cancel requests are left out even
 * when flagged (canAskForBugDetails): about 1 billing email in 22 is flagged
 * by mistake. Two threads from the same sender count once.
 *
 * Pure, no server-only imports. Tested in tests/bug-thread-alarm.test.ts.
 */
import type { UrgentAlert } from "@/lib/overview-alerts";
import { easternDate } from "@/lib/socialViews";
import { bugReplyPlatform, canAskForBugDetails } from "./bug-report";
import type { SupportThreadRow } from "./types";

export const BUG_ALARM_HOURS = 24;
/** This many people reporting a bug inside the window raises the alarm. */
export const BUG_ALARM_MIN = 3;
export const BUG_ALARM_CRITICAL = 5;
/** Threads named in the alert; the rest are counted. */
const LISTED = 8;

export type BugAlarmThread = Pick<SupportThreadRow, "id" | "created_at" | "category" | "triage" | "counterpart_email" | "resolved_store" | "user_context"> & {
  /** From the in-app feedback form, when the thread came from it. */
  feedbackPlatform?: string | null;
  feedbackVersion?: string | null;
};

export interface BugAlarmEntry {
  /** First 8 characters of the thread id: enough to find it, and not personal. */
  shortId: string;
  createdAt: string;
  platform: "ios" | "android" | null;
  appVersion: string | null;
}

const PLATFORM_LABEL = { ios: "iOS", android: "Android" } as const;

/** The threads that count, newest first, one per sender. */
export function bugAlarmEntries(threads: BugAlarmThread[], now: Date): BugAlarmEntry[] {
  const since = now.getTime() - BUG_ALARM_HOURS * 3_600_000;
  const seen = new Set<string>();
  const out: BugAlarmEntry[] = [];
  const recent = threads
    .filter((t) => {
      const at = Date.parse(t.created_at);
      return Number.isFinite(at) && at >= since && at <= now.getTime() && canAskForBugDetails(t);
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const t of recent) {
    const sender = t.counterpart_email?.trim().toLowerCase() || `thread:${t.id}`;
    if (seen.has(sender)) continue;
    seen.add(sender);
    const version = typeof t.feedbackVersion === "string" && /^\d+(\.\d+){1,3}$/.test(t.feedbackVersion.trim()) ? t.feedbackVersion.trim() : null;
    out.push({ shortId: t.id.slice(0, 8), createdAt: t.created_at, platform: bugReplyPlatform(t, t.feedbackPlatform), appVersion: version });
  }
  return out;
}

const describe = (e: BugAlarmEntry) => {
  const where = e.platform ? `${PLATFORM_LABEL[e.platform]}${e.appVersion ? ` ${e.appVersion}` : ""}` : e.appVersion ? `version ${e.appVersion}` : "platform unknown";
  return `${where} (${e.shortId})`;
};

/**
 * The Overview alert (also emailed), or null under BUG_ALARM_MIN people. The
 * fingerprint is the Eastern day, so one alarm is emailed at most once a day
 * however many more threads arrive.
 */
export function bugThreadAlarm(threads: BugAlarmThread[], now: Date): UrgentAlert | null {
  const entries = bugAlarmEntries(threads, now);
  if (entries.length < BUG_ALARM_MIN) return null;
  const counts = { ios: 0, android: 0, unknown: 0 };
  for (const e of entries) counts[e.platform ?? "unknown"]++;
  const split = [counts.android ? `${counts.android} on Android` : null, counts.ios ? `${counts.ios} on iOS` : null, counts.unknown ? `${counts.unknown} unknown` : null].filter(Boolean).join(", ");
  const listed = entries.slice(0, LISTED).map(describe).join("; ");
  const more = entries.length > LISTED ? `; and ${entries.length - LISTED} more` : "";
  return {
    id: "errors:bug-threads",
    fingerprint: easternDate(now),
    level: entries.length >= BUG_ALARM_CRITICAL ? "critical" : "warning",
    title: `${entries.length} people reported a bug in the last ${BUG_ALARM_HOURS} hours`,
    detail: `${split}. Threads: ${listed}${more}. That many in a day usually means one cause, often a new release. Refund and cancel requests are not counted.`,
    link: { tab: "support", label: "Support" },
  };
}
