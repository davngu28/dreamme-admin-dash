/**
 * Weekly Apple Ads report. Vercel cron, Mondays 13:30 UTC, after the daily
 * sync-asa (11:00 UTC) has closed Sunday. Saves the Monday-Sunday week that
 * just ended into asa_weekly_reports; the Apple Ads tab shows it.
 * Reads our tables only; it never changes a campaign, bid or budget.
 */
import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { computeWeeklyReport, saveWeeklyReport } from "@/lib/asa/weekly-build";
import { withErrorReport } from "@/lib/errors/server-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleGET(req: Request) {
  if (!checkCronAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    const report = await computeWeeklyReport();
    await saveWeeklyReport(report);
    return NextResponse.json({ ok: true, week_start: report.week_start, proposals: report.proposals.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = withErrorReport("/api/cron/asa-weekly", handleGET);
