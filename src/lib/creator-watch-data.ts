/**
 * Overview > Creators > "Is this ours?": reading, the daily pull and the
 * Yes / No / Undo answers. Server only (service role). Rules in ./creator-watch.ts.
 *
 * The pull and the answers take their I/O as an argument (WatchIO, DecideIO) so
 * the tests can run them against fakes; the real ones are at the bottom.
 *
 * Two promises the code keeps:
 * - The daily pull never changes an answer. It inserts new videos with
 *   ignore-duplicates and only ever PATCHes rows still pending.
 * - Undo only deletes a creator_manual_posts row that Yes created (its id is
 *   kept on the video); a link someone pasted by hand is never removed.
 */
import { addManualPost, TrackerInputError } from "@/lib/creator-tracker-data";
import { MissingTableError, mapLimit, sbAll, sbDelete, sbGet, sbInsertIgnore, sbPatch } from "@/lib/revenue-plan/db";
import {
  MAX_TRANSCRIPTS,
  easternDay,
  likelyOurs,
  normalizeHandle,
  pageBudget,
  planPage,
  recentDecisions,
  sortPending,
  startOfEasternDay,
  UNDO_DAYS,
  type FeedItem,
  type FeedVideo,
  type WatchAccountRow,
  type WatchStatus,
  type WatchVideoRow,
} from "@/lib/creator-watch";

const DAY = 86_400_000;

export class WatchInputError extends TrackerInputError {}

// ---------------------------------------------------------------------------
// The daily pull

export interface WatchIO {
  /** Active watched accounts. */
  listAccounts(): Promise<WatchAccountRow[]>;
  /** Every stored video of an account, any status. */
  storedVideos(accountId: string): Promise<Pick<WatchVideoRow, "video_id" | "status" | "transcript_checked_at" | "caption" | "url" | "is_photo">[]>;
  /** One page of the account's newest-first feed (1 ScrapeCreators credit). */
  fetchFeed(handle: string, cursor: string | null): Promise<{ items: FeedItem[]; hasMore: boolean; cursor: string | null }>;
  /** A video's transcript (1 credit when there is one, 0 when not). */
  fetchTranscript(url: string): Promise<{ text: string | null; note: string | null }>;
  /** Insert new videos; a video already stored is skipped, never overwritten. */
  insertVideos(rows: Record<string, unknown>[]): Promise<void>;
  /** PATCH one video by its platform id, only while it is still pending. */
  patchPendingVideo(videoId: string, fields: Record<string, unknown>): Promise<void>;
  patchAccount(id: string, fields: Record<string, unknown>): Promise<void>;
}

export interface PullResult {
  accounts: number;
  pages: number;
  found: number;
  transcripts: number;
  flagged: number;
  errors: string[];
}

/**
 * For each active account: read its feed newest-first until a page reaches a
 * video already stored or the start date (at most MAX_PAGES), insert the new
 * ones as pending, refresh pending ones' views, then read each new video's
 * transcript once. Every failure is caught and reported, never thrown.
 */
/** Transcript reads at once, and when to stop starting new ones (the cron function has 300 s for everything). */
const TRANSCRIPT_CONCURRENCY = 3;
const DEFAULT_BUDGET_MS = 100_000;

export async function pullWatchedAccounts(io: WatchIO, now = Date.now(), budgetMs = DEFAULT_BUDGET_MS): Promise<PullResult> {
  const started = Date.now();
  const out: PullResult = { accounts: 0, pages: 0, found: 0, transcripts: 0, flagged: 0, errors: [] };
  const accounts = await io.listAccounts();
  out.accounts = accounts.length;
  const queue: { handle: string; videoId: string; url: string; caption: string | null }[] = [];

  for (const acc of accounts) {
    try {
      const stored = await io.storedVideos(acc.id);
      const storedIds = new Set(stored.map((s) => s.video_id));
      const taken = new Set<string>();
      // Left over from an earlier run's transcript cap.
      for (const s of stored) if (s.status === "pending" && !s.transcript_checked_at && !s.is_photo) queue.push({ handle: acc.handle, videoId: s.video_id, url: s.url, caption: s.caption });

      const fresh: FeedVideo[] = [];
      const known: FeedVideo[] = [];
      let cursor: string | null = null;
      let reachedEnd = false;
      const budget = pageBudget(stored.length, acc.last_checked_at, now);
      for (let page = 0; page < budget; page++) {
        const feed = await io.fetchFeed(acc.handle, cursor);
        out.pages++;
        const plan = planPage(feed.items, acc.handle, acc.start_at, storedIds, taken);
        fresh.push(...plan.fresh);
        known.push(...plan.known);
        if (plan.done || !feed.hasMore || !feed.cursor) {
          reachedEnd = true;
          break;
        }
        cursor = feed.cursor;
      }
      // Ran out of pages before reaching a stored video or the start date: older
      // videos in between will never be asked about. Say so rather than hide it.
      const gap = reachedEnd ? null : `read ${budget} pages without reaching the last stored video or the start date; older videos were skipped`;
      if (gap) out.errors.push(`@${acc.handle}: ${gap}`);

      const nowIso = new Date(now).toISOString();
      await io.insertVideos(
        fresh.map((v) => {
          const hint = likelyOurs(v.caption, null);
          return {
            account_id: acc.id,
            platform: "tiktok",
            video_id: v.videoId,
            url: v.url,
            caption: v.caption,
            posted_at: v.postedAt,
            thumbnail_url: v.thumbnail,
            views: v.views,
            is_photo: v.isPhoto,
            likely_ours: hint.likely,
            likely_reason: hint.reason,
            // A photo post has no speech: the caption is all there is.
            transcript_checked_at: v.isPhoto ? nowIso : null,
            transcript_note: v.isPhoto ? "Photo post: caption only" : null,
            status: "pending",
          };
        }),
      );
      out.found += fresh.length;
      for (const v of fresh) if (!v.isPhoto) queue.push({ handle: acc.handle, videoId: v.videoId, url: v.url, caption: v.caption });

      // Same call, so fresher numbers and covers for videos still waiting for an answer.
      for (const v of known) {
        try {
          await io.patchPendingVideo(v.videoId, { views: v.views, ...(v.thumbnail ? { thumbnail_url: v.thumbnail } : {}) });
        } catch (e) {
          out.errors.push(`@${acc.handle} ${v.videoId}: ${(e as Error).message.slice(0, 120)}`);
        }
      }
      await io.patchAccount(acc.id, { last_checked_at: nowIso, last_error: gap });
    } catch (e) {
      const msg = (e as Error).message.slice(0, 200);
      out.errors.push(`@${acc.handle}: ${msg}`);
      try {
        await io.patchAccount(acc.id, { last_checked_at: new Date(now).toISOString(), last_error: msg });
      } catch {
        /* the error is already in the report */
      }
    }
  }

  // One transcript per new video, ever: a read that fails is noted, not retried.
  // Past the time budget the rest wait, unread, for tomorrow's run.
  const unique = [...new Map(queue.map((q) => [q.videoId, q])).values()].slice(0, MAX_TRANSCRIPTS);
  await mapLimit(unique, TRANSCRIPT_CONCURRENCY, async (q) => {
    if (Date.now() - started > budgetMs) return;
    let fields: Record<string, unknown>;
    try {
      const t = await io.fetchTranscript(q.url);
      out.transcripts++;
      const hint = likelyOurs(q.caption, t.text);
      if (hint.likely) out.flagged++;
      fields = { likely_ours: hint.likely, likely_reason: hint.reason, transcript_note: t.text ? null : t.note ?? "No transcript" };
    } catch (e) {
      const msg = (e as Error).message.slice(0, 160);
      out.errors.push(`transcript ${q.videoId}: ${msg}`);
      fields = { transcript_note: `Transcript could not be read: ${msg}` };
    }
    try {
      await io.patchPendingVideo(q.videoId, { ...fields, transcript_checked_at: new Date(now).toISOString() });
    } catch (e) {
      out.errors.push(`save transcript ${q.videoId}: ${(e as Error).message.slice(0, 120)}`);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Yes / No / Undo

export interface DecideIO {
  getVideo(id: string): Promise<(WatchVideoRow & { creator_id: string | null; creator_name: string }) | null>;
  /** Track the post on the Overview; created=false when someone already had. */
  addManual(url: string, creatorId: string | null, creatorName: string): Promise<{ id: string; created: boolean }>;
  deleteManual(id: string): Promise<void>;
  /** PATCH the video only if its status is still `from`; returns rows matched. */
  patchIfStatus(id: string, from: WatchStatus, fields: Record<string, unknown>): Promise<number>;
}

/**
 * ours: add it to the posts added by hand, then mark it. not_ours: mark it.
 * pending (undo): remove the post Yes added, if Yes added it, then unmark.
 * Each answer applies only to the status the admin saw, so a double click or
 * two people answering at once can't stack.
 */
export async function decideVideo(io: DecideIO, id: string, to: WatchStatus, now = Date.now()): Promise<WatchStatus> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new WatchInputError("Bad id");
  const v = await io.getVideo(id);
  if (!v) throw new WatchInputError("That video is not in the list");
  const at = new Date(now).toISOString();

  if (to === "pending") {
    if (v.status === "pending") return "pending";
    if (v.status === "ours" && v.manual_post_id) await io.deleteManual(v.manual_post_id);
    await io.patchIfStatus(id, v.status, { status: "pending", decided_at: null, manual_post_id: null });
    return "pending";
  }
  if (v.status !== "pending") {
    if (v.status === to) return to;
    throw new WatchInputError("Already answered; undo it first");
  }
  if (to === "not_ours") {
    const n = await io.patchIfStatus(id, "pending", { status: "not_ours", decided_at: at });
    if (!n) throw new WatchInputError("Someone answered this a moment ago; reload");
    return "not_ours";
  }
  const post = await io.addManual(v.url, v.creator_id, v.creator_name);
  const n = await io.patchIfStatus(id, "pending", { status: "ours", decided_at: at, manual_post_id: post.created ? post.id : null });
  if (!n) {
    if (post.created) await io.deleteManual(post.id);
    throw new WatchInputError("Someone answered this a moment ago; reload");
  }
  return "ours";
}

// ---------------------------------------------------------------------------
// The Overview payload

export type WatchVideo = WatchVideoRow & { creator_name: string; handle: string };

export interface WatchPayload {
  /** False until migration 0152 has run. */
  ready: boolean;
  accounts: WatchAccountRow[];
  pending: WatchVideo[];
  /** Answered in the last UNDO_DAYS days, newest first. */
  decided: WatchVideo[];
  /** Why the list could not be read, when it could not. */
  error?: string;
}

const ACCOUNT_COLS = "id,creator_id,creator_name,platform,handle,start_at,active,added_at,last_checked_at,last_error";
const VIDEO_COLS =
  "id,account_id,platform,video_id,url,caption,posted_at,thumbnail_url,views,is_photo,likely_ours,likely_reason,transcript_checked_at,transcript_note,status,decided_at,manual_post_id,found_at";

export async function loadWatch(now = Date.now()): Promise<WatchPayload> {
  try {
    const since = new Date(now - UNDO_DAYS * DAY).toISOString();
    const [accounts, videos] = await Promise.all([
      sbGet<WatchAccountRow[]>("internal", `creator_watch_accounts?select=${ACCOUNT_COLS}&order=added_at.asc&limit=200`),
      sbGet<WatchVideoRow[]>("internal", `creator_watch_videos?select=${VIDEO_COLS}&or=(status.eq.pending,decided_at.gte.${since})&order=posted_at.desc&limit=500`),
    ]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const withOwner = (r: WatchVideoRow): WatchVideo => ({ ...r, creator_name: byId.get(r.account_id)?.creator_name ?? "Unknown creator", handle: byId.get(r.account_id)?.handle ?? "" });
    const active = new Set(accounts.filter((a) => a.active).map((a) => a.id));
    return {
      ready: true,
      accounts: accounts.filter((a) => a.active),
      // A stopped account's leftovers drop out of the question list.
      pending: sortPending(videos.filter((v) => v.status === "pending" && active.has(v.account_id))).map(withOwner),
      decided: recentDecisions(videos, now).slice(0, 30).map(withOwner),
    };
  } catch (e) {
    if (e instanceof MissingTableError) return { ready: false, accounts: [], pending: [], decided: [] };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Watched accounts

export async function addWatchAccount(input: { handle: string; creatorId: string | null; creatorName: string; startDay?: string }, now = Date.now()): Promise<WatchAccountRow> {
  const handle = normalizeHandle(input.handle);
  if (!handle) throw new WatchInputError("That is not a TikTok handle");
  const name = input.creatorName.trim();
  if (!name) throw new WatchInputError("Pick whose account it is");
  const creatorId = input.creatorId && !input.creatorId.startsWith("name:") ? input.creatorId : null;
  try {
    const [existing] = await sbGet<WatchAccountRow[]>("internal", `creator_watch_accounts?select=${ACCOUNT_COLS}&platform=eq.tiktok&handle=eq.${encodeURIComponent(handle)}&limit=1`);
    if (existing) {
      if (existing.active) throw new WatchInputError(`@${handle} is already watched`);
      // Back on: answers given before are kept, and their videos are never asked about again.
      await sbPatch(`creator_watch_accounts?id=eq.${existing.id}`, { active: true, creator_id: creatorId, creator_name: name });
    } else {
      const startAt = startOfEasternDay(input.startDay ?? easternDay(now));
      await sbInsertIgnore("creator_watch_accounts", [{ creator_id: creatorId, creator_name: name, platform: "tiktok", handle, start_at: startAt }], "platform,handle");
    }
    const [saved] = await sbGet<WatchAccountRow[]>("internal", `creator_watch_accounts?select=${ACCOUNT_COLS}&platform=eq.tiktok&handle=eq.${encodeURIComponent(handle)}&limit=1`);
    return saved;
  } catch (e) {
    if (e instanceof MissingTableError) throw new WatchInputError("Watching accounts needs migration 0152 to run first");
    throw e;
  }
}

export async function stopWatchAccount(id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new WatchInputError("Bad id");
  await sbPatch(`creator_watch_accounts?id=eq.${id}`, { active: false });
}

// ---------------------------------------------------------------------------
// The real I/O

const SC_BASE = "https://api.scrapecreators.com";

async function sc(path: string, params: Record<string, string>): Promise<Response> {
  const key = process.env.SCRAPECREATORS_API_KEY ?? "";
  if (!key) throw new Error("No ScrapeCreators key on this server");
  return fetch(`${SC_BASE}${path}?${new URLSearchParams(params)}`, {
    headers: { "x-api-key": key },
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
}

export const liveWatchIO: WatchIO = {
  listAccounts: () => sbGet<WatchAccountRow[]>("internal", `creator_watch_accounts?select=${ACCOUNT_COLS}&active=eq.true&limit=200`),
  // Paged: PostgREST hands back at most 1000 rows a request.
  storedVideos: (accountId) =>
    sbAll("internal", `creator_watch_videos?select=video_id,status,transcript_checked_at,caption,url,is_photo&account_id=eq.${accountId}&order=id.asc`),
  async fetchFeed(handle, cursor) {
    const params: Record<string, string> = { handle, sort_by: "latest" };
    if (cursor) params.max_cursor = cursor;
    const res = await sc("/v3/tiktok/profile/videos", params);
    if (!res.ok) throw new Error(`ScrapeCreators profile ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const d = (await res.json()) as { aweme_list?: FeedItem[]; has_more?: boolean | number; max_cursor?: number | string };
    return { items: d.aweme_list ?? [], hasMore: !!d.has_more, cursor: d.max_cursor != null ? String(d.max_cursor) : null };
  },
  async fetchTranscript(url) {
    const res = await sc("/v1/tiktok/video/transcript", { url });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 160);
      // ScrapeCreators charges nothing and answers 4xx when a video has no captions.
      if (res.status === 404 || res.status === 400) return { text: null, note: "No transcript for this video" };
      throw new Error(`ScrapeCreators transcript ${res.status}: ${body}`);
    }
    const d = (await res.json()) as { transcript?: string | null };
    return { text: d.transcript?.trim() || null, note: d.transcript ? null : "No speech captions on this video" };
  },
  insertVideos: (rows) => sbInsertIgnore("creator_watch_videos", rows, "platform,video_id"),
  async patchPendingVideo(videoId, fields) {
    await sbPatch(`creator_watch_videos?platform=eq.tiktok&video_id=eq.${encodeURIComponent(videoId)}&status=eq.pending`, fields);
  },
  async patchAccount(id, fields) {
    await sbPatch(`creator_watch_accounts?id=eq.${id}`, fields);
  },
};

export const liveDecideIO: DecideIO = {
  async getVideo(id) {
    // Read first: with migration 0152 missing this throws before anything is written.
    const [row] = await sbGet<(WatchVideoRow & { account: { creator_id: string | null; creator_name: string } | null })[]>(
      "internal",
      `creator_watch_videos?select=${VIDEO_COLS},account:creator_watch_accounts(creator_id,creator_name)&id=eq.${id}&limit=1`,
    );
    if (!row) return null;
    const { account, ...rest } = row;
    return { ...rest, creator_id: account?.creator_id ?? null, creator_name: account?.creator_name ?? "Unknown creator" };
  },
  async addManual(url, creatorId, creatorName) {
    try {
      const post = await addManualPost({ url, creatorId, creatorName });
      return { id: post.id, created: true };
    } catch (e) {
      if (!(e instanceof TrackerInputError) || !/already tracked/.test(e.message)) throw e;
      const [existing] = await sbGet<{ id: string }[]>("internal", `creator_manual_posts?select=id&url=eq.${encodeURIComponent(url)}&limit=1`);
      if (!existing) throw e;
      return { id: existing.id, created: false };
    }
  },
  deleteManual: (id) => sbDelete(`creator_manual_posts?id=eq.${id}`),
  patchIfStatus: (id, from, fields) => sbPatch(`creator_watch_videos?id=eq.${id}&status=eq.${from}`, fields),
};
