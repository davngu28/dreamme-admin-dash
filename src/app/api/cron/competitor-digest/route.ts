/**
 * Daily 09:30 UTC: write today's competitor notice for the Overview. Runs
 * after Outlier's 05:45 scrape and the 07:10 format tagging (Vercel may start
 * either up to an hour late). Safe to re-run: one row a day.
 *
 * ?dry=1 returns the notice without saving it.
 */
import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { buildCompetitorDigest, saveCompetitorDigest } from "@/lib/competitor-digest";
import { withErrorReport } from "@/lib/errors/server-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleGET(req: Request) {
  if (!checkCronAuth(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  try {
    const digest = await buildCompetitorDigest();
    if (!dry) await saveCompetitorDigest(digest);
    return NextResponse.json({ ok: true, dry, ...(dry ? { digest } : { day: digest.day, headline: digest.headline }) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = withErrorReport("/api/cron/competitor-digest", handleGET);
