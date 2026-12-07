import { describe, expect, it } from "vitest";
import { sortAds } from "@/lib/competitor-ads-tab/filters";
import { indexTop20, top20Stats, type AdView, type RankRow } from "@/lib/competitor-ads-tab/logic";
import { MAX_RANK, buildRankChart, nearestDot } from "@/lib/competitor-ads-tab/rank-chart";

// Made-up ids and numbers; no real competitor data in this repo.
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
const row = (n: number, id: string, rank: number): RankRow => ({ page_id: "p1", day: day(n), ad_archive_id: id, rank });
/** A day's filler: rank 1 always, and rank 40 when the field is big enough. */
const field = (n: number, big = true): RankRow[] => [row(n, "top", 1), ...(big ? [row(n, "f40", 40)] : [])];
const days = (from: number, to: number, big = true) => Array.from({ length: to - from + 1 }, (_, i) => field(from + i, big)).flat();

describe("top20Stats", () => {
  it("counts from launch to the first top-20 day, and every day in it", () => {
    const idx = indexTop20([...days(5, 14), row(9, "a", 18), row(10, "a", 6), row(13, "a", 20)]);
    expect(top20Stats(idx, "a", `${day(7)}T07:00:00Z`)).toEqual({ daysTo: 2, days: 3, why: null, since: day(5) });
  });
  it("gives no days-to number for an ad launched before tracking, only the days since", () => {
    const idx = indexTop20([...days(5, 14), row(9, "a", 3), row(10, "a", 3)]);
    expect(top20Stats(idx, "a", "2026-09-02T07:00:00Z")).toEqual({ daysTo: null, days: 2, why: "early", since: day(5) });
  });
  it("says not yet for a tracked ad that never got there, and for one launched since the last snapshot", () => {
    const idx = indexTop20(days(5, 14));
    expect(top20Stats(idx, "x", day(8))).toMatchObject({ daysTo: null, days: 0, why: "notYet" });
    expect(top20Stats(idx, "x", day(15))).toMatchObject({ daysTo: null, days: 0, why: "notYet" });
  });
  it("ignores days with fewer than 40 ranked ads", () => {
    const idx = indexTop20([...days(5, 14, false), row(9, "a", 2)]);
    expect(top20Stats(idx, "a", day(8))).toMatchObject({ daysTo: null, days: null, why: "few" });
  });
  it("gives no days-to number when a small day before the first hit could have hidden an earlier one", () => {
    const idx = indexTop20([...days(5, 8, false), ...days(9, 12), row(9, "a", 2)]);
    expect(top20Stats(idx, "a", day(6))).toMatchObject({ daysTo: null, days: 1, why: "few" });
    expect(top20Stats(idx, "a", day(9))).toMatchObject({ daysTo: 0, days: 1, why: null });
  });
  it("never counts rank 40 itself as a top-20 day", () => {
    expect(top20Stats(indexTop20(days(5, 8)), "f40", day(5))).toMatchObject({ days: 0, why: "notYet" });
  });
  it("treats an ad that stopped before tracking, or a page with no ranks, as not tracked", () => {
    expect(top20Stats(indexTop20(days(5, 8)), "a", "2026-09-01", "2026-10-01")).toMatchObject({ days: null, why: "early" });
    expect(top20Stats(indexTop20([]), "a", day(5))).toMatchObject({ days: null, why: "early", since: null });
  });
});

const ad = (id: string, rank: number | null, runDays: number, over: Partial<AdView> = {}) =>
  ({ id, adArchiveId: id, brand: "Alpha", runDays, rank: { now: rank }, top20: null, buckets: [], ...over }) as unknown as AdView;
const t20 = (daysTo: number | null, n: number | null) => ({ daysTo, days: n, why: daysTo == null ? ("early" as const) : null, since: day(5) });

describe("sort by fastest to top 20", () => {
  it("puts the fewest days first, longer stays first among equals, unknowns last by rank", () => {
    const list = [ad("u2", 9, 90, { top20: t20(null, 21) }), ad("slow", 1, 17, { top20: t20(13, 5) }), ad("short", 8, 4, { top20: t20(2, 3) }), ad("long", 4, 16, { top20: t20(2, 15) }), ad("u1", 3, 90, { top20: t20(null, 21) })];
    expect(sortAds(list, "fastest").map((a) => a.id)).toEqual(["long", "short", "slow", "u1", "u2"]);
  });
});

describe("buildRankChart", () => {
  const all = [ad("a", 1, 17), ad("b", 30, 2, { buckets: ["riser"] }), ad("c", 4, 96, { buckets: ["steady"] }), ad("d", 250, 3), ad("e", null, 1)];
  it("draws ranks to 100, best at the top, older ads in their own column", () => {
    const c = buildRankChart(all, all, 800, 500);
    expect(c.dots.map((d) => d.ad.id)).toEqual(["a", "c", "b"]);
    expect(c.dots.map((d) => d.group)).toEqual(["other", "lasting", "breakout"]);
    expect(c.hidden).toBe(1);
    expect(MAX_RANK).toBe(100);
    const by = Object.fromEntries(c.dots.map((d) => [d.ad.id, d]));
    expect(by.a.y).toBeLessThan(by.b.y);
    expect(by.a.x).toBeLessThan(c.splitX!);
    expect(by.c.x).toBeGreaterThan(c.splitX!);
    for (const d of c.dots) expect(d.x > c.plot.left && d.x < c.plot.right).toBe(true);
  });
  it("draws a young ad that has held the top 20 for a week as lasting", () => {
    const held = ad("h", 1, 17, { top20: t20(2, 16) });
    const brief = ad("i", 2, 17, { top20: t20(12, 3) });
    expect(buildRankChart([held, brief], [held, brief], 800, 500).dots.map((d) => d.group)).toEqual(["lasting", "other"]);
  });
  it("keeps dots in place when a filter hides others", () => {
    const full = buildRankChart(all, all, 800, 500).dots.find((d) => d.ad.id === "b")!;
    const one = buildRankChart([all[1]], all, 800, 500).dots[0];
    expect([one.x, one.y]).toEqual([full.x, full.y]);
  });
  it("finds the nearest dot within reach only", () => {
    const { dots } = buildRankChart(all, all, 800, 500);
    expect(nearestDot(dots, dots[0].x + 5, dots[0].y, 26)?.ad.id).toBe("a");
    expect(nearestDot(dots, dots[0].x + 60, dots[0].y, 26)).toBeNull();
  });
});
