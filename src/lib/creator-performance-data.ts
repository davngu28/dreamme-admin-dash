/**
 * Creator Performance: reading and writing. Server only (service role).
 * The rules are in ./creator-performance.ts.
 */
import { MissingTableError, sbAll, sbGet, sbUpsert } from "@/lib/revenue-plan/db";
import {
  ALERT_WINDOW_DAYS,
  buildCreators,
  creatorAlertSummary,
  latestStats,
  mergeTracks,
  trackFromProgram,
  trendPostIds,
  TREND_DAYS,
  type PerfCreator,
  type PipelineRef,
  type PostRow,
  type StatsRow,
  type ViewSnapshot,
} from "@/lib/creator-performance";
import type { UrgentAlert } from "@/lib/overview-alerts";

const DAY = 86_400_000;
/** How far back a roster snapshot still counts as current. Trybe and Kora are loaded by hand or by a daily task. */
const STATS_LOOKBACK_DAYS = 10;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Rows, or null when the table is not there yet (migration 0145 not applied). */
export async function soft<T>(p: Promise<T[]>): Promise<T[] | null> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof MissingTableError) return null;
    throw e;
  }
}

async function loadStats(now: number): Promise<StatsRow[] | null> {
  const rows = await soft(
    sbAll<StatsRow>("internal", `creative_creator_stats?select=*&date=gte.${isoDay(now - STATS_LOOKBACK_DAYS * DAY)}&order=date.desc,creator_id.asc`),
  );
  return rows && latestStats(rows);
}

/** Daily snapshots for these posts over the last `days` + 1 days. */
export async function loadSnapshots(postIds: string[], now: number, days = TREND_DAYS, table = "social_post_views"): Promise<ViewSnapshot[]> {
  const since = isoDay(now - (days + 1) * DAY);
  // Keep posts x days under PostgREST's 1000-row page (50 x 15 for the tab, 30 x 31 for a 30-day chart).
  const per = Math.max(1, Math.floor(1000 / (days + 1)));
  const chunks: string[][] = [];
  for (let i = 0; i < postIds.length; i += per) chunks.push(postIds.slice(i, i + per));
  const pages = await Promise.all(
    chunks.map((ids) =>
      sbGet<ViewSnapshot[]>("internal", `${table}?select=post_id,date,views&post_id=in.(${ids.join(",")})&date=gte.${since}&limit=1000`),
    ),
  );
  return pages.flat();
}

export interface CreatorPerformancePayload {
  creators: PerfCreator[];
  /** Newest roster snapshot per source, so a stale Trybe or Kora read is visible. */
  asOf: Record<string, string>;
  /** False until migration 0145 has run: only tracked Sideshift posts are shown. */
  rosterReady: boolean;
  generatedAt: string;
}

/** What the tab is built from, read once. The Overview Creators card reads the same inputs. */
export interface PerformanceInputs {
  /** Every Sideshift post (other brands' included; filter with isBrandVideo). */
  posts: PostRow[];
  /** Latest roster row per creator; null before migration 0145. */
  stats: StatsRow[] | null;
  pipeline: PipelineRef[];
  /** Newest roster snapshot per source. */
  asOf: Record<string, string>;
}

export async function loadPerformanceInputs(now = Date.now()): Promise<PerformanceInputs> {
  const [posts, stats, pipeline] = await Promise.all([
    sbAll<PostRow>("internal", "social_posts?select=*&source=eq.sideshift&order=posted_at.desc.nullslast,id.asc"),
    loadStats(now),
    soft(sbGet<PipelineRef[]>("internal", "creative_creators?select=id,track,stage,avatar_url&limit=1000")),
  ]);
  const asOf: Record<string, string> = {};
  for (const s of stats ?? []) if (!asOf[s.source] || s.date > asOf[s.source]) asOf[s.source] = s.date;
  return { posts, stats, pipeline: pipeline ?? [], asOf };
}

export async function loadCreatorPerformance(now = Date.now()): Promise<CreatorPerformancePayload> {
  const { posts, stats, pipeline, asOf } = await loadPerformanceInputs(now);
  const snapshots = await loadSnapshots(trendPostIds(posts, now), now);
  return {
    creators: buildCreators({ now, posts, stats: stats ?? [], pipeline, snapshots }),
    asOf,
    rosterReady: stats != null,
    generatedAt: new Date(now).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Overview "Needs attention"

let alertCache: { at: number; value: UrgentAlert[] } | null = null;

/** Creators whose every recent video is under the floor, as one Overview alert. Cached 5 minutes: the data moves once a day. */
export async function loadCreatorViewAlerts(now = new Date()): Promise<UrgentAlert[]> {
  if (alertCache && now.getTime() - alertCache.at < 5 * 60_000) return alertCache.value;
  const t = now.getTime();
  const [posts, stats] = await Promise.all([
    sbAll<PostRow>(
      "internal",
      `social_posts?select=*&source=eq.sideshift&posted_at=gte.${new Date(t - ALERT_WINDOW_DAYS * DAY).toISOString()}&order=posted_at.desc,id.asc`,
    ),
    loadStats(t),
  ]);
  const summary = creatorAlertSummary(buildCreators({ now: t, posts, stats: stats ?? [], pipeline: [], snapshots: [] }));
  const value: UrgentAlert[] = summary
    ? [{ id: "creator-views", level: "warning", link: { tab: "creator-performance", label: "Creator Performance" }, ...summary }]
    : [];
  alertCache = { at: t, value };
  return value;
}

// ---------------------------------------------------------------------------
// Daily Sideshift roster snapshot (called from /api/cron/sync-post-views)

const SS_BASE = (process.env.SIDESHIFT_API_BASE ?? "https://app.sideshift.app/api/v1").replace(/\/+$/, "");
const SS_KEY = process.env.SIDESHIFT_API_KEY ?? "";

interface SsContract {
  id: string;
  contractorId: string | null;
  contractorName: string | null;
  programId: string | null;
  status: string;
  createdAt: number | string | null;
  socialProfiles?: { platform?: string | null; handle?: string | null }[] | null;
}

export async function ssAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 30; page++) {
    const res = await fetch(`${SS_BASE}${path}${path.includes("?") ? "&" : "?"}limit=100&page=${page}`, {
      headers: { "x-api-key": SS_KEY, Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Sideshift ${res.status} on ${path.split("?")[0]}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { data?: T[]; total?: number | string };
    const rows = body.data ?? [];
    out.push(...rows);
    if (!rows.length || out.length >= (Number(body.total) || 0)) break;
  }
  return out;
}

const secondsToIso = (v: number | string | null | undefined): string | null => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n < 1e11 ? n * 1000 : n).toISOString();
};

/** Contracts -> one stats row per person. Pure, so the grouping is testable. */
export function sideshiftStatsRows(
  contracts: SsContract[],
  programNames: Record<string, string>,
  date: string,
): Omit<StatsRow, "videos_submitted" | "videos_approved" | "ads_live" | "last_video_at" | "spend_cents" | "impressions" | "views" | "earnings_cents" | "platforms">[] {
  // One row per person. A contract made for a tracked handle ("ghost") has no
  // contractorId, and one person can hold several, so those are grouped by
  // name; when exactly one signed-up person has that name they are the same
  // person and share a row.
  const nameKey = (c: SsContract) => (c.contractorName ?? "").trim().toLowerCase();
  const add = (m: Map<string, SsContract[]>, k: string, c: SsContract) => {
    const list = m.get(k);
    if (list) list.push(c);
    else m.set(k, [c]);
  };
  const people = new Map<string, SsContract[]>();
  const ghosts = new Map<string, SsContract[]>();
  for (const c of contracts) {
    if (c.contractorId) add(people, c.contractorId, c);
    else add(ghosts, nameKey(c) || `ghost-${c.id}`, c);
  }
  const by = new Map<string, SsContract[]>(people);
  for (const [name, list] of ghosts) {
    const same = [...people.entries()].filter(([, cs]) => cs.some((c) => nameKey(c) === name));
    if (same.length === 1) same[0][1].push(...list);
    else by.set(`ghost-${list.map((c) => c.id).sort()[0]}`, list);
  }
  return [...by.entries()].map(([contractor, list]) => {
    const programs = [...new Set(list.map((c) => programNames[c.programId ?? ""]).filter(Boolean))];
    const handles: Record<string, string | null> = {};
    for (const c of list) for (const p of c.socialProfiles ?? []) if (p.platform && p.handle && !handles[p.platform]) handles[p.platform] = p.handle;
    const joined = list.map((c) => secondsToIso(c.createdAt)).filter(Boolean).sort()[0] ?? null;
    return {
      creator_id: `sideshift:${contractor}`,
      date,
      source: "sideshift",
      name: list.find((c) => c.contractorName)?.contractorName ?? "Unknown creator",
      avatar_url: null,
      handles,
      track: mergeTracks(programs.map(trackFromProgram)),
      programs,
      status: list.some((c) => c.status === "active") ? "active" : "ended",
      joined_at: joined,
      contract_ids: list.map((c) => c.id),
    };
  });
}

/**
 * Snapshot who is on the Sideshift roster today: accepted contracts, and
 * ended ones (their tracked accounts keep posting, and the tab needs to know
 * the contract is over). Invited people who have not accepted are left out.
 */
export async function syncSideshiftRoster(date: string): Promise<{ creators: number; active: number }> {
  if (!SS_KEY) return { creators: 0, active: 0 };
  const [active, expired, programs] = await Promise.all([
    ssAll<SsContract>("/contracts?status=active"),
    ssAll<SsContract>("/contracts?status=expired"),
    ssAll<{ id: string; name?: string | null }>("/programs"),
  ]);
  // Never trust the filter alone: a status the API ignores would write the whole invite list.
  const contracts = [...active, ...expired].filter((c) => c.status === "active" || c.status === "expired");
  const names = Object.fromEntries(programs.map((p) => [p.id, p.name ?? ""]));
  const rows = sideshiftStatsRows(contracts, names, date);
  await sbUpsert("creative_creator_stats", rows, "creator_id,date");
  return { creators: rows.length, active: rows.filter((r) => r.status === "active").length };
}
