/**
 * Daily 07:10 UTC: tag competitor ads that have no visual_format yet (new ads
 * from Outlier's 05:45 scrape, and gated ads whose media was captured). Up to
 * 150 a run, newest first; a backlog clears over the following days.
 */
import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { retagCompetitorAds } from "@/lib/competitor-retag";
import { withErrorReport } from "@/lib/errors/server-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handleGET(req: Request) {
  if (!checkCronAuth(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const summary = await retagCompetitorAds();
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export const GET = withErrorReport("/api/cron/retag-competitor-ads", handleGET);
