import { describe, expect, it } from "vitest";
import { bugAlarmEntries, bugThreadAlarm, type BugAlarmThread } from "@/lib/support/bug-alarm";
import { emailable } from "@/lib/errors/view";
import type { ThreadCategory, TriageResult } from "@/lib/support/types";

const now = new Date("2026-12-02T21:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

let seq = 0;
const thread = (fields: Partial<BugAlarmThread> & { bug?: boolean | null; classification?: TriageResult["classification"]; spam?: boolean } = {}): BugAlarmThread => {
  seq++;
  const { bug = true, classification = "question", spam = false, ...rest } = fields;
  const category: ThreadCategory = (rest.category as ThreadCategory | undefined) ?? "question";
  return {
    id: `${String(seq).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`,
    created_at: hoursAgo(2),
    category,
    triage: { is_spam: spam, classification, urgency: "normal", summary: "", ...(bug === null ? {} : { bug_report: bug }) },
    counterpart_email: `person${seq}@example.com`,
    resolved_store: null,
    user_context: null,
    ...rest,
  };
};

describe("bugThreadAlarm", () => {
  it("stays quiet under three people", () => {
    expect(bugThreadAlarm([thread(), thread()], now)).toBeNull();
    expect(bugThreadAlarm([], now)).toBeNull();
  });

  it("fires at three, lists each thread by short id with platform and version where known", () => {
    const a = bugThreadAlarm(
      [
        thread({ id: "aaaaaaaa-0000-0000-0000-000000000000", resolved_store: "PLAY_STORE", created_at: hoursAgo(1) }),
        thread({ id: "bbbbbbbb-0000-0000-0000-000000000000", feedbackPlatform: "android", feedbackVersion: "1.6.0", created_at: hoursAgo(2) }),
        thread({ id: "cccccccc-0000-0000-0000-000000000000", created_at: hoursAgo(3) }),
      ],
      now,
    );
    expect(a).not.toBeNull();
    expect(a?.id).toBe("errors:bug-threads");
    expect(a?.level).toBe("warning");
    expect(a?.title).toBe("3 people reported a bug in the last 24 hours");
    expect(a?.detail).toContain("2 on Android, 1 unknown");
    expect(a?.detail).toContain("Android (aaaaaaaa); Android 1.6.0 (bbbbbbbb); platform unknown (cccccccc)");
    expect(a?.link).toEqual({ tab: "support", label: "Support" });
    expect(a && emailable(a)).toBe(true);
  });

  it("is critical at five people", () => {
    expect(bugThreadAlarm([thread(), thread(), thread(), thread(), thread()], now)?.level).toBe("critical");
  });

  it("counts only the model's explicit flag, never a missing or false one", () => {
    const threads = [thread(), thread(), thread({ bug: null }), thread({ bug: false })];
    expect(bugAlarmEntries(threads, now)).toHaveLength(2);
    expect(bugThreadAlarm(threads, now)).toBeNull();
  });

  it("never counts a refund or cancel thread, on the column or in the triage", () => {
    const threads = [thread(), thread(), thread({ category: "refund_request" }), thread({ category: "cancel_trial" }), thread({ classification: "refund_request" }), thread({ classification: "cancel_trial" })];
    expect(bugAlarmEntries(threads, now)).toHaveLength(2);
    expect(bugThreadAlarm(threads, now)).toBeNull();
  });

  it("never counts spam", () => {
    expect(bugAlarmEntries([thread({ spam: true })], now)).toEqual([]);
  });

  it("counts only threads created in the last 24 hours", () => {
    const threads = [thread({ created_at: hoursAgo(23) }), thread({ created_at: hoursAgo(25) }), thread({ created_at: hoursAgo(1) }), thread({ created_at: new Date(now.getTime() + 60_000).toISOString() })];
    expect(bugAlarmEntries(threads, now)).toHaveLength(2);
  });

  it("counts one person once (on Dec 2 one person wrote twice, by email and in the app)", () => {
    const threads = [thread({ counterpart_email: "Same@Example.com" }), thread({ counterpart_email: "same@example.com " }), thread(), thread()];
    expect(bugAlarmEntries(threads, now)).toHaveLength(3);
    // Threads with no sender address cannot be matched up, so each counts.
    expect(bugAlarmEntries([thread({ counterpart_email: null }), thread({ counterpart_email: null })], now)).toHaveLength(2);
  });

  it("is emailed once a day: the fingerprint is the Eastern date, not the thread count", () => {
    const three = bugThreadAlarm([thread(), thread(), thread()], now);
    const four = bugThreadAlarm([thread(), thread(), thread(), thread()], now);
    expect(three?.fingerprint).toBe("2026-12-02");
    expect(four?.fingerprint).toBe("2026-12-02");
  });

  it("puts nothing personal in the alert: no address, no name, short ids only", () => {
    const a = bugThreadAlarm([thread(), thread(), thread()], now);
    const text = `${a?.title} ${a?.detail}`;
    expect(text).not.toContain("@");
    expect(text).not.toMatch(/person\d/);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("ignores a version that is not a version", () => {
    const a = bugAlarmEntries([thread({ feedbackPlatform: "ios", feedbackVersion: "<script>" })], now);
    expect(a[0]).toMatchObject({ platform: "ios", appVersion: null });
  });
});
