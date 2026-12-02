import { describe, expect, it } from "vitest";
import {
  bugDetailsReply,
  bugReplyPlatform,
  canAskForBugDetails,
} from "@/lib/support/bug-report";
import {
  feedbackContextRows,
  humanizeKey,
  parseFeedbackContext,
} from "@/lib/support/feedback-context";
import { cleanDraft } from "@/lib/support/triage";
import type {
  SubscriptionInfo,
  ThreadCategory,
  TriageResult,
  UserContext,
} from "@/lib/support/types";

const triage = (fields: Partial<TriageResult> = {}): TriageResult => ({
  is_spam: false,
  classification: "feedback",
  urgency: "normal",
  summary: "",
  ...fields,
});

const ctx = (store: string, fields: Partial<SubscriptionInfo> = {}): UserContext => ({
  appUserId: "u1",
  email: "tester@example.com",
  name: "Taylor Tester",
  journeyStage: null,
  subscriptions: [
    {
      store,
      productId: "yearly",
      transactionId: null,
      originalTransactionId: null,
      periodType: "NORMAL",
      isTrial: false,
      lastEventType: "RENEWAL",
      lastEventAt: "2026-11-01T00:00:00Z",
      expiresAt: "2027-11-01T00:00:00Z",
      cancelReason: null,
      isActive: true,
      totalPaidUsd: 69.99,
      plan: "yearly",
      startedAt: "2026-05-01T00:00:00Z",
      autoRenew: true,
      renewals: 0,
      ...fields,
    },
  ],
  totalSpentUsd: 69.99,
  noAccount: false,
  sandboxOnly: false,
});

describe("feedbackContextRows", () => {
  it("shows nothing when the form sent nothing", () => {
    expect(feedbackContextRows(null)).toEqual([]);
    expect(feedbackContextRows({ source: null, platform: null, context: null })).toEqual([]);
  });

  it("labels the planned device keys and keeps them in a fixed order", () => {
    const rows = feedbackContextRows({
      source: "settings",
      platform: "ios",
      context: {
        locale: "en-US",
        device: "iPhone15,3",
        os: "iOS 18.1",
        update: "none",
        build: "1.0.94",
        v: "1.6.0",
        code: "ABCD-1234",
      },
    });
    expect(rows).toEqual([
      { label: "Opened from", value: "Settings" },
      { label: "Platform", value: "ios" },
      { label: "Support code", value: "ABCD-1234" },
      { label: "App version", value: "1.6.0" },
      { label: "Build", value: "1.0.94" },
      { label: "Update", value: "none" },
      { label: "OS", value: "iOS 18.1" },
      { label: "Device", value: "iPhone15,3" },
      { label: "Locale", value: "en-US" },
    ]);
  });

  it("renders keys it has never seen generically, after the known ones", () => {
    const rows = feedbackContextRows({
      source: "review_checkin",
      platform: null,
      context: { rating: 2, wouldRecommend: false, trigger_point: "level_up", v: "1.6.0" },
    });
    expect(rows).toEqual([
      { label: "Opened from", value: "Review checkin" },
      { label: "App version", value: "1.6.0" },
      { label: "Rating", value: "2" },
      { label: "Trigger point", value: "level_up" },
      { label: "Would recommend", value: "false" },
    ]);
  });

  it("flattens nested values to one line and skips empty ones", () => {
    const rows = feedbackContextRows({
      source: null,
      platform: null,
      context: { screen: { name: "Log", tab: 2 }, tags: ["a", "b"], note: "  ", gone: null },
    });
    expect(rows).toEqual([
      { label: "Screen", value: '{"name":"Log","tab":2}' },
      { label: "Tags", value: '["a","b"]' },
    ]);
  });

  it("truncates a very long value", () => {
    const [row] = feedbackContextRows({
      source: null,
      platform: null,
      context: { note: "x".repeat(500) },
    });
    expect(row.value.length).toBe(200);
    expect(row.value.endsWith("…")).toBe(true);
  });
});

describe("parseFeedbackContext", () => {
  it("accepts an object, or an object stored as a JSON string", () => {
    expect(parseFeedbackContext({ v: "1.6.0" })).toEqual({ v: "1.6.0" });
    expect(parseFeedbackContext('{"v":"1.6.0"}')).toEqual({ v: "1.6.0" });
  });
  it("returns null for anything that is not a non-empty object", () => {
    expect(parseFeedbackContext(null)).toBeNull();
    expect(parseFeedbackContext(undefined)).toBeNull();
    expect(parseFeedbackContext({})).toBeNull();
    expect(parseFeedbackContext([1, 2])).toBeNull();
    expect(parseFeedbackContext(7)).toBeNull();
    expect(parseFeedbackContext("")).toBeNull();
  });
  it("keeps a plain string that is not JSON rather than dropping it", () => {
    expect(parseFeedbackContext("from the home screen")).toEqual({
      context: "from the home screen",
    });
  });
});

describe("humanizeKey", () => {
  it("handles snake, kebab and camel case", () => {
    expect(humanizeKey("review_checkin")).toBe("Review checkin");
    expect(humanizeKey("app-version")).toBe("App version");
    expect(humanizeKey("wouldRecommend")).toBe("Would recommend");
    expect(humanizeKey("os")).toBe("Os");
  });
});

describe("canAskForBugDetails", () => {
  const t = (category: ThreadCategory | null, fields: Partial<TriageResult> = {}) => ({
    category,
    triage: triage({ classification: category ?? "other", ...fields }),
  });

  it("is offered on an explicit bug flag", () => {
    expect(canAskForBugDetails(t("feedback", { bug_report: true }))).toBe(true);
    expect(canAskForBugDetails(t("question", { bug_report: true }))).toBe(true);
    expect(canAskForBugDetails(t("other", { bug_report: true }))).toBe(true);
  });

  it("is never offered on a refund or cancel thread, even with the flag", () => {
    expect(canAskForBugDetails(t("refund_request", { bug_report: true }))).toBe(false);
    expect(canAskForBugDetails(t("cancel_trial", { bug_report: true }))).toBe(false);
    // The column and the triage JSON can disagree after a manual edit: either
    // one saying billing is enough.
    expect(
      canAskForBugDetails({
        category: "feedback",
        triage: triage({ classification: "refund_request", bug_report: true }),
      }),
    ).toBe(false);
    expect(
      canAskForBugDetails({
        category: "cancel_trial",
        triage: triage({ classification: "question", bug_report: true }),
      }),
    ).toBe(false);
  });

  it("needs the explicit flag, not the keyword fallback", () => {
    expect(
      canAskForBugDetails({
        category: "question",
        triage: triage({ summary: "App freezes after one entry" }),
      }),
    ).toBe(false);
    expect(canAskForBugDetails(t("question", { bug_report: false }))).toBe(false);
    expect(canAskForBugDetails({ category: "question", triage: null })).toBe(false);
  });

  it("is never offered on spam", () => {
    expect(canAskForBugDetails(t("other", { bug_report: true, is_spam: true }))).toBe(false);
  });
});

describe("bugReplyPlatform", () => {
  it("prefers what the form reported, then the store they pay through", () => {
    const none = { resolved_store: null, user_context: null };
    expect(bugReplyPlatform(none, "iOS")).toBe("ios");
    expect(bugReplyPlatform(none, "android")).toBe("android");
    expect(bugReplyPlatform(none)).toBeNull();
    expect(bugReplyPlatform({ resolved_store: "PLAY_STORE", user_context: null })).toBe("android");
    expect(bugReplyPlatform({ resolved_store: null, user_context: ctx("APP_STORE") })).toBe("ios");
    expect(bugReplyPlatform({ resolved_store: null, user_context: ctx("STRIPE") })).toBeNull();
    expect(bugReplyPlatform({ resolved_store: "APP_STORE", user_context: null }, "android")).toBe(
      "android",
    );
  });
});

describe("bugDetailsReply", () => {
  const thread = {
    counterpart_name: "Taylor Tester",
    user_context: null,
    resolved_store: null,
  };

  it("asks for the screen, the last tap, the phone and a recording, and points at Settings > Feedback", () => {
    const text = bugDetailsReply(thread);
    expect(text.startsWith("Hi Taylor!")).toBe(true);
    expect(text).toContain("1. Which screen it happens on");
    expect(text).toContain("2. What you tapped or entered just before it happened");
    expect(text).toContain("3. Which phone you have and its software version");
    expect(text).toContain("screen recording");
    expect(text).toContain("Settings > Feedback");
  });

  it("does not send someone who used the in-app form back to the in-app form", () => {
    const text = bugDetailsReply({ ...thread, source: "feedback" });
    expect(text).not.toContain("Settings > Feedback");
    expect(text).toContain("screen recording");
    expect(cleanDraft(text)).toBe(text);
    expect(bugDetailsReply({ ...thread, source: "email" })).toContain("Settings > Feedback");
  });

  it("names the right phone family when it is known", () => {
    expect(bugDetailsReply({ ...thread, resolved_store: "APP_STORE" })).toContain(
      "Which iPhone you have and its iOS version",
    );
    expect(bugDetailsReply({ ...thread, resolved_store: "PLAY_STORE" })).toContain(
      "its Android version",
    );
    expect(bugDetailsReply(thread, [], [], "android")).toContain("its Android version");
  });

  it("falls back to 'Hi there!' without a usable name", () => {
    expect(bugDetailsReply({ ...thread, counterpart_name: "k9_user" }).startsWith("Hi there!")).toBe(
      true,
    );
  });

  it("already meets every rule cleanDraft enforces on Dan-voice replies", () => {
    for (const store of [null, "APP_STORE", "PLAY_STORE"] as const) {
      const text = bugDetailsReply({ ...thread, resolved_store: store });
      expect(cleanDraft(text)).toBe(text);
      expect(text).not.toMatch(/[—–]/);
      expect(text).not.toContain("**");
      expect(text.endsWith("Dan, co-founder of DreamMe")).toBe(true);
      expect(text).toContain("!");
    }
  });

  it("keeps the exclamation mark off the apology and promises nothing", () => {
    const text = bugDetailsReply(thread);
    expect(text).toContain("I'm so sorry about this.");
    expect(text).not.toMatch(/sorry[^.\n]*!/i);
    expect(text).not.toMatch(/\b(fixed|fix it|next update|soon|by tomorrow|refund)\b/i);
  });
});
