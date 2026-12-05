/**
 * "A competitor started trying a new ad format", for the Overview's
 * "Needs attention" strip. Dan (2026-12-05): alert when Shotsy or MeAgain
 * "start trying a new format".
 *
 * Format = `competitor_ads.visual_format`, the label Outlier's classifier
 * gives each ad (ugc_talking_head, post_it, greenscreen…). Ads saved with no
 * media (media_type 'unknown', mostly age-gated) still get a label, but it is
 * guessed from the caption alone, so they are left out on both sides of the
 * comparison. A new format hiding in age-gated ads only shows up once the
 * creative is captured (the scrape health alert covers that gap).
 *
 * Rule (pure, tested in tests/overview-competitor-formats.test.ts): a format
 * with at least MIN_ADS ads first seen in the last WINDOW_DAYS, that the
 * brand had no ads running in during the LOOKBACK_DAYS before (older ads
 * still running count, not just launches), and only once we've
 * tracked the brand for BASELINE_DAYS (Shotsy's first scrape on 2026-11-22
 * made every format look new). On MeAgain's history since July this would
 * have fired three times: letter_text (Aug 11), comment_response (Aug 18)
 * and post_it (Nov 7).
 */
import type { UrgentAlert } from "@/lib/overview-alerts";
import { sbCount, sbGet } from "@/lib/revenue-plan/db";

export const WINDOW_DAYS = 7;
export const LOOKBACK_DAYS = 90;
export const BASELINE_DAYS = 14;
/** One ad can be a classifier miss; two is a test. */
export const MIN_ADS = 2;

/** The competitors Dan wants watched for this (page_id → name). */
export const FORMAT_WATCH: { pageId: string; name: string }[] = [
  { pageId: "539227915950887", name: "MeAgain" },
  { pageId: "395893520263618", name: "Shotsy" },
];

/** Labels the classifier uses; "other" says nothing about a format. */
const IGNORE = new Set(["other", "unknown", ""]);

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
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

export function buildNewFormatAlerts(now: Date, brands: BrandFormatInput[]): UrgentAlert[] {
  const out: UrgentAlert[] = [];
  const windowStart = now.getTime() - WINDOW_DAYS * DAY;
  for (const b of brands) {
    if (!b.trackedSince) continue;
    const byFormat = new Map<string, RecentFormatAd[]>();
    for (const ad of b.recent) {
      if (!ad.format || IGNORE.has(ad.format)) continue;
      if (Date.parse(ad.firstSeenAt) < windowStart) continue;
      byFormat.set(ad.format, [...(byFormat.get(ad.format) ?? []), ad]);
    }
    for (const [format, ads] of byFormat) {
      if (ads.length < MIN_ADS) continue;
      if ((b.priorCounts[format] ?? 0) > 0) continue;
      const first = ads.map((a) => a.firstSeenAt).sort()[0];
      // Too soon after we started tracking the brand to know it's new.
      if (Date.parse(first) - Date.parse(b.trackedSince) < BASELINE_DAYS * DAY) continue;
      const live = ads.filter((a) => a.isActive).length;
      // Say how much history the "none before" rests on (Shotsy's starts Nov 22).
      const historyDays = Math.min(LOOKBACK_DAYS, Math.floor((windowStart - Date.parse(b.trackedSince)) / DAY));
      const hook = ads.find((a) => a.hook?.trim())?.hook?.trim();
      out.push({
        id: `competitor-format:${b.pageId}:${format}`,
        fingerprint: `${b.pageId}:${format}`,
        level: "warning",
        title: `${b.name} is trying a new format: ${formatLabel(format)}`,
        detail:
          `${ads.length} ads since ${shortDate(first)} (${live} still live). ` +
          (historyDays >= LOOKBACK_DAYS
            ? `They ran none like this in the ${LOOKBACK_DAYS} days before.`
            : `They ran none like this in the ${historyDays} days before (all the history we have for them).`) +
          (hook ? ` Example hook: "${hook.slice(0, 120)}${hook.length > 120 ? "…" : ""}"` : ""),
        link: { tab: "competitor-ads", label: "Competitor ads" },
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Fetcher (DreamMe Internal, the database Outlier writes to)

/** PostgREST returns at most 1,000 rows a request; MeAgain can launch
 *  hundreds of ads a week, so page until a short page comes back. */
const PAGE = 1000;
async function sbGetAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < 20 * PAGE; offset += PAGE) {
    const page = await sbGet<T[]>("internal", `${path}&limit=${PAGE}&offset=${offset}`);
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}

export async function loadNewFormatAlerts(now = new Date()): Promise<UrgentAlert[]> {
  const windowStart = new Date(now.getTime() - WINDOW_DAYS * DAY).toISOString();
  const lookbackStart = new Date(now.getTime() - (WINDOW_DAYS + LOOKBACK_DAYS) * DAY).toISOString();
  const inputs = await Promise.all(
    FORMAT_WATCH.map(async ({ pageId, name }): Promise<BrandFormatInput> => {
      const page = encodeURIComponent(pageId);
      const [first, recentRows] = await Promise.all([
        sbGet<{ first_seen_at: string }[]>(
          "internal",
          `competitor_ads?select=first_seen_at&page_id=eq.${page}&first_seen_at=not.is.null&order=first_seen_at.asc&limit=1`,
        ),
        sbGetAll<{ visual_format: string; first_seen_at: string; is_active: boolean; hook: string | null }>(
          `competitor_ads?select=visual_format,first_seen_at,is_active,hook&page_id=eq.${page}&visual_format=not.is.null&media_type=neq.unknown&first_seen_at=gte.${windowStart}&order=first_seen_at.asc,id.asc`,
        ),
      ]);
      const recent = recentRows.map((r) => ({
        format: r.visual_format,
        firstSeenAt: r.first_seen_at,
        isActive: r.is_active,
        hook: r.hook,
      }));
      // Only the formats that appeared this week need a look back.
      const formats = [...new Set(recent.map((r) => r.format))].filter((f) => !IGNORE.has(f));
      const counts = await Promise.all(
        formats.map((f) =>
          sbCount(
            "internal",
            `competitor_ads?select=id&page_id=eq.${page}&visual_format=eq.${encodeURIComponent(f)}&media_type=neq.unknown&first_seen_at=lt.${windowStart}&last_seen_at=gte.${lookbackStart}`,
          ),
        ),
      );
      return {
        pageId,
        name,
        trackedSince: first[0]?.first_seen_at ?? null,
        recent,
        priorCounts: Object.fromEntries(formats.map((f, i) => [f, counts[i]])),
      };
    }),
  );
  return buildNewFormatAlerts(now, inputs);
}
