import { describe, expect, it } from "vitest";
import { tagBreakdown, type TagRow } from "@/lib/errors/view";

const row = (key: string, value: string, events: number): TagRow => ({ key, value, events });

describe("tagBreakdown", () => {
  const rows = [
    row("os", "iOS 26.1", 60),
    row("os", "iOS 18.6", 25),
    row("os", "Android 16", 10),
    row("os", "iOS 17.7", 3),
    row("os", "Android 15", 1),
    row("os", "Android 14", 1),
    row("device", "iPhone17,2", 100),
    row("release", "com.dreamme.app@1.6.0+1.0.94", 0),
  ];

  it("keeps the biggest five and folds the rest into other", () => {
    const b = tagBreakdown(rows, "os");
    expect(b.total).toBe(100);
    expect(b.top.map((t) => t.value)).toEqual(["iOS 26.1", "iOS 18.6", "Android 16", "iOS 17.7", "Android 14"]);
    expect(b.top[0].share).toBeCloseTo(0.6, 5);
    expect(b.other).toEqual({ values: 1, events: 1, share: 0.01 });
  });

  it("has no other bucket when everything fits", () => {
    const b = tagBreakdown(rows, "device");
    expect(b.top).toEqual([{ value: "iPhone17,2", events: 100, share: 1 }]);
    expect(b.other).toBeNull();
  });

  it("is empty for a key with no events", () => {
    expect(tagBreakdown(rows, "release")).toEqual({ total: 0, top: [], other: null });
    expect(tagBreakdown([], "os")).toEqual({ total: 0, top: [], other: null });
  });

  it("takes a custom limit", () => {
    const b = tagBreakdown(rows, "os", 2);
    expect(b.top).toHaveLength(2);
    expect(b.other).toEqual({ values: 4, events: 15, share: 0.15 });
  });
});
