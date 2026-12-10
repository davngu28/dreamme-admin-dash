import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { creativePipelineDbConfigured } from "@/lib/creative-pipeline";
import { waitingCount } from "@/lib/creator-inbox";
import { listInboxChecks, listInboxThreads, setInboxDone } from "@/lib/creator-inbox-db";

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

/** `?countOnly=1` is the sidebar badge. */
export async function GET(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    if (new URL(req.url).searchParams.get("countOnly")) {
      return NextResponse.json({ ok: true, waiting: waitingCount(await listInboxThreads()) });
    }
    const [threads, checks] = await Promise.all([listInboxThreads(), listInboxChecks()]);
    return NextResponse.json({ ok: true, threads, checks });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    const b = (await req.json()) as { source?: string; thread_id?: string; done_at?: string | null };
    if (!b.source || !b.thread_id || b.done_at === undefined) {
      return NextResponse.json({ ok: false, error: "source, thread_id and done_at required" }, { status: 400 });
    }
    if (b.done_at !== null && Number.isNaN(Date.parse(b.done_at))) {
      return NextResponse.json({ ok: false, error: "bad done_at" }, { status: 400 });
    }
    await setInboxDone(b.source, b.thread_id, b.done_at);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
