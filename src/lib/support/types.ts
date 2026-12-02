/**
 * Support Inbox — shared row/domain types used by both the API routes and the
 * client components. Keep this file free of server-only imports.
 */

import type { FeedbackMeta } from "./feedback-context";
import type { OfferCodeRow } from "./offer-codes";
import type { OfferRedemption } from "./offer-redemptions";

export type ThreadSource = "email" | "feedback";
export type ThreadStatus =
  | "new"
  | "drafts_ready"
  | "waiting_user"
  | "closed"
  | "ignored";
export type ThreadCategory =
  | "refund_request"
  | "cancel_trial"
  | "question"
  | "feedback"
  | "other";
export type Store = "STRIPE" | "PLAY_STORE" | "APP_STORE";

export interface SupportThreadRow {
  id: string;
  source: ThreadSource;
  channel: string | null;
  status: ThreadStatus;
  snoozed_until: string | null;
  unread: boolean;
  subject: string | null;
  counterpart_email: string | null;
  counterpart_name: string | null;
  category: ThreadCategory | null;
  urgency: "low" | "normal" | "high" | null;
  resolved_app_user_id: string | null;
  resolved_store: Store | null;
  user_context: UserContext | null;
  triage: TriageResult | null;
  feedback_id: string | null;
  /** set by "Move to Feature requests"; see inFeatureRequestFolder */
  feature_request_moved_at?: string | null;
  last_message_at: string;
  last_inbound_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportMessageRow {
  id: string;
  thread_id: string;
  direction: "inbound" | "outbound";
  via: "email" | "feedback";
  message_id: string | null;
  in_reply_to: string | null;
  references_ids: string[];
  from_email: string | null;
  /** sender display name as it arrived (From header / feedback user_name) */
  from_name: string | null;
  to_email: string | null;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
  attachments: AttachmentInfo[] | null;
  imap_uid: number | null;
  sent_at: string;
  created_at: string;
}

export interface AttachmentInfo {
  filename?: string;
  contentType?: string;
  size?: number;
  /** consumer-storage URL for in-app feedback screenshots */
  url?: string;
}

export interface SupportDraftRow {
  id: string;
  thread_id: string;
  generation: number;
  variant: number;
  body: string;
  model: string | null;
  status: "proposed" | "edited" | "sent" | "discarded";
  created_at: string;
  updated_at: string;
}

/** Mutating subscription actions (stripe_lookup is read-only, never logged). */
export type SubscriptionActionType =
  | "stripe_cancel_at_period_end"
  | "stripe_cancel_now"
  | "stripe_refund"
  | "rc_play_refund_revoke";

/**
 * Everything the audit log locks after one success. Trello card creation
 * isn't a subscription action — it touches no money and no store — but it
 * shares the "don't do this twice" machinery.
 */
export type SupportActionType = SubscriptionActionType | "trello_create_card";

export interface SupportActionRow {
  id: string;
  thread_id: string | null;
  app_user_id: string | null;
  store: string | null;
  action_type: string;
  request: Record<string, unknown> | null;
  response: Record<string, unknown> | null;
  status: "success" | "error";
  error: string | null;
  created_at: string;
}

/** One RC subscription group (grouped by original_transaction_id). */
export interface SubscriptionInfo {
  store: Store | string;
  productId: string | null;
  /** Stripe: si_… subscription item id; Apple/Google: store transaction id */
  transactionId: string | null;
  originalTransactionId: string | null;
  periodType: string | null; // TRIAL | NORMAL | INTRO
  isTrial: boolean;
  /** latest lifecycle event type seen (INITIAL_PURCHASE, CANCELLATION, …) */
  lastEventType: string;
  lastEventAt: string;
  expiresAt: string | null;
  cancelReason: string | null;
  /** true when expiration is in the future */
  isActive: boolean;
  totalPaidUsd: number;
  /** yearly | quarterly | monthly | weekly | null when underivable */
  plan: string | null;
  /** original purchase date (subscription age) */
  startedAt: string | null;
  /** free-trial window — Stripe only; null when never trialed or unknown */
  trialStartedAt?: string | null;
  trialEndsAt?: string | null;
  autoRenew: boolean | null;
  renewals: number | null;
  /**
   * Raw Stripe subscription status (trialing | active | past_due | unpaid |
   * canceled | …) when the state came from Stripe itself. past_due/unpaid
   * matter: the subscription is NOT over — Stripe is still retrying the
   * card, and "inactive" was exactly the misread that told a past_due
   * customer she was safe (Maria M., 2026-08-05). Older stored contexts
   * carry the same fact in lastEventType ("stripe:past_due").
   */
  stripeStatus?: string | null;
}

export interface UserContext {
  appUserId: string | null;
  email: string | null;
  name: string | null;
  journeyStage: string | null;
  subscriptions: SubscriptionInfo[];
  totalSpentUsd: number;
  /** true when the email matched no consumer user */
  noAccount: boolean;
  /** true when only sandbox rc_events exist for this user */
  sandboxOnly: boolean;
  /** Supabase auth account creation (account age) */
  accountCreatedAt?: string | null;
  /** last app sign-in */
  lastSeenAt?: string | null;
  /**
   * Set when a human linked this thread to a Stripe customer by name
   * ("Maybe this user?"), because the sender emailed from an address that
   * matches no account. Marks the context as manually attached rather
   * than resolved, and drives the Unlink affordance.
   */
  linkedStripeCustomerId?: string | null;
  /**
   * FAILED Stripe charge attempts on the customer(s). "$0 collected" with
   * failed attempts behind it is a completely different situation from "$0,
   * never charged": every declined retry can show on the customer's bank
   * statement, which is usually the complaint itself.
   */
  stripeFailedCharges?: { count: number; lastAt: string | null } | null;
}

export interface TriageResult {
  is_spam: boolean;
  classification: ThreadCategory;
  urgency: "low" | "normal" | "high";
  summary: string;
  /** marks Dan's own test emails / internal senders */
  internal?: boolean;
  /**
   * The conversation points at something DreamMe could build (a new
   * capability, setting or option). Absent on threads triaged before the
   * flag existed; see isFeatureRequest for the fallback.
   */
  feature_request?: boolean;
  /**
   * They asked for a discount, cheaper plan or promo/loyalty pricing. Drives
   * the Yearly Special code card; absent on threads triaged before the flag
   * existed (askedForDiscount falls back to a keyword scan).
   */
  discount_request?: boolean;
  /**
   * The user reports something in the app that is broken, frozen, crashing,
   * not saving or loading, or behaving differently from how it should. Set
   * by the model, and forced true for in-app feedback filed under the form's
   * own Bug category. Absent on threads triaged before the flag existed; see
   * isBugReport (lib/support/bug-report.ts) for the fallback. Anything that
   * acts on bugs must read this explicit flag, not the fallback.
   */
  bug_report?: boolean;
  model?: string;
  error?: string;
  triaged_at?: string;
}

/** How long a customer can wait on a reply before the thread is flagged. */
export const NEEDS_ATTENTION_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * True when the customer's latest message has gone unanswered for more than
 * 24h. "Unanswered" is the status: a reply (dash-sent or matched from the
 * Sent folder) moves the thread to waiting_user, and a new inbound message
 * moves it back to new. Snoozed threads were deliberately parked, and
 * internal ones are Dan's own tests, so neither nags.
 */
export function needsAttention(
  t: Pick<
    SupportThreadRow,
    "status" | "last_inbound_at" | "created_at" | "snoozed_until" | "triage"
  >,
  now: number = Date.now(),
): boolean {
  if (t.status !== "new" && t.status !== "drafts_ready") return false;
  if (t.snoozed_until && new Date(t.snoozed_until).getTime() > now) return false;
  if (t.triage?.internal) return false;
  const waitingSince = new Date(t.last_inbound_at ?? t.created_at).getTime();
  return now - waitingSince > NEEDS_ATTENTION_AFTER_MS;
}

/** How long a replied thread sits in Waiting before it closes itself. */
export const AUTO_CLOSE_WAITING_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * True when a thread has been in Waiting (we replied, the customer hasn't)
 * for more than 24h. last_message_at is the reply time: both the dash send
 * and the Sent-folder match stamp it when they move the thread to Waiting.
 * Closing is safe to do eagerly because a customer reply on a closed thread
 * reopens it as New (see inboundThreadPatch in ingest.ts).
 */
export function shouldAutoClose(
  t: Pick<SupportThreadRow, "status" | "last_message_at" | "snoozed_until">,
  now: number = Date.now(),
): boolean {
  if (t.status !== "waiting_user") return false;
  if (t.snoozed_until && new Date(t.snoozed_until).getTime() > now) return false;
  return now - new Date(t.last_message_at).getTime() > AUTO_CLOSE_WAITING_AFTER_MS;
}

/**
 * Whether to show the FEATURE REQUEST tag. Triage sets the flag; in-app
 * feedback filed under the app's own "feature_request" category counts even
 * when it was triaged before the flag existed. A thread Dan moved to the
 * folder by hand always counts, whatever triage said.
 */
export function isFeatureRequest(
  t: Pick<SupportThreadRow, "source" | "subject" | "triage"> &
    Partial<Pick<SupportThreadRow, "feature_request_moved_at">>,
): boolean {
  if (t.feature_request_moved_at) return true;
  if (t.triage?.is_spam) return false;
  if (t.triage?.feature_request === true) return true;
  return t.source === "feedback" && /feature_request/i.test(t.subject ?? "");
}

/** How long a feature-request thread stays in the main inbox. */
export const FEATURE_REQUEST_FOLDER_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * True when a thread belongs in the Feature requests folder instead of the
 * main inbox: tagged FEATURE REQUEST and the customer's latest message is
 * more than 24h old, or moved there by hand since the customer last wrote.
 * Derived, so there is no cron to run, and a customer reply (which bumps
 * last_inbound_at past both) brings the thread back to the inbox for
 * another day. Ignored threads stay in Ignored.
 */
export function inFeatureRequestFolder(
  t: Pick<
    SupportThreadRow,
    "status" | "source" | "subject" | "triage" | "last_inbound_at" | "created_at"
  > &
    Partial<Pick<SupportThreadRow, "feature_request_moved_at">>,
  now: number = Date.now(),
): boolean {
  if (t.status === "ignored") return false;
  if (!isFeatureRequest(t)) return false;
  // A thread triage flagged as a bug stays in the inbox even when it also
  // asks for something new: the auto-move would hide a broken app for good.
  // Only the explicit flag counts (so no older thread comes back), and a
  // move by hand still wins.
  const autoMove = t.triage?.bug_report !== true;
  const since = new Date(t.last_inbound_at ?? t.created_at).getTime();
  if (
    t.feature_request_moved_at &&
    new Date(t.feature_request_moved_at).getTime() >= since
  ) {
    return true;
  }
  return autoMove && now - since > FEATURE_REQUEST_FOLDER_AFTER_MS;
}

/** The Support Inbox list views: a status, the open superset, the Feature
 *  requests folder, or the Bugs filter (open threads tagged BUG; a filter,
 *  not a folder, so those threads stay in every other view too). */
export type InboxView = "open" | ThreadStatus | "feature_requests" | "bugs";

/** Shape returned by GET /api/support/threads/[id] */
export interface ThreadDetailPayload {
  thread: SupportThreadRow;
  messages: SupportMessageRow[];
  drafts: SupportDraftRow[];
  actions: SupportActionRow[];
  /**
   * REVENUECAT_PROJECT_ID, so the sidebar can build the dashboard deep link
   * for this customer. Null when RevenueCat isn't configured.
   */
  revenueCatProjectId: string | null;
  /** App Store codes already handed to this thread, one per offer at most */
  offerCodes?: OfferCodeRow[];
  /** Redemption status of those codes, by code; null when the lookup failed */
  offerRedemptions?: Record<string, OfferRedemption> | null;
  /**
   * In-app feedback threads only: where the form was opened and what the app
   * attached. Read live from the consumer feedback row; null when the thread
   * is email, the row is gone or the lookup failed.
   */
  feedbackMeta?: FeedbackMeta | null;
}
