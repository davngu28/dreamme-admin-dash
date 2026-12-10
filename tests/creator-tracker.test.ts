import { describe, expect, it } from "vitest";
import type { PostRow, StatsRow } from "@/lib/creator-performance";
import {
  Registry,
  buildWindow,
  canonicalPostUrl,
  easternWeekday,
  gainedSeries,
  pctChange,
  pickList,
  platformFromUrl,
  type ManualPostRow,
  type PayoutRow,
  type TrackerInput,
} from "@/lib/creator-tracker";
import { instagramMeta, tiktokMeta } from "@/lib/creator-tracker-data";

/**
 * The Overview Creators card: which posts count, how people are matched across
 * sources, what pay it shows, and the daily chart. Every name here is made up.
 */

const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const isoDay = (days: number) => ago(days).slice(0, 10);

let seq = 0;
const post = (o: Partial<PostRow>): PostRow => ({
  id: `p${++seq}`,
  platform: "tiktok",
  handle: "Robin Example",
  posted_at: ago(3),
  views: 100,
  hook: "shot day check in #glp1",
  post_url: null,
  ...o,
});

const manual = (o: Partial<ManualPostRow>): ManualPostRow => ({
  id: `m${++seq}`,
  creator_id: "kora:k1",
  creator_name: "Sam Sample",
  platform: "tiktok",
  url: `https://www.tiktok.com/@sam/video/${seq}`,
  posted_at: ago(2),
  views: 1000,
  views_checked_at: ago(0),
  views_note: null,
  thumbnail_url: null,
  caption: "no brand words in this caption",
  account_handle: "sam",
  added_at: ago(1),
  ...o,
});

const stats = (o: Partial<StatsRow>): StatsRow => ({
  creator_id: "kora:k1",
  date: isoDay(1),
  source: "kora",
  name: "Sam Sample",
  avatar_url: null,
  handles: {},
  track: "paid_ads",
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

const payout = (o: Partial<PayoutRow>): PayoutRow => ({
  amount: -50,
  type: "debit",
  description: "contract_payout",
  status: "completed",
  creatorId: "u1",
  creatorName: "Robin Example",
  createdAt: Math.floor((NOW - 2 * DAY) / 1000),
  ...o,
});

const input = (o: Partial<TrackerInput>): TrackerInput => ({
  now: NOW,
  posts: [],
  stats: [],
  manual: [],
  snapshots: [],
  submissions: [],
  payouts: [],
  roster: [],
  ...o,
});

describe("links added by hand", () => {
  it("knows the platform from the link", () => {
    expect(platformFromUrl("https://www.tiktok.com/@a/video/1")).toBe("tiktok");
    expect(platformFromUrl("https://vm.tiktok.com/ZMabc/")).toBe("tiktok");
    expect(platformFromUrl("https://instagram.com/reel/Abc_1/")).toBe("instagram");
    expect(platformFromUrl("https://m.facebook.com/reel/123")).toBe("facebook");
    expect(platformFromUrl("https://youtu.be/xyz")).toBe("youtube");
    expect(platformFromUrl("https://example.com/video/1")).toBeNull();
    expect(platformFromUrl("not a link")).toBeNull();
  });

  it("spells one post one way, so a second paste is caught", () => {
    expect(canonicalPostUrl("https://www.tiktok.com/@Ginger.Example/video/7683?is_from_webapp=1&sender_device=pc")).toBe(
      "https://www.tiktok.com/@ginger.example/video/7683",
    );
    expect(canonicalPostUrl("https://www.instagram.com/reel/Abc_1/?igsh=xyz")).toBe("https://www.instagram.com/reel/Abc_1/");
    expect(canonicalPostUrl("https://www.youtube.com/shorts/xyz?feature=share")).toBe("https://www.youtube.com/watch?v=xyz");
    expect(canonicalPostUrl("https://www.facebook.com/watch/?v=42&ref=share")).toBe("https://www.facebook.com/watch?v=42");
    expect(canonicalPostUrl("https://www.instagram.com/someprofile/")).toBeNull();
  });

  it("reads a TikTok answer: canonical link, plays, cover, date", () => {
    const m = tiktokMeta(
      {
        aweme_detail: {
          aweme_id: "99",
          desc: " shot day ",
          create_time: 1796900000,
          statistics: { play_count: 1234 },
          author: { unique_id: "Ginger" },
          video: { cover: { url_list: ["https://cdn/c.jpg"] } },
        },
      },
      "https://vm.tiktok.com/x",
    );
    expect(m).toMatchObject({ url: "https://www.tiktok.com/@ginger/video/99", views: 1234, thumbnail: "https://cdn/c.jpg", caption: "shot day", handle: "Ginger" });
    expect(m.postedAt).toBe(new Date(1796900000 * 1000).toISOString());
  });

  it("says why Instagram views are missing instead of storing 0", () => {
    const m = instagramMeta({ code: "Abc", media_type: 1, like_count: 4, display_url: "https://cdn/i.jpg", taken_at: 1796900000 } as never, "u");
    expect(m.views).toBeNull();
    expect(m.viewsNote).toMatch(/photo posts/);
    expect(m.url).toBe("https://www.instagram.com/p/Abc/");
  });
});

describe("who is who", () => {
  it("matches by id first, then by name, ignoring case and nickname quotes", () => {
    const r = new Registry();
    const a = r.get("kora:k1", "Krystyn “Ginger” Monroe", "kora");
    expect(r.get("kora:k1", "someone else", null)).toBe(a);
    expect(r.get(null, "krystyn ginger monroe", "manual")).toBe(a);
    expect([...a.sources].sort()).toEqual(["kora", "manual"]);
    expect(r.get(null, "Another Person", null)).not.toBe(a);
  });

  it("ties a Sideshift post to its roster row through the contract", () => {
    const w = buildWindow(
      input({
        stats: [stats({ creator_id: "sideshift:u1", source: "sideshift", name: "Robin Example", contract_ids: ["c1"] })],
        posts: [post({ contract_id: "c1", handle: "R. Example" })],
      }),
      14,
    );
    expect(w.creators.map((c) => [c.key, c.postCount])).toEqual([["sideshift:u1", 1]]);
  });
});

describe("what counts", () => {
  it("leaves other brands' videos out of every total", () => {
    const w = buildWindow(input({ posts: [post({ views: 300 }), post({ hook: "amazon finds #deal", views: 99_000 })] }), 14);
    expect(w.posts.value).toBe(1);
    expect(w.views.value).toBe(300);
    expect(w.topPosts).toHaveLength(1);
  });

  it("counts hand-added posts toward posts and views but never toward pay", () => {
    const base = input({ stats: [stats({ earnings_cents: 5000 })], payouts: [payout({})] });
    const without = buildWindow(base, 14);
    const withManual = buildWindow({ ...base, manual: [manual({ views: 1000 })] }, 14);
    expect(withManual.posts.value).toBe(without.posts.value! + 1);
    expect(withManual.views.value).toBe(without.views.value! + 1000);
    expect(withManual.paidCents).toBe(without.paidCents);
    expect(withManual.owedCents).toBe(without.owedCents);
    expect(withManual.earnedCents).toBe(without.earnedCents);
    const sam = withManual.creators.find((c) => c.key === "kora:k1")!;
    expect(sam.hasManual).toBe(true);
    expect(sam.sources).toEqual(["kora", "manual"]);
    expect(sam.earnedCents).toBe(5000);
  });

  it("compares posts and creators with the window before, never views", () => {
    const w = buildWindow(input({ posts: [post({ posted_at: ago(2) }), post({ posted_at: ago(3), handle: "Pat" }), post({ posted_at: ago(20) })] }), 14);
    expect(w.posts).toEqual({ value: 2, prev: 1 });
    expect(w.creatorsPosting).toEqual({ value: 2, prev: 1 });
    expect(w.views.prev).toBeNull();
    expect(pctChange(w.posts)).toBe(100);
    expect(pctChange({ value: 3, prev: 0 })).toBeNull();
  });
});

describe("pay", () => {
  it("splits Sideshift payouts into paid in the window and still owed", () => {
    const w = buildWindow(
      input({
        payouts: [
          payout({ amount: -50 }),
          payout({ amount: -253.33, createdAt: Math.floor((NOW - 40 * DAY) / 1000) }),
          payout({ amount: -75, status: "pending" }),
          payout({ amount: 100, type: "credit", description: "wallet_topup", status: "confirmed" }),
        ],
      }),
      14,
    );
    expect(w.paidCents).toBe(5000);
    expect(w.owedCents).toBe(7500);
    expect(w.creators.find((c) => c.key === "sideshift:u1")?.paidCents).toBe(5000);
  });

  it("shows no pay at all when payouts could not be read", () => {
    const w = buildWindow(input({ payouts: null }), 14);
    expect(w.paidCents).toBeNull();
    expect(w.owedCents).toBeNull();
  });

  it("keeps Trybe/Kora earnings apart and never reads Sideshift's earnings column", () => {
    const w = buildWindow(
      input({ stats: [stats({ earnings_cents: 2000 }), stats({ creator_id: "sideshift:u9", source: "sideshift", earnings_cents: 99_999 })] }),
      14,
    );
    expect(w.earnedCents).toBe(2000);
  });
});

describe("ad videos", () => {
  it("counts videos sent in the window by status, and live ads only when a source reports them", () => {
    const sub = (status: "pending" | "approved" | "revisions", daysAgo: number) => ({
      source: "trybe", member_id: "t1", creator_name: "Pat Sample", status, submitted_at: ago(daysAgo),
    });
    const w = buildWindow(input({ submissions: [sub("pending", 1), sub("approved", 2), sub("revisions", 3), sub("pending", 20)] }), 14);
    expect(w.submissions).toEqual({ pending: 1, approved: 1, other: 1 });
    expect(w.adsLive).toBeNull();
    expect(w.creators[0]).toMatchObject({ key: "trybe:t1", sources: ["trybe"] });
    const live = buildWindow(input({ stats: [stats({ source: "trybe", creator_id: "trybe:t1", ads_live: 2 })] }), 14);
    expect(live.adsLive).toBe(2);
  });
});

describe("daily chart", () => {
  it("leaves a day blank, not zero, when it or the day before has no snapshot", () => {
    const p = { id: "a", postedAt: ago(10) };
    const snaps = [3, 2, 0].map((d, i) => ({ post_id: "a", date: isoDay(d), views: [100, 130, 190][i] }));
    const s = gainedSeries([p], snaps, NOW, 14);
    expect(s).toHaveLength(14);
    expect(s.find((d) => d.date === isoDay(2))!.gained).toBe(30);
    expect(s.find((d) => d.date === isoDay(1))!.gained).toBeNull();
    // Today follows a missing day: the 60 views could have come over two days.
    expect(s.find((d) => d.date === isoDay(0))!.gained).toBeNull();
    // Day 3 is the first snapshot ever: nothing before it to measure from.
    expect(s.find((d) => d.date === isoDay(3))!.gained).toBeNull();
  });

  it("puts a post on its Eastern weekday", () => {
    // 03:00 UTC on a Wednesday is still Tuesday evening in New York.
    expect(easternWeekday("2026-12-09T03:00:00Z")).toBe(1);
  });
});

describe("pick list", () => {
  it("lists roster, team and posting people once each", () => {
    const list = pickList({
      stats: [stats({})],
      roster: [{ id: "kora:k1", name: "Sam Sample", source: "kora" }, { id: "trybe:t1", name: "Pat Sample", source: "trybe" }],
      posts: [post({ handle: "Robin Example" })],
      manual: [],
    });
    expect(list.map((p) => p.name)).toEqual(["Pat Sample", "Robin Example", "Sam Sample"]);
  });
});
