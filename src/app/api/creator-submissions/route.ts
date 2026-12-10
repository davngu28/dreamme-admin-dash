import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { creativePipelineDbConfigured } from "@/lib/creative-pipeline";
import { DecisionRefused, decide, listSubmissions } from "@/lib/creator-review-db";
import { type Decision } from "@/lib/creator-review";
import { TEAM_SOURCES } from "@/lib/creator-team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Rows come from team_load.py. See src/lib/creator-review.ts for how a decision reaches the platform. */
export async function GET(req: Request) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!creativePipelineDbConfigured()) {
    return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  }
  try {
    return NextResponse.json({ ok: true, submissions: await listSubmissions() });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

/** Dan's decision on one video, stored only. decision null takes it back while it is unsent. */
export async function PATCH(req: Request) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!creativePipelineDbConfigured()) {
    return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  }
  try {
    const b = (await req.json()) as { source?: string; submission_id?: string; decision?: string | null; note?: string | null };
    if (!b.source || !(TEAM_SOURCES as readonly string[]).includes(b.source) || !b.submission_id) {
      return NextResponse.json({ ok: false, error: "source and submission_id required" }, { status: 400 });
    }
    if (b.decision != null && b.decision !== "approve" && b.decision !== "revise" && b.decision !== "reject") {
      return NextResponse.json({ ok: false, error: "decision must be approve, revise, reject or null" }, { status: 400 });
    }
    const note = typeof b.note === "string" ? b.note : null;
    const row = await decide(b.source, b.submission_id, (b.decision ?? null) as Decision | null, note);
    return NextResponse.json({ ok: true, submission: row });
  } catch (e) {
    if (e instanceof DecisionRefused) return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
