/**
 * The DreamMe app asks: has Singular told us where this install came from?
 * GET /api/attr/lookup?idfv=<IDFV>, Authorization: Bearer ATTR_LOOKUP_TOKEN
 * Set ATTR_LOOKUP_TOKEN to the same value as the app's EXPO_PUBLIC_ATTR_TOKEN
 * (shipped in the app, abuse-limiting, not secret). Its own env var so that
 * turning the lookup on does not also turn on this project's /api/attr/install
 * (ATTR_SDK_TOKEN, the outlier → DAD Phase B cutover).
 *
 * Always 200 with { status: "pending" } until the postback has landed, then
 * { status: "found", network, campaign_*, adset_*, ad_*, publisher_site }.
 * iOS only (Android postbacks carry no IDFV).
 */
import { NextResponse } from "next/server";
import { constEq } from "@/lib/attr-installs";
import { lookupSingularInstall, normalizeIdfv } from "@/lib/attr-singular";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function GET(req: Request) {
  const token = process.env.ATTR_LOOKUP_TOKEN ?? "";
  if (!token) return NextResponse.json({ error: "attribution lookup not configured" }, { status: 503 });
  const presented = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!constEq(presented, token)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const idfv = normalizeIdfv(new URL(req.url).searchParams.get("idfv"));
  if (!idfv) return NextResponse.json({ error: "idfv required" }, { status: 400 });
  try {
    return NextResponse.json(await lookupSingularInstall(idfv), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
