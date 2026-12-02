/**
 * Support Inbox — recognising bug reports.
 *
 * Triage sets `triage.bug_report`. Two things here do not depend on the
 * model: in-app feedback the user filed under the app's own "bug_report"
 * category is always a bug, and threads triaged before the flag existed fall
 * back to a keyword scan so the BUG chip and filter work without a bulk
 * re-triage. Anything that ACTS on a bug (an automatic acknowledgement, for
 * example) must key on the explicit `triage.bug_report === true`, never on
 * the keyword fallback. Pure, no server-only imports — unit-tested.
 */
import { firstName, inboundText, type MessageLike } from "./offer-codes";
import type { SupportThreadRow, TriageResult, UserContext } from "./types";

/**
 * The category the user picked in the in-app feedback form. The consumer
 * `feedback.category` survives on the thread only inside the subject
 * ("In-app feedback: bug_report", see insertFeedbackThread), which is also
 * all that Re-triage has to go on.
 */
export function feedbackCategoryOf(
  source: SupportThreadRow["source"],
  subject: string | null,
): string | null {
  if (source !== "feedback") return null;
  const m = /^\s*In-app feedback:\s*([a-z_]+)/i.exec(subject ?? "");
  return m ? m[1].toLowerCase() : null;
}

/** True when the user filed in-app feedback under the form's Bug category. */
export function filedAsBug(
  source: SupportThreadRow["source"],
  subject: string | null,
): boolean {
  return feedbackCategoryOf(source, subject) === "bug_report";
}

/**
 * Words people use when something is broken. Deliberately narrow: "can't
 * cancel" and "charged twice" are billing asks, not bugs, and bare "issue" or
 * "problem" appear in almost every support mail.
 */
const BUG_RE =
  /\b(bugs?|buggy|glitch(es|ing|y)?|crash(es|ed|ing)?|fr(ee|o)z(e|es|en|ing)|stuck|hangs?|not (working|loading|saving|syncing|opening|responding|updating)|(won'?t|doesn'?t|does not|will not|can'?t|cannot|didn'?t|did not) (load|open|save|sync|work|update|respond|let me (log|sign|save|add|edit|enter))|stopped working|keeps? (closing|crashing|freezing|logging me out)|blank screen|white screen|black screen|error message|unresponsive|broken)\b/i;

/** Keyword scan used only when triage never recorded the flag. */
export function looksLikeBugText(text: string): boolean {
  return BUG_RE.test(text);
}

/**
 * Whether to show the BUG tag. Order matters:
 *  1. spam is never a bug;
 *  2. the model's explicit true, or the user's own in-app Bug category;
 *  3. the model's explicit false stands (the keyword scan must not overrule
 *     it, or every "it's not working for me, please cancel" becomes a bug);
 *  4. only threads triaged before the flag existed get the keyword scan,
 *     over the subject, the triage summary and (when the caller has them,
 *     i.e. the open thread) what the customer wrote.
 */
export function isBugReport(
  t: Pick<SupportThreadRow, "source" | "subject" | "triage">,
  messages?: MessageLike[],
): boolean {
  if (t.triage?.is_spam) return false;
  if (t.triage?.bug_report === true) return true;
  if (filedAsBug(t.source, t.subject)) return true;
  if (typeof t.triage?.bug_report === "boolean") return false;
  if (!t.triage || t.triage.error) return false; // not triaged yet: no guess
  const text = [
    t.subject ?? "",
    t.triage.summary ?? "",
    messages ? inboundText(messages) : "",
  ].join("\n");
  return looksLikeBugText(text);
}

/**
 * "Paying" for the urgency floor: a live subscription that is past its free
 * trial and has collected money, on a real (non-sandbox) account.
 */
export function isPayingUser(ctx: UserContext | null): boolean {
  if (!ctx || ctx.sandboxOnly) return false;
  return ctx.subscriptions.some(
    (s) => s.isActive && !s.isTrial && s.totalPaidUsd > 0,
  );
}

/**
 * A bug from a paying user is never "low": the model sometimes grades a
 * politely worded bug filed under "general" as low, which sinks it below
 * billing mail. Raises low to normal and nothing else (high stays the
 * model's call). Applied in code after the model, not asked for in the
 * prompt, so it holds whatever the model returns.
 */
export function bugUrgencyFloor(
  urgency: TriageResult["urgency"],
  bug: boolean,
  ctx: UserContext | null,
): TriageResult["urgency"] {
  return bug && urgency === "low" && isPayingUser(ctx) ? "normal" : urgency;
}

// ---------------------------------------------------------------------------
// Saved reply: ask a bug reporter for the details we need

const SIGNOFF = "Dan, co-founder of DreamMe";

/**
 * Whether to offer the "ask for bug details" reply. Only on the model's or
 * the user's own explicit bug flag (never the keyword fallback), and never on
 * a refund or cancel thread: about 1 billing email in 22 picked up the flag in
 * the 2026-12-02 dry run, and someone asking for their money back must not be
 * answered with a request for a screen recording.
 */
export function canAskForBugDetails(
  t: Pick<SupportThreadRow, "category" | "triage">,
): boolean {
  if (!t.triage || t.triage.is_spam) return false;
  if (t.triage.bug_report !== true) return false;
  const billing = (c: string | null | undefined) =>
    c === "refund_request" || c === "cancel_trial";
  return !billing(t.category) && !billing(t.triage.classification);
}

export type BugReplyPlatform = "ios" | "android" | null;

/** Which phone family they are on, from the store they pay through or the form. */
export function bugReplyPlatform(
  t: Pick<SupportThreadRow, "resolved_store" | "user_context">,
  feedbackPlatform?: string | null,
): BugReplyPlatform {
  const p = (feedbackPlatform ?? "").toLowerCase();
  if (p === "ios" || p === "android") return p;
  const subs = t.user_context?.subscriptions ?? [];
  const live = subs.find((s) => s.isActive) ?? subs[0];
  const store = live?.store ?? t.resolved_store;
  if (store === "APP_STORE") return "ios";
  if (store === "PLAY_STORE") return "android";
  return null;
}

/**
 * The reply a person sends (it is dropped into the compose box, never sent
 * on its own) asking for what we lacked on the 2026-12-02 freeze reports:
 * the screen, the last tap, the phone and OS version, and a recording.
 * Dan's support voice as cleanDraft enforces it: "Hi <Name>!", no em or en
 * dashes, no markdown, an exclamation mark but never on the apology, signed
 * "Dan, co-founder of DreamMe". It promises no fix and no timeline.
 */
export function bugDetailsReply(
  thread: Pick<SupportThreadRow, "counterpart_name" | "user_context" | "resolved_store"> &
    Partial<Pick<SupportThreadRow, "source">>,
  messages: MessageLike[] = [],
  draftBodies: string[] = [],
  feedbackPlatform?: string | null,
): string {
  const name = firstName(thread, messages, draftBodies);
  const platform = bugReplyPlatform(thread, feedbackPlatform);
  const phone =
    platform === "ios"
      ? "Which iPhone you have and its iOS version (for example iPhone 14, iOS 18.1)"
      : platform === "android"
        ? "Which phone you have and its Android version (for example Pixel 8, Android 15)"
        : "Which phone you have and its software version (for example iPhone 14, iOS 18.1)";
  return [
    `Hi ${name ?? "there"}!`,
    "I'm so sorry about this. That is not how DreamMe should behave, and I want to track it down for you. Could you tell me a little more?",
    [
      "1. Which screen it happens on",
      "2. What you tapped or entered just before it happened",
      `3. ${phone}`,
    ].join("\n"),
    "If you're able to take a short screen recording of it happening, that would help more than anything, and you can just reply here with it.",
    // Someone who wrote in through the form has just used it: don't send them back.
    thread.source === "feedback"
      ? null
      : "You can also send the details from inside the app under Settings > Feedback, whichever is easier, since that reaches us with your account attached.",
    "Thanks so much for flagging this and for bearing with us! We're a super small team & it really helps.",
    SIGNOFF,
  ]
    .filter(Boolean)
    .join("\n\n");
}
