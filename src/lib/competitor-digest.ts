/**
 * The daily competitor notice: reads the watched brands' ads and ranks, scores
 * them (competitor-ads-tab/format-results.ts, no AI) and keeps one row a day in
 * competitor_digests (migration 0143). Written by /api/cron/competitor-digest,
 * read by the Overview card and the DAD MCP. Server only.
 */
import { MissingTableError, sbAll, sbGet, sbUpsert } from "@/lib/revenue-plan/db";
import { FORMAT_WATCH } from "@/lib/overview-competitor-formats";
import { TOP20_ROWS, dayOf, indexTop20, type RankRow } from "@/lib/competitor-ads-tab/logic";
import { RESULT_DAYS, buildBrandResults, buildCreatives, digestHeadline, scoredSince, type BrandResults, type Creative, type FormatAdRow } from "@/lib/competitor-ads-tab/format-results";
import { staleness } from "@/lib/overview-experiments";

const COLS =
  "ad_archive_id,page_id,is_active,started_at,ended_at,first_seen_at,last_seen_at,media_type,visual_format,hook,title,collation_id,media_asset_id,video_archive_url";

interface BrandInput {
  pageId: string;
  brand: string;
  rows: FormatAdRow[];
  ranks: RankRow[];
}

/** Every ad (stopped ones included) and top-20 rank of the watched brands. */
function loadInputs(): Promise<BrandInput[]> {
  return Promise.all(
    FORMAT_WATCH.map(async ({ pageId, name }) => {
      const [rows, ranks] = await Promise.all([
        sbAll<FormatAdRow>("internal", `competitor_ads?select=${COLS}&page_id=eq.${pageId}&order=id`),
        sbAll<RankRow>(
          "internal",
          `competitor_ad_ranks?select=page_id,day,ad_archive_id,rank&source=eq.outlier&${TOP20_ROWS}&page_id=eq.${pageId}&order=day,ad_archive_id`,
        ),
      ]);
      return { pageId, brand: name, rows, ranks };
    }),
  );
}

export async function loadFormatResults(now = new Date(), windowDays = RESULT_DAYS): Promise<BrandResults[]> {
  return (await loadInputs()).map((i) => buildBrandResults(i, now, windowDays));
}

/** The ads behind one format's numbers: fastest into the top 20 first, then newest. */
export async function loadFormatAds(format: string, now = new Date(), windowDays = RESULT_DAYS): Promise<{ brand: string; since: string; ads: Creative[] }[]> {
  return (await loadInputs()).map((i) => {
    const idx = indexTop20(i.ranks);
    const since = scoredSince(idx, now, windowDays);
    const ads = buildCreatives(i.rows, idx)
      .filter((c) => !c.hidden && c.format === format && c.startedAt && dayOf(c.startedAt) >= since)
      .sort((a, b) => Number(!!b.reachedOn) - Number(!!a.reachedOn) || (a.daysTo ?? 1e6) - (b.daysTo ?? 1e6) || b.startedAt!.localeCompare(a.startedAt!));
    return { brand: i.brand, since, ads };
  });
}

export interface CompetitorDigest {
  day: string;
  generatedAt: string;
  headline: string;
  brands: BrandResults[];
}

export async function buildCompetitorDigest(now = new Date()): Promise<CompetitorDigest> {
  const brands = await loadFormatResults(now);
  const day = now.toISOString().slice(0, 10);
  return { day, generatedAt: now.toISOString(), headline: digestHeadline(brands, day), brands };
}

export async function saveCompetitorDigest(d: CompetitorDigest): Promise<void> {
  await sbUpsert("competitor_digests", [{ day: d.day, generated_at: d.generatedAt, summary: { headline: d.headline, brands: d.brands } }], "day");
}

interface DigestRow {
  day: string;
  generated_at: string;
  summary: { headline: string; brands: BrandResults[] };
}

/** Newest first. Empty before the migration or the first run. */
export async function readCompetitorDigests(limit = 1): Promise<CompetitorDigest[]> {
  try {
    const rows = await sbGet<DigestRow[]>("internal", `competitor_digests?select=day,generated_at,summary&order=day.desc&limit=${limit}`);
    return rows.map((r) => ({ day: r.day, generatedAt: r.generated_at, headline: r.summary.headline, brands: r.summary.brands }));
  } catch (e) {
    if (e instanceof MissingTableError) return [];
    throw e;
  }
}

export interface CompetitorSection extends CompetitorDigest {
  /** The daily job hasn't run for a day and a half. */
  stopped: boolean;
}

/** For the Overview; null until the job has run once. */
export async function fetchCompetitorSection(now = new Date()): Promise<CompetitorSection | null> {
  const [d] = await readCompetitorDigests(1);
  return d ? { ...d, stopped: staleness(d.generatedAt, now).level === "stopped" } : null;
}
