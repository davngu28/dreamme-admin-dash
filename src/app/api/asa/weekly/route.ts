/**
 * Weekly Apple Ads report (src/lib/asa/weekly.ts) for the Apple Ads tab.
 *
 * GET  ?week=YYYY-MM-DD — the saved report for that week (default: newest)
 *      plus the list of saved weeks.
 * POST — rebuild the week that just ended (or { week }) and save it.
 * Admin only: it shows ad spend. Read-only toward Apple.
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { supportDbConfigured } from "@/lib/support/db";
import { computeWeeklyReport, getWeeklyReport, listWeeklyReports, saveWeeklyReport } from "@/lib/asa/weekly-build";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fail = (e: unknown) =>
  NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });

function guard(req: Request): NextResponse | null {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!supportDbConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  return null;
}

export async function GET(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    const week = new URL(req.url).searchParams.get("week");
    if (week && !DAY.test(week)) return NextResponse.json({ ok: false, error: "week must be YYYY-MM-DD" }, { status: 400 });
    const [weeks, report] = await Promise.all([listWeeklyReports(), getWeeklyReport(week ?? undefined)]);
    return NextResponse.json({ ok: true, weeks, report });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  try {
    const body = (await req.json().catch(() => ({}))) as { week?: string };
    if (body.week && !DAY.test(body.week)) return NextResponse.json({ ok: false, error: "week must be YYYY-MM-DD" }, { status: 400 });
    const report = await computeWeeklyReport({ weekStart: body.week });
    await saveWeeklyReport(report);
    return NextResponse.json({ ok: true, report });
  } catch (e) {
    return fail(e);
  }
}
