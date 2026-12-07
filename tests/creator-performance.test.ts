import { describe, expect, it } from "vitest";
import {
  buildCreators,
  creatorAlertSummary,
  evaluateAlert,
  isBrandVideo,
  latestStats,
  toVideo,
  trackFromProgram,
  viewTrend,
  windowStats,
  type PostRow,
  type StatsRow,
} from "@/lib/creator-performance";
import { sideshiftStatsRows } from "@/lib/creator-performance-data";

/**
 * The Creator Performance rules: which videos count as ours, when the
 * "every recent video is under 500 views" alert fires, how posts are tied
 * to a person, and the daily view trend. Every name here is made up.
 */

const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

let seq = 0;
const post = (o: Partial<PostRow>): PostRow => ({
  id: `p${++seq}`,
  platform: "tiktok",
  handle: "Robin Example",
  posted_at: ago(5),
  views: 100,
  hook: "what I eat on shot day #glp1",
  post_url: null,
  ...o,
});

const stats = (o: Partial<StatsRow>): StatsRow => ({
  creator_id: "sideshift:u1",
  date: "2026-12-07",
  source: "sideshift",
  name: "Robin Example",
  avatar_url: null,
  handles: {},
  track: null,
  programs: [],
  status: "active",
  joined_at: null,
  contract_ids: [],
  videos_submitted: null,
  videos_approved: null,
  ads_live: null,
  last_video_at: null,
  spend_cents: null,
  impressions: null,
  views: null,
  earnings_cents: null,
  platforms: {},
  ...o,
});

const videos = (rows: Partial<PostRow>[]) => rows.map((r) => toVideo(post(r), NOW));

describe("isBrandVideo", () => {
  it("counts captions that mention DreamMe or the GLP-1 world", () => {
    for (const t of ["my DreamMe streak", "dream me app", "GLP-1 tips", "week 6 on Zepbound", "poke day routine", "food noise is gone"]) {
      expect(isBrandVideo(t), t).toBe(true);
    }
  });
  it("leaves out other brands and empty captions", () => {
    for (const t of ["Amazon finds you need", "new serum review #skincare", "", null, undefined]) {
      expect(isBrandVideo(t), String(t)).toBe(false);
    }
  });
});

describe("toVideo", () => {
  it("judges a brand video posted inside the window and at least 48 hours old", () => {
    expect(toVideo(post({ posted_at: ago(5) }), NOW).judged).toBe(true);
  });
  it("does not judge a video younger than 48 hours", () => {
    expect(toVideo(post({ posted_at: ago(1) }), NOW).judged).toBe(false);
  });
  it("does not judge a video older than 14 days", () => {
    expect(toVideo(post({ posted_at: ago(15) }), NOW).judged).toBe(false);
  });
  it("does not judge another brand's video or one with no view count", () => {
    expect(toVideo(post({ hook: "Amazon finds" }), NOW).judged).toBe(false);
    expect(toVideo(post({ views: null }), NOW).judged).toBe(false);
  });
  it("prefers the full caption over the hook once it is stored", () => {
    const v = toVideo(post({ hook: "day in my life", caption: "day in my life on wegovy\nmore text" }), NOW);
    expect(v.brand).toBe(true);
    expect(v.text).toBe("day in my life on wegovy");
  });
});

describe("evaluateAlert", () => {
  it("fires when three recent videos on a platform are all under 500", () => {
    const a = evaluateAlert(videos([{ views: 120 }, { views: 40 }, { views: 499 }]));
    expect(a).toEqual({ videos: 3, best: 499, platforms: [{ platform: "tiktok", videos: 3, best: 499 }] });
  });
  it("stays quiet with fewer than three videos on every platform", () => {
    expect(evaluateAlert(videos([{ views: 10 }, { views: 20 }]))).toBeNull();
    expect(evaluateAlert(videos([{ views: 10 }, { views: 20 }, { views: 5, platform: "instagram" }, { views: 7, platform: "instagram" }]))).toBeNull();
  });
  it("is cleared by one video at 500 or more", () => {
    expect(evaluateAlert(videos([{ views: 120 }, { views: 40 }, { views: 500 }]))).toBeNull();
  });
  it("is cleared by a video over the floor on another platform", () => {
    expect(evaluateAlert(videos([{ views: 120 }, { views: 40 }, { views: 60 }, { views: 2400, platform: "instagram" }]))).toBeNull();
  });
  it("fires across two platforms when both are low, and reports each", () => {
    const a = evaluateAlert(videos([{ views: 120 }, { views: 40 }, { views: 60 }, { views: 300, platform: "instagram" }]));
    expect(a?.videos).toBe(4);
    expect(a?.best).toBe(300);
    expect(a?.platforms.map((p) => p.platform)).toEqual(["tiktok", "instagram"]);
  });
  it("ignores other-brand videos, old videos and videos under 48 hours old", () => {
    const a = evaluateAlert(
      videos([
        { views: 120 }, { views: 40 }, { views: 60 },
        { views: 90_000, hook: "Amazon finds" },
        { views: 50_000, posted_at: ago(30) },
        { views: 7000, posted_at: ago(1) },
      ]),
    );
    expect(a?.videos).toBe(3);
  });
});

describe("windowStats", () => {
  it("totals brand videos per platform inside the window and counts the rest as other-brand", () => {
    const w = windowStats(
      videos([
        { views: 1000 }, { views: 250 },
        { views: 400, platform: "instagram" },
        { views: 9999, hook: "skincare haul" },
        { views: 5000, posted_at: ago(40) },
      ]),
      14,
      NOW,
    );
    expect(w.videos).toBe(3);
    expect(w.views).toBe(1650);
    expect(w.otherBrand).toBe(1);
    expect(w.platforms).toEqual([
      { platform: "tiktok", videos: 2, views: 1250, best: 1000 },
      { platform: "instagram", videos: 1, views: 400, best: 400 },
    ]);
  });
  it("takes every video when the window is all time", () => {
    expect(windowStats(videos([{ posted_at: ago(200) }, { posted_at: ago(3) }]), null, NOW).videos).toBe(2);
  });
});

describe("viewTrend", () => {
  const day = (n: number) => new Date(NOW - n * DAY).toISOString().slice(0, 10);
  it("turns daily lifetime totals into views gained per day", () => {
    const t = viewTrend(
      [{ id: "a", postedAt: ago(40) }],
      [
        { post_id: "a", date: day(3), views: 1000 },
        { post_id: "a", date: day(2), views: 1400 },
        { post_id: "a", date: day(1), views: 1500 },
      ],
      NOW,
    );
    expect(t).toHaveLength(14);
    // The first snapshot of an old post is a starting point, not a gain.
    expect(t.slice(-4)).toEqual([0, 400, 100, 0]);
  });
  it("counts the first snapshot in full when the post went up inside the window", () => {
    const t = viewTrend([{ id: "a", postedAt: ago(2.5) }], [{ post_id: "a", date: day(2), views: 300 }, { post_id: "a", date: day(1), views: 350 }], NOW);
    expect(t.slice(-3)).toEqual([300, 50, 0]);
  });
  it("never goes negative when a platform's count drops", () => {
    const t = viewTrend([{ id: "a", postedAt: ago(40) }], [{ post_id: "a", date: day(2), views: 900 }, { post_id: "a", date: day(1), views: 850 }], NOW);
    expect(Math.min(...t)).toBe(0);
  });
});

describe("trackFromProgram", () => {
  it("reads the program from its name", () => {
    expect(trackFromProgram("DreamMe Paid Ads - GLP1 App")).toBe("paid_ads");
    expect(trackFromProgram("DreamMe Ad Creators")).toBe("paid_ads");
    expect(trackFromProgram("UGC Creators")).toBe("ugc");
    expect(trackFromProgram("Campaign Manager")).toBeNull();
  });
});

describe("buildCreators", () => {
  it("ties posts to a roster row by contract id, including a second ghost contract", () => {
    const out = buildCreators({
      now: NOW,
      posts: [
        post({ contract_id: "c1", contractor_id: "u1", views: 900 }),
        post({ contract_id: "c2", contractor_id: "ghost-c2", views: 100, platform: "instagram" }),
      ],
      stats: [stats({ contract_ids: ["c1", "c2"], programs: ["UGC Creators"] })],
      pipeline: [],
      snapshots: [],
    });
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("sideshift:u1");
    expect(out[0].track).toBe("ugc");
    expect(out[0].windows.d14.videos).toBe(2);
    expect(out[0].windows.d14.platforms.map((p) => p.platform)).toEqual(["tiktok", "instagram"]);
  });

  it("falls back to the creator's name for posts stored before the contract columns", () => {
    const out = buildCreators({ now: NOW, posts: [post({ handle: "robin example " })], stats: [stats({})], pipeline: [], snapshots: [] });
    expect(out).toHaveLength(1);
    expect(out[0].windows.d14.videos).toBe(1);
  });

  it("lists tracked posts nobody on a roster claims, with status unknown", () => {
    const out = buildCreators({ now: NOW, posts: [post({ handle: "Sam Placeholder", contract_id: "c9", contractor_id: "u9" })], stats: [], pipeline: [], snapshots: [] });
    expect(out[0]).toMatchObject({ id: "sideshift:u9", name: "Sam Placeholder", status: "unknown", track: "ugc" });
  });

  it("keeps an unclaimed person in one row when only their newer posts carry a contract id", () => {
    const out = buildCreators({
      now: NOW,
      posts: [post({ handle: "Sam Placeholder", contract_id: "c9", contractor_id: "u9" }), post({ handle: "Sam Placeholder", posted_at: ago(120) })],
      stats: [],
      pipeline: [],
      snapshots: [],
    });
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("sideshift:u9");
    expect(out[0].windows.all.videos).toBe(2);
  });

  it("drops creators whose contract ended and who never posted, and never flags an ended one", () => {
    const low = [0, 1, 2].map(() => post({ contract_id: "c1", views: 10 }));
    const out = buildCreators({
      now: NOW,
      posts: low,
      stats: [stats({ status: "ended", contract_ids: ["c1"] }), stats({ creator_id: "sideshift:u2", name: "Gone Quiet", status: "ended" })],
      pipeline: [],
      snapshots: [],
    });
    expect(out.map((c) => c.name)).toEqual(["Robin Example"]);
    expect(out[0].status).toBe("ended");
    expect(out[0].alert).toBeNull();
  });

  it("keeps an accepted paid-ad creator with no videos, carrying what they delivered", () => {
    const out = buildCreators({
      now: NOW,
      posts: [],
      stats: [stats({ creator_id: "trybe:t1", source: "trybe", name: "Alex Sample", track: "paid_ads", videos_submitted: 0, joined_at: ago(1) })],
      pipeline: [{ id: "trybe:t1", track: "paid_ads", stage: "yes", avatar_url: "https://example.com/a.jpg" }],
      snapshots: [],
    });
    expect(out[0]).toMatchObject({ source: "trybe", track: "paid_ads", pipelineStage: "yes", avatarUrl: "https://example.com/a.jpg", alert: null });
    expect(out[0].delivered?.submitted).toBe(0);
  });

  it("lists DreamMe videos even when newer other-brand videos outnumber them", () => {
    const out = buildCreators({
      now: NOW,
      posts: [
        ...Array.from({ length: 40 }, (_, i) => post({ hook: "Amazon finds", posted_at: ago(1 + i * 0.1) })),
        post({ hook: "starting wegovy, day one", posted_at: ago(90), views: 5200 }),
      ],
      stats: [],
      pipeline: [],
      snapshots: [],
    });
    expect(out[0].videos.filter((v) => v.brand)).toHaveLength(1);
    expect(out[0].videos.filter((v) => !v.brand)).toHaveLength(6);
    expect(out[0].videos[out[0].videos.length - 1].brand).toBe(true);
  });

  it("sorts flagged creators first", () => {
    const out = buildCreators({
      now: NOW,
      posts: [
        post({ handle: "Big Views", views: 50_000 }),
        ...[0, 1, 2].map(() => post({ handle: "Low Views", views: 30 })),
      ],
      stats: [],
      pipeline: [],
      snapshots: [],
    });
    expect(out.map((c) => c.name)).toEqual(["Low Views", "Big Views"]);
    expect(out[0].alert?.videos).toBe(3);
  });
});

describe("latestStats", () => {
  it("keeps the newest row per creator", () => {
    const rows = latestStats([stats({ date: "2026-12-05", name: "old" }), stats({ date: "2026-12-07", name: "new" }), stats({ creator_id: "kora:k1", date: "2026-12-06" })]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.creator_id === "sideshift:u1")?.name).toBe("new");
  });
});

describe("creatorAlertSummary", () => {
  const flagged = (name: string) => [0, 1, 2].map(() => post({ handle: name, views: 30 }));
  it("is null when nobody is flagged", () => {
    expect(creatorAlertSummary(buildCreators({ now: NOW, posts: [post({ views: 9000 })], stats: [], pipeline: [], snapshots: [] }))).toBeNull();
  });
  it("names a single creator in the title", () => {
    const s = creatorAlertSummary(buildCreators({ now: NOW, posts: flagged("Low Views"), stats: [], pipeline: [], snapshots: [] }));
    expect(s?.title).toBe("Low Views: every recent video is under 500 views");
    expect(s?.detail).toBe("3 videos in the last 14 days, best 30 views.");
  });
  it("counts several, and its fingerprint changes when the list does", () => {
    const two = creatorAlertSummary(buildCreators({ now: NOW, posts: [...flagged("Low One"), ...flagged("Low Two")], stats: [], pipeline: [], snapshots: [] }));
    const one = creatorAlertSummary(buildCreators({ now: NOW, posts: flagged("Low One"), stats: [], pipeline: [], snapshots: [] }));
    expect(two?.title).toBe("2 creators have every recent video under 500 views");
    expect(two?.fingerprint).not.toBe(one?.fingerprint);
  });
});

describe("sideshiftStatsRows", () => {
  const contract = (o: Record<string, unknown>) => ({
    id: "c1", contractorId: "u1", contractorName: "Robin Example", programId: "prog-ugc", status: "active", createdAt: 1_780_000_000, socialProfiles: [], ...o,
  });
  const names = { "prog-ugc": "UGC Creators", "prog-ads": "DreamMe Paid Ads - GLP1 App" };

  it("groups one person's contracts into one row across both programs", () => {
    const rows = sideshiftStatsRows(
      [
        contract({ socialProfiles: [{ platform: "tiktok", handle: "robin.example" }] }),
        contract({ id: "c2", programId: "prog-ads", status: "expired", createdAt: 1_770_000_000 }),
      ],
      names,
      "2026-12-07",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      creator_id: "sideshift:u1", status: "active", track: "both", contract_ids: ["c1", "c2"], handles: { tiktok: "robin.example" },
    });
    // Sideshift timestamps are unix seconds; the earliest contract is when they joined.
    expect(rows[0].joined_at).toBe(new Date(1_770_000_000 * 1000).toISOString());
  });

  it("gives one person with several tracked-handle contracts a single row", () => {
    const rows = sideshiftStatsRows(
      [contract({ id: "c7", contractorId: null, status: "expired" }), contract({ id: "c3", contractorId: null, contractorName: "robin example ", status: "expired" })],
      names,
      "2026-12-07",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ creator_id: "sideshift:ghost-c3", status: "ended" });
    expect([...(rows[0].contract_ids ?? [])].sort()).toEqual(["c3", "c7"]);
  });

  it("folds a tracked-handle contract into the signed-up person with the same name", () => {
    const rows = sideshiftStatsRows([contract({}), contract({ id: "c2", contractorId: null, status: "expired" })], names, "2026-12-07");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ creator_id: "sideshift:u1", status: "active", contract_ids: ["c1", "c2"] });
  });

  it("keeps two signed-up people with the same name apart", () => {
    const rows = sideshiftStatsRows([contract({}), contract({ id: "c2", contractorId: "u2" }), contract({ id: "c3", contractorId: null })], names, "2026-12-07");
    expect(rows.map((r) => r.creator_id).sort()).toEqual(["sideshift:ghost-c3", "sideshift:u1", "sideshift:u2"]);
  });

  it("marks a person ended when no contract is active, and keys ghost contracts by contract id", () => {
    const rows = sideshiftStatsRows([contract({ contractorId: null, status: "expired" })], names, "2026-12-07");
    expect(rows[0]).toMatchObject({ creator_id: "sideshift:ghost-c1", status: "ended", track: "ugc" });
  });
});
