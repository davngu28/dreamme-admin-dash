/**
 * GET  /api/support/threads/[id] — full thread detail (messages, latest
 *      drafts, action log). Marks the thread read.
 * PATCH /api/support/threads/[id] — {status?, snoozed_until?, unread?}
 *      (close / snooze / reopen / mark unread).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkIngestAuth } from "@/lib/auth-ingest";
import {
  getActionsForUserOrThread,
  getOfferRedemptions,
  getThread,
  getThreadOfferCodes,
  getThreadDrafts,
  getThreadMessages,
  patchThread,
  supportDbConfigured,
} from "@/lib/support/db";
import { consumerDbConfigured, fetchFeedbackById } from "@/lib/support/consumer-db";
import { parseFeedbackContext, type FeedbackMeta } from "@/lib/support/feedback-context";

/**
 * What the in-app form sent with this thread's feedback. Best effort: the
 * consumer project being unreachable must never break opening a thread.
 */
async function feedbackMetaFor(feedbackId: string | null): Promise<FeedbackMeta | null> {
  if (!feedbackId || !consumerDbConfigured()) return null;
  const row = await fetchFeedbackById(feedbackId).catch(() => null);
  if (!row) return null;
  return {
    source: typeof row.source === "string" && row.source.trim() ? row.source.trim() : null,
    platform: typeof row.platform === "string" && row.platform.trim() ? row.platform.trim() : null,
    context: parseFeedbackContext(row.context),
  };
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Patch = z
  .object({
    status: z
      .enum(["new", "drafts_ready", "waiting_user", "closed", "ignored"])
      .optional(),
    snoozed_until: z.string().datetime({ offset: true }).nullable().optional(),
    unread: z.boolean().optional(),
    // "Move to Feature requests" stamps now; "Back to inbox" sends null.
    feature_request_moved_at: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "empty patch" });

function unauthorized() {
  return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!checkIngestAuth(req)) return unauthorized();
  if (!supportDbConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Supabase not configured" },
      { status: 500 },
    );
  }
  const { id } = await params;
  try {
    const thread = await getThread(id);
    if (!thread) {
      return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
    }
    const [messages, drafts, actions, offerCodes, redemptions, feedbackMeta] = await Promise.all([
      getThreadMessages(id),
      getThreadDrafts(id),
      // User-scoped: a repeat emailer must not get refunded twice.
      getActionsForUserOrThread(id, thread.resolved_app_user_id),
      // A missing table (deploy before migration) must not break the thread.
      getThreadOfferCodes(id).catch(() => []),
      // Best effort too: the code card just shows no status without it.
      getOfferRedemptions().catch(() => null),
      feedbackMetaFor(thread.feedback_id),
    ]);
    if (thread.unread) {
      await patchThread(id, { unread: false }).catch(() => {});
      thread.unread = false;
    }
    return NextResponse.json({
      ok: true,
      thread,
      messages,
      drafts,
      actions,
      // Lets the sidebar link straight to the customer in RevenueCat.
      revenueCatProjectId: process.env.REVENUECAT_PROJECT_ID ?? null,
      offerCodes,
      // Only this thread's codes; null when the lookup failed.
      offerRedemptions: redemptions
        ? Object.fromEntries(
            offerCodes.filter((c) => redemptions[c.code]).map((c) => [c.code, redemptions[c.code]]),
          )
        : null,
      feedbackMeta,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!checkIngestAuth(req)) return unauthorized();
  const { id } = await params;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON" }, { status: 400 });
  }
  const parsed = Patch.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const thread = await patchThread(id, parsed.data);
    if (!thread) {
      return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, thread });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
