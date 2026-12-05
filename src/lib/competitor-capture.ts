/**
 * Signed-in capture for age-gated competitor ads.
 *
 * Since ~2026-11-21 Meta hides most of MeAgain's new ads from logged-out
 * viewers (Ad Library `gatedType: logged_out`). Every logged-out route
 * (ScrapeCreators page pull, SC `/ad?id=`, Apify) returns their text but no
 * video or image, so they are stored as `media_type = 'unknown'`.
 *
 * The fix Dan chose (2026-12-05): on demand, a Claude session opens those ads
 * in the Ad Library in a browser signed in to Facebook (the Claude desktop
 * app's browser pane, whose login persists on that computer; Claude in Chrome
 * also works), reads the creative's URLs off the page with
 * AD_LIBRARY_EXTRACT_JS, and posts them to `/api/growth/competitors/capture`.
 * The login stays in the browser: nothing about it is stored or sent here,
 * only the CDN links of the creative. Keep batches small (Meta can rate-limit
 * the account that browses).
 *
 * What a capture writes, and why it survives the daily scrape:
 *  - media_type video|image, media_url (the CDN link),
 *  - thumbnail_url: our bucket copy of the frame (the refresh only backfills
 *    a thumbnail when none is stored),
 *  - video_archive_url: our bucket copy of the video, taken now because the
 *    signed CDN link expires within hours,
 *  - visual_format = null, so the retag pass classifies the real frame
 *    instead of the caption-only guess.
 * The daily scrape (lib/competitor-ads scrapeBrand) only refreshes is_active,
 * ended_at and last_seen_at on ads it already has, so a gated ad keeps what
 * was captured. Rows that already have
 * media are never touched.
 */
import { fetchToStorage, storageBucket, uploadBytesToStorage } from "@/lib/storage";
import { pool, sbSelect, sbWrite } from "@/lib/competitor-ads";

export const MAX_CAPTURES_PER_CALL = 20;
const VIDEO_MAX_BYTES = 80 * 1024 * 1024;

export interface CaptureInput {
  ad_archive_id: string;
  video_url?: string | null;
  image_url?: string | null;
}

export interface ValidCapture {
  adArchiveId: string;
  videoUrl: string | null;
  imageUrl: string | null;
}

/** Only Meta's own CDNs: the endpoint must never fetch arbitrary URLs. */
const CDN_HOST = /(^|\.)(fbcdn\.net|cdninstagram\.com)$/i;

export function cdnUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    if (url.protocol !== "https:" || !CDN_HOST.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Keep captures with a numeric id and at least one Meta CDN link. */
export function validateCaptures(raw: CaptureInput[]): { ok: ValidCapture[]; rejected: { ad_archive_id: string; reason: string }[] } {
  const ok: ValidCapture[] = [];
  const rejected: { ad_archive_id: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const id = String(c.ad_archive_id ?? "").trim();
    if (!/^\d{5,25}$/.test(id)) {
      rejected.push({ ad_archive_id: id, reason: "bad ad_archive_id" });
      continue;
    }
    if (seen.has(id)) continue;
    const videoUrl = cdnUrl(c.video_url);
    const imageUrl = cdnUrl(c.image_url);
    if (!videoUrl && !imageUrl) {
      rejected.push({ ad_archive_id: id, reason: "no Meta CDN video or image URL" });
      continue;
    }
    seen.add(id);
    ok.push({ adArchiveId: id, videoUrl, imageUrl });
  }
  return { ok, rejected };
}

/** The row patch for a capture, given the bucket copies that were made. */
export function capturePatch(
  c: ValidCapture,
  stored: { thumbnailUrl: string | null; videoArchiveUrl: string | null },
): Record<string, unknown> {
  return {
    media_type: c.videoUrl ? "video" : "image",
    media_url: c.videoUrl ?? c.imageUrl,
    ...(stored.thumbnailUrl ? { thumbnail_url: stored.thumbnailUrl } : {}),
    ...(stored.videoArchiveUrl ? { video_archive_url: stored.videoArchiveUrl } : {}),
    // The old label came from the caption alone; let retag read the frame.
    visual_format: null,
  };
}

// ---------------------------------------------------------------------------
// The page script. Open https://www.facebook.com/ads/library/?id=<id> in a
// browser signed in to Facebook (the Claude app's browser pane, or Chrome via
// Claude in Chrome), wait for the ad panel, then evaluate
// `${AD_LIBRARY_EXTRACT_JS}("<id>")`. Returns the creative's links, or why it
// found none (not logged in, still gated, no panel). Kept here so every
// session uses the same one.

// String.raw keeps the regex backslashes as written.
export const AD_LIBRARY_EXTRACT_JS = String.raw`((adId) => {
  const loggedIn = !!document.cookie.match(/(^|;\s*)c_user=/);
  // The ad's own panel: the dialog that shows "Library ID: <id>".
  const panel = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.innerText.includes(adId)) || null;
  const root = panel || document;
  const cdn = (u) => /^https:\/\/[^/]*(fbcdn\.net|cdninstagram\.com)\//.test(u || "");
  const vids = [...root.querySelectorAll("video")].map((v) => ({ src: v.currentSrc || v.src || "", poster: v.poster || "" })).filter((v) => cdn(v.src));
  // Creative images only: big enough, and not a profile picture (t51.82787-19 / t39.30808-1).
  const imgs = [...root.querySelectorAll("img")].filter((i) => cdn(i.src) && !/t51\.82787-19|t39\.30808-1/.test(i.src) && i.naturalWidth >= 300 && i.naturalHeight >= 300).map((i) => i.src);
  const gated = /need to[^.]{0,40}log/i.test(root.innerText || "");
  return { ad_archive_id: adId, loggedIn, panel: !!panel, gated, video_url: vids[0]?.src || null, image_url: vids[0]?.poster || imgs[0] || null, videos: vids.length, images: imgs.length };
})`;

// ---------------------------------------------------------------------------
// I/O

export interface BlankAd {
  ad_archive_id: string;
  ad_library_url: string;
  display_name: string | null;
  impressions_rank: number | null;
  first_seen_at: string | null;
}

/** Live ads with no creative for a page, best-ranked first. */
export async function listBlankAds(pageId: string, limit: number): Promise<BlankAd[]> {
  // PostgREST returns at most 1,000 rows a read, so page through.
  const rows: (BlankAd & { ad_library_url: string | null })[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await sbSelect<BlankAd & { ad_library_url: string | null }>(
      `competitor_ads?select=ad_archive_id,ad_library_url,display_name,impressions_rank,first_seen_at&page_id=eq.${encodeURIComponent(pageId)}&is_active=is.true&media_type=eq.unknown&order=ad_archive_id&limit=1000&offset=${offset}`,
    );
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows
    .map((r) => ({ ...r, ad_library_url: r.ad_library_url ?? `https://www.facebook.com/ads/library/?id=${r.ad_archive_id}` }))
    .sort(
      (a, b) =>
        (a.impressions_rank ?? 1e9) - (b.impressions_rank ?? 1e9) ||
        String(b.first_seen_at ?? "").localeCompare(String(a.first_seen_at ?? "")),
    )
    .slice(0, limit);
}

export interface CaptureResult {
  saved: string[];
  skipped: { ad_archive_id: string; reason: string }[];
  errors: { ad_archive_id: string; error: string }[];
}

export async function saveCaptures(raw: CaptureInput[]): Promise<CaptureResult> {
  const { ok, rejected } = validateCaptures(raw.slice(0, MAX_CAPTURES_PER_CALL));
  const result: CaptureResult = { saved: [], skipped: [...rejected], errors: [] };
  if (ok.length === 0) return result;

  const rows = await sbSelect<{ ad_archive_id: string; page_id: string; media_type: string | null }>(
    `competitor_ads?select=ad_archive_id,page_id,media_type&ad_archive_id=in.(${ok.map((c) => c.adArchiveId).join(",")})`,
  );
  const byId = new Map(rows.map((r) => [r.ad_archive_id, r]));

  await pool(ok, 3, async (c) => {
    const row = byId.get(c.adArchiveId);
    if (!row) return result.skipped.push({ ad_archive_id: c.adArchiveId, reason: "not in competitor_ads" });
    if (row.media_type && row.media_type !== "unknown") {
      return result.skipped.push({ ad_archive_id: c.adArchiveId, reason: `already has media (${row.media_type})` });
    }
    try {
      let thumbnailUrl: string | null = null;
      let videoArchiveUrl: string | null = null;
      if (c.imageUrl) {
        thumbnailUrl = await fetchToStorage(c.imageUrl, `competitor-ads/${row.page_id}/${c.adArchiveId}.jpg`);
      }
      if (c.videoUrl) {
        const res = await fetch(c.videoUrl, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`video fetch ${res.status}${res.status === 403 || res.status === 410 ? " (link expired; capture again)" : ""}`);
        const bytes = await res.arrayBuffer();
        if (bytes.byteLength > VIDEO_MAX_BYTES) throw new Error(`video too large (${bytes.byteLength} bytes)`);
        videoArchiveUrl = await uploadBytesToStorage(
          storageBucket(),
          `competitor-ads/videos/ad-${c.adArchiveId}.mp4`,
          bytes,
          res.headers.get("content-type")?.split(";")[0] || "video/mp4",
        );
      }
      // Only fill a row that is still blank (a scrape may have landed meanwhile).
      await sbWrite(
        "PATCH",
        `competitor_ads?ad_archive_id=eq.${c.adArchiveId}&media_type=eq.unknown`,
        capturePatch(c, { thumbnailUrl, videoArchiveUrl }),
      );
      result.saved.push(c.adArchiveId);
    } catch (e) {
      result.errors.push({ ad_archive_id: c.adArchiveId, error: e instanceof Error ? e.message : String(e) });
    }
  });
  return result;
}
