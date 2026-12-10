/**
 * /api/overview/creators/watch — "Is this ours?" on the Overview Creators card
 * (migration 0152, src/lib/creator-watch-data.ts). Admin-only, like
 * /api/overview/creators; the list itself comes with that route's GET.
 *
 *   PATCH  { id, status: "ours" | "not_ours" | "pending" } -> answer, or undo
 *   POST   { handle, creatorId, creatorName }              -> watch an account
 *   DELETE ?id=<account uuid>                              -> stop watching it
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { MissingTableError, internalConfigured } from "@/lib/revenue-plan/db";
import { TrackerInputError } from "@/lib/creator-tracker-data";
import { addWatchAccount, decideVideo, liveDecideIO, stopWatchAccount } from "@/lib/creator-watch-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function guard(req: Request): NextResponse | null {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  return null;
}

const failed = (e: unknown) => {
  if (e instanceof MissingTableError) return NextResponse.json({ ok: false, error: "This needs migration 0152 to run first" }, { status: 400 });
  return NextResponse.json(
    { ok: false, error: e instanceof Error ? e.message : String(e) },
    { status: e instanceof TrackerInputError ? 400 : 500 },
  );
};

const STATUSES = new Set(["ours", "not_ours", "pending"]);

export async function PATCH(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as { id?: string; status?: string };
    if (!STATUSES.has(String(body.status))) throw new TrackerInputError("Bad answer");
    const status = await decideVideo(liveDecideIO, String(body.id ?? ""), body.status as "ours" | "not_ours" | "pending");
    return NextResponse.json({ ok: true, status });
  } catch (e) {
    return failed(e);
  }
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as { handle?: string; creatorId?: string | null; creatorName?: string };
    const account = await addWatchAccount({ handle: String(body.handle ?? ""), creatorId: body.creatorId ?? null, creatorName: String(body.creatorName ?? "") });
    return NextResponse.json({ ok: true, account });
  } catch (e) {
    return failed(e);
  }
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  try {
    await stopWatchAccount(new URL(req.url).searchParams.get("id") ?? "");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failed(e);
  }
}
