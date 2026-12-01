import { NextResponse } from "next/server";
import { checkCronAuth } from "@/lib/auth-ingest";
import { withErrorReport } from "@/lib/errors/server-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handleGET(req: Request) {
  if (!checkCronAuth(req))
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const origin = new URL(req.url).origin;
  const secret = process.env.CRON_SECRET ?? "";
  const res = await fetch(`${origin}/api/scrape/spy`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-dreamme-secret": secret,
    },
    body: JSON.stringify({ resultsPerPage: 30 }),
  });
  const json = await res.json();
  return NextResponse.json({ ok: res.ok, inner: json }, { status: res.ok ? 200 : 500 });
}

export const GET = withErrorReport("/api/cron/scrape-spy", handleGET);
