import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { creativePipelineDbConfigured, latestQueueRun, listPipelineCreators, updatePipelineCreator, type Stage } from "@/lib/creative-pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function guard(req: Request): NextResponse | null {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!creativePipelineDbConfigured()) {
    return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  }
  return null;
}

const fail = (e: unknown) =>
  NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });

export async function GET(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    const [creators, queueRun] = await Promise.all([listPipelineCreators(), latestQueueRun()]);
    return NextResponse.json({ ok: true, creators, queueRun });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    const b = (await req.json()) as { id?: string; stage?: string; rating?: number | null; notes?: string | null };
    if (!b.id) return NextResponse.json({ ok: false, error: "id required" }, { status: 400 });
    await updatePipelineCreator(b.id, { stage: b.stage as Stage | undefined, rating: b.rating, notes: b.notes });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
