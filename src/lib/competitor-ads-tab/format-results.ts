/**
 * How each ad format is doing for a competitor: how many ads they launched in
 * it, how many reached their top 20, and how many days each took. Pure and
 * tested (tests/competitor-format-results.test.ts); read by the daily
 * competitor notice (src/lib/competitor-digest.ts) and the DAD MCP, so both
 * always give the same numbers.
 *
 * Three rules keep the numbers honest:
 * - Copies of one video count once (brands run the same video as many ads).
 *   The clock starts at the first copy's launch and stops the first day any
 *   copy is in the top 20.
 * - Format labels on ads Meta hid from the scrape are guessed from the caption,
 *   so a creative with no captured copy is left out and counted in `left`.
 * - An ad younger than JUDGE_DAYS that hasn't reached the top 20 is "too new",
 *   not a miss.
 */
import { LOOKBACK_DAYS, VISUAL_FORMAT_IGNORE, findNewFormats, formatLabel, type BrandFormatInput } from "./new-formats";
import { addDays, creativeKey, dayOf, daysBetween, indexTop20, mediaKind, top20Stats, type CompetitorAdRow, type RankRow, type Top20Index } from "./logic";

/** Most ads that reach a top 20 do so within two weeks; only about half do within one (checked Dec 2026). */
export const JUDGE_DAYS = 14;
/** Ads launched in this many days are scored. */
export const RESULT_DAYS = 30;
/** How long a format stays on the "new" list, so its results can be followed. */
export const NEW_FORMAT_DAYS = 30;

export type FormatAdRow = Pick<
  CompetitorAdRow,
  "ad_archive_id" | "page_id" | "is_active" | "started_at" | "ended_at" | "first_seen_at" | "media_type" | "hook" | "title" | "collation_id" | "media_asset_id" | "video_archive_url"
> & { visual_format: string | null; last_seen_at: string | null };

/** One creative: every ad that runs the same video or image. */
export interface Creative {
  /** The copy that got furthest (first into the top 20), else the first launched. */
  adArchiveId: string;
  pageId: string;
  format: string | null;
  /** No copy was captured, so the format label can't be trusted. */
  hidden: boolean;
  hook: string | null;
  startedAt: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  live: boolean;
  copies: number;
  /** First day any copy was in the top 20. */
  reachedOn: string | null;
  daysTo: number | null;
  why: "early" | "few" | "notYet" | null;
}

const min = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;
const max = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;
const captured = (r: FormatAdRow) => mediaKind(r.media_type) !== "none";
const usable = (f: string | null): f is string => !!f && !VISUAL_FORMAT_IGNORE.has(f);

/** Most common label; a tie goes to the copy launched first. */
function voteFormat(rows: FormatAdRow[]): string | null {
  const n = new Map<string, number>();
  for (const r of rows) if (usable(r.visual_format)) n.set(r.visual_format, (n.get(r.visual_format) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Group one page's ads into creatives, each with its top-20 history. */
export function buildCreatives(rows: FormatAdRow[], idx: Top20Index): Creative[] {
  // Meta's collation group holds copies of one creative. An ad known only by its
  // group joins the video most of that group uses.
  const files = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const k = creativeKey(r);
    if (!k || !r.collation_id || k.startsWith("collation:")) continue;
    const n = files.get(r.collation_id) ?? new Map<string, number>();
    files.set(r.collation_id, n.set(k, (n.get(k) ?? 0) + 1));
  }
  const main = new Map([...files].map(([c, n]) => [c, [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0]]));
  const groups = new Map<string, FormatAdRow[]>();
  for (const r of rows) {
    const own = creativeKey(r);
    const key = (own?.startsWith("collation:") && main.get(r.collation_id!)) || own || `ad:${r.ad_archive_id}`;
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.values()].map((unsorted) => {
    const g = [...unsorted].sort((a, b) => (a.started_at ?? "9").localeCompare(b.started_at ?? "9") || a.ad_archive_id.localeCompare(b.ad_archive_id));
    const hitOf = (r: FormatAdRow) => idx.byAd.get(r.ad_archive_id)?.[0] ?? null;
    const hits = [...new Set(g.flatMap((r) => idx.byAd.get(r.ad_archive_id) ?? []))].sort();
    const best = hits.length ? g.find((r) => hitOf(r) === hits[0])! : g[0];
    const live = g.some((r) => r.is_active);
    const startedAt = min(g.map((r) => r.started_at));
    const seen = g.filter(captured);
    const stats = top20Stats({ ...idx, byAd: new Map(hits.length ? [["creative", hits]] : []) }, "creative", startedAt, live ? null : max(g.map((r) => r.ended_at ?? r.last_seen_at)));
    return {
      adArchiveId: best.ad_archive_id,
      pageId: best.page_id,
      format: voteFormat(seen),
      hidden: !seen.length,
      hook: [best, ...g].map((r) => (r.hook ?? r.title ?? "").trim()).find(Boolean) ?? null,
      startedAt,
      firstSeenAt: min(g.map((r) => r.first_seen_at)),
      lastSeenAt: max(g.map((r) => r.last_seen_at)),
      live,
      copies: g.length,
      reachedOn: hits[0] ?? null,
      daysTo: stats.daysTo,
      why: stats.why,
    };
  });
}

// ---------------------------------------------------------------- results

export interface AdNote {
  adArchiveId: string;
  format: string | null;
  label: string | null;
  hook: string | null;
  startedAt: string | null;
  /** Launch to first day in the top 20; null when it launched before we tracked the brand. */
  daysTo: number | null;
  copies: number;
}

export interface FormatResult {
  format: string;
  label: string;
  /** Creatives launched in the window. */
  launched: number;
  live: number;
  /** Reached the top 20. */
  reached: number;
  /** Days each one that reached it took, fastest first. */
  daysTo: number[];
  /** Not in the top 20 yet and under JUDGE_DAYS old. */
  tooNew: number;
  /** The fastest ad into the top 20. */
  best: AdNote | null;
}

export interface NewFormat extends FormatResult {
  firstSeen: string;
  /** Days before it with none of this format (all the history we have, when under 90). */
  noneBeforeDays: number;
  example: string | null;
}

export interface BrandResults {
  pageId: string;
  brand: string;
  /** First day scored: the window's start, or the first day we ranked the brand. */
  since: string | null;
  /** Newest day with ranks. */
  rankDay: string | null;
  /** False when too few ads are live for a top 20 to mean anything on rankDay. */
  rankable: boolean;
  liveAds: number;
  launched: number;
  reached: number;
  formats: FormatResult[];
  newFormats: NewFormat[];
  /** First day in the top 20 was `today`. Empty when today has no ranks. */
  reachedToday: AdNote[];
  /** Creatives launched in the window that no format row counts. */
  left: { hidden: number; hiddenReached: number; unlabelled: number };
}

const note = (c: Creative): AdNote => ({
  adArchiveId: c.adArchiveId,
  format: c.hidden ? null : c.format,
  label: c.hidden || !c.format ? null : formatLabel(c.format),
  hook: c.hook ? (c.hook.length > 140 ? `${c.hook.slice(0, 139)}…` : c.hook) : null,
  startedAt: c.startedAt,
  daysTo: c.daysTo,
  copies: c.copies,
});

/** Fewest days first; an ad whose days aren't known goes last. */
const bySpeed = (a: Creative, b: Creative) => (a.daysTo ?? 1e6) - (b.daysTo ?? 1e6) || a.adArchiveId.localeCompare(b.adArchiveId);

function scoreFormat(format: string, list: Creative[], today: string): FormatResult {
  const reached = list.filter((c) => c.reachedOn).sort(bySpeed);
  return {
    format,
    label: formatLabel(format),
    launched: list.length,
    live: list.filter((c) => c.live).length,
    reached: reached.length,
    daysTo: reached.flatMap((c) => (c.daysTo == null ? [] : [c.daysTo])),
    tooNew: list.filter((c) => !c.reachedOn && c.live && daysBetween(c.startedAt!, today) < JUDGE_DAYS).length,
    best: reached[0] ? note(reached[0]) : null,
  };
}

/** First launch day scored: the window's start, or the first day we ranked the brand. */
export function scoredSince(idx: Top20Index, now: Date, windowDays: number): string {
  const from = addDays(now.toISOString().slice(0, 10), -(windowDays - 1));
  return idx.since && idx.since > from ? idx.since : from;
}

export function buildBrandResults(
  input: { pageId: string; brand: string; rows: FormatAdRow[]; ranks: RankRow[] },
  now: Date,
  windowDays = RESULT_DAYS,
): BrandResults {
  const today = now.toISOString().slice(0, 10);
  const idx = indexTop20(input.ranks);
  const creatives = buildCreatives(input.rows, idx);
  const since = scoredSince(idx, now, windowDays);
  const cohort = creatives.filter((c) => c.startedAt && dayOf(c.startedAt) >= since);

  const byFormat = new Map<string, Creative[]>();
  for (const c of cohort) if (!c.hidden && c.format) byFormat.set(c.format, [...(byFormat.get(c.format) ?? []), c]);
  const formats = [...byFormat]
    .map(([f, list]) => scoreFormat(f, list, today))
    .sort((a, b) => b.reached - a.reached || b.launched - a.launched || a.label.localeCompare(b.label));

  // New formats: the Overview alert's own rule, on creatives, over a longer window.
  const windowStart = new Date(now.getTime() - NEW_FORMAT_DAYS * 86_400_000).toISOString();
  const lookback = new Date(now.getTime() - (NEW_FORMAT_DAYS + LOOKBACK_DAYS) * 86_400_000).toISOString();
  const labelled = creatives.filter((c) => !c.hidden && c.format && c.firstSeenAt);
  const priorCounts: Record<string, number> = {};
  for (const c of labelled) if (c.firstSeenAt! < windowStart && (c.lastSeenAt ?? "") >= lookback) priorCounts[c.format!] = (priorCounts[c.format!] ?? 0) + 1;
  const brandInput: BrandFormatInput = {
    pageId: input.pageId,
    name: input.brand,
    trackedSince: min(input.rows.map((r) => r.first_seen_at)),
    recent: labelled.filter((c) => c.firstSeenAt! >= windowStart).map((c) => ({ format: c.format!, firstSeenAt: c.firstSeenAt!, isActive: c.live, hook: c.hook })),
    priorCounts,
  };
  const newFormats = findNewFormats(now, [brandInput], NEW_FORMAT_DAYS)
    .map((n) => ({
      ...scoreFormat(n.format, labelled.filter((c) => c.format === n.format && c.firstSeenAt! >= windowStart && c.startedAt), today),
      firstSeen: n.first,
      noneBeforeDays: Math.min(LOOKBACK_DAYS, daysBetween(n.trackedSince, n.first)),
      example: n.hook,
    }))
    .sort((a, b) => b.firstSeen.localeCompare(a.firstSeen));

  const rankDay = idx.days.at(-1)?.day ?? null;
  const left = cohort.filter((c) => c.hidden || !c.format);
  return {
    pageId: input.pageId,
    brand: input.brand,
    since: idx.since ? since : null,
    rankDay,
    rankable: idx.days.at(-1)?.counts ?? false,
    liveAds: input.rows.filter((r) => r.is_active).length,
    launched: cohort.length,
    reached: cohort.filter((c) => c.reachedOn).length,
    formats,
    newFormats,
    reachedToday: rankDay === today ? creatives.filter((c) => c.reachedOn === today && today !== idx.since).sort(bySpeed).map(note) : [],
    left: {
      hidden: left.filter((c) => c.hidden).length,
      hiddenReached: left.filter((c) => c.hidden && c.reachedOn).length,
      unlabelled: left.filter((c) => !c.hidden).length,
    },
  };
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** "in 2 days", "in 2, 3 and 9 days"; five or more: "fastest in 2 days, half within 5". */
export function daysPhrase(days: number[]): string {
  if (!days.length) return "";
  const one = (d: number) => (d === 0 ? "on launch day" : `in ${plural(d, "day")}`);
  const [a, z] = [days[0], days.at(-1)!];
  if (a === z) return `${days.length === 1 ? "" : days.length === 2 ? "both " : "each "}${one(a)}`;
  if (days.length <= 4) return `in ${list(days.map(String))} days`;
  return `fastest ${one(a)}, half within ${days[Math.ceil(days.length / 2) - 1]}`;
}

/** Is it working? One plain sentence, counts only. */
export function resultPhrase(f: FormatResult, rankable: boolean): string {
  if (f.reached) {
    const speed = daysPhrase(f.daysTo);
    return `${f.reached} of ${f.launched} reached the top 20${speed ? `, ${speed}` : ""}.`;
  }
  const running = `${f.live} of ${f.launched} still running`;
  if (!rankable) return `${running}. Too few ads are live to rank them.`;
  if (f.tooNew === f.launched) return `Too new to judge: ${f.launched === 1 ? "it is" : `all ${f.launched} are`} under two weeks old.`;
  return `None in the top 20 yet, ${running}${f.tooNew ? `, ${f.tooNew} under two weeks old` : ""}.`;
}

/** The notice's one-line summary. */
export function digestHeadline(brands: BrandResults[], today: string): string {
  const parts: string[] = [];
  for (const b of brands) {
    const n = b.reachedToday.length;
    if (n) {
      const fastest = b.reachedToday[0].daysTo;
      const after = fastest === 0 ? "on launch day" : `${plural(fastest ?? 0, "day")} after launch`;
      const speed = fastest == null ? "" : n === 1 ? `, ${after}` : `, the fastest ${after}`;
      parts.push(`${plural(n, "new ad")} reached ${b.brand}’s top 20 today${speed}.`);
    }
    const fresh = b.newFormats.filter((f) => daysBetween(f.firstSeen, today) < 7);
    if (fresh.length) parts.push(`${b.brand} started ${fresh.length === 1 ? "a new format" : "new formats"} this week: ${list(fresh.map((f) => f.label))}.`);
  }
  if (!parts.length && !brands.some((b) => b.rankDay === today)) return "No ranks came in today, so nothing new can be read yet.";
  return parts.join(" ") || "Nothing new today: no new formats, and no new ads in a top 20.";
}
