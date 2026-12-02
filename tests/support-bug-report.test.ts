import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bugUrgencyFloor,
  feedbackCategoryOf,
  filedAsBug,
  isBugReport,
  isPayingUser,
  looksLikeBugText,
} from "@/lib/support/bug-report";
import {
  inFeatureRequestFolder,
  type SubscriptionInfo,
  type TriageResult,
  type UserContext,
} from "@/lib/support/types";

// triageThread's only network dependency. Each test sets what "the model"
// answers; nothing here calls Anthropic.
const modelAnswer = vi.hoisted(() => ({
  json: {} as Record<string, unknown>,
  prompts: [] as string[],
}));
vi.mock("@/lib/anthropic", () => ({
  anthropicConfigured: () => true,
  callClaude: async (p: { system?: string; content: { text?: string }[] }) => {
    modelAnswer.prompts.push(`${p.system ?? ""}\n${p.content[0]?.text ?? ""}`);
    return JSON.stringify(modelAnswer.json);
  },
  firstJson: (raw: string) => JSON.parse(raw),
}));

const triage = (fields: Partial<TriageResult> = {}): TriageResult => ({
  is_spam: false,
  classification: "feedback",
  urgency: "normal",
  summary: "",
  ...fields,
});

const sub = (fields: Partial<SubscriptionInfo> = {}): SubscriptionInfo => ({
  store: "PLAY_STORE",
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
});

const ctx = (
  subscriptions: SubscriptionInfo[],
  fields: Partial<UserContext> = {},
): UserContext => ({
  appUserId: "u1",
  email: "tester@example.com",
  name: "Tester",
  journeyStage: null,
  subscriptions,
  totalSpentUsd: subscriptions.reduce((n, s) => n + s.totalPaidUsd, 0),
  noAccount: false,
  sandboxOnly: false,
  ...fields,
});

describe("feedbackCategoryOf / filedAsBug", () => {
  it("reads the form category back out of the thread subject", () => {
    expect(feedbackCategoryOf("feedback", "In-app feedback: bug_report")).toBe("bug_report");
    expect(feedbackCategoryOf("feedback", "In-app feedback: general")).toBe("general");
    expect(feedbackCategoryOf("feedback", "In-app feedback")).toBeNull();
    expect(filedAsBug("feedback", "In-app feedback: bug_report")).toBe(true);
    expect(filedAsBug("feedback", "In-app feedback: feature_request")).toBe(false);
  });
  it("never trusts an email subject that merely looks like the form's", () => {
    expect(feedbackCategoryOf("email", "In-app feedback: bug_report")).toBeNull();
    expect(filedAsBug("email", "Re: In-app feedback: bug_report")).toBe(false);
  });
});

describe("isBugReport", () => {
  const email = { source: "email" as const, subject: "App update" };

  it("follows the triage flag", () => {
    expect(isBugReport({ ...email, triage: triage({ bug_report: true }) })).toBe(true);
    expect(isBugReport({ ...email, triage: triage({ bug_report: false }) })).toBe(false);
  });

  it("counts in-app feedback the user filed as a bug, whatever triage said", () => {
    const t = { source: "feedback" as const, subject: "In-app feedback: bug_report" };
    expect(isBugReport({ ...t, triage: triage() })).toBe(true);
    expect(isBugReport({ ...t, triage: triage({ bug_report: false }) })).toBe(true);
    expect(isBugReport({ ...t, triage: null })).toBe(true);
  });

  it("never tags spam", () => {
    expect(
      isBugReport({
        source: "feedback",
        subject: "In-app feedback: bug_report",
        triage: triage({ is_spam: true, bug_report: true }),
      }),
    ).toBe(false);
  });

  it("falls back to keywords only when triage never recorded the flag", () => {
    const old = triage({ summary: "Daily user says the app freezes after one entry" });
    expect(isBugReport({ ...email, triage: old })).toBe(true);
    // The model's explicit "no" stands, even over bug-sounding words.
    expect(isBugReport({ ...email, triage: { ...old, bug_report: false } })).toBe(false);
    expect(isBugReport({ ...email, triage: triage({ summary: "Wants a refund" }) })).toBe(false);
  });

  it("does not guess before a thread has been triaged", () => {
    expect(isBugReport({ source: "email", subject: "app keeps crashing", triage: null })).toBe(
      false,
    );
    expect(
      isBugReport({
        source: "email",
        subject: "app keeps crashing",
        triage: { ...triage(), error: "Anthropic error: 529" },
      }),
    ).toBe(false);
  });

  it("scans what the customer wrote when the caller has the messages", () => {
    const t = { ...email, triage: triage({ summary: "Question about logging" }) };
    expect(isBugReport(t)).toBe(false);
    expect(
      isBugReport(t, [
        {
          direction: "inbound",
          body_text: "The log screen is not loading since yesterday",
          body_html: null,
        },
      ]),
    ).toBe(true);
    // Our own replies and quoted text are not the customer reporting a bug.
    expect(
      isBugReport(t, [
        { direction: "outbound", body_text: "Sorry the app crashed on you!", body_html: null },
        {
          direction: "inbound",
          body_text: "Thanks!\n\nOn Mon, Dec 1, 2026 Dan wrote:\n> Sorry the app crashed on you!",
          body_html: null,
        },
      ]),
    ).toBe(false);
  });
});

describe("looksLikeBugText", () => {
  it.each([
    "the app freezes after I log water",
    "It froze again",
    "keeps crashing on open",
    "stuck on the splash screen",
    "my weight is not saving",
    "the chart will not load",
    "there is a glitch in the streak",
    "I get an error message when I type",
  ])("matches %s", (s) => expect(looksLikeBugText(s)).toBe(true));

  it.each([
    "please cancel my subscription",
    "I was charged twice, refund me",
    "can you add a dark mode",
    "how do I change my shot day?",
    "I have an issue with the price",
  ])("does not match %s", (s) => expect(looksLikeBugText(s)).toBe(false));
});

describe("bug urgency floor", () => {
  it("counts a live subscription past its trial as paying", () => {
    expect(isPayingUser(ctx([sub()]))).toBe(true);
    expect(isPayingUser(ctx([sub({ isTrial: true, totalPaidUsd: 0 })]))).toBe(false);
    expect(isPayingUser(ctx([sub({ isActive: false })]))).toBe(false);
    expect(isPayingUser(ctx([sub()], { sandboxOnly: true }))).toBe(false);
    expect(isPayingUser(ctx([]))).toBe(false);
    expect(isPayingUser(null)).toBe(false);
  });

  it("raises a paying user's bug from low to normal and touches nothing else", () => {
    const paying = ctx([sub()]);
    const onTrial = ctx([sub({ isTrial: true, totalPaidUsd: 0 })]);
    expect(bugUrgencyFloor("low", true, paying)).toBe("normal");
    expect(bugUrgencyFloor("normal", true, paying)).toBe("normal");
    expect(bugUrgencyFloor("high", true, paying)).toBe("high");
    expect(bugUrgencyFloor("low", false, paying)).toBe("low");
    expect(bugUrgencyFloor("low", true, onTrial)).toBe("low");
    expect(bugUrgencyFloor("low", true, null)).toBe("low");
  });
});

describe("inFeatureRequestFolder: bugs stay in the inbox", () => {
  const NOW = new Date("2026-12-10T00:00:00Z").getTime();
  const base = {
    status: "drafts_ready" as const,
    source: "email" as const,
    subject: "App update",
    last_inbound_at: "2026-12-01T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
  };

  it("does not auto-move a thread that is both a bug and a feature request", () => {
    expect(
      inFeatureRequestFolder({ ...base, triage: triage({ feature_request: true }) }, NOW),
    ).toBe(true);
    expect(
      inFeatureRequestFolder(
        { ...base, triage: triage({ feature_request: true, bug_report: true }) },
        NOW,
      ),
    ).toBe(false);
  });

  it("still honours a move by hand", () => {
    expect(
      inFeatureRequestFolder(
        {
          ...base,
          triage: triage({ feature_request: true, bug_report: true }),
          feature_request_moved_at: "2026-12-02T00:00:00Z",
        },
        NOW,
      ),
    ).toBe(true);
  });
});

describe("triageThread: bug_report", async () => {
  const { triageThread, BUG_REPORT_GUIDANCE } = await import("@/lib/support/triage");
  const DRAFT = "Thanks so much for flagging this!\n\nDan, co-founder of DreamMe";
  const answer = (fields: Record<string, unknown>) => ({
    is_spam: false,
    classification: "feedback",
    urgency: "normal",
    feature_request: false,
    discount_request: false,
    summary: "s",
    drafts: [DRAFT, DRAFT],
    ...fields,
  });
  const run = (over: Partial<Parameters<typeof triageThread>[0]> = {}) =>
    triageThread({
      subject: "App update",
      fromEmail: "tester@example.com",
      fromName: "Tester",
      source: "email",
      messages: [
        {
          direction: "inbound",
          body_text: "The app freezes after one entry.",
          body_html: null,
          sent_at: "2026-12-02T17:00:00Z",
        },
      ],
      userContext: null,
      ...over,
    });

  beforeEach(() => {
    modelAnswer.prompts.length = 0;
  });

  it("records the model's answer for email", async () => {
    modelAnswer.json = answer({ bug_report: true });
    expect((await run()).triage.bug_report).toBe(true);
    modelAnswer.json = answer({ bug_report: false });
    expect((await run()).triage.bug_report).toBe(false);
    modelAnswer.json = answer({}); // flag missing from the reply
    expect((await run()).triage.bug_report).toBe(false);
  });

  it("can be true together with feature_request", async () => {
    modelAnswer.json = answer({ bug_report: true, feature_request: true });
    const { triage: t } = await run();
    expect(t.bug_report).toBe(true);
    expect(t.feature_request).toBe(true);
  });

  it("sets the flag for in-app feedback filed as a bug, whatever the model says", async () => {
    modelAnswer.json = answer({ bug_report: false });
    const { triage: t } = await run({
      source: "feedback",
      subject: "In-app feedback: bug_report",
    });
    expect(t.bug_report).toBe(true);
    expect(modelAnswer.prompts[0]).toContain(
      "CATEGORY THE USER PICKED IN THE FORM: bug_report",
    );
  });

  it("lets the model decide for the other in-app categories", async () => {
    const general = { source: "feedback" as const, subject: "In-app feedback: general" };
    modelAnswer.json = answer({ bug_report: true });
    expect((await run(general)).triage.bug_report).toBe(true);
    modelAnswer.json = answer({ bug_report: false });
    expect((await run(general)).triage.bug_report).toBe(false);
  });

  it("never flags spam, even when filed as a bug", async () => {
    modelAnswer.json = answer({ is_spam: true, bug_report: true, drafts: [] });
    const { triage: t } = await run({
      source: "feedback",
      subject: "In-app feedback: bug_report",
    });
    expect(t.is_spam).toBe(true);
    expect(t.bug_report).toBe(false);
  });

  it("raises a paying user's low-urgency bug to normal", async () => {
    modelAnswer.json = answer({ bug_report: true, urgency: "low" });
    expect((await run({ userContext: ctx([sub()]) })).triage.urgency).toBe("normal");
    expect((await run({ userContext: null })).triage.urgency).toBe("low");
    modelAnswer.json = answer({ bug_report: false, urgency: "low" });
    expect((await run({ userContext: ctx([sub()]) })).triage.urgency).toBe("low");
  });

  it("puts the flag in the JSON contract and its rules in the system prompt", () => {
    const src = readFileSync("src/lib/support/triage.ts", "utf8");
    expect(src).toMatch(/"discount_request": boolean, "bug_report": boolean, "summary"/);
    expect(src).toContain("${BUG_REPORT_GUIDANCE}");
    expect(BUG_REPORT_GUIDANCE).toMatch(/freezes, crashes, gets stuck/);
    expect(BUG_REPORT_GUIDANCE).toMatch(/stays true after Dan has replied/);
    expect(BUG_REPORT_GUIDANCE).toMatch(/billing, never bugs/);
    expect(BUG_REPORT_GUIDANCE).toMatch(/together with feature_request/);
  });
});
