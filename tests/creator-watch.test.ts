import { describe, expect, it } from "vitest";
import {
  BACKFILL_PAGES,
  MAX_PAGES,
  drawable,
  feedVideo,
  inStartWindow,
  likelyOurs,
  normalizeHandle,
  pageBudget,
  planPage,
  recentDecisions,
  sortPending,
  startOfEasternDay,
  transcriptText,
  type FeedItem,
  type WatchAccountRow,
  type WatchVideoRow,
} from "@/lib/creator-watch";
import { decideVideo, pullWatchedAccounts, type DecideIO, type WatchIO } from "@/lib/creator-watch-data";

/**
 * "Is this ours?": watching a creator's own account. Every handle, caption and
 * transcript here is made up.
 */

const START = "2026-12-07T05:00:00.000Z"; // midnight Dec 7, Eastern
const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const item = (id: string, iso: string, o: Partial<FeedItem> = {}): FeedItem => ({
  aweme_id: id,
  desc: "Random thoughts about the news #health",
  create_time: unix(iso),
  statistics: { play_count: 1000 },
  author: { unique_id: "Sample_Handle" },
  video: { cover: { url_list: [`https://cdn.example/${id}.jpg`] } },
  ...o,
});

describe("likelyOurs", () => {
  it("finds Dream Me in the transcript, any spacing or case", () => {
    for (const said of ["There's a new app called Dream Me", "download DreamMe today", "the dream-me app", "DREAM ME", "try #dreamme"]) {
      expect(likelyOurs("no brand words", `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${said}`)).toEqual({ likely: true, reason: 'says "Dream Me" in the video' });
    }
  });

  it("joins cues, so Dream and Me split across two lines still match", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nit's called Dream\n\n00:00:02.001 --> 00:00:03.000\nMe and it helps";
    expect(likelyOurs(null, vtt).likely).toBe(true);
  });

  it("finds Sushi, and says where each term was found", () => {
    expect(likelyOurs("Meet Sushi 🍣", null)).toEqual({ likely: true, reason: 'caption says "Sushi"' });
    expect(likelyOurs("DreamMe check-in", "and this little guy sushi cheers you on").reason).toBe('says "Sushi" in the video; caption says "Dream Me"');
  });

  it("names every term said, once", () => {
    expect(likelyOurs(null, "a new app called Dream Me, and this little guy Sushi").reason).toBe('says "Dream Me" and "Sushi" in the video');
  });

  it("ignores words that only contain the terms", () => {
    for (const said of ["my dream meal plan", "a dreamy morning", "dream meeting", "sushiro for lunch", "dreams me out"]) {
      expect(likelyOurs(said, said).likely).toBe(false);
    }
    expect(likelyOurs(null, null)).toEqual({ likely: false, reason: null });
  });

  it("strips timestamps and cue numbers from transcripts", () => {
    expect(transcriptText("WEBVTT\n\n1\n00:00:00.320 --> 00:00:02.760\nHello there\n\n2\n00:00:02.761 --> 00:00:04.861 align:start\nfriends")).toBe("Hello there friends");
  });
});

describe("start date", () => {
  it("is midnight Eastern, in winter and in summer", () => {
    expect(startOfEasternDay("2026-12-07")).toBe("2026-12-07T05:00:00.000Z");
    expect(startOfEasternDay("2026-07-04")).toBe("2026-07-04T04:00:00.000Z");
  });

  it("keeps videos posted at or after it", () => {
    expect(inStartWindow("2026-12-07T05:00:00.000Z", START)).toBe(true);
    expect(inStartWindow("2026-12-07T04:59:59.000Z", START)).toBe(false); // 11:59 pm Dec 6 in New York
    expect(inStartWindow(null, START)).toBe(false);
  });
});

describe("drawable", () => {
  it("prefers the JPEG copy of a HEIC cover", () => {
    expect(drawable(["https://x/a.heic?x=1", "https://x/a.heic?x=1", "https://x/a.jpeg?x=1"])).toBe("https://x/a.jpeg?x=1");
    expect(drawable(["https://x/a~tplv-origin.image?x=1"])).toBe("https://x/a~tplv-origin.image?x=1");
    expect(drawable(["https://x/a.heic"])).toBeNull();
    expect(drawable(undefined)).toBeNull();
  });
  it("is what a feed video stores", () => {
    expect(feedVideo(item("113", "2026-12-08T12:00:00Z", { video: { cover: { url_list: ["https://x/c.heic", "https://x/c.jpeg"] } } }), "x")?.thumbnail).toBe("https://x/c.jpeg");
  });
});

describe("normalizeHandle", () => {
  it("accepts @handles and profile links", () => {
    expect(normalizeHandle("@Sample_Handle")).toBe("sample_handle");
    expect(normalizeHandle("https://www.tiktok.com/@sample.handle?lang=en")).toBe("sample.handle");
    expect(normalizeHandle("sample handle")).toBeNull();
    expect(normalizeHandle("")).toBeNull();
  });
});

describe("feedVideo", () => {
  it("builds the link tiktokMeta builds: lowercase handle, video or photo", () => {
    expect(feedVideo(item("111", "2026-12-08T12:00:00Z"), "x")?.url).toBe("https://www.tiktok.com/@sample_handle/video/111");
    const photo = feedVideo(item("112", "2026-12-08T12:00:00Z", { aweme_type: 150, video: undefined }), "x")!;
    expect(photo.url).toBe("https://www.tiktok.com/@sample_handle/photo/112");
    expect(photo.isPhoto).toBe(true);
    expect(feedVideo({ desc: "no id" }, "x")).toBeNull();
  });
});

describe("planPage", () => {
  it("keeps new videos since the start, each once, and stops at the start date", () => {
    const seen = new Set<string>();
    const page = [
      item("900", "2026-10-01T00:00:00Z", { is_top: 1 }), // old pinned: filtered, but doesn't end paging
      item("201", "2026-12-09T20:00:00Z"),
      item("201", "2026-12-09T20:00:00Z"), // repeated in the same feed
      item("200", "2026-12-07T06:00:00Z"),
      item("199", "2026-12-07T03:00:00Z"), // Dec 6 evening in New York
    ];
    const plan = planPage(page, "sample_handle", START, seen);
    expect(plan.fresh.map((v) => v.videoId)).toEqual(["201", "200"]);
    expect(plan.done).toBe(true);
  });

  it("does not end on a pinned video, only on a stored or too-old regular one", () => {
    const plan = planPage([item("900", "2026-10-01T00:00:00Z", { is_top: 1 }), item("301", "2026-12-09T00:00:00Z")], "h", START, new Set());
    expect(plan.done).toBe(false);
    const again = planPage([item("302", "2026-12-10T00:00:00Z"), item("301", "2026-12-09T00:00:00Z")], "h", START, new Set(["301"]));
    expect(again.fresh.map((v) => v.videoId)).toEqual(["302"]);
    expect(again.known.map((v) => v.videoId)).toEqual(["301"]);
    expect(again.done).toBe(true);
  });

  it("skips a video repeated from an earlier page this run without stopping", () => {
    const taken = new Set<string>();
    planPage([item("311", "2026-12-09T00:00:00Z")], "h", START, new Set(), taken);
    const next = planPage([item("311", "2026-12-09T00:00:00Z"), item("310", "2026-12-08T00:00:00Z")], "h", START, new Set(), taken);
    expect(next.fresh.map((v) => v.videoId)).toEqual(["310"]);
    expect(next.done).toBe(false);
  });

  it("skips ads", () => {
    expect(planPage([item("401", "2026-12-09T00:00:00Z", { is_ad: true })], "h", START, new Set()).fresh).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

const account = (o: Partial<WatchAccountRow> = {}): WatchAccountRow => ({
  id: "acc-1",
  creator_id: "kora:k1",
  creator_name: "Sam Sample",
  platform: "tiktok",
  handle: "sample_handle",
  start_at: START,
  active: true,
  added_at: START,
  last_checked_at: null,
  last_error: null,
  ...o,
});

function fakeWatch(opts: {
  pages: FeedItem[][];
  stored?: { video_id: string; status: "pending" | "ours" | "not_ours"; transcript_checked_at?: string | null }[];
  transcripts?: Record<string, string | null | Error>;
  feedError?: Error;
}) {
  const calls = { feed: 0, transcripts: [] as string[], inserted: [] as Record<string, unknown>[], patches: [] as { videoId: string; fields: Record<string, unknown> }[], account: [] as Record<string, unknown>[] };
  const statusOf = new Map((opts.stored ?? []).map((s) => [s.video_id, s.status]));
  const io: WatchIO = {
    listAccounts: async () => [account()],
    storedVideos: async () =>
      (opts.stored ?? []).map((s) => ({ video_id: s.video_id, status: s.status, transcript_checked_at: s.transcript_checked_at ?? "2026-12-08T00:00:00Z", caption: null, url: `https://www.tiktok.com/@sample_handle/video/${s.video_id}`, is_photo: false })),
    async fetchFeed(_h, cursor) {
      if (opts.feedError) throw opts.feedError;
      const i = cursor ? Number(cursor) : 0;
      calls.feed++;
      return { items: opts.pages[i] ?? [], hasMore: i + 1 < opts.pages.length, cursor: String(i + 1) };
    },
    async fetchTranscript(url) {
      const id = url.split("/").pop()!;
      calls.transcripts.push(id);
      const t = opts.transcripts?.[id];
      if (t instanceof Error) throw t;
      return { text: t ?? null, note: t ? null : "No speech captions on this video" };
    },
    async insertVideos(rows) {
      // ignore-duplicates: a stored video is never overwritten.
      for (const r of rows) if (!statusOf.has(String(r.video_id))) {
        statusOf.set(String(r.video_id), "pending");
        calls.inserted.push(r);
      }
    },
    async patchPendingVideo(videoId, fields) {
      if (statusOf.get(videoId) === "pending") calls.patches.push({ videoId, fields });
    },
    async patchAccount(_id, fields) {
      calls.account.push(fields);
    },
  };
  return { io, calls, statusOf };
}

describe("pageBudget", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  it("allows a catch-up for a new or stale account, a few pages otherwise", () => {
    expect(pageBudget(0, null, now)).toBe(BACKFILL_PAGES);
    expect(pageBudget(40, "2026-12-15T12:00:00Z", now)).toBe(BACKFILL_PAGES);
    expect(pageBudget(40, "2026-12-20T03:00:00Z", now)).toBe(MAX_PAGES);
  });
});

describe("pullWatchedAccounts", () => {
  it("inserts new videos once, reads each one's transcript once, and flags the Dream Me one", async () => {
    const { io, calls } = fakeWatch({
      pages: [
        [item("900", "2026-10-01T00:00:00Z", { is_top: 1 }), item("503", "2026-12-10T01:00:00Z"), item("502", "2026-12-09T01:00:00Z")],
        [item("501", "2026-12-08T01:00:00Z"), item("499", "2026-12-06T12:00:00Z")],
        [item("498", "2026-12-05T12:00:00Z")],
      ],
      transcripts: { "503": "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nIt's called Dream Me", "502": null },
    });
    const r = await pullWatchedAccounts(io, Date.parse("2026-12-10T12:00:00Z"));
    expect(calls.feed).toBe(2); // page 2 reached Dec 6: no third call
    expect(calls.inserted.map((v) => v.video_id)).toEqual(["503", "502", "501"]);
    expect(calls.inserted.every((v) => v.status === "pending")).toBe(true);
    expect(calls.transcripts.sort()).toEqual(["501", "502", "503"]);
    expect(r).toMatchObject({ accounts: 1, pages: 2, found: 3, transcripts: 3, flagged: 1, errors: [] });
    const flagged = calls.patches.find((p) => p.videoId === "503")!.fields;
    expect(flagged).toMatchObject({ likely_ours: true, likely_reason: 'says "Dream Me" in the video' });
    expect(calls.patches.find((p) => p.videoId === "502")!.fields.transcript_note).toBe("No speech captions on this video");
  });

  it("never changes an answered video when it shows up again, and reads no transcript for it", async () => {
    const { io, calls, statusOf } = fakeWatch({
      pages: [[item("603", "2026-12-10T01:00:00Z"), item("602", "2026-12-09T01:00:00Z"), item("601", "2026-12-08T01:00:00Z")]],
      stored: [
        { video_id: "602", status: "ours" },
        { video_id: "601", status: "not_ours" },
      ],
      transcripts: { "603": "nothing here" },
    });
    await pullWatchedAccounts(io);
    expect(calls.feed).toBe(1); // stopped at the stored 602
    expect(calls.inserted.map((v) => v.video_id)).toEqual(["603"]);
    expect(calls.transcripts).toEqual(["603"]);
    expect(statusOf.get("602")).toBe("ours");
    expect(statusOf.get("601")).toBe("not_ours");
    expect(calls.patches.map((p) => p.videoId)).toEqual(["603"]);
  });

  it("refreshes views on videos still waiting, and caps pages", async () => {
    const pages = Array.from({ length: 6 }, (_, i) => [item(String(700 - i), `2026-12-${String(10 - (i > 2 ? 2 : 0)).padStart(2, "0")}T0${i}:00:00Z`)]);
    const { io, calls } = fakeWatch({ pages, stored: [{ video_id: "700", status: "pending" }] });
    await pullWatchedAccounts(io);
    expect(calls.feed).toBe(1);
    expect(calls.patches.find((p) => p.videoId === "700")!.fields).toMatchObject({ views: 1000 });

    // A new account may catch up further, and says so when even that is not enough.
    const many = Array.from({ length: BACKFILL_PAGES + 2 }, (_, i) => [item(String(800 - i), "2026-12-09T00:00:00Z")]);
    const capped = fakeWatch({ pages: many });
    const r = await pullWatchedAccounts(capped.io);
    expect(capped.calls.feed).toBe(BACKFILL_PAGES);
    expect(r.errors[0]).toMatch(/older videos were skipped/);
    expect(capped.calls.account[0].last_error).toMatch(/older videos were skipped/);
  });

  it("keeps going when a transcript or the feed fails, and records why", async () => {
    const { io, calls } = fakeWatch({ pages: [[item("901", "2026-12-09T00:00:00Z")]], transcripts: { "901": new Error("timeout") } });
    const r = await pullWatchedAccounts(io);
    expect(r.errors).toEqual(["transcript 901: timeout"]);
    expect(calls.patches[0].fields.transcript_note).toBe("Transcript could not be read: timeout");
    expect(calls.patches[0].fields.transcript_checked_at).toBeTruthy(); // not retried

    const down = fakeWatch({ pages: [], feedError: new Error("ScrapeCreators profile 500") });
    const r2 = await pullWatchedAccounts(down.io);
    expect(r2.errors).toEqual(["@sample_handle: ScrapeCreators profile 500"]);
    expect(down.calls.account[0]).toMatchObject({ last_error: "ScrapeCreators profile 500" });
  });

  it("leaves transcripts for tomorrow once the time budget is spent", async () => {
    const { io, calls } = fakeWatch({ pages: [[item("961", "2026-12-09T00:00:00Z")]] });
    const r = await pullWatchedAccounts(io, Date.now(), -1); // already past it
    expect(r.found).toBe(1);
    expect(calls.transcripts).toEqual([]);
    expect(calls.inserted[0].transcript_checked_at).toBeNull(); // still queued
  });

  it("caption-only for photo posts", async () => {
    const { io, calls } = fakeWatch({ pages: [[item("950", "2026-12-09T00:00:00Z", { aweme_type: 150, desc: "Sushi says hi" })]] });
    await pullWatchedAccounts(io);
    expect(calls.transcripts).toEqual([]);
    expect(calls.inserted[0]).toMatchObject({ is_photo: true, likely_ours: true, likely_reason: 'caption says "Sushi"', transcript_note: "Photo post: caption only" });
  });
});

// ---------------------------------------------------------------------------

const ID = "00000000-0000-4000-8000-000000000001";
const video = (o: Partial<WatchVideoRow> = {}): WatchVideoRow => ({
  id: ID,
  account_id: "acc-1",
  platform: "tiktok",
  video_id: "111",
  url: "https://www.tiktok.com/@sample_handle/video/111",
  caption: "news of the day",
  posted_at: "2026-12-09T00:00:00Z",
  thumbnail_url: null,
  views: 100,
  is_photo: false,
  likely_ours: false,
  likely_reason: null,
  transcript_checked_at: "2026-12-09T01:00:00Z",
  transcript_note: null,
  status: "pending",
  decided_at: null,
  manual_post_id: null,
  found_at: "2026-12-09T01:00:00Z",
  ...o,
});

function fakeDecide(row: WatchVideoRow, opts: { alreadyTracked?: boolean } = {}) {
  let current = { ...row };
  const log: string[] = [];
  const io: DecideIO = {
    getVideo: async () => ({ ...current, creator_id: "kora:k1", creator_name: "Sam Sample" }),
    async addManual(url, creatorId, name) {
      log.push(`add ${url} ${creatorId} ${name}`);
      return opts.alreadyTracked ? { id: "manual-old", created: false } : { id: "manual-new", created: true };
    },
    async deleteManual(id) {
      log.push(`delete ${id}`);
    },
    async patchIfStatus(_id, from, fields) {
      if (current.status !== from) return 0;
      current = { ...current, ...fields } as WatchVideoRow;
      return 1;
    },
  };
  return { io, log, get: () => current };
}

describe("decideVideo", () => {
  it("Yes adds the post for that creator and keeps the id it made; Undo removes it", async () => {
    const f = fakeDecide(video());
    expect(await decideVideo(f.io, ID, "ours")).toBe("ours");
    expect(f.log).toEqual(["add https://www.tiktok.com/@sample_handle/video/111 kora:k1 Sam Sample"]);
    expect(f.get()).toMatchObject({ status: "ours", manual_post_id: "manual-new" });
    expect(await decideVideo(f.io, ID, "pending")).toBe("pending");
    expect(f.log[1]).toBe("delete manual-new");
    expect(f.get()).toMatchObject({ status: "pending", manual_post_id: null, decided_at: null });
  });

  it("Undo never deletes a post someone had already added by hand", async () => {
    const f = fakeDecide(video(), { alreadyTracked: true });
    await decideVideo(f.io, ID, "ours");
    expect(f.get().manual_post_id).toBeNull();
    await decideVideo(f.io, ID, "pending");
    expect(f.log.some((l) => l.startsWith("delete"))).toBe(false);
  });

  it("No just marks it; a second answer needs an undo first", async () => {
    const f = fakeDecide(video());
    await decideVideo(f.io, ID, "not_ours");
    expect(f.log).toEqual([]);
    expect(f.get().status).toBe("not_ours");
    expect(await decideVideo(f.io, ID, "not_ours")).toBe("not_ours"); // double click
    await expect(decideVideo(f.io, ID, "ours")).rejects.toThrow(/undo it first/);
  });

  it("rejects bad ids before reading anything", async () => {
    const f = fakeDecide(video());
    await expect(decideVideo(f.io, "nope", "ours")).rejects.toThrow("Bad id");
  });
});

describe("the list", () => {
  it("puts likely-ours first, then newest", () => {
    const rows = [
      video({ id: "a", posted_at: "2026-12-10T00:00:00Z" }),
      video({ id: "b", posted_at: "2026-12-08T00:00:00Z", likely_ours: true }),
      video({ id: "c", posted_at: "2026-12-09T00:00:00Z" }),
    ];
    expect(sortPending(rows).map((r) => r.id)).toEqual(["b", "a", "c"]);
  });

  it("offers undo on answers from the last 14 days", () => {
    const now = Date.parse("2026-12-20T00:00:00Z");
    const rows = [
      video({ id: "old", status: "ours", decided_at: "2026-12-01T00:00:00Z" }),
      video({ id: "new", status: "not_ours", decided_at: "2026-12-19T00:00:00Z" }),
      video({ id: "open" }),
    ];
    expect(recentDecisions(rows, now).map((r) => r.id)).toEqual(["new"]);
  });
});
