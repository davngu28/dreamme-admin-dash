/**
 * Daily 09:30 UTC: write today's competitor notice for the Overview. Runs
 * after Outlier's 05:45 scrape and the 07:10 format tagging (Vercel may start
 * either up to an hour late). Safe to re-run: one row a day.
 *
 * The database sometimes times out (8 s) when it is busy, and this runs once a
 * day, so a failed run is tried twice more.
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

const TRIES = 3;
const WAIT_MS = 8_000;

async function run(dry: boolean) {
  const digest = await buildCompetitorDigest();
  if (!dry) await saveCompetitorDigest(digest);
  return digest;
}

async function runWithRetry(dry: boolean) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(dry);
    } catch (e) {
      if (attempt >= TRIES) throw e;
      await new Promise((r) => setTimeout(r, WAIT_MS));
    }
  }
}

async function handleGET(req: Request) {
  if (!checkCronAuth(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  try {
    const digest = await runWithRetry(dry);
    return NextResponse.json({ ok: true, dry, ...(dry ? { digest } : { day: digest.day, headline: digest.headline }) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = withErrorReport("/api/cron/competitor-digest", handleGET);
