/**
 * /api/overview/creators — the Overview "Creators" card (src/lib/creator-tracker.ts).
 *
 * Its own route rather than a section of /api/overview: it carries creator
 * names and pay, so it is admin-only (the Overview payload is not), it is not
 * written to the shared dad_cache, and adding a link can reload just this card.
 *
 *   GET                              -> the card, both windows
 *   POST   { url, creatorId, creatorName } -> track a post by hand
 *   DELETE ?id=<uuid>                -> stop tracking it
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { internalConfigured } from "@/lib/revenue-plan/db";
import { TrackerInputError, addManualPost, loadCreatorTracker, removeManualPost } from "@/lib/creator-tracker-data";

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
    return NextResponse.json({ ok: true, ...(await loadCreatorTracker()) });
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
