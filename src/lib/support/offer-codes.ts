/**
 * Support Inbox — one-time App Store offer codes. Two offers share one
 * table, told apart by offer_name:
 *  - Yearly Special ($39.99/yr) for iPhone users who ask for a discount.
 *  - Pearl Pack (550 pearls, com.dreamme.pearls.550) as a thank-you for
 *    feedback, added to whatever reply Dan is writing.
 *
 * Two questions decide whether a thread gets the "Send a Yearly Special
 * code" card:
 *  - did they ask for a discount? Triage sets `discount_request`; threads
 *    triaged before that flag existed fall back to a keyword scan of what
 *    the customer wrote.
 *  - are they on iPhone? Codes only redeem in the App Store, so a Google
 *    Play or web subscriber would get a link that does nothing for them.
 *
 * Despite the name, the "Yearly Special" codes are the ASC offer "DreamMe
 * Life Yearly Special (Discounted) - $40" on the regular Yearly product
 * (6755980474), in the same group as Monthly/Quarterly. Redeeming replaces
 * a current plan rather than adding a second one, so nobody has to cancel
 * first. (The separate "Yearly Special" product in the "DreamMe Special"
 * group has no one-time code batches.)
 *
 * Every batch expires (ASC expirationDate, stored as expires_on). The claim
 * function never hands out an expired code: the first batch imported here,
 * 482615, had expired on 2026-09-28 before it was loaded.
 *
 * Pure — unit-tested. Keep free of server-only imports (the client uses it).
 */
import { isAppleRelayAddress } from "./apple-relay";
import { messageText } from "./email-text";
import type { SupportMessageRow, SupportThreadRow, UserContext } from "./types";

export const YEARLY_SPECIAL = "Yearly Special";
export const YEARLY_SPECIAL_PRICE = "$39.99";
export const YEARLY_REGULAR_PRICE = "$69.99";
/**
 * What the code is measured against in the reply: a year on the monthly plan
 * (12 x $14.99 = $179.88), the same base the app's paywall uses for its
 * yearly badge and the one MeAgain uses for the same $39.99 deal. Against the
 * $69.99 yearly it is only 43%, which didn't feel like a steal (Dan,
 * 2026-11-21). $14.99 is the US iOS monthly list price; the $19.99 test arm
 * only makes the real gap bigger, so this stays the conservative figure.
 */
export const MONTHLY_PRICE_USD = 14.99;
const YEARLY_SPECIAL_USD = 39.99;
const usd = (n: number) => `$${n.toFixed(2)}`;
export const MONTHLY_YEAR_PRICE = usd(MONTHLY_PRICE_USD * 12); // $179.88
export const YEARLY_SPECIAL_PER_MONTH = usd(YEARLY_SPECIAL_USD / 12); // $3.33
export const YEARLY_SPECIAL_PERCENT_OFF = Math.round(
  ((MONTHLY_PRICE_USD * 12 - YEARLY_SPECIAL_USD) / (MONTHLY_PRICE_USD * 12)) * 100,
); // 78
export const PEARL_PACK = "Pearl Pack";
export const PEARL_PACK_PEARLS = 550;

export type OfferName = typeof YEARLY_SPECIAL | typeof PEARL_PACK;
export const OFFER_NAMES: OfferName[] = [YEARLY_SPECIAL, PEARL_PACK];

export function isOfferName(v: unknown): v is OfferName {
  return OFFER_NAMES.includes(v as OfferName);
}

/**
 * As of 2026-10-30 the app credits pearls only inside its own buy button
 * (PearlPackModal -> earnPearls after purchasePackage). A pack redeemed
 * from an App Store code is a real transaction that nothing turns into
 * pearls, so the card warns before inserting one. Flip to true once the app
 * (or the rc-webhook) credits redeemed packs.
 */
export const PEARL_CODES_CREDIT_PEARLS = false;

export interface OfferCodeRow {
  code: string;
  redeem_url: string;
  offer_name: string;
  batch: string | null;
  position: number;
  used_at: string | null;
  thread_id: string | null;
  used_by_email: string | null;
  used_by_name: string | null;
  note: string | null;
  /** last day the batch redeems (ASC expirationDate), YYYY-MM-DD */
  expires_on?: string | null;
  created_at: string;
}

/** True once the code's batch is past its App Store expiration date. */
export function isExpiredCode(
  c: Pick<OfferCodeRow, "expires_on">,
  today: string = new Date().toISOString().slice(0, 10),
): boolean {
  return !!c.expires_on && c.expires_on < today;
}

export interface OfferCodeCounts {
  total: number;
  used: number;
  free: number;
}

export type MessageLike = Pick<SupportMessageRow, "direction" | "body_text" | "body_html">;

/** What the customer wrote, with our quoted replies cut off. */
export function inboundText(messages: MessageLike[]): string {
  return messages
    .filter((m) => m.direction === "inbound")
    .map((m) => {
      const text = messageText(m.body_text, m.body_html) ?? "";
      // Drop the "On <date>, Dan wrote:" chain: our own offer must not
      // count as the customer asking.
      const cut = text.search(/^\s*(On .{4,120}wrote:|>)/m);
      return cut >= 0 ? text.slice(0, cut) : text;
    })
    .join("\n");
}

const DISCOUNT_RE =
  /\b(discount|promo(tion(al)?)?( code)?|coupon|offer code|loyalty|retention offer|cheaper|more affordable|afford|too expensive|getting expensive|becoming expensive|lower (the )?price|reduced price|special (price|pricing|offer|deal)|any deals?)\b/i;

export function askedForDiscount(
  thread: Pick<SupportThreadRow, "triage">,
  messages: MessageLike[],
): boolean {
  if (thread.triage?.is_spam) return false;
  if (thread.triage?.discount_request === true) return true;
  return DISCOUNT_RE.test(inboundText(messages));
}

export type IphoneSignal =
  | { ios: "yes"; reason: string }
  | { ios: "no"; reason: string }
  | { ios: "unknown"; reason: string };

/**
 * Best evidence for "downloaded DreamMe on an iPhone". A resolved store wins
 * over everything else; the mail-client signature is the fallback that
 * covers non-subscribers and senders we could not match to an account.
 */
export function iphoneSignal(
  thread: Pick<SupportThreadRow, "counterpart_email" | "resolved_store" | "user_context">,
  messages: MessageLike[],
): IphoneSignal {
  const subs = thread.user_context?.subscriptions ?? [];
  if (thread.resolved_store === "APP_STORE" || subs.some((s) => s.store === "APP_STORE")) {
    return { ios: "yes", reason: "App Store subscription" };
  }
  if (isAppleRelayAddress(thread.counterpart_email) || isAppleRelayAddress(thread.user_context?.email)) {
    return { ios: "yes", reason: "Apple Hide My Email address" };
  }
  if (thread.resolved_store === "PLAY_STORE" || subs.some((s) => s.store === "PLAY_STORE")) {
    return { ios: "no", reason: "Google Play subscriber" };
  }
  if (thread.resolved_store === "STRIPE" || subs.some((s) => s.store === "STRIPE")) {
    return { ios: "no", reason: "web (Stripe) subscriber" };
  }
  if (/Sent from my iP(hone|ad)/i.test(inboundText(messages))) {
    return { ios: "yes", reason: '"Sent from my iPhone"' };
  }
  return { ios: "unknown", reason: "no store or device on record" };
}

/** "yes" = has a live sub, "maybe" = we can't tell, "no" = nothing live. */
function subscribedNow(ctx: UserContext | null): "yes" | "maybe" | "no" {
  if (!ctx || ctx.noAccount) return "maybe";
  return ctx.subscriptions.some((s) => s.isActive && s.autoRenew !== false) ? "yes" : "no";
}

export function firstName(
  thread: Pick<SupportThreadRow, "counterpart_name" | "user_context">,
  messages: MessageLike[],
  draftBodies: string[] = [],
): string | null {
  const greeted = (text: string): string | null => {
    const hi = /^\s*Hi ([A-Z][A-Za-z'-]+)[!,]/.exec(text);
    return hi && hi[1] !== "there" ? hi[1] : null;
  };
  // The name Dan already greeted them with wins: "Jenn McQuaid" on the
  // header signs her mail "Jennifer", and the reply should match his.
  for (const m of [...messages].reverse()) {
    if (m.direction !== "outbound") continue;
    const name = greeted(messageText(m.body_text, m.body_html) ?? "");
    if (name) return name;
  }
  const raw = thread.user_context?.name || thread.counterpart_name || "";
  const first = raw.trim().split(/\s+/)[0] ?? "";
  // Skip handles and placeholders ("joejenmc", "K.") that read oddly.
  if (/^[A-Za-z][A-Za-z'-]{1,}$/.test(first)) return first[0].toUpperCase() + first.slice(1);
  // No usable name on the thread (a bare address with no account): the AI
  // drafts sitting beside this reply may have worked one out.
  for (const body of draftBodies) {
    const name = greeted(body);
    if (name) return name;
  }
  return null;
}

const SIGNOFF = "Dan, co-founder of DreamMe";

function redeemSteps(code: Pick<OfferCodeRow, "code">): string {
  return `Just open that link on your iPhone and Apple will walk you through it. You can also open the App Store, tap your profile picture, then "Redeem Gift Card or Code", and enter ${code.code}.`;
}

/**
 * "since March", or "for over a year". Null under two months, where saying
 * how long they've been with us would sound odd.
 */
function tenurePhrase(ctx: UserContext | null, now: Date): string | null {
  const created = ctx?.accountCreatedAt ? new Date(ctx.accountCreatedAt) : null;
  if (!created || Number.isNaN(created.getTime())) return null;
  const months =
    (now.getUTCFullYear() - created.getUTCFullYear()) * 12 + now.getUTCMonth() - created.getUTCMonth();
  if (months < 2) return null;
  if (months >= 12) return "for over a year";
  return `since ${created.toLocaleString("en-US", { month: "long", timeZone: "UTC" })}`;
}

/**
 * The reply that hands over one code. Dan's support voice: "Hi <Name>!",
 * warm, short, no em dashes, signed "Dan, co-founder of DreamMe".
 *
 * It has to make the code feel worth using, and everything it claims has to
 * stay true. The rarity is about the CODE: one-time, handed out one by one
 * from a limited batch (23 assigned as of 2026-11-06). Never say the PRICE is
 * exclusive or the lowest: $39.99 is also the app's Yearly Special plan and
 * the cancel-flow save offer, and "$30 Yearly" codes exist. No deadlines
 * either: nothing enforces one, and the batch runs until 2027-04-29.
 *
 * The percent is measured against a year at the regular monthly price
 * ($179.88 -> 78% off), not the $69.99 yearly (43%), and the copy names that
 * $14.99 price: some long-time monthly subscribers still pay less from before
 * the 2026-06-29 raise, so "a year of monthly costs you $179.88" could be
 * false for them while "at our regular $14.99" never is.
 */
export function offerCodeReply(
  thread: Pick<SupportThreadRow, "counterpart_name" | "user_context">,
  code: Pick<OfferCodeRow, "code" | "redeem_url">,
  messages: MessageLike[] = [],
  draftBodies: string[] = [],
  now: Date = new Date(),
): string {
  const name = firstName(thread, messages, draftBodies);
  const subscribed = subscribedNow(thread.user_context);
  // Dan's sent-mail voice: short, comma-joined, ":)" and "&", one warm line
  // about the small team at the end. Not a stack of earnest sentences.
  const scarcity = `We don't usually hand these out, but I keep some one-time codes`;
  let opener: string;
  if (subscribed === "yes") {
    const tenure = tenurePhrase(thread.user_context, now);
    const loyalty = tenure ? `You've been with us ${tenure} and that means a lot to us.` : `Having you with us means a lot.`;
    opener = `Of course! ${loyalty} ${scarcity} for people like you, and this one's yours :)`;
  } else {
    opener = `Of course! ${scarcity} for people who write in, and this one's yours :)`;
  }
  // Same subscription group as Monthly/Quarterly: the code swaps their plan.
  const switchLine =
    subscribed === "yes"
      ? `No need to cancel your current plan first! Redeeming switches you over to yearly, so you won't get billed for both.`
      : subscribed === "maybe"
        ? `If you're on a monthly or quarterly plan right now, no need to cancel it first! Redeeming switches you over to yearly, so you won't get billed for both.`
        : null;
  return [
    `Hi ${name ?? "there"}!`,
    opener,
    `It's good for ${YEARLY_SPECIAL_PERCENT_OFF}% off! Normally a year on our ${usd(MONTHLY_PRICE_USD)} monthly plan comes to ${MONTHLY_YEAR_PRICE}, and with this code your first year is just ${YEARLY_SPECIAL_PRICE}, about ${YEARLY_SPECIAL_PER_MONTH} a month. Here's your link:`,
    code.redeem_url,
    redeemSteps(code),
    switchLine,
    `If anything looks off, just reply here and I'll sort it out. We're a super small team & your support means the world to us!`,
    SIGNOFF,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Add a Pearl Pack thank-you to the reply Dan is already writing (his own
 * text or an AI draft), just above the sign-off. With nothing written yet it
 * returns a short standalone thank-you. Running it twice with the same code
 * changes nothing.
 */
export function addPearlPackToReply(
  base: string,
  thread: Pick<SupportThreadRow, "counterpart_name" | "user_context">,
  code: Pick<OfferCodeRow, "code" | "redeem_url">,
  messages: MessageLike[] = [],
): string {
  if (base.includes(code.redeem_url)) return base;
  const gift = [
    `As a little thank you for your feedback, here's a free bag of ${PEARL_PACK_PEARLS} pearls to spend in the shop:`,
    code.redeem_url,
    redeemSteps(code),
  ].join("\n\n");

  const text = base.trim();
  if (!text) {
    const name = firstName(thread, messages);
    return [
      `Hi ${name ?? "there"}!`,
      `Thank you so much for taking the time to share your feedback, it genuinely helps us make DreamMe better!`,
      gift,
      SIGNOFF,
    ].join("\n\n");
  }
  const at = text.lastIndexOf(SIGNOFF);
  if (at < 0) return `${text}\n\n${gift}`;
  const before = text.slice(0, at).trimEnd();
  return `${before}\n\n${gift}\n\n${text.slice(at)}`;
}
