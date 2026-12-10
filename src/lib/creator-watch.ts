/**
 * Overview > Creators > "Is this ours?": the rules for watching a creator's own
 * account (migration 0152). Pure, no I/O; loading and the daily pull are in
 * ./creator-watch-data.ts.
 *
 * - A watched account's videos posted at or after its start date become
 *   candidates, once each (dedupe by video id, whatever their status).
 * - Each new video's transcript is read once. A candidate is "likely ours" when
 *   the caption or the transcript says Dream Me / DreamMe / Sushi. That is only
 *   a hint for sorting and a tag: nothing is ever marked ours without an admin.
 */

const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Rows

export type WatchStatus = "pending" | "ours" | "not_ours";

/** A creator_watch_accounts row. */
export interface WatchAccountRow {
  id: string;
  creator_id: string | null;
  creator_name: string;
  platform: string;
  handle: string;
  start_at: string;
  active: boolean;
  added_at: string;
  last_checked_at: string | null;
  last_error: string | null;
}

/** A creator_watch_videos row. */
export interface WatchVideoRow {
  id: string;
  account_id: string;
  platform: string;
  video_id: string;
  url: string;
  caption: string | null;
  posted_at: string | null;
  thumbnail_url: string | null;
  views: number | null;
  is_photo: boolean;
  likely_ours: boolean;
  likely_reason: string | null;
  transcript_checked_at: string | null;
  transcript_note: string | null;
  status: WatchStatus;
  decided_at: string | null;
  manual_post_id: string | null;
  found_at: string;
}

// ---------------------------------------------------------------------------
// Handles and dates

/** "@Fiery_By_Nature", "tiktok.com/@fiery_by_nature?lang=en" -> "fiery_by_nature"; null when it is not a handle. */
export function normalizeHandle(raw: string): string | null {
  let s = raw.trim();
  const m = s.match(/tiktok\.com\/@([^/?#\s]+)/i);
  if (m) s = m[1];
  s = s.replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9._]{2,24}$/.test(s) ? s : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The Eastern-time calendar day (Dan's day) of an instant, as YYYY-MM-DD. */
export function easternDay(t: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  return parts; // en-CA formats as YYYY-MM-DD
}

/** Midnight Eastern at the start of `ymd`, as an ISO instant. Start dates are Eastern days. */
export function startOfEasternDay(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Bad date ${ymd}`);
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const hourIn = (t: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date(t)));
  // New York is UTC-5 (EST) or UTC-4 (EDT).
  for (const off of [5, 4]) {
    const t = base + off * 3_600_000;
    if (easternDay(t) === ymd && hourIn(t) === 0) return new Date(t).toISOString();
  }
  return new Date(base + 5 * 3_600_000).toISOString();
}

/** True when a video counts for an account with this start: posted at or after it. */
export function inStartWindow(postedAt: string | null, startAt: string): boolean {
  const t = postedAt ? Date.parse(postedAt) : NaN;
  return !Number.isNaN(t) && t >= Date.parse(startAt);
}

// ---------------------------------------------------------------------------
// The likely-ours matcher

/** The plain words of a WEBVTT transcript, cue lines joined, so "Dream" and "Me" split across cues still meet. */
export function transcriptText(vtt: string | null | undefined): string {
  if (!vtt) return "";
  return vtt
    .replace(/^WEBVTT.*$/gm, " ")
    .replace(/^\d+$/gm, " ")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}[^\n]*/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * "Dream Me", "DreamMe", "dream-me", "#dreamme", "DreamMe app" and "Sushi" (the
 * app's mascot), any case. Whole words, so "dream meal" or "dreamy" don't count.
 */
const TERMS: { label: string; re: RegExp }[] = [
  { label: "Dream Me", re: /(?<![a-z0-9])dream[\s._-]*me(?:app)?(?![a-z0-9])/i },
  { label: "Sushi", re: /(?<![a-z0-9])sushi(?![a-z0-9])/i },
];

export interface LikelyOurs {
  likely: boolean;
  /** e.g. 'says "Dream Me" in the video', 'caption says "Sushi"'; null when not likely. */
  reason: string | null;
}

export function likelyOurs(caption: string | null | undefined, transcript: string | null | undefined): LikelyOurs {
  const spoken = transcriptText(transcript);
  const said: string[] = [];
  const written: string[] = [];
  for (const t of TERMS) {
    if (t.re.test(spoken)) said.push(`"${t.label}"`);
    else if (caption && t.re.test(caption)) written.push(`"${t.label}"`);
  }
  const parts = [said.length ? `says ${said.join(" and ")} in the video` : null, written.length ? `caption says ${written.join(" and ")}` : null].filter(Boolean);
  return parts.length ? { likely: true, reason: parts.join("; ") } : { likely: false, reason: null };
}

// ---------------------------------------------------------------------------
// Reading a profile feed (ScrapeCreators /v3/tiktok/profile/videos, newest first)

/** The aweme fields the watch reads. */
export interface FeedItem {
  aweme_id?: string;
  desc?: string;
  create_time?: number;
  is_top?: number | boolean;
  is_ad?: boolean;
  aweme_type?: number;
  statistics?: { play_count?: number };
  author?: { unique_id?: string };
  video?: { cover?: { url_list?: string[] }; origin_cover?: { url_list?: string[] } };
  image_post_info?: { image_post_cover?: { display_image?: { url_list?: string[] } } };
}

/** A video as the watch stores it. */
export interface FeedVideo {
  videoId: string;
  url: string;
  caption: string | null;
  postedAt: string | null;
  thumbnail: string | null;
  views: number | null;
  isPhoto: boolean;
  pinned: boolean;
}

/**
 * The first image a browser can draw. TikTok lists HEIC covers first, which
 * Chrome can't show, and a JPEG copy of the same cover later in the list.
 */
export function drawable(list: string[] | undefined | null): string | null {
  if (!list?.length) return null;
  return list.find((u) => /\.(jpe?g|webp|png)(\?|$)/i.test(u)) ?? list.find((u) => !/\.heic(\?|$)/i.test(u)) ?? null;
}

export function feedVideo(a: FeedItem, handle: string): FeedVideo | null {
  const id = a.aweme_id ? String(a.aweme_id) : "";
  if (!/^\d+$/.test(id)) return null;
  const isPhoto = a.aweme_type === 150 || !!a.image_post_info;
  const author = (a.author?.unique_id ?? handle).toLowerCase();
  const t = Number(a.create_time);
  const views = a.statistics?.play_count;
  return {
    videoId: id,
    // The same spelling tiktokMeta() gives, so Yes finds or makes the same creator_manual_posts row.
    url: `https://www.tiktok.com/@${author}/${isPhoto ? "photo" : "video"}/${id}`,
    caption: a.desc?.trim() || null,
    postedAt: Number.isFinite(t) && t > 0 ? new Date(t * 1000).toISOString() : null,
    thumbnail: drawable(a.video?.cover?.url_list) ?? drawable(a.video?.origin_cover?.url_list) ?? drawable(a.image_post_info?.image_post_cover?.display_image?.url_list),
    views: typeof views === "number" && Number.isFinite(views) ? views : null,
    isPhoto,
    pinned: !!a.is_top,
  };
}

export interface PagePlan {
  /** New candidates on this page: in the start window, not seen before, each once. */
  fresh: FeedVideo[];
  /** Videos already stored (any status), for refreshing pending ones' views. */
  known: FeedVideo[];
  /** No need for an older page: this one reached a stored video or the start date. */
  done: boolean;
}

/**
 * Sort one page of a newest-first feed. Pinned videos sit at the top whatever
 * their age, so they are date-filtered like any other but never end the paging.
 * `stored` is every video id stored for the account before this run: reaching
 * one means everything older is stored too. `taken` collects this run's new
 * ones across pages (updated in place) so a repeat is skipped, not a stop.
 */
export function planPage(items: FeedItem[], handle: string, startAt: string, stored: Set<string>, taken: Set<string> = new Set()): PagePlan {
  const fresh: FeedVideo[] = [];
  const known: FeedVideo[] = [];
  let done = false;
  for (const a of items) {
    const v = feedVideo(a, handle);
    if (!v || a.is_ad) continue;
    if (stored.has(v.videoId)) {
      known.push(v);
      if (!v.pinned) done = true;
      continue;
    }
    // Already taken this run (feeds repeat items across pages): skip, but keep paging.
    if (taken.has(v.videoId)) continue;
    if (!inStartWindow(v.postedAt, startAt)) {
      if (!v.pinned) done = true;
      continue;
    }
    taken.add(v.videoId);
    fresh.push(v);
  }
  return { fresh, known, done };
}

/** Pages read per account per run. ~7 non-pinned videos a page; Ginger posts about 7 a day. */
export const MAX_PAGES = 3;
/** Pages allowed when catching up: a new account, or one not checked for STALE_DAYS. */
export const BACKFILL_PAGES = 10;
export const STALE_DAYS = 2;

/** How many feed pages an account may use this run. */
export function pageBudget(storedCount: number, lastCheckedAt: string | null, now: number): number {
  const last = lastCheckedAt ? Date.parse(lastCheckedAt) : NaN;
  return storedCount === 0 || Number.isNaN(last) || now - last > STALE_DAYS * DAY ? BACKFILL_PAGES : MAX_PAGES;
}
/** Transcripts read per run, across accounts; the rest wait for the next run. */
export const MAX_TRANSCRIPTS = 30;

// ---------------------------------------------------------------------------
// The list on the Overview

/** Likely-ours first, then newest. */
export function sortPending(rows: WatchVideoRow[]): WatchVideoRow[] {
  return [...rows].sort(
    (a, b) => Number(b.likely_ours) - Number(a.likely_ours) || (b.posted_at ?? "").localeCompare(a.posted_at ?? "") || a.id.localeCompare(b.id),
  );
}

/** Decisions shown with an Undo button. */
export const UNDO_DAYS = 14;
export function recentDecisions(rows: WatchVideoRow[], now: number): WatchVideoRow[] {
  return rows
    .filter((r) => r.status !== "pending" && r.decided_at && now - Date.parse(r.decided_at) <= UNDO_DAYS * DAY)
    .sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? ""));
}
