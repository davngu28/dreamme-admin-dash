/**
 * Errors tab data for the Support Inbox: GET the error issues one app user
 * hit (admin). The id is the app user id (public.users.id); it is hashed here
 * and matched against err_issue_users, which never stores the id itself.
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { MissingTableError, internalConfigured } from "@/lib/revenue-plan/db";
import { listUserIssues } from "@/lib/errors/store";
import { MIN_REPORTING_VERSION } from "@/lib/errors/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  try {
    const issues = await listUserIssues((await ctx.params).id);
    if (issues == null) return NextResponse.json({ ok: false, error: "bad user id" }, { status: 400 });
    return NextResponse.json({ ok: true, since: MIN_REPORTING_VERSION, issues });
  } catch (e) {
    if (e instanceof MissingTableError) return NextResponse.json({ ok: true, since: MIN_REPORTING_VERSION, issues: [] });
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
