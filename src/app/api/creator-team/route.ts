import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { creativePipelineDbConfigured } from "@/lib/creative-pipeline";
import { listTeam, listTeamChecks } from "@/lib/creator-team-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read only: the Team view never writes. Its rows come from team_load.py. */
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
