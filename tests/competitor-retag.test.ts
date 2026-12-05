import { describe, expect, it } from "vitest";
import { rowToAd, sniffImageMime } from "@/lib/competitor-retag";

describe("sniffImageMime", () => {
  it("reads the real type from the first bytes, whatever the label says", () => {
    expect(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/jpeg")).toBe("image/png");
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/png")).toBe("image/jpeg");
    expect(sniffImageMime(new Uint8Array([1, 2, 3]), "image/jpeg")).toBe("image/jpeg");
  });
});

describe("rowToAd", () => {
  it("maps a stored row, using our bucket frame as the cover", () => {
    const ad = rowToAd({
      ad_archive_id: "1",
      page_id: "539227915950887",
      page_name: "MeAgain App",
      is_active: null,
      started_at: "2026-11-21",
      media_type: "video",
      thumbnail_url: "https://example.supabase.co/x.jpg",
      body: null,
      title: null,
      cta_text: "Install",
      cta_type: null,
    });
    expect(ad).toEqual({
      pageId: "539227915950887",
      pageName: "MeAgain App",
      isActive: true,
      startedAtISO: "2026-11-21",
      mediaType: "video",
      coverUrl: "https://example.supabase.co/x.jpg",
      body: "",
      title: null,
      ctaText: "Install",
      ctaType: null,
    });
  });
});
