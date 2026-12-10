/**
 * Support Inbox — AI triage. Classifies a thread, judges spam, and writes two
 * alternative reply drafts in Dan's voice.
 *
 * Hard guards applied AFTER the model, regardless of output:
 *  - no em/en dashes anywhere in a draft (Dan's rule for his-voice email)
 *  - no markdown bold (replies go out as plain text, so ** would show literally)
 *  - sign-off "Dan, co-founder of DreamMe" is always present
 * Between the model and those guards, both drafts go through the humanizer
 * pass (./humanize.ts), which edits out the signs of AI writing.
 * A static sender deny-list short-circuits BEFORE spending tokens.
 */
import { callClaude, firstJson, anthropicConfigured } from "@/lib/anthropic";
import { messageText } from "./email-text";
import { isStripeRetrying, stripeStatusOf } from "./action-effects";
import { bugUrgencyFloor, feedbackCategoryOf } from "./bug-report";
import { AI_TELLS, humanizeDrafts } from "./humanize";
import type {
  SubscriptionInfo,
  SupportMessageRow,
  ThreadCategory,
  TriageResult,
  UserContext,
} from "./types";

const MODEL = "claude-sonnet-4-6";

const CATEGORIES: ThreadCategory[] = [
  "refund_request",
  "cancel_trial",
  "question",
  "feedback",
  "other",
];

// ---------------------------------------------------------------------------
// Spam / non-user deny-list (checked before the Anthropic call)

const DENY_SENDERS = [
  "mailer-daemon@",
  "postmaster@",
  "noreply@email.apple.com",
  "no_reply@email.apple.com",
  "no-reply@testflight.apple.com",
  "noreply@testflight.apple.com",
  "@tv.apple.com",
  "no-reply@accounts.google.com",
  "noreply@github.com",
  "@linkedin.com",
  "@substack.com",
  "@mailchimp.com",
  "@sendgrid.net",
];

const DENY_SUBJECTS = [
  "delivery status notification",
  "is now available to test",
  "testflight",
  "your invoice",
  "security alert",
];

/** Dan's own addresses — ingested normally but tagged internal. */
const INTERNAL_SENDERS = ["dan@dreamme.life", "dlnguyenn@gmail.com"];

export function isDeniedSender(
  fromEmail: string | null,
  subject: string | null,
): boolean {
  const from = (fromEmail ?? "").toLowerCase();
  const subj = (subject ?? "").toLowerCase();
  if (DENY_SENDERS.some((d) => from.includes(d))) return true;
  if (DENY_SUBJECTS.some((d) => subj.includes(d))) return true;
  return false;
}

export function isInternalSender(fromEmail: string | null): boolean {
  const from = (fromEmail ?? "").toLowerCase();
  return INTERNAL_SENDERS.some((s) => from === s);
}

/**
 * The in-app feedback notifier mails feedback@ → itself with subject
 * "[Bug Report] New feedback from X"; the feedback TABLE leg already
 * ingests the same item, so the email mirror is a duplicate and lands as
 * status 'ignored'. Keyed on the RAW From (the notifier sets Reply-To to
 * the user, so the effective sender is no longer feedback@) and excluding
 * "Re:" so a real user replying on a mirror thread still reopens it.
 * Pure — unit-tested.
 */
export function isFeedbackMirror(
  rawFromEmail: string | null,
  subject: string | null,
): boolean {
  const from = (rawFromEmail ?? "").toLowerCase();
  const subj = (subject ?? "").trim();
  return (
    from === "feedback@dreamme.life" &&
    /new feedback from/i.test(subj) &&
    !/^re:/i.test(subj)
  );
}

// ---------------------------------------------------------------------------
// Draft post-processing guards (pure — unit-testable)

const SIGNOFF = "Dan, co-founder of DreamMe";

/**
 * Warm closers used to rescue an off-brand draft. Chosen per variant so
 * the two drafts don't end identically, and worded to sit correctly after
 * an apology (which is exactly where the model tends to go flat).
 */
const WARM_CLOSERS = [
  "Thanks for bearing with me!",
  "Thanks for giving DreamMe a try!",
];

/** DreamMe's voice is warm: a reply with no "!" and no ":)" is off-brand. */
export function hasEnthusiasm(text: string): boolean {
  return text.includes("!") || text.includes(":)");
}

/**
 * How Dan's sent replies read. Shown to the drafting prompt and used as the
 * humanizer's voice sample. Names and facts are made up.
 */
export const VOICE_EXAMPLES = `"Hi Jo! I've cancelled your trial, so you won't be charged on July 31. Thanks for giving DreamMe a try, and if you ever have feedback, message me anytime, I read every email myself :)"
"Hi Jo! Those two numbers should match, so something's off. Could you send me your starting weight and the last weight you logged? I'll check what the app is doing with them & get back to you. Anything else you notice, just reply here, I read all of these personally!"
"Hi Jo, sorry about the double charge. I've refunded the second one, so it should be back on your card in a few days. We're a tiny team & I read every email myself, so if anything else feels off, tell me!"`;

/**
 * Guarantee the brand voice. The model reliably drops all enthusiasm on
 * refund/apology replies even when the prompt forbids it, so if a draft
 * still arrives flat we add a warm closing line above the sign-off rather
 * than shipping an off-brand reply. Pure — unit-tested.
 */
export function ensureEnthusiasm(text: string, variant = 0): string {
  if (hasEnthusiasm(text)) return text;
  const closer = WARM_CLOSERS[variant % WARM_CLOSERS.length];
  const idx = text.toLowerCase().lastIndexOf(SIGNOFF.toLowerCase());
  if (idx === -1) return `${text.replace(/\s+$/, "")}\n\n${closer}`;
  const bodyPart = text.slice(0, idx).replace(/\s+$/, "");
  const signPart = text.slice(idx);
  return `${bodyPart}\n\n${closer}\n\n${signPart}`;
}

/**
 * Dan wants every AI draft to tell people they can write any time and that he
 * reads every email himself (2026-12-02). The prompt asks for it in the
 * model's own words; these fixed versions fill in when a draft has none.
 * "feel free to" is avoided on purpose: it is on the AI_TELLS list.
 */
export const PERSONAL_LINES = [
  "If you have any other feedback, message me anytime, I read every email myself :)",
  "And if anything else comes up, just reply here. I read all of our emails personally!",
];

/** True when a draft already says Dan reads the emails himself. Pure — unit-tested. */
export function hasPersonalLine(text: string): boolean {
  return /\bread\b[^.!?\n]*\b(myself|personally)\b/i.test(text) || /\bpersonally read\b/i.test(text);
}

/** Add the personal line above the sign-off when a draft has none. Pure — unit-tested. */
export function ensurePersonalLine(text: string, variant = 0): string {
  if (hasPersonalLine(text)) return text;
  const line = PERSONAL_LINES[variant % PERSONAL_LINES.length];
  const idx = text.toLowerCase().lastIndexOf(SIGNOFF.toLowerCase());
  if (idx === -1) return `${text.replace(/\s+$/, "")}\n\n${line}`;
  return `${text.slice(0, idx).replace(/\s+$/, "")}\n\n${line}\n\n${text.slice(idx)}`;
}

export function cleanDraft(raw: string, variant = 0): string {
  let text = raw.trim();
  // No em/en dashes in Dan-voice email. Spaced dash reads as a pause →
  // comma; unspaced (word—word) → comma+space.
  text = text
    .replace(/\s+[—–]\s+/g, ", ")
    .replace(/[—–]/g, ", ")
    .replace(/,\s*,/g, ",");
  // Replies are plain-text SMTP: **label** would reach the customer as-is.
  text = text.replace(/\*\*(.+?)\*\*/g, "$1");
  if (!text.toLowerCase().includes(SIGNOFF.toLowerCase())) {
    text = `${text.replace(/\s+$/, "")}\n\n${SIGNOFF}`;
  }
  return ensureEnthusiasm(text, variant);
}

// ---------------------------------------------------------------------------

/** One human-readable state label per subscription, past_due-aware. */
function subStateLabel(s: SubscriptionInfo): string {
  if (isStripeRetrying(s)) {
    return "PAST DUE — the charge FAILED and Stripe is STILL RETRYING their card";
  }
  const status = stripeStatusOf(s);
  if (status === "canceled") return "CANCELLED (fully ended, will not bill again)";
  return s.isActive ? "ACTIVE" : "expired/inactive";
}

/**
 * Money-safety guidance for the drafts. The old note ("$0.00 + inactive
 * usually means never charged, worth saying plainly") told the model to
 * reassure a past_due customer whose card was mid-retry — she was told
 * "you're safe" while Stripe kept attempting $69.99. Safety may only be
 * asserted for a subscription that has truly ENDED.
 */
function moneyGuidance(ctx: UserContext): string {
  const lines: string[] = [];
  const failed = ctx.stripeFailedCharges;
  if (failed?.count) {
    lines.push(
      `Stripe shows ${failed.count} FAILED charge attempt(s)${failed.lastAt ? `, most recent ${failed.lastAt.slice(0, 10)}` : ""}. Declined attempts can appear as pending charges/holds on the customer's bank statement — that is usually exactly what they're writing about, so acknowledge it instead of saying "nothing happened".`,
    );
  }
  if (ctx.subscriptions.some((s) => isStripeRetrying(s))) {
    lines.push(
      "AT LEAST ONE SUBSCRIPTION IS PAST DUE: it is NOT over. Stripe will keep retrying the card and a retry CAN STILL SUCCEED and charge them. NEVER tell this customer they are safe, that the plan is inactive, or that no charge will happen. The correct reply: Dan will cancel the subscription from his side (he'll press the cancel button before sending) so the retries stop, and no money has been collected so far.",
    );
  } else {
    lines.push(
      'Only claim "you\'re safe / you won\'t be charged" when every subscription is fully CANCELLED or expired. $0.00 paid on a CANCELLED/ended subscription genuinely means their card was never successfully charged, and saying so plainly is reassuring.',
    );
  }
  return lines.join("\n");
}

export function describeUser(ctx: UserContext | null): string {
  if (!ctx || (ctx.noAccount && ctx.subscriptions.length === 0)) {
    return "No DreamMe account was found for this email address.";
  }
  if (ctx.noAccount) {
    // Stripe-search fallback: billing identity found, app account not.
    const subs = ctx.subscriptions
      .map(
        (s) =>
          `- STRIPE (web checkout) · ${subStateLabel(s)}${s.isTrial ? " (TRIAL)" : ""}${s.expiresAt ? `, period ends ${s.expiresAt.slice(0, 10)}` : ""}`,
      )
      .join("\n");
    return [
      `No DreamMe app account matched this email, but Stripe DOES have a billing record for it (they subscribed via the website). Paid $${ctx.totalSpentUsd.toFixed(2)} total.`,
      `Subscriptions:\n${subs}`,
      "Dan CAN cancel/refund these directly.",
      moneyGuidance(ctx),
    ].join("\n");
  }
  const subs = ctx.subscriptions
    .map((s) => {
      const state = subStateLabel(s);
      const kind = s.isTrial
        ? `on TRIAL${s.plan ? ` of the ${s.plan} plan` : ""}`
        : `PAID ${s.plan ?? "unknown"} plan`;
      const exp = s.expiresAt ? `, ${s.isActive ? "renews/expires" : "expired"} ${s.expiresAt.slice(0, 10)}` : "";
      const since = s.startedAt ? `, subscriber since ${s.startedAt.slice(0, 10)}` : "";
      const renew =
        s.autoRenew === false && s.isActive && !isStripeRetrying(s)
          ? ", auto-renew already OFF (cancelled, will lapse)"
          : "";
      return `- ${s.store} · ${kind} · ${state}${exp}${since}${renew} · paid $${s.totalPaidUsd.toFixed(2)} total`;
    })
    .join("\n");
  const age = ctx.accountCreatedAt
    ? ` Account created ${ctx.accountCreatedAt.slice(0, 10)}.`
    : "";
  return [
    `Account: ${ctx.name ?? "unnamed"} <${ctx.email ?? "?"}>, journey stage: ${ctx.journeyStage ?? "unknown"}.${age}`,
    ctx.subscriptions.length
      ? `Subscriptions:\n${subs}`
      : "No subscriptions on record.",
    ctx.subscriptions.length ? moneyGuidance(ctx) : "",
    ctx.sandboxOnly ? "NOTE: only sandbox purchases found (likely a tester)." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function storeGuidance(ctx: UserContext | null): string {
  // The sub most worth acting on: a live (or still-retrying) one beats a
  // dead one — a mixed-store history must not route the reply to the
  // wrong platform's cancel instructions.
  const relevant =
    ctx?.subscriptions.find((s) => s.isActive || isStripeRetrying(s)) ??
    ctx?.subscriptions[0];
  const store = relevant?.store;
  if (store === "APP_STORE") {
    return `This user subscribed through Apple. Dan CANNOT cancel or refund Apple subscriptions himself. For cancel: Settings app > tap their name > Subscriptions > DreamMe > Cancel. For refunds they must use https://reportaproblem.apple.com and Apple decides. Drafts should explain the relevant steps warmly and apologize for the extra hoop.`;
  }
  if (store === "PLAY_STORE") {
    return `This user subscribed through Google Play. For cancel: Play Store app > profile > Payments & subscriptions > Subscriptions > DreamMe > Cancel. Dan CAN issue a refund from his side, so a refund draft can say the refund has been issued (Dan will click the refund button before sending).`;
  }
  if (store === "STRIPE") {
    return `This user subscribed via the website (Stripe). Dan CAN cancel the subscription and issue refunds directly, so drafts can say it has been taken care of (Dan will execute the action before sending).`;
  }
  return UNKNOWN_STORE_GUIDANCE;
}

/**
 * No account/subscription matched the sender (usually Apple Hide My Email,
 * or a different email than the one they signed up with). NEVER make the
 * user wait on a "which platform?" round-trip for a cancel ask: give them
 * both store walkthroughs in the first reply so they can cancel right away.
 * Exported for unit tests.
 */
export const UNKNOWN_STORE_GUIDANCE = `We could not find a DreamMe account or subscription for this email address, so we do not know which platform they used (a Hide My Email or different signup address is the usual reason). Dan cannot act on an account he cannot find, and you must NOT ask them which platform they used or make them wait on a reply before helping.
If they want to cancel (or are worried about being charged), BOTH drafts MUST give BOTH sets of steps in the first reply so they can cancel themselves right now, as short numbered lists in plain text (no markdown, no asterisks) under these two labels:
- "If you signed up using Apple (iPhone or iPad):" Settings app > tap your name at the top > Subscriptions > DreamMe > Cancel Subscription.
- "If you signed up using Google Play (Android):" Play Store app > tap your profile picture > Payments & subscriptions > Subscriptions > DreamMe > Cancel subscription.
These steps work for a free trial or a paid subscription, and we do not know which one they have, so cover both in one short line: on a trial, cancelling at least 24 hours before it ends means they will not be charged; on a paid plan, cancelling stops the next renewal. Then add ONE short line at the end: if they signed up on our website instead, or can't find DreamMe in either list, reply with the email they signed up with and Dan will cancel it for them.
If they asked for a REFUND, also include Apple's https://reportaproblem.apple.com steps (Apple decides), and say that if it was a Google Play purchase they can reply and Dan will look into it.
Neither draft may just ask a question.`;

/**
 * The onboarding paywall has a free way past it: the small "... or meet
 * Sushi first!" link under the Start trial button opens the free version
 * (exploration mode, `app/onboarding/paywall.tsx` handleMeetSushiFirst).
 * Settings, including Delete Account, is reachable from there. Dan wants
 * drafts to mention it wherever it helps. Exported for unit tests.
 */
export const FREE_VERSION_GUIDANCE = `FREE VERSION ("Meet Sushi first"): the paywall at the end of onboarding has a small link just under the Start trial button that says "... or meet Sushi first!" (if they gave their companion a different name, the link shows that name). Tapping it skips the trial and opens the free version of DreamMe, no payment needed, and from there Profile > Settings works as normal, including Delete Account at the bottom.
Mention it, in one or two plain sentences, whenever it actually helps this person:
- they are stuck on, or can't get past, the paywall or subscription screen;
- they can't reach Settings, their profile or the rest of the app without paying (for example to delete their account themselves);
- they want to look around or try DreamMe before starting a trial, can't afford it, or don't want to pay but would like to keep using it;
- they cancelled or are cancelling and seem to want to keep using the app.
Do NOT mention it to someone who is already subscribed and using the app, in a pure refund or billing-dispute reply where it would read as a dodge, or when it has nothing to do with their message. Never claim the free version includes any particular feature, and never present it as a substitute for doing what they asked (if Dan is handling a cancel or deletion, still say so).`;

/**
 * What counts as a bug report. Exported for unit tests; the acknowledgement
 * planned for bug threads will key on this flag, so it has to be strict
 * about what is NOT a bug.
 */
export const BUG_REPORT_GUIDANCE = `"bug_report" is true when the user reports that something in the DreamMe app is broken or not behaving the way it should: it freezes, crashes, gets stuck, is suddenly very slow to open or load, shows an error or a blank screen, will not load or open, does not save or loses what they entered, a value they changed will not change, a button or screen does nothing or is covered or cut off, a notification or reminder does not arrive, a streak, total or other number shown is wrong, their data, history or account contents have gone missing, sign-in or restoring a purchase fails inside the app, or the app does something different from what it says it does.
"bug_report" describes what the conversation is ABOUT, not whether it is still open: if the user reported a malfunction anywhere in the conversation it stays true after Dan has replied, worked around it or fixed it, and when the latest message is only a thank-you or a follow-up. It is also true when the same message asks for a refund, a cancellation or something new.
It is false when nothing in the app is malfunctioning: a how-to question ("how do I change my shot day?"), any billing ask (being charged, charged the wrong amount, charged during or after a trial or an offer, a refund that has not arrived, or not knowing how to cancel are billing, never bugs), a paywall or subscription screen doing its job, a complaint about price, content, the number of steps or other design choices, general praise or dislike, and medical questions. "It doesn't work for me" meaning the product did not suit them is false. "The app won't let me ..." about something DreamMe simply does not offer (a second medication, an integration, an option that does not exist) is feature_request, not bug_report; it is a bug only when the thing exists and fails.
It can be true alongside any classification, and together with feature_request when one message does both (reports a broken thing and asks for a new one).`;

/**
 * The exit question (Dan, 2026-12-07): refund replies end by asking what we
 * could improve. "one thing we could improve" never changes, so the answers
 * can be found by searching sent replies. The same rule is in the Discord
 * support agent's brief (agent-departments/departments/support.md); change both.
 */
export const EXIT_QUESTION =
  "If you don't mind me asking, what didn't you like about DreamMe, or what's one thing we could improve? Your answers help other GLP-1 users who use DreamMe in the future and I read every reply myself :)";

/**
 * The model decides first ("exit_reason_given", "ask_exit_question"), and this
 * enforces it: with a prompt rule alone, a sampled draft still asked someone who
 * had just said what was wrong. Pure — unit-tested.
 */
export function dropExitQuestion(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line.includes("one thing we could improve")
        ? line.replace(/(?:If you don't mind me asking, )?[^.!?\n]*one thing we could improve\?(?: Your answers help[^\n]*?myself(?: :\)|[.!])?)?/, "").trimEnd()
        : line,
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const EXIT_QUESTION_GUIDANCE = `EXIT QUESTION: decide "ask_exit_question" before writing the drafts. It is true only when the user asks for a refund and none of the exceptions below applies. When it is true, BOTH drafts end (just before the sign-off) with exactly this, in place of the "message me anytime" line:
"${EXIT_QUESTION}"
Answer the refund ask fully first. The question is never a condition of getting help, and never comes with a list of reasons or an offer.
Exceptions, where "ask_exit_question" is false and both drafts use the normal closing line: they already said why they are leaving or what they didn't like, even in half a sentence ("the scanner kept getting meals wrong", "I don't use it", "too expensive"); it is our billing mistake, a double charge, or a failed or past-due charge; they are angry or distressed, or mention a health reason; or it was already asked earlier in the conversation.
If they are answering the question, thank them briefly and specifically: no pitch, no defending, no promised fix.`;

/**
 * 2026-12-07: a draft told someone a missing food "is getting added to the list
 * right now". Nothing it was given said so. The Discord support agent's brief
 * (agent-departments/departments/support.md) has the same rule; change both.
 */
export const UNCONFIRMED_WORK_GUIDANCE = `WORK ON THE APP: you do not know what is being built, fixed or added, and nobody has started on this because they wrote in. Never say or imply that something has been, is being or will be fixed, added, improved or built, that the team is on it, or that it has been passed to anyone, and never confirm that a problem is widespread or already known. This covers soft versions too: "we're filling the gaps", "we're working on it", "it's on our list", "coming soon". The only exception is something Dan already said himself earlier in this conversation.
What a draft can say: that Dan will look into it, what he needs from them to do that, and how to do it in the app today if you were told how. For an idea, thank them for it and say he'll think about it.
This is about the app only. Cancelling and refunding follow the platform guidance.`;

export async function triageThread(params: {
  subject: string | null;
  fromEmail: string | null;
  fromName: string | null;
  source: "email" | "feedback";
  messages: Pick<
    SupportMessageRow,
    "direction" | "body_text" | "body_html" | "sent_at"
  >[];
  userContext: UserContext | null;
}): Promise<{ triage: TriageResult; drafts: string[] }> {
  const internal = isInternalSender(params.fromEmail);
  const feedbackCategory = feedbackCategoryOf(params.source, params.subject);

  if (isDeniedSender(params.fromEmail, params.subject)) {
    return {
      triage: {
        is_spam: true,
        classification: "other",
        urgency: "low",
        summary: "Automated / vendor mail (deny-list match)",
        internal,
        triaged_at: new Date().toISOString(),
      },
      drafts: [],
    };
  }
  if (!anthropicConfigured()) {
    throw new Error("ANTHROPIC_API_KEY not set");
  }

  const history = params.messages
    .slice(-10)
    .map((m) => {
      const who = m.direction === "inbound" ? "USER" : "DAN";
      // Fall back to HTML-derived text: Apple Mail replies are often
      // HTML-only, and rows ingested before that fix have body_text null.
      const body = messageText(m.body_text, m.body_html).slice(0, 4000);
      return `[${who} · ${m.sent_at.slice(0, 16)}]\n${body}`;
    })
    .join("\n\n---\n\n")
    .slice(0, 20_000);

  const system = `You triage customer support for DreamMe, a GLP-1 weight-loss companion iOS/Android app with a subscription (7-day free trial). You classify the conversation and write TWO alternative reply drafts in the voice of Dan, the co-founder.

The drafts must read as if a real person typed them, not a support desk and not an AI assistant. Friendly and quick. If a sentence sounds like customer service or a chatbot, cut it.

Voice rules (strict):
- Open "Hi <first name>!" and then go straight to the answer, or to what Dan has done. No warm-up sentence.
- Don't repeat their problem back to them, don't tell them they're right, don't praise them for writing in, and don't guess at the cause of a bug ("this sounds like a calculation bug"): say what you'll check.
- Short and casual: contractions, everyday words, a mix of short and longer sentences. "&" and ":)" are fine. Usually 2-5 sentences before the sign-off.
- One thank-you at most. End with one line, in your own words and different in each draft, telling them they can message Dan anytime with any other feedback and that he reads every email himself (e.g. "If you have any other feedback, message me anytime, I read every email myself :)"). That line is the reply's warm closer; don't add another. Refund replies usually end with the exit question below instead.
- Warm, not bubbly: one or two "!" (or a ":)") per reply. Never on an apology or bad news ("Sorry you were charged twice!" reads as flippant). Apologise once, plainly. No "for any inconvenience".
- If you need something from them, ask for exactly that in one sentence and say what you'll do with it.
- Never write any of these, they read as AI: ${AI_TELLS.map((p) => `"${p.trim()}"`).join(", ")}. No rule-of-three lists, no "it's not just X, it's Y", no vague upbeat closer.
- NEVER use em dashes or en dashes.
- Sign off exactly: "${SIGNOFF}"
- Never promise features or timelines. Never give medical advice; suggest talking to their provider for dosing/medical questions.
- If the user asked a how-to question, answer it concretely.
- The two drafts should be genuinely different takes (e.g. one very short, one that explains a little more), not paraphrases.

${UNCONFIRMED_WORK_GUIDANCE}

${EXIT_QUESTION_GUIDANCE}

${FREE_VERSION_GUIDANCE}

Voice examples. Copy the tone and length only: the names and facts in them are made up, never reuse them.
${VOICE_EXAMPLES}

Output STRICTLY JSON:
{"is_spam": boolean, "classification": "refund_request"|"cancel_trial"|"question"|"feedback"|"other", "urgency": "low"|"normal"|"high", "feature_request": boolean, "discount_request": boolean, "bug_report": boolean, "summary": string, "exit_reason_given": string, "ask_exit_question": boolean, "drafts": [string, string]}
"summary" is one line for Dan's queue. If is_spam is true (vendor pitch, newsletter, automated notification, obvious bot), set drafts to [].
"exit_reason_given" quotes the words where the user says why they want out or what they disliked, or is "" if they gave no reason.
"feature_request" is true when the user asks for, or their problem clearly points to, something DreamMe could build or change in the app: a new feature, setting, option, integration or piece of content (e.g. "let me edit my shot day", "add a dark mode", "support my medication"). It is false for pure billing, cancel or refund asks, bug reports about something that should already work, and how-to questions where nothing is missing. It can be true alongside any classification.
${BUG_REPORT_GUIDANCE}
"discount_request" is true when the user asks for a discount, a cheaper or more affordable plan, a promo/coupon/offer code, or loyalty/retention pricing, or says the price is the reason they would cancel or not subscribe. It is false for refund asks and for questions about what they were charged. Never invent a discount or code in the drafts: Dan sends codes himself with a button.
IMPORTANT: an email whose body quotes our own billing/trial notification ("Your DreamMe free trial ends…", from billing@dreamme.life) is a REAL customer replying to that notification, never spam — even a one-line "please cancel my subscription" above the quote. Those emails invite replies ("a real person will help").`;

  const user = `SOURCE: ${params.source === "feedback" ? "in-app feedback form" : "email to help@dreamme.life"}
FROM: ${params.fromName ?? ""} <${params.fromEmail ?? "unknown"}>
SUBJECT: ${params.subject ?? "(none)"}${feedbackCategory ? `
CATEGORY THE USER PICKED IN THE FORM: ${feedbackCategory}` : ""}

ACCOUNT CONTEXT:
${describeUser(params.userContext)}

PLATFORM GUIDANCE FOR CANCEL/REFUND ASKS:
${storeGuidance(params.userContext)}

CONVERSATION (oldest first):
${history || "(no body)"}

Classify and draft two replies now.`;

  type TriageJson = {
    is_spam?: unknown;
    classification?: unknown;
    urgency?: unknown;
    feature_request?: unknown;
    discount_request?: unknown;
    bug_report?: unknown;
    summary?: unknown;
    ask_exit_question?: unknown;
    exit_reason_given?: unknown;
    drafts?: unknown;
  };
  const ask = async (extra?: string): Promise<TriageJson> => {
    const raw = await callClaude({
      model: MODEL,
      system,
      content: [{ type: "text", text: extra ? `${user}\n\n${extra}` : user }],
      maxTokens: 2000,
    });
    return firstJson(raw) as TriageJson;
  };

  const parsed = await ask();

  const classification = CATEGORIES.includes(parsed.classification as ThreadCategory)
    ? (parsed.classification as ThreadCategory)
    : "other";
  const urgency =
    parsed.urgency === "low" || parsed.urgency === "high"
      ? parsed.urgency
      : "normal";
  const isSpam = parsed.is_spam === true;
  // The user's own "Bug" pick in the in-app form is not the model's to
  // overrule. Other form categories prove nothing either way (people file
  // bugs under "general"), so the model decides those.
  const bugReport =
    !isSpam && (feedbackCategory === "bug_report" || parsed.bug_report === true);
  const modelDrafts = isSpam
    ? []
    : (Array.isArray(parsed.drafts) ? parsed.drafts : [])
        .filter((d): d is string => typeof d === "string" && !!d.trim())
        .slice(0, 2);
  // Second pass: edit out the signs of AI writing (humanizer skill). Keeps
  // the model's draft wherever the edit fails or drops a fact. cleanDraft()
  // then guarantees dashes, sign-off and warmth either way.
  const latestInbound = [...params.messages].reverse().find((m) => m.direction === "inbound");
  const humanized = modelDrafts.length
    ? await humanizeDrafts({
        model: MODEL,
        drafts: modelDrafts,
        signoff: SIGNOFF,
        voiceSample: VOICE_EXAMPLES,
        latestMessage: latestInbound ? messageText(latestInbound.body_text, latestInbound.body_html) : "",
      })
    : [];
  const askExit =
    parsed.ask_exit_question === true &&
    !(typeof parsed.exit_reason_given === "string" && parsed.exit_reason_given.trim());
  const drafts = humanized.map((d, i) =>
    cleanDraft(ensurePersonalLine(askExit ? d : dropExitQuestion(d), i), i),
  );

  return {
    triage: {
      is_spam: isSpam,
      classification,
      urgency: bugUrgencyFloor(urgency, bugReport, params.userContext),
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : "(no summary)",
      internal,
      feature_request: !isSpam && parsed.feature_request === true,
      discount_request: !isSpam && parsed.discount_request === true,
      bug_report: bugReport,
      model: MODEL,
      triaged_at: new Date().toISOString(),
    },
    drafts,
  };
}
