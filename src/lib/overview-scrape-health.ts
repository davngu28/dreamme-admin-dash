/**
 * Competitor ad scrape health, for the Overview's "Needs attention" strip.
 *
 * Outlier's daily scrape (05:45 UTC, ScrapeCreators) fills `competitor_ads`
 * for every page in `competitor_brands`. On 2026-12-05 most of MeAgain's
 * newest live ads were stored with no video or image (media_type 'unknown')
 * because the Ad Library age-gates them for signed-out readers, so their
 * hooks were invisible until someone read them by hand. Dan: "if there's
 * ever an issue let me know in the DAD overview".
 *
 * Rules (pure, tested in tests/overview-scrape-health.test.ts):
 *  - stale: `competitor_brands.last_scraped_at` older than 36h (or never).
 *    Keyed on the scrape time, not the newest ad row, because a page with no
 *    live ads (glowise) keeps an old newest row while scraping fine.
 *  - no media: live ads saved with no video or image, when they are at least
 *    20% of live ads and at least 10 ads.
 *  - fell to zero: 0 live ads in the newest complete daily row after 5+ in
 *    the one before (a page that was already near zero stays quiet).
 *  - big drop: live count down 40%+ between the two newest complete daily
 *    rows, from a base of 20+. MeAgain's normal swings reach ~32%.
 */
import type { UrgentAlert } from "@/lib/overview-alerts";
import { sbCount, sbGet } from "@/lib/revenue-plan/db";

export const STALE_HOURS = 36;
export const NO_MEDIA_MIN_SHARE = 0.2;
export const NO_MEDIA_MIN_COUNT = 10;
export const ZERO_MIN_PREV = 5;
export const DROP_MIN_SHARE = 0.4;
export const DROP_MIN_PREV = 20;

export interface BrandScrapeInput {
  pageId: string;
  name: string;
  lastScrapedAt: string | null;
  /** Live ads (`is_active`) in competitor_ads. */
  live: number;
  /** Live ads saved with no video or image. */
  noMedia: number;
  /** Of those, how many first appeared in the latest scrape. */
  noMediaNew: number;
  /** Of those, how many the Competitor ads tab fills in from a captured copy
   *  in the same Meta collation group (borrowFromCopies). null = unknown. */
  noMediaWithCopy?: number | null;
  /** The two newest complete competitor_brand_daily rows, newest first. */
  daily: { day: string; active: number }[];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const LINK = { tab: "competitor-ads", label: "Competitor ads" } as const;

export function buildScrapeHealthAlerts(now: Date, brands: BrandScrapeInput[]): UrgentAlert[] {
  const out: UrgentAlert[] = [];
  for (const b of brands) {
    // 1. The scrape stopped running for this page.
    const ageH = b.lastScrapedAt ? (now.getTime() - Date.parse(b.lastScrapedAt)) / 3_600_000 : null;
    if (ageH == null || ageH > STALE_HOURS) {
      out.push({
        id: `scrape:stale:${b.pageId}`,
        fingerprint: b.lastScrapedAt ?? "never",
        level: "critical",
        title: `${b.name} ads haven't been scraped ${ageH == null ? "yet" : `in ${ageH < 48 ? `${Math.round(ageH)}h` : `${Math.round(ageH / 24)} days`}`}`,
        detail: `The daily competitor ad scrape (Outlier, 05:45 UTC) should run every day. New ${b.name} ads are missing until it does.`,
        link: LINK,
      });
    }

    // 2. Live ads saved with no creative.
    const share = b.live > 0 ? b.noMedia / b.live : 0;
    if (b.noMedia >= NO_MEDIA_MIN_COUNT && share >= NO_MEDIA_MIN_SHARE) {
      out.push({
        id: `scrape:no-media:${b.pageId}`,
        // A 10-point band: dismissing it holds until the share moves a band.
        fingerprint: `band:${Math.floor(share * 10)}`,
        level: share >= 0.5 ? "critical" : "warning",
        title: `${b.noMedia} of ${b.live} live ${b.name} ads (${pct(share)}) have no video or image`,
        detail:
          `The scrape saved them without the creative. ` +
          (b.noMediaWithCopy != null
            ? b.noMediaWithCopy > 0
              ? `The Competitor ads tab fills in ${b.noMediaWithCopy} from a captured copy of the same ad; the other ${b.noMedia - b.noMediaWithCopy} show blank. `
              : "None has a captured copy to borrow from, so they show blank in the Competitor ads tab. "
            : "") +
          (b.noMediaNew > 0
            ? `${b.noMediaNew} of the ${b.noMedia} came in with the latest scrape, so the gap is growing. `
            : "None came in with the latest scrape. ") +
          `Usually Meta age-gates newer ads for signed-out readers; read them from a signed-in browser.`,
        link: LINK,
      });
    }

    // 3 + 4. Live count fell to zero, or dropped sharply, day over day.
    const [cur, prev] = b.daily;
    if (cur && prev) {
      if (cur.active === 0 && prev.active >= ZERO_MIN_PREV) {
        out.push({
          id: `scrape:zero:${b.pageId}`,
          fingerprint: cur.day,
          level: "critical",
          title: `The scrape found 0 live ${b.name} ads`,
          detail: `${prev.active} were live the day before (${prev.day}). Either they paused everything or the scrape is coming back empty.`,
          link: LINK,
        });
      } else if (prev.active >= DROP_MIN_PREV && (prev.active - cur.active) / prev.active >= DROP_MIN_SHARE) {
        out.push({
          id: `scrape:drop:${b.pageId}`,
          fingerprint: cur.day,
          level: "warning",
          title: `${b.name} live ads fell from ${prev.active} to ${cur.active} in a day`,
          detail: `Down ${pct((prev.active - cur.active) / prev.active)} on ${cur.day}. Check the Ad Library before trusting it: a partial scrape looks the same as a big pause.`,
          link: LINK,
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Fetcher (DreamMe Internal, the database Outlier writes to)

interface BrandRow {
  page_id: string;
  brand_name: string | null;
  page_name: string | null;
  last_scraped_at: string | null;
}

/** Live ads with no saved creative: Outlier writes media_type 'unknown'. */
const NO_MEDIA = "is_active=is.true&media_type=eq.unknown";

/** PostgREST returns at most 1,000 rows a request: page until a short page. */
async function getAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const rows = await sbGet<T[]>("internal", `${path}&limit=1000&offset=${offset}`);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/** Blank live ads that have a captured copy (same page and collation group,
 *  with a frame), i.e. the ones the Competitor ads tab can still show. */
async function countWithCopy(page: string): Promise<number> {
  const blank = await getAll<{ collation_id: string | null }>(
    `competitor_ads?select=collation_id&page_id=eq.${page}&${NO_MEDIA}&collation_id=not.is.null&order=id`,
  );
  const ids = [...new Set(blank.map((r) => r.collation_id).filter((c): c is string => !!c))];
  const withCopy = new Set<string>();
  for (let i = 0; i < ids.length; i += 80) {
    const list = ids.slice(i, i + 80).map((c) => `"${c.replace(/"/g, "")}"`).join(",");
    const donors = await getAll<{ collation_id: string }>(
      `competitor_ads?select=collation_id&page_id=eq.${page}&thumbnail_url=not.is.null&collation_id=in.(${encodeURIComponent(list)})&order=id`,
    );
    for (const d of donors) withCopy.add(d.collation_id);
  }
  return blank.filter((r) => r.collation_id && withCopy.has(r.collation_id)).length;
}

export async function loadScrapeHealthAlerts(now = new Date()): Promise<UrgentAlert[]> {
  const brands = await sbGet<BrandRow[]>(
    "internal",
    "competitor_brands?select=page_id,brand_name,page_name,last_scraped_at&active=is.true&order=page_id",
  );
  const inputs = await Promise.all(
    brands.map(async (b): Promise<BrandScrapeInput> => {
      const page = encodeURIComponent(b.page_id);
      // "Came in with the latest scrape": first seen within 12h before it.
      const newSince = b.last_scraped_at
        ? new Date(Date.parse(b.last_scraped_at) - 12 * 3_600_000).toISOString()
        : null;
      const [live, noMedia, noMediaNew, daily, noMediaWithCopy] = await Promise.all([
        sbCount("internal", `competitor_ads?select=id&page_id=eq.${page}&is_active=is.true`),
        sbCount("internal", `competitor_ads?select=id&page_id=eq.${page}&${NO_MEDIA}`),
        newSince
          ? sbCount("internal", `competitor_ads?select=id&page_id=eq.${page}&${NO_MEDIA}&first_seen_at=gte.${newSince}`)
          : Promise.resolve(0),
        sbGet<{ day: string; active: number }[]>(
          "internal",
          `competitor_brand_daily?select=day,active&page_id=eq.${page}&complete=is.true&order=day.desc&limit=2`,
        ),
        // Best effort: the alert still stands without the split.
        countWithCopy(page).catch(() => null),
      ]);
      return {
        pageId: b.page_id,
        name: b.brand_name || b.page_name || b.page_id,
        lastScrapedAt: b.last_scraped_at,
        live,
        noMedia,
        noMediaNew,
        noMediaWithCopy,
        daily,
      };
    }),
  );
  return buildScrapeHealthAlerts(now, inputs);
}
