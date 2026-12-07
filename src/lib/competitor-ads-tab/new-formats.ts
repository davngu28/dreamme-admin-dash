/**
 * The rule for "this brand is trying a new format" and the format names. Pure,
 * so the Overview card can use it in the browser; the alert built on it is
 * src/lib/overview-competitor-formats.ts, which explains the rule.
 */
export const WINDOW_DAYS = 7;
export const LOOKBACK_DAYS = 90;
export const BASELINE_DAYS = 14;
/** One ad can be a classifier miss; two is a test. */
export const MIN_ADS = 2;

/** Labels the classifier uses; "other" says nothing about a format. */
export const VISUAL_FORMAT_IGNORE = new Set(["other", "unknown", ""]);

const LABELS: Record<string, string> = {
  ugc_talking_head: "UGC talking head",
  letter_text: "letter / wall of text",
  testimonial: "testimonial",
  screen_recording: "screen recording",
  static_illustration: "static illustration",
  static_photo: "static photo",
  meme: "meme",
  comment_response: "reply to a comment",
  greenscreen: "greenscreen",
  post_it: "post-it notes",
  montage: "montage",
};
export const formatLabel = (f: string) => LABELS[f] ?? f.replace(/_/g, " ");

export interface RecentFormatAd {
  format: string;
  firstSeenAt: string;
  isActive: boolean;
  hook: string | null;
}

export interface BrandFormatInput {
  pageId: string;
  name: string;
  /** Earliest first_seen_at we have for the brand. */
  trackedSince: string | null;
  /** Classified ads first seen in the last WINDOW_DAYS. */
  recent: RecentFormatAd[];
  /** Ads per format first seen before the window and seen running in the
   *  LOOKBACK_DAYS before it. */
  priorCounts: Record<string, number>;
}

const DAY = 86_400_000;

export interface FoundFormat {
  pageId: string;
  name: string;
  format: string;
  ads: number;
  live: number;
  first: string;
  trackedSince: string;
  hook: string | null;
}

/** The rule, over any window (the competitor notice follows a format for longer). */
export function findNewFormats(now: Date, brands: BrandFormatInput[], windowDays = WINDOW_DAYS): FoundFormat[] {
  const out: FoundFormat[] = [];
  const windowStart = now.getTime() - windowDays * DAY;
  for (const b of brands) {
    if (!b.trackedSince) continue;
    const byFormat = new Map<string, RecentFormatAd[]>();
    for (const ad of b.recent) {
      if (!ad.format || VISUAL_FORMAT_IGNORE.has(ad.format)) continue;
      if (Date.parse(ad.firstSeenAt) < windowStart) continue;
      byFormat.set(ad.format, [...(byFormat.get(ad.format) ?? []), ad]);
    }
    for (const [format, ads] of byFormat) {
      if (ads.length < MIN_ADS) continue;
      if ((b.priorCounts[format] ?? 0) > 0) continue;
      const first = ads.map((a) => a.firstSeenAt).sort()[0];
      // Too soon after we started tracking the brand to know it's new.
      if (Date.parse(first) - Date.parse(b.trackedSince) < BASELINE_DAYS * DAY) continue;
      out.push({
        pageId: b.pageId,
        name: b.name,
        format,
        ads: ads.length,
        live: ads.filter((a) => a.isActive).length,
        first,
        trackedSince: b.trackedSince,
        hook: ads.find((a) => a.hook?.trim())?.hook?.trim() ?? null,
      });
    }
  }
  return out;
}
