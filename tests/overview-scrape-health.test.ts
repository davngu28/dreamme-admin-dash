import { describe, expect, it } from "vitest";
import { buildScrapeHealthAlerts, type BrandScrapeInput } from "@/lib/overview-scrape-health";

// Invented numbers throughout.
const NOW = new Date("2026-12-05T15:00:00Z");
const SCRAPED = "2026-12-05T06:00:00Z";

const brand = (over: Partial<BrandScrapeInput> = {}): BrandScrapeInput => ({
  pageId: "111",
  name: "BrandA",
  lastScrapedAt: SCRAPED,
  live: 100,
  noMedia: 0,
  noMediaNew: 0,
  daily: [
    { day: "2026-12-05", active: 100 },
    { day: "2026-12-04", active: 95 },
  ],
  ...over,
});

const ids = (b: BrandScrapeInput[]) => buildScrapeHealthAlerts(NOW, b).map((a) => a.id);

describe("buildScrapeHealthAlerts", () => {
  it("is silent for a healthy brand and for a page with no live ads", () => {
    expect(ids([brand(), brand({ pageId: "222", live: 0, daily: [{ day: "2026-12-05", active: 0 }, { day: "2026-12-04", active: 2 }] })])).toEqual([]);
  });

  it("flags a scrape older than 36h, or never run", () => {
    expect(ids([brand({ lastScrapedAt: "2026-12-03T20:00:00Z" })])).toEqual(["scrape:stale:111"]);
    expect(ids([brand({ lastScrapedAt: "2026-12-04T06:00:00Z" })])).toEqual([]); // 33h
    const [a] = buildScrapeHealthAlerts(NOW, [brand({ lastScrapedAt: null })]);
    expect(a.level).toBe("critical");
    expect(a.title).toContain("yet");
  });

  it("flags live ads saved with no media, with share and growth", () => {
    const [a] = buildScrapeHealthAlerts(NOW, [brand({ live: 200, noMedia: 120, noMediaNew: 40 })]);
    expect(a.id).toBe("scrape:no-media:111");
    expect(a.level).toBe("critical");
    expect(a.title).toBe("120 of 200 live BrandA ads (60%) have no video or image");
    expect(a.detail).toContain("40 of the 120 came in with the latest scrape");
    expect(a.link).toEqual({ tab: "competitor-ads", label: "Competitor ads" });
  });

  it("says how many the tab fills in from a captured copy", () => {
    const d = (c: number | null) =>
      buildScrapeHealthAlerts(NOW, [brand({ live: 200, noMedia: 120, noMediaWithCopy: c })])[0].detail;
    expect(d(50)).toContain("fills in 50 from a captured copy of the same ad; the other 70 show blank");
    expect(d(0)).toContain("None has a captured copy");
    expect(d(null)).not.toContain("captured copy");
  });

  it("is a warning under half, and quiet under the floors", () => {
    expect(buildScrapeHealthAlerts(NOW, [brand({ noMedia: 30 })])[0].level).toBe("warning");
    expect(ids([brand({ noMedia: 19 })])).toEqual([]); // under 20%
    expect(ids([brand({ live: 30, noMedia: 9 })])).toEqual([]); // under 10 ads
  });

  it("keeps the no-media fingerprint stable inside a 10-point band", () => {
    const fp = (n: number) => buildScrapeHealthAlerts(NOW, [brand({ live: 200, noMedia: n })])[0].fingerprint;
    expect(fp(142)).toBe(fp(148)); // 71% and 74%
    expect(fp(142)).not.toBe(fp(162)); // 71% vs 81%
  });

  it("flags a fall to zero only from a real base", () => {
    const zero = (prev: number) =>
      ids([brand({ live: 0, daily: [{ day: "2026-12-05", active: 0 }, { day: "2026-12-04", active: prev }] })]);
    expect(zero(40)).toEqual(["scrape:zero:111"]);
    expect(zero(4)).toEqual([]);
  });

  it("flags a 40%+ day-over-day drop from 20+, not normal swings", () => {
    const drop = (prev: number, cur: number) =>
      ids([brand({ daily: [{ day: "2026-12-05", active: cur }, { day: "2026-12-04", active: prev }] })]);
    expect(drop(300, 170)).toEqual(["scrape:drop:111"]);
    expect(drop(300, 210)).toEqual([]); // 30%, inside normal swings
    expect(drop(15, 3)).toEqual([]); // base too small
  });
});
