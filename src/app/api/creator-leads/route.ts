/**
 * Creators tab (src/lib/creator-leads.ts).
 *
 * GET   — every Instagram/TikTok GLP-1 creator lead, best UGC fit first.
 * PATCH — { platform, handle, status?, notes?, dm_message? } updates outreach status / notes / drafted DM.
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { creatorLeadsDbConfigured, listCreatorLeads, updateCreatorLead } from "@/lib/creator-leads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function guard(req: Request): NextResponse | null {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!creatorLeadsDbConfigured()) {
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
    return NextResponse.json({ ok: true, leads: await listCreatorLeads() });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    const b = (await req.json()) as { platform?: string; handle?: string; status?: string; notes?: string | null; dm_message?: string };
    if (!b.handle) return NextResponse.json({ ok: false, error: "handle required" }, { status: 400 });
    await updateCreatorLead((b.platform ?? "instagram") as never, b.handle, { status: b.status as never, notes: b.notes, dm_message: b.dm_message });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
