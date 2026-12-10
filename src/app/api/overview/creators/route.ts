/**
 * /api/overview/creators — the Overview "Creators" card (src/lib/creator-tracker.ts).
 *
 * Its own route rather than a section of /api/overview: it carries creator
 * names and pay, so it is admin-only (the Overview payload is not), it is not
 * written to the shared dad_cache, and adding a link can reload just this card.
 *
 *   GET                              -> the card, both windows, plus the
 *                                       "Is this ours?" list (watch, 0152)
 *   POST   { url, creatorId, creatorName } -> track a post by hand
 *   DELETE ?id=<uuid>                -> stop tracking it
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { internalConfigured } from "@/lib/revenue-plan/db";
import { TrackerInputError, addManualPost, loadCreatorTracker, removeManualPost } from "@/lib/creator-tracker-data";
import { loadWatch } from "@/lib/creator-watch-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function guard(req: Request): NextResponse | null {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  return null;
}

const failed = (e: unknown) =>
  NextResponse.json(
    { ok: false, error: e instanceof Error ? e.message : String(e) },
    { status: e instanceof TrackerInputError ? 400 : 500 },
  );

export async function GET(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    const [tracker, watch] = await Promise.all([
      loadCreatorTracker(),
      // The question list failing must not cost the rest of the card.
      loadWatch().catch((e: unknown) => ({ ready: false, accounts: [], pending: [], decided: [], error: e instanceof Error ? e.message.slice(0, 160) : String(e) })),
    ]);
    return NextResponse.json({ ok: true, ...tracker, watch });
  } catch (e) {
    return failed(e);
  }
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as { url?: string; creatorId?: string | null; creatorName?: string };
    const post = await addManualPost({ url: String(body.url ?? ""), creatorId: body.creatorId ?? null, creatorName: String(body.creatorName ?? "") });
    return NextResponse.json({ ok: true, post });
  } catch (e) {
    return failed(e);
  }
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    await removeManualPost(new URL(req.url).searchParams.get("id") ?? "");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failed(e);
  }
}
