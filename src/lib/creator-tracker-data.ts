/**
 * Overview > Creators: reading and writing. Server only (service role).
 * The rules are in ./creator-tracker.ts. Reads the same inputs as the
 * Creator Performance tab (loadPerformanceInputs), plus submissions, Sideshift
 * payouts and the posts added by hand (migration 0151).
 */
import { acceptViewUpdate } from "@/lib/clipperSync";
import { isBrandVideo, type ViewSnapshot } from "@/lib/creator-performance";
import { loadPerformanceInputs, loadSnapshots, soft, ssAll } from "@/lib/creator-performance-data";
import { fetchViewsForUrls } from "@/lib/facebookViews";
import { MissingTableError, sbDelete, sbGet, sbUpsert } from "@/lib/revenue-plan/db";
import {
  TRACKER_WINDOWS,
  buildWindow,
  canonicalPostUrl,
  pickList,
  platformFromUrl,
  type ManualPostRow,
  type PayoutRow,
  type Platform,
  type RosterRef,
  type SubmissionRow,
  type TrackerWindow,
} from "@/lib/creator-tracker";
import { drawable } from "@/lib/creator-watch";

const DAY = 86_400_000;

export interface TrackerPayload {
  windows: Record<"d14" | "d30", TrackerWindow>;
  /** Newest Trybe/Kora (and Sideshift) roster snapshot; empty until the first load. */
  asOf: Record<string, string>;
  /** Newest creator_submissions load; null when the table is empty or missing. */
  submissionsAsOf: string | null;
  /** Why Sideshift payouts are missing, when they are. */
  payoutsError: string | null;
  /** False until migration 0151 has run: adding links is off. */
  manualReady: boolean;
  manual: ManualPostRow[];
  pickList: RosterRef[];
  generatedAt: string;
}

const MANUAL_COLS = "id,creator_id,creator_name,platform,url,posted_at,views,views_checked_at,views_note,thumbnail_url,caption,account_handle,added_at";

async function loadManual(): Promise<ManualPostRow[] | null> {
  return soft(sbGet<ManualPostRow[]>("internal", `creator_manual_posts?select=${MANUAL_COLS}&order=added_at.desc&limit=1000`));
}

async function loadPayouts(): Promise<{ rows: PayoutRow[] | null; error: string | null }> {
  if (!process.env.SIDESHIFT_API_KEY) return { rows: null, error: "No Sideshift key on this server" };
  try {
    return { rows: await ssAll<PayoutRow>("/payouts"), error: null };
  } catch (e) {
    return { rows: null, error: e instanceof Error ? e.message.slice(0, 160) : String(e) };
  }
}

export async function loadCreatorTracker(now = Date.now()): Promise<TrackerPayload> {
  const maxDays = Math.max(...TRACKER_WINDOWS);
  const [inputs, manual, submissions, team, payouts] = await Promise.all([
    loadPerformanceInputs(now),
    loadManual(),
    soft(sbGet<(SubmissionRow & { loaded_at: string })[]>("internal", `creator_submissions?select=source,member_id,creator_name,status,submitted_at,loaded_at&submitted_at=gte.${new Date(now - 2 * maxDays * DAY).toISOString()}&limit=1000`)),
    soft(sbGet<{ source: string; member_id: string; name: string }[]>("internal", "creator_team?select=source,member_id,name&on_team=eq.true&limit=1000")),
    loadPayouts(),
  ]);

  // Snapshots for DreamMe posts young enough to still gain views in the chart.
  const young = (iso: string | null) => iso != null && now - Date.parse(iso) <= (maxDays + 45) * DAY;
  const ssIds = inputs.posts.filter((p) => young(p.posted_at) && isBrandVideo(p.caption ?? p.hook)).map((p) => p.id);
  const manualRows = manual ?? [];
  const [ssSnaps, manualSnaps] = await Promise.all([
    loadSnapshots(ssIds, now, maxDays + 1),
    manualRows.length ? soft(loadSnapshots(manualRows.map((m) => m.id), now, maxDays + 1, "creator_manual_post_views")) : Promise.resolve([] as ViewSnapshot[]),
  ]);

  const roster: RosterRef[] = (team ?? []).map((t) => ({ id: `${t.source}:${t.member_id}`, name: t.name, source: t.source }));
  const base = {
    now,
    posts: inputs.posts,
    stats: inputs.stats ?? [],
    manual: manualRows,
    snapshots: [...ssSnaps, ...(manualSnaps ?? [])],
    submissions: submissions ?? [],
    payouts: payouts.rows,
    roster,
  };
  return {
    windows: { d14: buildWindow(base, 14), d30: buildWindow(base, 30) },
    asOf: inputs.asOf,
    submissionsAsOf: (submissions ?? []).map((s) => s.loaded_at).sort().pop() ?? null,
    payoutsError: payouts.error,
    manualReady: manual != null,
    manual: manualRows,
    pickList: pickList(base),
    generatedAt: new Date(now).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Reading a post's numbers (ScrapeCreators, the key the DAD already uses)

const SC_BASE = "https://api.scrapecreators.com";

async function scGet<T>(path: string, url: string): Promise<T> {
  const key = process.env.SCRAPECREATORS_API_KEY ?? "";
  if (!key) throw new Error("No ScrapeCreators key on this server");
  const res = await fetch(`${SC_BASE}${path}?url=${encodeURIComponent(url)}`, {
    headers: { "x-api-key": key },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`ScrapeCreators ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return (await res.json()) as T;
}

export interface PostMeta {
  platform: Platform;
  url: string;
  postedAt: string | null;
  views: number | null;
  viewsNote: string | null;
  thumbnail: string | null;
  caption: string | null;
  handle: string | null;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const unixIso = (v: unknown): string | null => {
  const n = num(v);
  return n && n > 0 ? new Date(n < 1e11 ? n * 1000 : n).toISOString() : null;
};
/** A cover the browser can draw: TikTok lists HEIC first and a JPEG copy after it. */
const first = (o: { url_list?: string[] } | undefined | null) => drawable(o?.url_list);

interface ScTikTok {
  aweme_detail?: {
    aweme_id?: string;
    desc?: string;
    create_time?: number;
    statistics?: { play_count?: number };
    author?: { unique_id?: string };
    video?: { cover?: { url_list?: string[] }; origin_cover?: { url_list?: string[] } };
    image_post_info?: { image_post_cover?: { display_image?: { url_list?: string[] } } };
  };
}

/** TikTok and Instagram mapping, pure so it can be tested on saved responses. */
export function tiktokMeta(d: ScTikTok, pasted: string): PostMeta {
  const a = d.aweme_detail ?? {};
  const author = a.author?.unique_id ?? null;
  const isPhoto = !!a.image_post_info;
  const views = num(a.statistics?.play_count);
  return {
    platform: "tiktok",
    url: author && a.aweme_id ? `https://www.tiktok.com/@${author.toLowerCase()}/${isPhoto ? "photo" : "video"}/${a.aweme_id}` : pasted,
    postedAt: unixIso(a.create_time),
    views,
    viewsNote: views == null ? "TikTok gave no play count" : null,
    thumbnail: first(a.video?.cover) ?? first(a.video?.origin_cover) ?? first(a.image_post_info?.image_post_cover?.display_image),
    caption: a.desc?.trim() || null,
    handle: author,
  };
}

interface IgPost {
  code?: string;
  shortcode?: string;
  play_count?: number | string;
  view_count?: number | string;
  video_view_count?: number | string;
  video_play_count?: number | string;
  taken_at?: number | string;
  taken_at_timestamp?: number | string;
  caption?: { text?: string } | string | null;
  user?: { username?: string };
  owner?: { username?: string };
  display_url?: string;
  thumbnail_src?: string;
  image_versions2?: { candidates?: { url?: string }[] };
  edge_media_to_caption?: { edges?: { node?: { text?: string } }[] };
  media_type?: number;
  is_video?: boolean;
}

export function instagramMeta(raw: IgPost & { data?: { xdt_shortcode_media?: IgPost } }, pasted: string): PostMeta {
  const p = raw.data?.xdt_shortcode_media ?? raw;
  const code = p.code ?? p.shortcode ?? null;
  const caption =
    (typeof p.caption === "string" ? p.caption : p.caption?.text) ?? p.edge_media_to_caption?.edges?.[0]?.node?.text ?? null;
  const views = num(p.play_count ?? p.video_play_count ?? p.video_view_count ?? p.view_count);
  const isVideo = p.is_video ?? p.media_type === 2;
  return {
    platform: "instagram",
    url: code ? `https://www.instagram.com/p/${code}/` : pasted,
    postedAt: unixIso(p.taken_at ?? p.taken_at_timestamp),
    views,
    viewsNote: views == null ? (isVideo === false ? "Instagram shows no view count on photo posts" : "Instagram gave no view count") : null,
    thumbnail: p.image_versions2?.candidates?.[0]?.url ?? p.display_url ?? p.thumbnail_src ?? null,
    caption: caption?.trim() || null,
    handle: p.user?.username ?? p.owner?.username ?? null,
  };
}

/** Views, date, cover and caption for one link. Facebook gives views only, when it gives them; YouTube is not read. */
export async function fetchPostMeta(pasted: string): Promise<PostMeta> {
  const platform = platformFromUrl(pasted);
  const url = canonicalPostUrl(pasted);
  if (!platform || !url) throw new Error("That is not a TikTok, Instagram, Facebook or YouTube post link");
  if (platform === "tiktok") return tiktokMeta(await scGet<ScTikTok>("/v2/tiktok/video", url), url);
  if (platform === "instagram") return instagramMeta(await scGet<IgPost>("/v2/instagram/post", url), url);
  const empty = { platform, url, postedAt: null, thumbnail: null, caption: null, handle: null };
  if (platform === "facebook") {
    try {
      const [r] = await fetchViewsForUrls([url]);
      return { ...empty, views: r?.views ?? null, viewsNote: r?.views == null ? `Facebook gave no view count (${r?.status ?? "no answer"})` : null };
    } catch (e) {
      return { ...empty, views: null, viewsNote: `Facebook could not be read: ${(e as Error).message.slice(0, 100)}` };
    }
  }
  return { ...empty, views: null, viewsNote: "YouTube views are not read yet" };
}

// ---------------------------------------------------------------------------
// Adding and removing

export class TrackerInputError extends Error {}

export async function addManualPost(input: { url: string; creatorId: string | null; creatorName: string }): Promise<ManualPostRow> {
  const name = input.creatorName.trim();
  if (!name) throw new TrackerInputError("Pick who made the post");
  if (!canonicalPostUrl(input.url)) throw new TrackerInputError("That is not a TikTok, Instagram, Facebook or YouTube post link");
  const meta = await fetchPostMeta(input.url);
  try {
    const dupe = await sbGet<{ id: string }[]>("internal", `creator_manual_posts?select=id&url=eq.${encodeURIComponent(meta.url)}&limit=1`);
    if (dupe.length) throw new TrackerInputError("That post is already tracked");
    const now = new Date().toISOString();
    const row = {
      // A "name:" key is the card's own placeholder, not an id anyone else uses.
      creator_id: input.creatorId && !input.creatorId.startsWith("name:") ? input.creatorId : null,
      creator_name: name,
      platform: meta.platform,
      url: meta.url,
      posted_at: meta.postedAt,
      views: meta.views,
      views_checked_at: now,
      views_note: meta.viewsNote,
      thumbnail_url: meta.thumbnail,
      caption: meta.caption,
      account_handle: meta.handle,
    };
    await sbUpsert("creator_manual_posts", [row], "url");
    const [saved] = await sbGet<ManualPostRow[]>("internal", `creator_manual_posts?select=${MANUAL_COLS}&url=eq.${encodeURIComponent(meta.url)}&limit=1`);
    if (saved?.views != null) await sbUpsert("creator_manual_post_views", [{ post_id: saved.id, date: now.slice(0, 10), views: saved.views }], "post_id,date");
    return saved;
  } catch (e) {
    if (e instanceof MissingTableError) throw new TrackerInputError("Adding links needs migration 0151 to run first");
    throw e;
  }
}

export async function removeManualPost(id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new TrackerInputError("Bad id");
  await sbDelete(`creator_manual_posts?id=eq.${id}`);
}

/**
 * Daily refresh, called from /api/cron/sync-post-views: re-read every hand-added
 * post and store today's snapshot. Views never go down (acceptViewUpdate).
 */
export async function refreshManualPosts(today: string): Promise<{ posts: number; updated: number; errors: string[] }> {
  const rows = await loadManual();
  if (!rows?.length) return { posts: 0, updated: 0, errors: [] };
  const errors: string[] = [];
  let updated = 0;
  for (const r of rows) {
    try {
      const meta = await fetchPostMeta(r.url);
      const take = meta.views != null && acceptViewUpdate(r.views, meta.views);
      const views = take ? meta.views : r.views;
      await sbUpsert(
        "creator_manual_posts",
        [{
          ...r,
          views,
          views_checked_at: new Date().toISOString(),
          views_note: views == null ? meta.viewsNote : null,
          // Platform CDN links expire; a fresh one each day keeps the tile drawn.
          thumbnail_url: meta.thumbnail ?? r.thumbnail_url,
          posted_at: r.posted_at ?? meta.postedAt,
          caption: r.caption ?? meta.caption,
          account_handle: r.account_handle ?? meta.handle,
        }],
        "id",
      );
      if (views != null) await sbUpsert("creator_manual_post_views", [{ post_id: r.id, date: today, views }], "post_id,date");
      updated++;
    } catch (e) {
      errors.push(`${r.url}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return { posts: rows.length, updated, errors };
}
