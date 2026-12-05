/**
 * Signed-in capture for age-gated competitor ads (see lib/competitor-capture).
 *
 * GET  ?page_id=<id>&limit=<n>  → live ads with no creative, best-ranked first,
 *                                 plus the page script to read them with.
 * POST { captures: [{ ad_archive_id, video_url?, image_url? }] }
 *      (server token or admin) → re-hosts the frame and video, fills the blank row, clears the
 *        caption-only format label so retag reads the real frame.
 *        Up to 20 per call; only Meta CDN links are accepted.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAdminAuth, checkIngestAuth } from "@/lib/auth-ingest";
import { AD_LIBRARY_EXTRACT_JS, MAX_CAPTURES_PER_CALL, listBlankAds, saveCaptures } from "@/lib/competitor-capture";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!checkIngestAuth(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const pageId = url.searchParams.get("page_id") ?? "";
  if (!/^\d+$/.test(pageId)) return NextResponse.json({ error: "page_id required" }, { status: 400 });
  const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit") ?? 20) || 20));
  try {
    return NextResponse.json({ ads: await listBlankAds(pageId, limit), extract_js: AD_LIBRARY_EXTRACT_JS });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

const Body = z.object({
  captures: z
    .array(
      z.object({
        ad_archive_id: z.string(),
        video_url: z.string().nullable().optional(),
        image_url: z.string().nullable().optional(),
      }),
    )
    .min(1)
    .max(MAX_CAPTURES_PER_CALL),
});

export async function POST(req: Request) {
  // Writes: a server token or an admin, not a viewer.
  if (!checkAdminAuth(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "invalid body" }, { status: 400 });
  }
  try {
    return NextResponse.json(await saveCaptures(body.captures));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
