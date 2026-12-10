import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { creativePipelineDbConfigured } from "@/lib/creative-pipeline";
import { listTeam, listTeamChecks, updateTeamNote } from "@/lib/creator-team-db";
import { TEAM_SOURCES } from "@/lib/creator-team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Rows come from team_load.py. The page only writes Dan's note (PATCH below). */
export async function GET(req: Request) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!creativePipelineDbConfigured()) {
    return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  }
  try {
    const [members, checks] = await Promise.all([listTeam(), listTeamChecks()]);
    return NextResponse.json({ ok: true, members, checks });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

/** Dan's note on one row. Only `note`: who is waiting and every count stay the loader's. */
export async function PATCH(req: Request) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!creativePipelineDbConfigured()) {
    return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  }
  try {
    const b = (await req.json()) as { source?: string; member_id?: string; team?: string; note?: string | null };
    if (!b.source || !(TEAM_SOURCES as readonly string[]).includes(b.source) || !b.member_id || (b.team !== "paid" && b.team !== "ugc")) {
      return NextResponse.json({ ok: false, error: "source, member_id and team required" }, { status: 400 });
    }
    const note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, 4000) : null;
    await updateTeamNote(b.source, b.member_id, b.team, note);
    return NextResponse.json({ ok: true, note });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
