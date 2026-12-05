import { describe, expect, it } from "vitest";
import { buildNewFormatAlerts, type BrandFormatInput, type RecentFormatAd } from "@/lib/overview-competitor-formats";

// Invented brands, dates and hooks.
const NOW = new Date("2026-12-05T15:00:00Z");

const ad = (format: string, day: string, isActive = true, hook: string | null = null): RecentFormatAd => ({
  format,
  firstSeenAt: `2026-12-${day}T06:00:00Z`,
  isActive,
  hook,
});

const brand = (over: Partial<BrandFormatInput> = {}): BrandFormatInput => ({
  pageId: "111",
  name: "BrandA",
  trackedSince: "2026-08-01T00:00:00Z",
  recent: [],
  priorCounts: {},
  ...over,
});

const ids = (b: BrandFormatInput[]) => buildNewFormatAlerts(NOW, b).map((a) => a.id);

describe("buildNewFormatAlerts", () => {
  it("flags a format with 2+ new ads that the brand hadn't run in the lookback", () => {
    const [a] = buildNewFormatAlerts(NOW, [
      brand({ recent: [ad("post_it", "02", true, "Sample hook line"), ad("post_it", "03", false)], priorCounts: { post_it: 0 } }),
    ]);
    expect(a.id).toBe("competitor-format:111:post_it");
    expect(a.level).toBe("warning");
    expect(a.title).toBe("BrandA is trying a new format: post-it notes");
    expect(a.detail).toContain("2 ads since Dec 2 (1 still live)");
    expect(a.detail).toContain('"Sample hook line"');
    expect(a.link).toEqual({ tab: "competitor-ads", label: "Competitor ads" });
  });

  it("is quiet for formats they already run", () => {
    expect(ids([brand({ recent: [ad("meme", "02"), ad("meme", "03")], priorCounts: { meme: 4 } })])).toEqual([]);
  });

  it("needs two ads, ignores 'other', and ignores ads outside the window", () => {
    expect(ids([brand({ recent: [ad("greenscreen", "03")] })])).toEqual([]);
    expect(ids([brand({ recent: [ad("other", "02"), ad("other", "03")] })])).toEqual([]);
    expect(
      ids([brand({ recent: [{ ...ad("montage", "01"), firstSeenAt: "2026-11-20T06:00:00Z" }, ad("montage", "03")] })]),
    ).toEqual([]);
  });

  it("says how much history it has when that is under the lookback", () => {
    const long = buildNewFormatAlerts(NOW, [brand({ recent: [ad("post_it", "02"), ad("post_it", "03")] })])[0];
    expect(long.detail).toContain("in the 90 days before.");
    const short = buildNewFormatAlerts(NOW, [
      brand({ trackedSince: "2026-11-10T06:00:00Z", recent: [ad("post_it", "02"), ad("post_it", "03")] }),
    ])[0];
    expect(short.detail).toContain("in the 18 days before (all the history we have for them).");
  });

  it("stays quiet in a brand's first two weeks of tracking", () => {
    expect(
      ids([brand({ trackedSince: "2026-11-24T00:00:00Z", recent: [ad("post_it", "02"), ad("post_it", "03")] })]),
    ).toEqual([]);
    expect(ids([brand({ trackedSince: null, recent: [ad("post_it", "02"), ad("post_it", "03")] })])).toEqual([]);
  });

  it("keeps the fingerprint stable as more ads arrive, so a dismissal holds", () => {
    const fp = (n: number) =>
      buildNewFormatAlerts(NOW, [brand({ recent: Array.from({ length: n }, () => ad("post_it", "03")) })])[0].fingerprint;
    expect(fp(2)).toBe(fp(6));
  });
});
