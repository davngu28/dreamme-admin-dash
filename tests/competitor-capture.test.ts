import { describe, expect, it } from "vitest";
import { capturePatch, cdnUrl, validateCaptures } from "@/lib/competitor-capture";

// Invented ids and URLs.
const V = "https://video-lax3-1.xx.fbcdn.net/v/t42.1790-2/abc.mp4?_nc_cat=1&oh=x";
const I = "https://scontent-lax3-1.xx.fbcdn.net/v/t39.35426-6/abc.jpg?oh=y";

describe("cdnUrl", () => {
  it("accepts Meta CDN https links only", () => {
    expect(cdnUrl(V)).toBe(V);
    expect(cdnUrl("https://scontent.cdninstagram.com/x.jpg")).not.toBeNull();
    expect(cdnUrl("http://video.xx.fbcdn.net/a.mp4")).toBeNull();
    expect(cdnUrl("https://evil.example.com/fbcdn.net/a.mp4")).toBeNull();
    expect(cdnUrl("https://fbcdn.net.evil.com/a.mp4")).toBeNull();
    expect(cdnUrl("not a url")).toBeNull();
    expect(cdnUrl(null)).toBeNull();
  });
});

describe("validateCaptures", () => {
  it("keeps good captures, drops bad ids, missing links and duplicates", () => {
    const { ok, rejected } = validateCaptures([
      { ad_archive_id: "111111111", video_url: V, image_url: I },
      { ad_archive_id: "111111111", image_url: I },
      { ad_archive_id: "222222222", image_url: "https://example.com/a.jpg" },
      { ad_archive_id: "abc", video_url: V },
    ]);
    expect(ok).toEqual([{ adArchiveId: "111111111", videoUrl: V, imageUrl: I }]);
    expect(rejected.map((r) => r.ad_archive_id)).toEqual(["222222222", "abc"]);
  });
});

describe("capturePatch", () => {
  it("marks a video, stores the copies and clears the caption-only label", () => {
    expect(
      capturePatch({ adArchiveId: "1", videoUrl: V, imageUrl: I }, { thumbnailUrl: "T", videoArchiveUrl: "A" }),
    ).toEqual({ media_type: "video", media_url: V, thumbnail_url: "T", video_archive_url: "A", visual_format: null });
  });

  it("marks an image when there is no video", () => {
    expect(capturePatch({ adArchiveId: "1", videoUrl: null, imageUrl: I }, { thumbnailUrl: "T", videoArchiveUrl: null })).toEqual({
      media_type: "image",
      media_url: I,
      thumbnail_url: "T",
      visual_format: null,
    });
  });
});
