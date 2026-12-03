import { describe, expect, it } from "vitest";
import {
  cleanDraft,
  ensureEnthusiasm,
  hasEnthusiasm,
  isDeniedSender,
  isFeedbackMirror,
  isInternalSender,
} from "@/lib/support/triage";
import { normalizeSubject } from "@/lib/support/ingest";
import {
  applyStripeStates,
  deriveSubscriptions,
  mergeConsumerSubscriptions,
  overrideStripeTotals,
  planFromPeriod,
} from "@/lib/support/resolve-user";
import { planFromStripeRecurring } from "@/lib/vendors/stripe";
import {
  actionLock,
  applyActionToContext,
  completedActions,
  isStripeRetrying,
  stripeStatusOf,
} from "@/lib/support/action-effects";
import { describeUser } from "@/lib/support/triage";
import type { SupportActionRow, SupportThreadRow } from "@/lib/support/types";
import {
  buildFeatureRequest,
  buildTrelloCard,
  cardTitle,
  senderLabel,
} from "@/lib/support/trello-card";
import {
  appleRefundTemplate,
  appleRelayStatus,
  isAppleRelayAddress,
} from "@/lib/support/apple-relay";
import {
  mergeNameCandidates,
  nameMatches,
  nameTokens,
  sanitizeSearch,
} from "@/lib/support/stripe-names";
import type { SubscriptionInfo, UserContext } from "@/lib/support/types";
import { replySubject } from "@/lib/support/mailer";
import { resolveCounterpart } from "@/lib/support/imap";
import {
  extractSignatureNames,
  htmlToPlainText,
  messageText,
} from "@/lib/support/email-text";
import { splitQuotedText } from "@/lib/support/email-text";

describe("htmlToPlainText / messageText", () => {
  // Jo N. 2026-07-28: Apple Mail HTML-only reply — no text/plain part at
  // all, so body_text was null and triage spam-binned a real cancel ask.
  const joHtml = `<html><head><meta http-equiv="content-type"></head><body dir="auto"><div>please cancel my subscription&nbsp;</div><div><br></div><div>Sent from my iPhone</div><div><br></div><blockquote>On Jul 28, 2026, at 1:48 PM, DreamMe &lt;billing@dreamme.life&gt; wrote:<br>﻿<div><h1>Your DreamMe free trial ends soon</h1><p>Hi there</p></div></blockquote></body></html>`;

  it("recovers the user's words from an HTML-only Apple Mail reply", () => {
    const text = htmlToPlainText(joHtml);
    expect(text).toMatch(/^please cancel my subscription/);
    expect(text).toMatch(/Sent from my iPhone/);
    expect(text).toContain("billing@dreamme.life");
    expect(text).not.toMatch(/<div|&nbsp;|﻿/);
  });

  it("messageText prefers plain text and falls back to HTML", () => {
    expect(messageText("real text", joHtml)).toBe("real text");
    expect(messageText("  ", joHtml)).toMatch(/^please cancel/);
    expect(messageText(null, null)).toBe("");
  });

  it("drops style/script blocks and collapses whitespace", () => {
    const text = htmlToPlainText(
      "<style>.a{color:red}</style><p>hello   world</p><script>x()</script>",
    );
    expect(text).toBe("hello world");
  });
});

describe("splitQuotedText", () => {
  it("splits a Gmail reply at the attribution line (Jennifer's real shape)", () => {
    const body = `I appreciate that you're working on it, but I just started on a glp-1 and I need to be tracking my foods. I'm requesting a refund.

Thank you,
Jennifer

On Sun, Jul 26, 2026 at 5:07 PM Dan N <dan@dreamme.life> wrote:

> Hi Jennifer,
>
> I'm so sorry you're running into this!`;
    const { main, quoted } = splitQuotedText(body);
    expect(main).toMatch(/requesting a refund/);
    expect(main).not.toMatch(/wrote:/);
    expect(quoted).toMatch(/^On Sun, Jul 26/);
    expect(quoted).toMatch(/Hi Jennifer/);
  });

  it("splits at a bare > block with no attribution", () => {
    const { main, quoted } = splitQuotedText("Sounds good!\n\n> earlier text\n> more");
    expect(main).toBe("Sounds good!");
    expect(quoted).toBe("> earlier text\n> more");
  });

  it("handles a wrapped attribution line", () => {
    const body = "Thanks so much\n\nOn Sat, Jul 25, 2026 at 9:00 AM Somebody With A Long Name\n<x@y.com> wrote:\n> hi";
    const { main, quoted } = splitQuotedText(body);
    expect(main).toBe("Thanks so much");
    expect(quoted).toMatch(/^On Sat/);
  });

  it("splits Outlook-style original-message blocks", () => {
    const body = "Please cancel.\n\n-----Original Message-----\nFrom: DreamMe\nSent: Friday";
    const { main, quoted } = splitQuotedText(body);
    expect(main).toBe("Please cancel.");
    expect(quoted).toMatch(/Original Message/);
  });

  it("leaves unquoted bodies and all-quote bodies whole", () => {
    expect(splitQuotedText("just a normal email")).toEqual({
      main: "just a normal email",
      quoted: null,
    });
    const allQuote = splitQuotedText("> only quoted\n> lines");
    expect(allQuote.main).toBe("> only quoted\n> lines");
    expect(allQuote.quoted).toBeNull();
  });
});

describe("resolveCounterpart (Google Group DMARC rewrite)", () => {
  it("recovers the real sender from Reply-To on group-rewritten mail", () => {
    // Real shape: Angela Pittman via the help@ Google Group, 2026-07-26
    const r = resolveCounterpart({
      fromEmail: "help@dreamme.life",
      fromName: "'angela pittman' via Dreamme Help",
      replyToEmail: "angelajoel2015@yahoo.com",
      replyToName: "angela pittman",
      xOriginalSender: "angelajoel2015@yahoo.com",
    });
    expect(r.email).toBe("angelajoel2015@yahoo.com");
    expect(r.name).toBe("angela pittman");
  });

  it("falls back to X-Original-Sender and strips the 'via' wrapper", () => {
    const r = resolveCounterpart({
      fromEmail: "feedback@dreamme.life",
      fromName: "'Jane Doe' via DreamMe Feedback",
      replyToEmail: null,
      replyToName: null,
      xOriginalSender: "jane@example.com",
    });
    expect(r.email).toBe("jane@example.com");
    expect(r.name).toBe("Jane Doe");
  });

  it("leaves normal external senders untouched", () => {
    const r = resolveCounterpart({
      fromEmail: "user@gmail.com",
      fromName: "User",
      replyToEmail: "elsewhere@spam.com",
      replyToName: null,
      xOriginalSender: null,
    });
    expect(r.email).toBe("user@gmail.com");
  });

  it("keeps the alias when no real address is recoverable", () => {
    const r = resolveCounterpart({
      fromEmail: "help@dreamme.life",
      fromName: "Dreamme Help",
      replyToEmail: "help@dreamme.life",
      replyToName: null,
      xOriginalSender: null,
    });
    expect(r.email).toBe("help@dreamme.life");
  });
});

describe("isFeedbackMirror", () => {
  it("flags notifier originals by raw From + subject", () => {
    expect(
      isFeedbackMirror("feedback@dreamme.life", "[Bug Report] New feedback from Monica"),
    ).toBe(true);
  });

  it("does not flag user replies on a mirror thread", () => {
    expect(
      isFeedbackMirror(
        "kpj5psbddn@privaterelay.appleid.com",
        "Re: [Bug Report] New feedback from Stephanie",
      ),
    ).toBe(false);
    // even if the reply arrives group-rewritten with raw From = feedback@
    expect(
      isFeedbackMirror("feedback@dreamme.life", "Re: [Bug Report] New feedback from Stephanie"),
    ).toBe(false);
  });

  it("does not flag direct user mail to the feedback@ group", () => {
    expect(isFeedbackMirror("feedback@dreamme.life", "app keeps crashing")).toBe(false);
  });
});

describe("cleanDraft", () => {
  it("strips em and en dashes", () => {
    const out = cleanDraft("Thanks — that helps. Trial ends Aug 3–4.\n\nDan, co-founder of DreamMe");
    expect(out).not.toMatch(/[—–]/);
  });

  it("appends the sign-off when missing", () => {
    const out = cleanDraft("Thanks for reaching out!");
    expect(out.endsWith("Dan, co-founder of DreamMe")).toBe(true);
  });

  it("does not duplicate an existing sign-off", () => {
    const out = cleanDraft("All set!\n\nDan, co-founder of DreamMe");
    expect(out.match(/co-founder of DreamMe/g)?.length).toBe(1);
  });

  // Brand voice: bubbly. The model goes flat on refund/apology replies
  // even when told not to, so a draft with no "!" gets a warm closer.
  it("rescues a flat draft with a warm closer above the sign-off", () => {
    const flat =
      "Hi Chelsea,\n\nDone. I've refunded the full $69.99.\n\nSorry for the confusion.\n\nDan, co-founder of DreamMe";
    const out = cleanDraft(flat, 0);
    expect(hasEnthusiasm(out)).toBe(true);
    expect(out.trimEnd().endsWith("Dan, co-founder of DreamMe")).toBe(true);
    // the apology itself stays exclamation-free
    expect(out).not.toMatch(/sorry[^.\n]*!/i);
    expect(out.indexOf("!")).toBeLessThan(out.lastIndexOf("Dan, co-founder"));
  });

  it("leaves an already-bubbly draft untouched", () => {
    const bubbly = "Hi Jo! All sorted.\n\nDan, co-founder of DreamMe";
    expect(cleanDraft(bubbly, 0)).toBe(bubbly);
  });

  it("varies the closer per draft so the pair don't end identically", () => {
    const flat = "All done.\n\nDan, co-founder of DreamMe";
    expect(ensureEnthusiasm(flat, 0)).not.toBe(ensureEnthusiasm(flat, 1));
  });

  it("appends a closer even when the sign-off is missing", () => {
    expect(hasEnthusiasm(ensureEnthusiasm("no signoff here", 0))).toBe(true);
  });
});

describe("deny-list", () => {
  it("denies TestFlight and bounce senders", () => {
    expect(isDeniedSender("no-reply@testflight.apple.com", "DreamMe is now available to test")).toBe(true);
    expect(isDeniedSender("mailer-daemon@googlemail.com", "Delivery Status Notification (Failure)")).toBe(true);
  });

  it("allows real users", () => {
    expect(isDeniedSender("jane.doe@gmail.com", "please cancel my trial")).toBe(false);
  });

  it("flags Dan's own addresses as internal, not denied", () => {
    expect(isInternalSender("dan@dreamme.life")).toBe(true);
    expect(isDeniedSender("dan@dreamme.life", "test")).toBe(false);
  });
});

describe("normalizeSubject", () => {
  it("strips stacked Re:/Fwd: prefixes and casefolds", () => {
    expect(normalizeSubject("Re: RE: Fwd: Refund please")).toBe("refund please");
    expect(normalizeSubject(null)).toBe("");
  });
});

describe("replySubject", () => {
  it("adds Re: once", () => {
    expect(replySubject("Cancel my trial")).toBe("Re: Cancel my trial");
    expect(replySubject("Re: Cancel my trial")).toBe("Re: Cancel my trial");
    expect(replySubject(null)).toBe("Re: your message to DreamMe");
  });
});

describe("plan derivation", () => {
  it("infers plan from the NORMAL period length", () => {
    const mk = (days: number) => ({
      period_type: "NORMAL",
      event_at: "2026-07-01T00:00:00Z",
      expiration_at: new Date(
        Date.parse("2026-07-01T00:00:00Z") + days * 86400_000,
      ).toISOString(),
    });
    expect(planFromPeriod(mk(365))).toBe("yearly");
    expect(planFromPeriod(mk(91))).toBe("quarterly");
    expect(planFromPeriod(mk(30))).toBe("monthly");
    expect(planFromPeriod(mk(7))).toBe("weekly");
  });

  it("refuses to infer from a trial window", () => {
    expect(
      planFromPeriod({
        period_type: "TRIAL",
        event_at: "2026-07-01T00:00:00Z",
        expiration_at: "2026-07-08T00:00:00Z",
      }),
    ).toBeNull();
  });

  it("maps Stripe recurring intervals", () => {
    expect(planFromStripeRecurring({ interval: "year" })).toBe("yearly");
    expect(planFromStripeRecurring({ interval: "month", interval_count: 3 })).toBe("quarterly");
    expect(planFromStripeRecurring({ interval: "month" })).toBe("monthly");
    expect(planFromStripeRecurring(null)).toBeNull();
  });
});

describe("mergeConsumerSubscriptions", () => {
  const sub = {
    store: "APP_STORE",
    productId: "sku_year",
    transactionId: "t1",
    originalTransactionId: "t1",
    periodType: "TRIAL",
    isTrial: true,
    lastEventType: "INITIAL_PURCHASE",
    lastEventAt: "2026-07-20T00:00:00Z",
    expiresAt: "2026-07-27T00:00:00Z",
    cancelReason: null,
    isActive: true,
    totalPaidUsd: 0,
    plan: null,
    startedAt: "2026-07-20T00:00:00Z",
    autoRenew: null,
    renewals: 0,
  };
  const row = {
    store: "app_store",
    product_id: "sku_year",
    plan: "yearly",
    status: "trial",
    is_trial: true,
    price: 69.99,
    currency: "USD",
    purchased_at: "2026-07-20T00:00:00Z",
    original_purchased_at: "2026-06-01T00:00:00Z",
    expires_at: "2026-07-27T00:00:00Z",
    auto_renew: false,
    total_spent: 0,
    total_renewals: 2,
  };

  it("overlays plan, start date, auto-renew, and renewal count", () => {
    const [m] = mergeConsumerSubscriptions([sub], [row]);
    expect(m.plan).toBe("yearly");
    expect(m.startedAt).toBe("2026-06-01T00:00:00Z");
    expect(m.autoRenew).toBe(false);
    expect(m.renewals).toBe(2);
  });

  it("matches store case-insensitively and consumes each row once", () => {
    const [a, b] = mergeConsumerSubscriptions(
      [sub, { ...sub, originalTransactionId: "t2", productId: null }],
      [row],
    );
    expect(a.plan).toBe("yearly");
    expect(b.plan).toBeNull(); // row already consumed
  });

  it("keeps the derived value when the sink says 'other'", () => {
    const [m] = mergeConsumerSubscriptions(
      [{ ...sub, plan: "monthly" }],
      [{ ...row, plan: "other" }],
    );
    expect(m.plan).toBe("monthly");
  });

  it("leaves subs untouched when no row matches", () => {
    const [m] = mergeConsumerSubscriptions([sub], [{ ...row, store: "stripe" }]);
    expect(m.plan).toBeNull();
    expect(m.autoRenew).toBeNull();
  });
});

describe("actionLock / completedActions", () => {
  const act = (
    over: Partial<SupportActionRow> & Pick<SupportActionRow, "action_type">,
  ): SupportActionRow => ({
    id: Math.random().toString(36).slice(2),
    thread_id: "t1",
    app_user_id: "u1",
    store: "STRIPE",
    request: null,
    response: null,
    status: "success",
    error: null,
    created_at: "2026-07-31T10:00:00Z",
    ...over,
  });
  const liveSub: SubscriptionInfo = {
    store: "STRIPE",
    productId: null,
    transactionId: "si_1",
    originalTransactionId: "sub_1",
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "INITIAL_PURCHASE",
    lastEventAt: "2026-07-01T00:00:00Z",
    expiresAt: "2027-07-01T00:00:00Z",
    cancelReason: null,
    isActive: true,
    totalPaidUsd: 69.99,
    plan: "yearly",
    startedAt: "2026-07-01T00:00:00Z",
    autoRenew: true,
    renewals: 0,
  };

  it("locks an action once it has succeeded", () => {
    const lock = actionLock("stripe_refund", liveSub, [
      act({ action_type: "stripe_refund" }),
    ]);
    expect(lock.disabled).toBe(true);
    expect(lock.reason).toBe("Refunded");
    expect(lock.at).toBe("2026-07-31T10:00:00Z");
  });

  it("keeps a FAILED action retryable", () => {
    const lock = actionLock("stripe_refund", liveSub, [
      act({ action_type: "stripe_refund", status: "error", error: "card error" }),
    ]);
    expect(lock.disabled).toBe(false);
  });

  it("locks per type, preserving the cancel-now escalation", () => {
    const actions = [act({ action_type: "stripe_cancel_at_period_end" })];
    expect(actionLock("stripe_cancel_at_period_end", liveSub, actions).disabled).toBe(true);
    expect(actionLock("stripe_cancel_now", liveSub, actions).disabled).toBe(false);
    expect(actionLock("stripe_refund", liveSub, actions).disabled).toBe(false);
  });

  it("locks cancels when the subscription already ended", () => {
    const dead = { ...liveSub, isActive: false };
    expect(actionLock("stripe_cancel_now", dead, []).reason).toBe(
      "Subscription already ended",
    );
    // refunding a dead subscription is still legitimate
    expect(actionLock("stripe_refund", dead, []).disabled).toBe(false);
  });

  it("keeps cancels OPEN for a past_due sub, even one snapshotted as inactive", () => {
    // Maria, 2026-08-05: her stored thread context had isActive:false with
    // lastEventType "stripe:past_due" — the sub was mid-retry and cancelling
    // was the one action that would help, but the button said "already
    // ended". Old snapshots carry the status only in lastEventType.
    const pastDueOldSnapshot = {
      ...liveSub,
      isActive: false,
      lastEventType: "stripe:past_due",
    };
    expect(actionLock("stripe_cancel_now", pastDueOldSnapshot, []).disabled).toBe(false);
    expect(
      actionLock("stripe_cancel_at_period_end", pastDueOldSnapshot, []).disabled,
    ).toBe(false);

    // fresh contexts carry the explicit field
    const pastDueFresh = {
      ...liveSub,
      isActive: false,
      stripeStatus: "past_due",
    };
    expect(actionLock("stripe_cancel_now", pastDueFresh, []).disabled).toBe(false);

    // a truly canceled sub still locks
    const canceled = {
      ...liveSub,
      isActive: false,
      lastEventType: "stripe:canceled",
      stripeStatus: "canceled",
    };
    expect(actionLock("stripe_cancel_now", canceled, []).reason).toBe(
      "Subscription already ended",
    );
  });

  it("locks cancel-at-period-end when auto-renew is already off", () => {
    const lapsing = { ...liveSub, autoRenew: false };
    expect(actionLock("stripe_cancel_at_period_end", lapsing, []).reason).toBe(
      "Already set to not renew",
    );
    expect(actionLock("stripe_cancel_now", lapsing, []).disabled).toBe(false);
  });

  it("leaves everything open on a fresh subscription", () => {
    for (const t of [
      "stripe_cancel_at_period_end",
      "stripe_cancel_now",
      "stripe_refund",
      "rc_play_refund_revoke",
      "trello_create_card",
    ] as const) {
      expect(actionLock(t, liveSub, []).disabled).toBe(false);
    }
  });

  it("offers a Trello ticket even with no subscription to act on", () => {
    // The threads most worth ticketing are often the unmatched ones — a
    // null sub must not lock the button the way it locks a cancel.
    expect(actionLock("trello_create_card", null, []).disabled).toBe(false);
    expect(actionLock("stripe_cancel_now", null, []).disabled).toBe(false);
  });

  it("locks the Trello ticket once one has been filed", () => {
    const lock = actionLock("trello_create_card", null, [
      act({ action_type: "trello_create_card", store: null }),
    ]);
    expect(lock.disabled).toBe(true);
    expect(lock.reason).toBe("Ticket created");
    expect(lock.at).toBe("2026-07-31T10:00:00Z");
  });

  it("keeps the Trello ticket retryable after a failure", () => {
    const lock = actionLock("trello_create_card", null, [
      act({ action_type: "trello_create_card", status: "error", store: null }),
    ]);
    expect(lock.disabled).toBe(false);
  });

  it("completedActions keeps the newest success per type", () => {
    const done = completedActions([
      act({ action_type: "stripe_refund", created_at: "2026-07-30T10:00:00Z" }),
      act({ action_type: "stripe_refund", created_at: "2026-07-31T12:00:00Z" }),
      act({ action_type: "stripe_cancel_now", status: "error" }),
    ]);
    expect(done.get("stripe_refund")?.created_at).toBe("2026-07-31T12:00:00Z");
    expect(done.has("stripe_cancel_now")).toBe(false);
  });
});

describe("stripeStatusOf / isStripeRetrying", () => {
  const base: SubscriptionInfo = {
    store: "STRIPE",
    productId: null,
    transactionId: "si_1",
    originalTransactionId: "sub_1",
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "stripe:past_due",
    lastEventAt: "2026-08-05T00:00:00Z",
    expiresAt: null,
    cancelReason: null,
    isActive: false,
    totalPaidUsd: 0,
    plan: "yearly",
    startedAt: null,
    autoRenew: true,
    renewals: null,
  };

  it("prefers the explicit stripeStatus field", () => {
    expect(stripeStatusOf({ ...base, stripeStatus: "canceled" })).toBe("canceled");
  });

  it("falls back to a stripe:<status> lastEventType (old stored snapshots)", () => {
    expect(stripeStatusOf(base)).toBe("past_due");
    expect(stripeStatusOf({ ...base, lastEventType: "CANCELLATION" })).toBeNull();
  });

  it("ignores non-Stripe stores and null subs", () => {
    expect(stripeStatusOf({ ...base, store: "APP_STORE" })).toBeNull();
    expect(stripeStatusOf(null)).toBeNull();
    expect(isStripeRetrying(null)).toBe(false);
  });

  it("flags past_due and unpaid as retrying, nothing else", () => {
    expect(isStripeRetrying(base)).toBe(true);
    expect(isStripeRetrying({ ...base, stripeStatus: "unpaid" })).toBe(true);
    expect(isStripeRetrying({ ...base, lastEventType: "stripe:active" })).toBe(false);
    expect(isStripeRetrying({ ...base, lastEventType: "stripe:canceled" })).toBe(false);
  });
});

describe("describeUser (money-safety guidance)", () => {
  const pastDueSub: SubscriptionInfo = {
    store: "STRIPE",
    productId: null,
    transactionId: "si_Uw5YMRlKuhVHS7",
    originalTransactionId: "sub_1TwDNXJ6XuUawx9TxIqELJ0K",
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "stripe:past_due",
    lastEventAt: "2026-08-05T04:22:49.254Z",
    expiresAt: "2027-07-30T03:32:59.000Z",
    cancelReason: null,
    isActive: true,
    totalPaidUsd: 0,
    plan: "yearly",
    startedAt: "2026-07-23T03:32:59.000Z",
    autoRenew: true,
    renewals: null,
    stripeStatus: "past_due",
  };
  const baseCtx: UserContext = {
    appUserId: null,
    email: "customer@example.com",
    name: null,
    journeyStage: null,
    subscriptions: [pastDueSub],
    totalSpentUsd: 0,
    noAccount: true,
    sandboxOnly: false,
  };

  it("never calls a past_due sub safe — Maria's exact context", () => {
    // Snapshot from thread d5f5fa2b (2026-08-05): $0 collected, past_due,
    // mid-retry. The drafts said "you're safe"; this text must not.
    const text = describeUser({
      ...baseCtx,
      stripeFailedCharges: { count: 3, lastAt: "2026-08-04T09:00:00Z" },
    });
    expect(text).toContain("PAST DUE");
    expect(text).toContain("STILL RETRYING");
    expect(text).toContain("NEVER tell this customer they are safe");
    expect(text).toContain("3 FAILED charge attempt(s)");
    expect(text).not.toContain("cancelled/inactive");
    expect(text).not.toContain("never successfully charged (failed payment)");
  });

  it("still reassures plainly for a fully canceled $0 sub", () => {
    const text = describeUser({
      ...baseCtx,
      subscriptions: [
        {
          ...pastDueSub,
          isActive: false,
          autoRenew: false,
          lastEventType: "stripe:canceled",
          stripeStatus: "canceled",
        },
      ],
    });
    expect(text).toContain("CANCELLED (fully ended, will not bill again)");
    expect(text).toContain("genuinely means their card was never successfully charged");
    expect(text).not.toContain("NEVER tell this customer they are safe");
  });

  it("carries the past_due warning into matched-account contexts too", () => {
    const text = describeUser({
      ...baseCtx,
      noAccount: false,
      appUserId: "064474e9-a1a5-47e6-8fb8-73d8e2d332dc",
    });
    expect(text).toContain("PAST DUE");
    expect(text).toContain("NEVER tell this customer they are safe");
  });
});

describe("signature name intake", () => {
  // Real thread, 2026-08-01: header said only "Dr. Mijares", the body
  // signed "Lilia", and Stripe billed "Lilia A. Mijares" on a different
  // address entirely.
  const liliaBody =
    "I cancelled my subscription after the trial for a few days but I'm still\nbeing charged. Please reimburse and cancel it. I am no longer on the\nmedication due to an allergic reaction.\n\nThank you,\nLilia";

  it("reads the name off a two-line sign-off", () => {
    expect(extractSignatureNames(liliaBody)).toEqual(["Lilia"]);
  });

  it("reads an inline sign-off", () => {
    expect(extractSignatureNames("please cancel\n\nThanks, Steve May")).toEqual([
      "Steve May",
    ]);
  });

  it("ignores device footers and quoted replies", () => {
    expect(
      extractSignatureNames("cancel please\n\nSent from my iPhone"),
    ).toEqual([]);
    const quoted =
      "ok thanks\n\nOn Fri, Aug 1, 2026 at 9:00 AM Dan N <dan@dreamme.life> wrote:\n> Thanks,\n> Dan";
    expect(extractSignatureNames(quoted)).not.toContain("Dan");
  });

  it("does not mistake a sentence for a name", () => {
    expect(
      extractSignatureNames("I want a refund because it did not work."),
    ).toEqual([]);
  });

  it("combines a partial header name with the signature (the Lilia case)", () => {
    const names = mergeNameCandidates(
      ["Dr. Mijares"],
      extractSignatureNames(liliaBody),
    );
    expect(names).toContain("lilia mijares");
    // and that guess matches the Stripe billing name with a middle initial
    expect(nameMatches("lilia mijares", "Lilia A. Mijares")).toBe(true);
  });

  it("keeps a full header name usable on its own", () => {
    expect(mergeNameCandidates(["Steve MAY"], [])).toContain("steve may");
  });

  it("yields nothing when there is no usable name", () => {
    expect(mergeNameCandidates(["Melissa"], [])).toEqual([]);
    expect(mergeNameCandidates([null], [null])).toEqual([]);
  });
});

describe("Stripe name matching (Maybe this user?)", () => {
  it("matches a reordered, comma'd name (real: Orsagos, Kristin)", () => {
    expect(nameMatches("Orsagos, Kristin", "Kristin Orsagos")).toBe(true);
  });

  it("matches case and spacing differences (real: Steve MAY)", () => {
    expect(nameMatches("Steve MAY", "Steve May")).toBe(true);
    expect(nameMatches("deanna parr", "Deanna  Parr")).toBe(true);
  });

  it("never auto-suggests from a single token, however distinctive", () => {
    // A length heuristic can't separate a rare surname from a common
    // first name ("Melissa" is 7 chars), and a wrong auto-match here
    // points at the refund buttons. Single tokens go through the manual
    // search box instead, where the operator asserts intent.
    expect(nameMatches("Melissa", "Melissa Nguyen")).toBe(false);
    expect(nameMatches("Becky", "Becky Mitchell")).toBe(false);
    expect(nameMatches("Novinski", "Kristy Novinski")).toBe(false);
  });

  it("requires every sender token to appear", () => {
    expect(nameMatches("Kristy Novinski", "Kristy Alvarez")).toBe(false);
    expect(nameMatches("Jamie Rodriguez", "Jamie Rodriguez")).toBe(true);
  });

  it("drops honorifics and initials from the token set", () => {
    expect(nameTokens("Dr. Mijares")).toEqual(["mijares"]);
    expect(nameTokens("J. K. Rowling")).toEqual(["rowling"]);
  });

  it("handles empty and junk input safely", () => {
    expect(nameMatches(null, "Someone")).toBe(false);
    expect(nameMatches("Steve May", null)).toBe(false);
    expect(nameTokens("")).toEqual([]);
  });

  it("sanitises search input for PostgREST", () => {
    expect(sanitizeSearch("no,vin(ski)*%\\")).toBe("no vin ski");
    expect(sanitizeSearch("  spaced   out  ")).toBe("spaced out");
    expect(sanitizeSearch("x".repeat(200)).length).toBe(100);
  });
});

describe("appleRelayStatus / refund templates", () => {
  const ctx = (over: Partial<UserContext>): UserContext => ({
    appUserId: "u1",
    email: "user@example.com",
    name: null,
    journeyStage: null,
    subscriptions: [],
    totalSpentUsd: 0,
    noAccount: false,
    sandboxOnly: false,
    ...over,
  });
  const sub = (store: string): SubscriptionInfo => ({
    store: store as SubscriptionInfo["store"],
    productId: null,
    transactionId: null,
    originalTransactionId: null,
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "INITIAL_PURCHASE",
    lastEventAt: "2026-07-01T00:00:00Z",
    expiresAt: "2027-07-01T00:00:00Z",
    cancelReason: null,
    isActive: true,
    totalPaidUsd: 69.99,
    plan: "yearly",
    startedAt: "2026-07-01T00:00:00Z",
    autoRenew: true,
    renewals: 0,
  });

  it("confirms a private relay sender", () => {
    expect(appleRelayStatus("kpj5psbddn@privaterelay.appleid.com", null)).toBe("confirmed");
    expect(isAppleRelayAddress("X@PrivateRelay.AppleID.com ")).toBe(true);
    expect(isAppleRelayAddress("someone@gmail.com")).toBe(false);
  });

  it("confirms a resolved App Store subscriber", () => {
    expect(appleRelayStatus("jane@gmail.com", ctx({ subscriptions: [sub("APP_STORE")] }))).toBe(
      "confirmed",
    );
  });

  it("suspects a sender we could not match anywhere", () => {
    expect(appleRelayStatus("jane@gmail.com", ctx({ noAccount: true }))).toBe("suspected");
    expect(appleRelayStatus("jane@gmail.com", null)).toBe("suspected");
  });

  it("stays silent for users resolved to a store we can act on", () => {
    expect(appleRelayStatus("jane@gmail.com", ctx({ subscriptions: [sub("STRIPE")] }))).toBe("no");
    expect(appleRelayStatus("jane@gmail.com", ctx({ subscriptions: [sub("PLAY_STORE")] }))).toBe(
      "no",
    );
    // matched account, no subs on record — not an Apple guess
    expect(appleRelayStatus("jane@gmail.com", ctx({}))).toBe("no");
  });

  it("picks hedged copy when suspected, direct copy when confirmed", () => {
    const suspected = appleRefundTemplate("suspected");
    const confirmed = appleRefundTemplate("confirmed");
    expect(suspected).toMatch(/Hide My Email/);
    expect(suspected).toMatch(/Android or through our website/); // escape hatch
    expect(confirmed).not.toMatch(/Hide My Email/);
    for (const t of [suspected, confirmed]) {
      expect(t).toContain("https://reportaproblem.apple.com");
      expect(t.trimEnd().endsWith("Dan, co-founder of DreamMe")).toBe(true);
      expect(t).not.toMatch(/[—–]/); // Dan's voice: no em/en dashes
      // Brand voice is bubbly: every template carries real enthusiasm...
      expect((t.match(/!/g) ?? []).length).toBeGreaterThanOrEqual(2);
      // ...but never exclaims at the apology itself.
      expect(t).not.toMatch(/sorry[^.\n]*!/i);
    }
  });
});

describe("applyActionToContext", () => {
  const stripeSub: SubscriptionInfo = {
    store: "STRIPE",
    productId: null,
    transactionId: "si_1",
    originalTransactionId: "sub_abc",
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "INITIAL_PURCHASE",
    lastEventAt: "2026-07-17T00:00:00Z",
    expiresAt: "2027-07-17T00:00:00Z",
    cancelReason: null,
    isActive: true,
    totalPaidUsd: 69.99,
    plan: "yearly",
    startedAt: "2026-07-17T00:00:00Z",
    autoRenew: true,
    renewals: 0,
  };
  const ctx: UserContext = {
    appUserId: "u1",
    email: "x@y.com",
    name: null,
    journeyStage: null,
    subscriptions: [stripeSub],
    totalSpentUsd: 69.99,
    noAccount: false,
    sandboxOnly: false,
  };
  const at = "2026-07-27T20:00:00Z";

  it("cancel_now flips Active → closed immediately", () => {
    const out = applyActionToContext(ctx, {
      type: "stripe_cancel_now",
      subscriptionId: "sub_abc",
      at,
    })!;
    expect(out.subscriptions[0].isActive).toBe(false);
    expect(out.subscriptions[0].autoRenew).toBe(false);
    expect(out.subscriptions[0].expiresAt).toBe(at);
  });

  it("cancel_at_period_end keeps access but marks won't-renew", () => {
    const out = applyActionToContext(ctx, {
      type: "stripe_cancel_at_period_end",
      subscriptionId: "sub_abc",
      currentPeriodEnd: 1784678400,
      at,
    })!;
    expect(out.subscriptions[0].isActive).toBe(true);
    expect(out.subscriptions[0].autoRenew).toBe(false);
    expect(out.subscriptions[0].expiresAt).toBe(
      new Date(1784678400 * 1000).toISOString(),
    );
  });

  it("refund reduces the paid totals", () => {
    const out = applyActionToContext(ctx, {
      type: "stripe_refund",
      refundedCents: 6999,
      at,
    })!;
    expect(out.subscriptions[0].totalPaidUsd).toBe(0);
    expect(out.totalSpentUsd).toBe(0);
  });

  it("play refund+revoke closes the Google sub", () => {
    const play = { ...stripeSub, store: "PLAY_STORE" as const, originalTransactionId: "GPA.1" };
    const out = applyActionToContext(
      { ...ctx, subscriptions: [play] },
      { type: "rc_play_refund_revoke", at },
    )!;
    expect(out.subscriptions[0].isActive).toBe(false);
    expect(out.subscriptions[0].cancelReason).toBe("CUSTOMER_SUPPORT");
  });

  it("targets the exact sub_ match, falling back to first store match", () => {
    const two = {
      ...ctx,
      subscriptions: [
        { ...stripeSub, originalTransactionId: "sub_other" },
        { ...stripeSub, originalTransactionId: "sub_abc", totalPaidUsd: 10 },
      ],
    };
    const out = applyActionToContext(two, {
      type: "stripe_cancel_now",
      subscriptionId: "sub_abc",
      at,
    })!;
    expect(out.subscriptions[0].isActive).toBe(true); // untouched
    expect(out.subscriptions[1].isActive).toBe(false);
  });

  it("returns null when there is nothing to update", () => {
    expect(applyActionToContext(null, { type: "stripe_cancel_now", at })).toBeNull();
    expect(
      applyActionToContext(
        { ...ctx, subscriptions: [{ ...stripeSub, store: "APP_STORE" }] },
        { type: "stripe_cancel_now", at },
      ),
    ).toBeNull();
  });
});

describe("applyStripeStates", () => {
  const rcSub: SubscriptionInfo = {
    store: "STRIPE",
    productId: "prod_x",
    transactionId: "si_1",
    originalTransactionId: "si_1",
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "CANCELLATION",
    lastEventAt: "2026-07-25T00:00:00Z",
    expiresAt: "2027-07-25T00:00:00Z", // stale RC expiry
    cancelReason: "BILLING_ERROR",
    isActive: true, // RC never saw the cancel
    totalPaidUsd: 0,
    plan: "yearly",
    startedAt: "2026-07-17T00:00:00Z",
    autoRenew: false,
    renewals: 0,
  };

  it("closes a sub Stripe says is canceled even when RC missed it (Alyssa)", () => {
    const [out] = applyStripeStates(
      [rcSub],
      [
        {
          itemId: "si_1",
          status: "canceled",
          cancelAtPeriodEnd: false,
          currentPeriodEnd: 1785095047,
          endedAt: 1785179700,
        },
      ],
    );
    expect(out.isActive).toBe(false);
    expect(out.autoRenew).toBe(false);
    expect(out.expiresAt).toBe(new Date(1785179700 * 1000).toISOString());
    expect(out.lastEventType).toBe("stripe:canceled");
  });

  it("matches the lone stripe sub even when item ids differ", () => {
    const [out] = applyStripeStates(
      [{ ...rcSub, transactionId: "si_other" }],
      [{ itemId: "si_new", status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: 1785095047, endedAt: null }],
    );
    expect(out.isActive).toBe(true);
    expect(out.autoRenew).toBe(false); // cancel_at_period_end → won't renew
  });

  it("leaves non-Stripe subs and unmatched subs alone", () => {
    const apple = { ...rcSub, store: "APP_STORE" as const };
    const [out] = applyStripeStates(
      [apple],
      [{ itemId: "si_1", status: "canceled", cancelAtPeriodEnd: false, currentPeriodEnd: null, endedAt: null }],
    );
    expect(out.isActive).toBe(true);
  });

  it("keeps a past_due sub ALIVE and marks its status (Maria)", () => {
    // 2026-08-05: her trial converted, the card declined, Stripe was mid-
    // retry — past_due must never read as "over".
    const [out] = applyStripeStates(
      [rcSub],
      [
        {
          itemId: "si_1",
          status: "past_due",
          cancelAtPeriodEnd: false,
          currentPeriodEnd: 1785095047,
          endedAt: null,
        },
      ],
    );
    expect(out.isActive).toBe(true);
    expect(out.autoRenew).toBe(true);
    expect(out.stripeStatus).toBe("past_due");
    expect(out.lastEventType).toBe("stripe:past_due");
  });
});

describe("overrideStripeTotals", () => {
  const base = {
    store: "STRIPE" as const,
    productId: null,
    transactionId: "si_1",
    originalTransactionId: "si_1",
    periodType: "NORMAL",
    isTrial: false,
    lastEventType: "CANCELLATION",
    lastEventAt: "2026-07-25T00:00:00Z",
    expiresAt: "2027-07-25T00:00:00Z",
    cancelReason: "BILLING_ERROR",
    isActive: true,
    totalPaidUsd: 0,
    plan: "yearly",
    startedAt: "2026-07-17T00:00:00Z",
    autoRenew: false,
    renewals: 0,
  };

  it("replaces the RC $0 with Stripe's collected total (Alyssa's case)", () => {
    const { subscriptions, totalSpentUsd } = overrideStripeTotals([base], 0, 69.99);
    expect(subscriptions[0].totalPaidUsd).toBe(69.99);
    expect(totalSpentUsd).toBe(69.99);
  });

  it("replaces rather than adds when RC already counted some Stripe money", () => {
    const { totalSpentUsd } = overrideStripeTotals(
      [{ ...base, totalPaidUsd: 69.99 }],
      99.98, // 69.99 stripe + 29.99 from an old Apple sub
      69.99,
    );
    expect(totalSpentUsd).toBeCloseTo(99.98);
  });

  it("reflects refunds (Stripe net lower than RC's sum)", () => {
    const { subscriptions, totalSpentUsd } = overrideStripeTotals(
      [{ ...base, totalPaidUsd: 69.99 }],
      69.99,
      0, // fully refunded in Stripe
    );
    expect(subscriptions[0].totalPaidUsd).toBe(0);
    expect(totalSpentUsd).toBe(0);
  });

  it("puts the customer total on one sub, never double counting", () => {
    const { subscriptions, totalSpentUsd } = overrideStripeTotals(
      [base, { ...base, transactionId: "si_2", originalTransactionId: "si_2" }],
      0,
      69.99,
    );
    expect(subscriptions.map((s) => s.totalPaidUsd)).toEqual([69.99, 0]);
    expect(totalSpentUsd).toBe(69.99);
  });

  it("leaves non-Stripe users untouched", () => {
    const apple = { ...base, store: "APP_STORE" as const, totalPaidUsd: 39.99 };
    const res = overrideStripeTotals([apple], 39.99, 0);
    expect(res.subscriptions[0].totalPaidUsd).toBe(39.99);
    expect(res.totalSpentUsd).toBe(39.99);
  });
});

describe("deriveSubscriptions", () => {
  const base = {
    store: "STRIPE",
    environment: "PRODUCTION",
    product_id: "prod_x",
    period_type: "TRIAL",
    transaction_id: "si_1",
    original_transaction_id: "si_1",
    cancel_reason: null,
  };

  it("derives an active trial from an INITIAL_PURCHASE", () => {
    const future = new Date(Date.now() + 3 * 86400_000).toISOString();
    const { subscriptions } = deriveSubscriptions([
      { ...base, type: "INITIAL_PURCHASE", event_at: "2026-07-20T00:00:00Z", price_usd: 0, expiration_at: future },
    ]);
    expect(subscriptions).toHaveLength(1);
    expect(subscriptions[0].isTrial).toBe(true);
    expect(subscriptions[0].isActive).toBe(true);
    expect(subscriptions[0].store).toBe("STRIPE");
  });

  it("sums payments and subtracts support refunds", () => {
    const past = "2026-01-01T00:00:00Z";
    const { totalSpentUsd } = deriveSubscriptions([
      { ...base, period_type: "NORMAL", type: "INITIAL_PURCHASE", event_at: "2025-11-01T00:00:00Z", price_usd: 15, expiration_at: past },
      { ...base, period_type: "NORMAL", type: "RENEWAL", event_at: "2025-12-01T00:00:00Z", price_usd: 15, expiration_at: past },
      { ...base, period_type: "NORMAL", type: "CANCELLATION", event_at: "2025-12-05T00:00:00Z", price_usd: 15, cancel_reason: "CUSTOMER_SUPPORT", expiration_at: past },
    ]);
    expect(totalSpentUsd).toBe(15);
  });

  it("ignores sandbox events and flags sandboxOnly", () => {
    const { subscriptions, sandboxOnly } = deriveSubscriptions([
      { ...base, environment: "SANDBOX", type: "INITIAL_PURCHASE", event_at: "2026-07-20T00:00:00Z", price_usd: 0, expiration_at: null },
    ]);
    expect(subscriptions).toHaveLength(0);
    expect(sandboxOnly).toBe(true);
  });

  it("groups multiple subscriptions by original transaction", () => {
    const past = "2026-01-01T00:00:00Z";
    const { subscriptions } = deriveSubscriptions([
      { ...base, type: "INITIAL_PURCHASE", event_at: "2025-10-01T00:00:00Z", price_usd: 0, expiration_at: past },
      { ...base, store: "APP_STORE", transaction_id: "t2", original_transaction_id: "t2", type: "INITIAL_PURCHASE", event_at: "2026-07-01T00:00:00Z", price_usd: 0, expiration_at: past },
    ]);
    expect(subscriptions).toHaveLength(2);
    // newest activity first
    expect(subscriptions[0].store).toBe("APP_STORE");
  });
});

describe("buildTrelloCard", () => {
  const thread = (over: Partial<SupportThreadRow> = {}): SupportThreadRow => ({
    id: "11111111-2222-3333-4444-555555555555",
    source: "email",
    channel: null,
    status: "new",
    snoozed_until: null,
    unread: true,
    subject: "Feature idea",
    counterpart_email: "lamija.travels@gmail.com",
    counterpart_name: "Lilia",
    category: "feedback",
    urgency: "normal",
    resolved_app_user_id: null,
    resolved_store: null,
    user_context: null,
    triage: null,
    feedback_id: null,
    last_message_at: "2026-08-02T10:00:00Z",
    last_inbound_at: "2026-08-02T10:00:00Z",
    created_at: "2026-08-02T10:00:00Z",
    updated_at: "2026-08-02T10:00:00Z",
    ...over,
  });
  const url = "https://dash.example/?tab=support&thread=11111111-2222-3333-4444-555555555555";

  it("prefers the triage summary as the title, then subject, then the email", () => {
    expect(
      cardTitle(
        thread({
          triage: {
            is_spam: false,
            classification: "feedback",
            urgency: "normal",
            summary: "Wants a weekly weigh-in reminder",
          },
        }),
      ),
    ).toBe("Wants a weekly weigh-in reminder");
    expect(cardTitle(thread())).toBe("Feature idea");
    expect(cardTitle(thread({ subject: null }))).toBe(
      "Support request from lamija.travels@gmail.com",
    );
  });

  it("never returns an empty title — Trello rejects those", () => {
    const t = cardTitle(thread({ subject: "  ", counterpart_email: null }));
    expect(t).toBe("Support request");
  });

  it("truncates a long title to 100 chars", () => {
    const t = cardTitle(thread({ subject: "x".repeat(300) }));
    expect(t).toHaveLength(100);
    expect(t.endsWith("…")).toBe(true);
  });

  it("puts the sender's email and the thread link in the description", () => {
    const { desc } = buildTrelloCard({
      thread: thread(),
      inboundBody: "Could you add a weekly weigh-in reminder?",
      threadUrl: url,
    });
    expect(desc).toContain("lamija.travels@gmail.com");
    expect(desc).toContain("Lilia");
    expect(desc).toContain(`[Open in Support Inbox](${url})`);
    expect(desc).toContain("> Could you add a weekly weigh-in reminder?");
  });

  it("keeps only the author's words, not the quoted reply chain", () => {
    const { desc } = buildTrelloCard({
      thread: thread(),
      inboundBody:
        "Any chance of a food-noise tracker?\n\nOn Sat, Aug 1, 2026 at 9:02 AM Dan <dan@dreamme.life> wrote:\n> Thanks for writing in!\n> Dan",
      threadUrl: url,
    });
    expect(desc).toContain("food-noise tracker");
    expect(desc).not.toContain("Thanks for writing in");
    expect(desc).not.toContain("dan@dreamme.life");
  });

  it("caps a runaway body so the card stays readable", () => {
    const { desc } = buildTrelloCard({
      thread: thread(),
      inboundBody: "y".repeat(9000),
      threadUrl: url,
    });
    expect(desc).toContain("…");
    expect(desc.length).toBeLessThan(4400);
  });

  it("still builds a usable card when the message body is empty", () => {
    const { name, desc } = buildTrelloCard({
      thread: thread(),
      inboundBody: null,
      threadUrl: url,
    });
    expect(name).toBe("Feature idea");
    expect(desc).toContain("lamija.travels@gmail.com");
    expect(desc).toContain(url);
  });

  it("prefers the linked Stripe billing name over the From display name", () => {
    // Cross-email senders get their real name only after a "Maybe this
    // user?" link — that's the name worth carrying onto the board.
    const ctxThread = thread({
      user_context: {
        appUserId: null,
        email: "lamija.travels@gmail.com",
        name: "Lilia A. Mijares",
        journeyStage: null,
        subscriptions: [],
        totalSpentUsd: 0,
        noAccount: true,
        sandboxOnly: false,
        linkedStripeCustomerId: "cus_x",
      },
    });
    expect(senderLabel(ctxThread)).toBe(
      "Lilia A. Mijares <lamija.travels@gmail.com>",
    );
  });

  it("degrades to whichever half of the identity exists", () => {
    expect(senderLabel(thread({ counterpart_name: null }))).toBe(
      "lamija.travels@gmail.com",
    );
    expect(
      senderLabel(thread({ counterpart_email: null, counterpart_name: null })),
    ).toBe("unknown sender");
  });
});

describe("buildFeatureRequest", () => {
  const thread = (over: Partial<SupportThreadRow> = {}): SupportThreadRow => ({
    id: "11111111-2222-3333-4444-555555555555",
    source: "email",
    channel: null,
    status: "new",
    snoozed_until: null,
    unread: true,
    subject: "Feature idea",
    counterpart_email: "lamija.travels@gmail.com",
    counterpart_name: "Lilia",
    category: "feedback",
    urgency: "normal",
    resolved_app_user_id: null,
    resolved_store: null,
    user_context: null,
    triage: null,
    feedback_id: null,
    last_message_at: "2026-08-02T10:00:00Z",
    last_inbound_at: "2026-08-02T10:00:00Z",
    created_at: "2026-08-02T10:00:00Z",
    updated_at: "2026-08-02T10:00:00Z",
    ...over,
  });
  const url = "https://dash.example/?tab=support&thread=11111111-2222-3333-4444-555555555555";

  it("puts the email in submitter_email, not buried in the prose", () => {
    // feature_requests has a dedicated column the tab filters on, so the
    // address belongs there rather than in the description body.
    const fr = buildFeatureRequest({
      thread: thread(),
      inboundBody: "Could you add a weekly weigh-in reminder?",
      threadUrl: url,
    });
    expect(fr.submitter_email).toBe("lamija.travels@gmail.com");
    expect(fr.status).toBe("new");
    expect(fr.title).toBe("Feature idea");
    expect(fr.description).toContain("weekly weigh-in reminder");
    expect(fr.description).toContain(`Support thread: ${url}`);
  });

  it("carries the Trello card link when one was just created", () => {
    const fr = buildFeatureRequest({
      thread: thread(),
      inboundBody: "add dark mode please",
      threadUrl: url,
      cardUrl: "https://trello.com/c/abc12345",
    });
    expect(fr.description).toContain("Trello: https://trello.com/c/abc12345");
  });

  it("omits the Trello line when the card link is missing", () => {
    const fr = buildFeatureRequest({
      thread: thread(),
      inboundBody: "add dark mode please",
      threadUrl: url,
    });
    expect(fr.description).not.toContain("Trello:");
  });

  it("nulls submitter_email rather than writing an empty string", () => {
    // The ingest route's zod schema coerces "" to null; the column is
    // nullable, and an empty string would defeat any filter on it.
    const fr = buildFeatureRequest({
      thread: thread({ counterpart_email: null }),
      inboundBody: "hi",
      threadUrl: url,
    });
    expect(fr.submitter_email).toBeNull();
  });

  it("strips the quoted reply chain, same as the card", () => {
    const fr = buildFeatureRequest({
      thread: thread(),
      inboundBody:
        "Any chance of a food-noise tracker?\n\nOn Sat, Aug 1, 2026 at 9:02 AM Dan <dan@dreamme.life> wrote:\n> Thanks for writing in!",
      threadUrl: url,
    });
    expect(fr.description).toContain("food-noise tracker");
    expect(fr.description).not.toContain("Thanks for writing in");
  });
});

describe("storeGuidance: no account matched", async () => {
  const { storeGuidance, UNKNOWN_STORE_GUIDANCE } = await import(
    "@/lib/support/triage"
  );
  it("gives both Apple and Google Play cancel steps instead of asking which platform", () => {
    const g = storeGuidance(null);
    expect(g).toBe(UNKNOWN_STORE_GUIDANCE);
    expect(g).toContain("Settings app");
    expect(g).toContain("Play Store app");
    expect(g).toMatch(/must NOT ask them which platform/);
    expect(g).toContain("If you signed up using Apple");
    expect(g).toContain("If you signed up using Google Play");
    expect(g).toContain("cancelling stops the next renewal");
  });
});

describe("FREE_VERSION_GUIDANCE: the Meet Sushi first link", async () => {
  const { FREE_VERSION_GUIDANCE } = await import("@/lib/support/triage");
  const { readFileSync } = await import("node:fs");
  it("names the link as it appears on the paywall and where it sits", () => {
    expect(FREE_VERSION_GUIDANCE).toContain('"... or meet Sushi first!"');
    expect(FREE_VERSION_GUIDANCE).toContain("under the Start trial button");
    expect(FREE_VERSION_GUIDANCE).toContain("Delete Account");
  });
  it("is scoped to cases where it helps, never a dodge", () => {
    expect(FREE_VERSION_GUIDANCE).toMatch(/stuck on, or can't get past, the paywall/);
    expect(FREE_VERSION_GUIDANCE).toMatch(/Do NOT mention it to someone who is already subscribed/);
    expect(FREE_VERSION_GUIDANCE).toMatch(/Never claim the free version includes any particular feature/);
  });
  it("is part of the drafting system prompt", () => {
    const src = readFileSync("src/lib/support/triage.ts", "utf8");
    expect(src).toMatch(/\$\{FREE_VERSION_GUIDANCE\}\s+Voice examples/);
  });
});

describe("cleanDraft: plain-text replies", async () => {
  const { cleanDraft } = await import("@/lib/support/triage");
  it("strips markdown bold so asterisks never reach the customer", () => {
    const out = cleanDraft("Hi Jo!\n\n**If you signed up using Apple (iPhone or iPad):**\n1. Settings app");
    expect(out).toContain("If you signed up using Apple (iPhone or iPad):");
    expect(out).not.toContain("*");
  });
});
