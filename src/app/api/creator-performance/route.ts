import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { internalConfigured } from "@/lib/revenue-plan/db";
import { loadCreatorPerformance } from "@/lib/creator-performance-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Creator names and what we pay them: admins only.
export async function GET(req: Request) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  try {
    return NextResponse.json({ ok: true, ...(await loadCreatorPerformance()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
