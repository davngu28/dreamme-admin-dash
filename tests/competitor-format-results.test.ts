import { describe, expect, it } from "vitest";
import { buildBrandResults, daysPhrase, digestHeadline, resultPhrase, type FormatAdRow, type FormatResult } from "@/lib/competitor-ads-tab/format-results";
import { addDays, type RankRow } from "@/lib/competitor-ads-tab/logic";

// Invented brand, ads and dates.
const NOW = new Date("2026-06-30T12:00:00Z");
const TODAY = "2026-06-30";
const PAGE = "111";

const row = (id: string, start: string, over: Partial<FormatAdRow> = {}): FormatAdRow => ({
  ad_archive_id: id,
  page_id: PAGE,
  is_active: true,
  started_at: `${start}T08:00:00Z`,
  ended_at: null,
  first_seen_at: `${start}T09:00:00Z`,
  last_seen_at: `${TODAY}T06:00:00Z`,
  media_type: "video",
  visual_format: "meme",
  hook: `hook ${id}`,
  title: null,
  collation_id: null,
  media_asset_id: `asset-${id}`,
  video_archive_url: null,
  ...over,
});

/** Ranks from `from` to today: a filler ad holds rank 40 (so days count) and `hits` are in the top 20 from their day on. */
function ranks(from: string, hits: Record<string, string> = {}, big = true): RankRow[] {
  const out: RankRow[] = [];
  for (let d = from; d <= TODAY; d = addDays(d, 1)) {
    out.push({ page_id: PAGE, day: d, ad_archive_id: "filler1", rank: 1 });
    if (big) out.push({ page_id: PAGE, day: d, ad_archive_id: "filler40", rank: 40 });
    Object.entries(hits).forEach(([id, day], i) => d >= day && out.push({ page_id: PAGE, day: d, ad_archive_id: id, rank: 2 + i }));
  }
  return out;
}
const run = (rows: FormatAdRow[], r: RankRow[]) => buildBrandResults({ pageId: PAGE, brand: "BrandA", rows, ranks: r }, NOW);

describe("buildBrandResults", () => {
  it("counts copies of one video once, from the first copy's launch to any copy's first top-20 day", () => {
    const b = run(
      [row("1", "2026-06-10", { media_asset_id: "v" }), row("2", "2026-06-14", { media_asset_id: "v" }), row("3", "2026-06-12")],
      ranks("2026-06-01", { "2": "2026-06-15" }),
    );
    expect(b.formats).toHaveLength(1);
    expect(b.formats[0]).toMatchObject({ format: "meme", launched: 2, reached: 1, daysTo: [5] });
    expect(b.formats[0].best).toMatchObject({ adArchiveId: "2", copies: 2 });
  });

  it("joins a hidden ad to its captured copy and leaves out creatives with none", () => {
    const hidden = { media_type: "unknown", media_asset_id: null, visual_format: "greenscreen" };
    const b = run(
      [row("1", "2026-06-10", { collation_id: "c1" }), row("2", "2026-06-10", { ...hidden, collation_id: "c1" }), row("3", "2026-06-11", hidden)],
      ranks("2026-06-01", { "2": "2026-06-12", "3": "2026-06-13" }),
    );
    expect(b.formats.map((f) => [f.format, f.launched, f.reached])).toEqual([["meme", 1, 1]]);
    expect(b.left).toEqual({ hidden: 1, hiddenReached: 1, unlabelled: 0 });
  });

  it("knows a re-upload of an old video by its Meta group, even when its file is named after the ad", () => {
    const b = run(
      [row("10", "2026-03-01", { media_asset_id: "v", collation_id: "c1" }), row("22", "2026-06-25", { media_asset_id: null, video_archive_url: "https://x.test/videos/ad-22.mp4", collation_id: "c1" })],
      ranks("2026-06-01", { "10": "2026-06-05", "22": TODAY }),
    );
    expect(b.launched).toBe(0);
    expect(b.reachedToday).toEqual([]);
  });

  it("scores only ads launched since ranking began and inside the window", () => {
    const b = run([row("1", "2026-06-10"), row("2", "2026-06-20"), row("3", "2026-04-01")], ranks("2026-06-15"));
    expect(b.since).toBe("2026-06-15");
    expect(b.launched).toBe(1);
  });

  it("lists an ad under reachedToday only on its first day there, and only when today has ranks", () => {
    const rows = [row("1", "2026-06-27"), row("2", "2026-06-20")];
    const all = ranks("2026-06-01", { "1": TODAY, "2": "2026-06-22" });
    expect(run(rows, all).reachedToday.map((a) => [a.adArchiveId, a.daysTo])).toEqual([["1", 3]]);
    expect(run(rows, all.filter((r) => r.day < TODAY)).reachedToday).toEqual([]);
  });

  it("follows a new format for a month, with its results", () => {
    const b = run(
      [row("0", "2026-03-01"), row("1", "2026-06-15", { visual_format: "post_it" }), row("2", "2026-06-16", { visual_format: "post_it" })],
      ranks("2026-06-01", { "2": "2026-06-18" }),
    );
    expect(b.newFormats).toHaveLength(1);
    expect(b.newFormats[0]).toMatchObject({ format: "post_it", launched: 2, reached: 1, daysTo: [2], noneBeforeDays: 90 });
  });

  it("does not call a format new when two ads are copies of one video", () => {
    const copy = { visual_format: "post_it", media_asset_id: "v" };
    expect(run([row("0", "2026-03-01"), row("1", "2026-06-15", copy), row("2", "2026-06-16", copy)], ranks("2026-06-01")).newFormats).toEqual([]);
  });

  it("says a brand with few live ads can't be ranked", () => {
    const b = run([row("1", "2026-06-10")], ranks("2026-06-01", { "1": "2026-06-11" }, false));
    expect(b.rankable).toBe(false);
    expect(b.formats[0].reached).toBe(0);
    expect(resultPhrase(b.formats[0], b.rankable)).toBe("1 of 1 still running. Too few ads are live to rank them.");
  });
});

describe("wording", () => {
  const f = (over: Partial<FormatResult>): FormatResult => ({ format: "meme", label: "meme", launched: 5, live: 3, reached: 0, daysTo: [], tooNew: 0, best: null, ...over });

  it("gives the days", () => {
    expect(daysPhrase([1])).toBe("in 1 day");
    expect(daysPhrase([0])).toBe("on launch day");
    expect(daysPhrase([2, 2])).toBe("both in 2 days");
    expect(daysPhrase([2, 3, 9])).toBe("in 2, 3 and 9 days");
    expect(daysPhrase([2, 2, 4, 5, 13, 14])).toBe("fastest in 2 days, half within 4");
  });

  it("doesn't judge ads that are too new", () => {
    expect(resultPhrase(f({ reached: 2, daysTo: [2, 2] }), true)).toBe("2 of 5 reached the top 20, both in 2 days.");
    expect(resultPhrase(f({ tooNew: 5 }), true)).toBe("Too new to judge: all 5 are under two weeks old.");
    expect(resultPhrase(f({ tooNew: 1 }), true)).toBe("None in the top 20 yet, 3 of 5 still running, 1 under two weeks old.");
  });

  it("has a quiet-day headline", () => {
    const quiet = run([row("1", "2026-06-10")], ranks("2026-06-01"));
    expect(digestHeadline([quiet], TODAY)).toMatch(/^Nothing new today/);
    const blind = run([row("1", "2026-06-10")], ranks("2026-06-01").filter((r) => r.day < TODAY));
    expect(digestHeadline([blind], TODAY)).toMatch(/^No ranks came in today/);
    const busy = run([row("1", "2026-06-27")], ranks("2026-06-01", { "1": TODAY }));
    expect(digestHeadline([busy], TODAY)).toBe("1 new ad reached BrandA’s top 20 today, 3 days after launch.");
  });
});
