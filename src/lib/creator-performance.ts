/**
 * Creator Performance: the rules. Pure, no I/O, so the tab, the Overview alert
 * and the tests all read the same answer. Data loading is in
 * ./creator-performance-data.ts.
 *
 * A creator's organic videos come from social_posts (Sideshift, one row per
 * post, snapshotted daily). Rosters and what paid-ad creators delivered come
 * from creative_creator_stats (one row per creator per day).
 */

/** A video under this many views counts as not landing. */
export const VIEW_FLOOR = 500;
/** The alert looks at videos posted in this many days. */
export const ALERT_WINDOW_DAYS = 14;
/** A video younger than this is not judged yet: nothing has 500 views in its first hour. */
export const MIN_VIDEO_AGE_HOURS = 48;
/** A platform needs this many judged videos before it can trip the alert. */
export const MIN_VIDEOS = 3;
/** Days of daily view gains returned for the trend line. */
export const TREND_DAYS = 14;
/** DreamMe videos returned per creator for the expanded list. */
export const VIDEO_LIST_LIMIT = 24;
/** Other-brand videos listed alongside them, so it is clear what was left out without burying ours. */
export const OTHER_BRAND_LIST_LIMIT = 6;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Sideshift tracks every post on a creator's account, including videos they
 * make for other brands. A caption has to mention DreamMe or the GLP-1 world
 * to count as ours. A DreamMe video with a vague caption is missed; that is
 * the trade Dan chose (Dec 7, 2026) over counting other brands' videos.
 */
export const BRAND_PATTERN =
  /dream\s?me|glp|ozempic|wegovy|mounjaro|zepbound|semaglutide|tirzepatide|retatrutide|shot\s?day|poke\s?day|food\s?noise|weight\s?loss/i;

export const isBrandVideo = (text: string | null | undefined): boolean => BRAND_PATTERN.test(text ?? "");

export type Track = "ugc" | "paid_ads" | "both";
export type CreatorStatus = "active" | "ended" | "unknown";
export type WindowKey = "d14" | "d30" | "all";
export const WINDOW_DAYS: Record<WindowKey, number | null> = { d14: 14, d30: 30, all: null };

/** A social_posts row, as far as this tab needs it. The newer columns are absent before migration 0145. */
export interface PostRow {
  id: string;
  platform: string;
  /** The creator's name (Sideshift's contractorName), not an account handle. */
  handle: string | null;
  posted_at: string | null;
  views: number | null;
  hook: string | null;
  post_url: string | null;
  contract_id?: string | null;
  contractor_id?: string | null;
  program_name?: string | null;
  account_handle?: string | null;
  caption?: string | null;
  thumbnail_url?: string | null;
}

/** A creative_creator_stats row. */
export interface StatsRow {
  creator_id: string;
  date: string;
  source: string;
  name: string;
  avatar_url: string | null;
  handles: Record<string, string | null> | null;
  track: Track | null;
  programs: string[] | null;
  status: string;
  joined_at: string | null;
  contract_ids: string[] | null;
  videos_submitted: number | null;
  videos_approved: number | null;
  ads_live: number | null;
  last_video_at: string | null;
  spend_cents: number | null;
  impressions: number | null;
  views: number | null;
  earnings_cents: number | null;
  platforms: Record<string, Record<string, number | null>> | null;
}

/** The slice of a creative_creators row used to tie a creator back to the pipeline. */
export interface PipelineRef {
  id: string;
  track: Track | null;
  stage: string;
  avatar_url: string | null;
}

export interface ViewSnapshot {
  post_id: string;
  date: string;
  views: number;
}

export interface PerfVideo {
  id: string;
  platform: string;
  postedAt: string | null;
  views: number | null;
  text: string | null;
  url: string | null;
  thumbnail: string | null;
  /** Caption looks like a DreamMe video. Other-brand videos are listed but never counted. */
  brand: boolean;
  /** Counted by the alert: ours, inside the window, old enough, with a view count. */
  judged: boolean;
}

export interface PlatformStats {
  platform: string;
  videos: number;
  views: number;
  /** Highest view count on one video; null when there are none. */
  best: number | null;
}

export interface WindowStats {
  videos: number;
  views: number;
  otherBrand: number;
  platforms: PlatformStats[];
}

export interface CreatorAlert {
  /** Judged videos across every platform. */
  videos: number;
  best: number;
  platforms: { platform: string; videos: number; best: number }[];
}

export interface Delivered {
  submitted: number | null;
  approved: number | null;
  adsLive: number | null;
  spendCents: number | null;
  impressions: number | null;
  views: number | null;
  earningsCents: number | null;
  lastVideoAt: string | null;
  platforms: Record<string, Record<string, number | null>>;
  /** Day the source was last read. */
  asOf: string;
}

export interface PerfCreator {
  id: string;
  name: string;
  source: string;
  track: Track | null;
  programs: string[];
  status: CreatorStatus;
  avatarUrl: string | null;
  joinedAt: string | null;
  handles: Record<string, string | null>;
  /** Stage in the Creator Pipeline tab, when they are in it. */
  pipelineStage: string | null;
  windows: Record<WindowKey, WindowStats>;
  lastVideoAt: string | null;
  alert: CreatorAlert | null;
  /** Views gained per day on their recent DreamMe videos, oldest first. Empty when there is no history. */
  trend: number[];
  gained7: number;
  gainedPrev7: number;
  delivered: Delivered | null;
  videos: PerfVideo[];
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** "Paid Ads" / "Ad Creators" programs are paid ads; anything named UGC is UGC. */
export function trackFromProgram(name: string | null | undefined): Track | null {
  const n = (name ?? "").toLowerCase();
  if (!n) return null;
  if (/\bads?\b|paid/.test(n)) return "paid_ads";
  if (/ugc|organic/.test(n)) return "ugc";
  return null;
}

export function mergeTracks(tracks: (Track | null | undefined)[]): Track | null {
  const set = new Set(tracks.filter(Boolean) as Track[]);
  if (set.has("both") || (set.has("ugc") && set.has("paid_ads"))) return "both";
  return set.has("ugc") ? "ugc" : set.has("paid_ads") ? "paid_ads" : null;
}

export function toVideo(p: PostRow, now: number): PerfVideo {
  const text = p.caption ?? p.hook ?? null;
  const posted = ms(p.posted_at);
  const brand = isBrandVideo(text);
  const judged =
    brand && p.views != null && posted != null && now - posted <= ALERT_WINDOW_DAYS * DAY && now - posted >= MIN_VIDEO_AGE_HOURS * HOUR;
  return {
    id: p.id,
    platform: p.platform,
    postedAt: p.posted_at,
    views: p.views,
    text: text ? text.split("\n")[0].trim().slice(0, 160) : null,
    url: p.post_url ?? null,
    thumbnail: p.thumbnail_url ?? null,
    brand,
    judged,
  };
}

export function windowStats(videos: PerfVideo[], days: number | null, now: number): WindowStats {
  const inWindow = videos.filter((v) => {
    if (days == null) return true;
    const t = ms(v.postedAt);
    return t != null && now - t <= days * DAY;
  });
  const byPlatform = new Map<string, PlatformStats>();
  for (const v of inWindow) {
    if (!v.brand) continue;
    const s = byPlatform.get(v.platform) ?? { platform: v.platform, videos: 0, views: 0, best: null };
    s.videos += 1;
    s.views += v.views ?? 0;
    if (v.views != null && (s.best == null || v.views > s.best)) s.best = v.views;
    byPlatform.set(v.platform, s);
  }
  const platforms = [...byPlatform.values()].sort((a, b) => b.views - a.views);
  return {
    videos: platforms.reduce((n, p) => n + p.videos, 0),
    views: platforms.reduce((n, p) => n + p.views, 0),
    otherBrand: inWindow.filter((v) => !v.brand).length,
    platforms,
  };
}

/**
 * Dan's rule: every recent video is under 500 views on each platform the
 * creator posts on. It fires when at least one platform has MIN_VIDEOS judged
 * videos and no judged video anywhere reaches VIEW_FLOOR. One video over the
 * floor on any platform clears it, and a creator with only a couple of
 * videos is left alone until there is enough to judge.
 */
export function evaluateAlert(videos: PerfVideo[]): CreatorAlert | null {
  const judged = videos.filter((v) => v.judged);
  if (!judged.length) return null;
  const by = new Map<string, { platform: string; videos: number; best: number }>();
  for (const v of judged) {
    const s = by.get(v.platform) ?? { platform: v.platform, videos: 0, best: 0 };
    s.videos += 1;
    s.best = Math.max(s.best, v.views ?? 0);
    by.set(v.platform, s);
  }
  const platforms = [...by.values()].sort((a, b) => b.videos - a.videos);
  const best = Math.max(...platforms.map((p) => p.best));
  if (best >= VIEW_FLOOR) return null;
  if (!platforms.some((p) => p.videos >= MIN_VIDEOS)) return null;
  return { videos: judged.length, best, platforms };
}

/**
 * Views gained per UTC day over the last TREND_DAYS, from daily snapshots of
 * lifetime totals. A post's first snapshot counts in full only when the post
 * went up inside the window: an old post seen for the first time would
 * otherwise look like a spike.
 */
export function viewTrend(
  posts: { id: string; postedAt: string | null }[],
  snapshots: ViewSnapshot[],
  now: number,
  trendDays = TREND_DAYS,
): number[] {
  const days: string[] = [];
  for (let i = trendDays - 1; i >= 0; i--) days.push(new Date(now - i * DAY).toISOString().slice(0, 10));
  const index = new Map(days.map((d, i) => [d, i]));
  const out = days.map(() => 0);
  const windowStart = now - trendDays * DAY;
  const byPost = new Map<string, ViewSnapshot[]>();
  for (const s of snapshots) {
    const list = byPost.get(s.post_id);
    if (list) list.push(s);
    else byPost.set(s.post_id, [s]);
  }
  for (const p of posts) {
    const snaps = (byPost.get(p.id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    let prev: number | null = null;
    for (const s of snaps) {
      const i = index.get(s.date);
      if (prev == null) {
        const posted = ms(p.postedAt);
        if (i != null && posted != null && posted >= windowStart) out[i] += s.views;
      } else if (i != null) {
        out[i] += Math.max(0, s.views - prev);
      }
      prev = s.views;
    }
  }
  return out;
}

export interface BuildInput {
  now: number;
  posts: PostRow[];
  /** Latest row per creator. */
  stats: StatsRow[];
  pipeline: PipelineRef[];
  snapshots: ViewSnapshot[];
}

const sideshiftKey = (p: PostRow) => (p.contract_id ? `contract:${p.contract_id}` : `name:${(p.handle ?? "unknown").trim().toLowerCase()}`);

/** Posts young enough to still be gaining views: the only ones the trend reads history for. */
export const TREND_POST_DAYS = 45;

export function trendPostIds(posts: PostRow[], now: number): string[] {
  return posts
    .filter((p) => {
      const t = ms(p.posted_at);
      return t != null && now - t <= TREND_POST_DAYS * DAY && isBrandVideo(p.caption ?? p.hook);
    })
    .map((p) => p.id);
}

/**
 * One row per creator: everyone with a stats row (accepted on a roster) plus
 * anyone with tracked posts. Creators whose contract ended and who never
 * posted are left out.
 */
export function buildCreators(input: BuildInput): PerfCreator[] {
  const { now } = input;
  const pipeline = new Map(input.pipeline.map((p) => [p.id, p]));

  // Sideshift posts, grouped by contract (or by name before the contract columns existed).
  const groups = new Map<string, PostRow[]>();
  for (const p of input.posts) {
    const k = sideshiftKey(p);
    const list = groups.get(k);
    if (list) list.push(p);
    else groups.set(k, [p]);
  }
  const claimed = new Set<string>();
  const postsFor = (s: StatsRow): PostRow[] => {
    if (s.source !== "sideshift") return [];
    const keys = [...(s.contract_ids ?? []).map((c) => `contract:${c}`), `name:${s.name.trim().toLowerCase()}`];
    const out: PostRow[] = [];
    for (const k of keys) {
      if (claimed.has(k)) continue;
      const g = groups.get(k);
      if (g) {
        claimed.add(k);
        out.push(...g);
      }
    }
    return out;
  };

  const make = (base: {
    id: string; name: string; source: string; track: Track | null; programs: string[]; status: CreatorStatus;
    avatarUrl: string | null; joinedAt: string | null; handles: Record<string, string | null>; delivered: Delivered | null;
  }, posts: PostRow[]): PerfCreator => {
    const all = posts.map((p) => toVideo(p, now)).sort((a, b) => (ms(b.postedAt) ?? 0) - (ms(a.postedAt) ?? 0));
    const windows = {
      d14: windowStats(all, WINDOW_DAYS.d14, now),
      d30: windowStats(all, WINDOW_DAYS.d30, now),
      all: windowStats(all, null, now),
    };
    const trendIds = new Set(trendPostIds(posts, now));
    const trend = trendIds.size
      ? viewTrend(all.filter((v) => trendIds.has(v.id)).map((v) => ({ id: v.id, postedAt: v.postedAt })), input.snapshots.filter((s) => trendIds.has(s.post_id)), now)
      : [];
    const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
    const ref = pipeline.get(base.id);
    const lastOrganic = all.find((v) => v.brand)?.postedAt ?? null;
    return {
      ...base,
      track: mergeTracks([ref?.track, base.track]) ?? (windows.all.videos ? "ugc" : null),
      avatarUrl: base.avatarUrl ?? ref?.avatar_url ?? null,
      pipelineStage: ref?.stage ?? null,
      windows,
      lastVideoAt: [lastOrganic, base.delivered?.lastVideoAt ?? null].filter(Boolean).sort().pop() ?? null,
      // A creator whose contract ended is no longer ours to chase.
      alert: base.status === "ended" ? null : evaluateAlert(all),
      trend,
      gained7: sum(trend.slice(-7)),
      gainedPrev7: sum(trend.slice(0, Math.max(0, trend.length - 7))),
      // Newest first. A creator who posts daily for other brands would otherwise push every DreamMe video off the list.
      videos: [...all.filter((v) => v.brand).slice(0, VIDEO_LIST_LIMIT), ...all.filter((v) => !v.brand).slice(0, OTHER_BRAND_LIST_LIMIT)].sort(
        (a, b) => (ms(b.postedAt) ?? 0) - (ms(a.postedAt) ?? 0),
      ),
    };
  };

  const out: PerfCreator[] = [];
  for (const s of input.stats) {
    const posts = postsFor(s);
    const status: CreatorStatus = s.status === "ended" ? "ended" : "active";
    if (status === "ended" && !posts.length) continue;
    const programs = s.programs ?? [];
    out.push(
      make(
        {
          id: s.creator_id,
          name: s.name,
          source: s.source,
          track: mergeTracks([s.track, ...programs.map(trackFromProgram)]),
          programs,
          status,
          avatarUrl: s.avatar_url,
          joinedAt: s.joined_at,
          handles: s.handles ?? {},
          delivered: {
            submitted: s.videos_submitted,
            approved: s.videos_approved,
            adsLive: s.ads_live,
            spendCents: s.spend_cents,
            impressions: s.impressions,
            views: s.views,
            earningsCents: s.earnings_cents,
            lastVideoAt: s.last_video_at,
            platforms: s.platforms ?? {},
            asOf: s.date,
          },
        },
        posts,
      ),
    );
  }

  // Tracked posts nobody on a roster claims: still listed, status unknown.
  // Grouped by name, so a person whose older posts have no contract id stays one row.
  const leftover = new Map<string, PostRow[]>();
  for (const [k, posts] of groups) {
    if (claimed.has(k)) continue;
    const name = `name:${(posts[0].handle ?? "unknown").trim().toLowerCase()}`;
    const list = leftover.get(name);
    if (list) list.push(...posts);
    else leftover.set(name, [...posts]);
  }
  for (const [k, posts] of leftover) {
    const first = posts[0];
    const programs = [...new Set(posts.map((p) => p.program_name).filter(Boolean) as string[])];
    const userId = posts.map((p) => p.contractor_id).find((c) => c && !c.startsWith("ghost-"));
    out.push(
      make(
        {
          id: userId ? `sideshift:${userId}` : `sideshift:${k}`,
          name: first.handle ?? "Unknown creator",
          source: "sideshift",
          track: mergeTracks(programs.map(trackFromProgram)),
          programs,
          status: "unknown",
          avatarUrl: null,
          joinedAt: null,
          handles: {},
          delivered: null,
        },
        posts,
      ),
    );
  }

  const rank = (c: PerfCreator) => (c.alert ? 0 : c.status === "ended" ? 3 : c.windows.d14.videos || c.delivered?.submitted ? 1 : 2);
  return out.sort(
    (a, b) => rank(a) - rank(b) || b.windows.d14.views - a.windows.d14.views || b.windows.all.views - a.windows.all.views || a.name.localeCompare(b.name),
  );
}

/** Keep the newest row per creator. */
export function latestStats(rows: StatsRow[]): StatsRow[] {
  const by = new Map<string, StatsRow>();
  for (const r of rows) {
    const cur = by.get(r.creator_id);
    if (!cur || r.date > cur.date) by.set(r.creator_id, r);
  }
  return [...by.values()];
}

/** The Overview line. One alert for the whole list; the fingerprint changes when the list does. */
export function creatorAlertSummary(creators: PerfCreator[]): { title: string; detail: string; fingerprint: string } | null {
  const flagged = creators.filter((c) => c.alert);
  if (!flagged.length) return null;
  const names = flagged.map((c) => c.name);
  const shown = names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
  return {
    title:
      flagged.length === 1
        ? `${names[0]}: every recent video is under ${VIEW_FLOOR} views`
        : `${flagged.length} creators have every recent video under ${VIEW_FLOOR} views`,
    detail:
      flagged.length === 1
        ? `${flagged[0].alert!.videos} videos in the last ${ALERT_WINDOW_DAYS} days, best ${flagged[0].alert!.best} views.`
        : `${shown}. Videos from the last ${ALERT_WINDOW_DAYS} days, on every platform they post on.`,
    fingerprint: flagged.map((c) => c.id).sort().join(","),
  };
}
