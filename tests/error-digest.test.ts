import { describe, expect, it } from "vitest";
import { buildErrorDigest, isoWeekKey } from "@/lib/errors/digest";
import { buildIssueViews, crashFreeByVersion, type DailyLike, type ErrorHealth, type IssueLike } from "@/lib/errors/view";

// Monday Dec 7 2026, 14:05 UTC.
const now = new Date("2026-12-07T14:05:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const day = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString().slice(0, 10);
const health: ErrorHealth = { selfTest: { lastAt: hoursAgo(0.1), ok: true }, store: { lastAt: hoursAgo(1), reportsYesterday: 41 }, users: { day: "2026-12-06", count: 1830 }, silence: null };

const issue = (id: number, over: Partial<IssueLike> = {}): IssueLike => ({
  id,
  title: `Error ${id}`,
  culprit: null,
  platform: "javascript",
  status: "unresolved",
  regressed_at: null,
  first_seen: hoursAgo(24 * 30),
  last_seen: hoursAgo(2),
  event_count: 500,
  user_count: 90,
  handled: true,
  mechanism: "generic",
  store_events: 480,
  store_users: 85,
  store_first_seen: hoursAgo(24 * 30),
  store_last_seen: hoursAgo(2),
  ...over,
});
const rows = (id: number, source: string, thisWeek: number, weekBefore: number): DailyLike[] => [
  { issue_id: id, day: day(1), events: thisWeek, source },
  { issue_id: id, day: day(9), events: weekBefore, source },
];

describe("isoWeekKey", () => {
  it("names the ISO week, across a year boundary too", () => {
    expect(isoWeekKey(new Date("2026-12-07T14:05:00Z"))).toBe("2026-W50");
    expect(isoWeekKey(new Date("2026-12-13T23:59:00Z"))).toBe("2026-W50");
    expect(isoWeekKey(new Date("2026-12-14T00:00:00Z"))).toBe("2026-W51");
    expect(isoWeekKey(new Date("2027-01-01T12:00:00Z"))).toBe("2026-W53");
    expect(isoWeekKey(new Date("2027-01-04T12:00:00Z"))).toBe("2027-W01");
  });
});

describe("buildErrorDigest", () => {
  const issues = [
    issue(1, { title: "TypeError: Cannot read property 'dose' of undefined", handled: false, mechanism: "onerror" }),
    issue(2, { title: "EXC_BAD_ACCESS: KERN_INVALID_ADDRESS", platform: "cocoa", handled: false, mechanism: "mach", store_first_seen: hoursAgo(30), first_seen: hoursAgo(30), store_users: 44 }),
    issue(3, { title: "HTTP 500: Mixpanel 429", platform: "node", culprit: "/api/cron/sync-mixpanel", mechanism: "http-5xx", store_users: 0, user_count: 0, store_first_seen: hoursAgo(50), first_seen: hoursAgo(50) }),
    issue(4, { title: "Error: came back", regressed_at: hoursAgo(20) }),
    issue(5, { title: "Error: ignored one", status: "ignored" }),
    issue(6, { title: "Error: only on test builds", store_events: 0, store_users: 0, store_first_seen: null, store_last_seen: null }),
  ];
  const daily = [...rows(1, "store", 127, 80), ...rows(2, "store", 61, 0), ...rows(3, "server", 9, 0), ...rows(4, "store", 12, 0), ...rows(5, "store", 300, 300), ...rows(6, "prerelease", 40, 0)];
  const crashFree = crashFreeByVersion(
    [
      { day: "2026-12-06", version: "1.6.1", users: 820 },
      { day: "2026-12-07", version: "1.6.1", users: 610 },
      { day: "2026-12-06", version: "1.6.0", users: 760 },
      { day: "2026-12-06", version: "1.5.9", users: 350 },
    ],
    [
      { day: "2026-12-06", version: "1.6.1", users: 14 },
      { day: "2026-12-07", version: "1.6.1", users: 9 },
      { day: "2026-12-06", version: "1.6.0", users: 2 },
    ],
    now,
  );
  const d = buildErrorDigest({ views: buildIssueViews(issues, daily, now), crashFree, health, now, dashUrl: "https://dad.test" });

  it("leads the subject with the newest judged version's crash-free rate", () => {
    expect(d.subject).toBe("Errors this week: 98.3% crash-free on 1.6.1, 2 new issues");
    expect(d.weekKey).toBe("2026-W50");
  });

  it("counts production only: ignored and test-build issues stay out", () => {
    expect(d.bodyText).toContain("209 error reports from store phones and the server in the last 7 days (80 the week before). 2 new issues, 1 came back.");
    expect(d.bodyText).not.toContain("ignored one");
    expect(d.bodyText).not.toContain("only on test builds");
  });

  it("lists crash-free per reporting version and skips versions on sentry.io", () => {
    expect(d.bodyText).toContain("1.6.1: 98.3% crash-free, 98.3% since yesterday (23 people crashed, about 820 people a day, 42.4% of users)");
    expect(d.bodyText).toContain("1.6.0: 99.7% crash-free");
    expect(d.bodyText).not.toMatch(/^1\.5\.9:/m);
  });

  it("ranks the week's biggest issues with last week beside them", () => {
    const i1 = d.bodyText.indexOf("1. TypeError: Cannot read property 'dose' of undefined");
    const i2 = d.bodyText.indexOf("2. EXC_BAD_ACCESS: KERN_INVALID_ADDRESS");
    expect(i1).toBeGreaterThan(0);
    expect(i2).toBeGreaterThan(i1);
    expect(d.bodyText).toContain("   127 this week (80 the week before), 85 users in all [crash]");
    expect(d.bodyText).toContain("   9 this week (0 the week before) [server]");
  });

  it("has sections for new, came back and the server", () => {
    expect(d.bodyText).toContain("NEW THIS WEEK\n- EXC_BAD_ACCESS: KERN_INVALID_ADDRESS (61, 44 users)\n- HTTP 500: Mixpanel 429 (9, server)");
    expect(d.bodyText).toContain("CAME BACK\n- Error: came back (12 this week)");
    expect(d.bodyText).toContain("DASHBOARD SERVER\n1 failing route or cron, 9 failures this week:\n- /api/cron/sync-mixpanel: HTTP 500: Mixpanel 429 (9)");
  });

  it("says whether reporting works, and links to the tab", () => {
    expect(d.bodyText).toContain("Self-test: passing");
    expect(d.bodyText).toContain("Store phones: 41 reports yesterday, 1,830 people a day on 1.6.0+.");
    expect(d.bodyText).toContain("https://dad.test/?tab=errors");
  });

  it("has no em dashes (it goes out under the dashboard's name to Dan)", () => {
    expect(d.bodyText).not.toContain("—");
    expect(d.subject).not.toContain("—");
  });

  it("reads sensibly on a quiet week with nobody on a reporting version", () => {
    const quiet = buildErrorDigest({ views: [], crashFree: [], health: { ...health, store: { lastAt: null, reportsYesterday: 0 }, users: { day: null, count: null } }, now, dashUrl: "https://dad.test" });
    expect(quiet.subject).toBe("Errors this week: 0 reports, 0 new issues");
    expect(quiet.bodyText).toContain("No one opened 1.6.0 or later this week.");
    expect(quiet.bodyText).toContain("Nothing was reported.");
    expect(quiet.bodyText).not.toContain("NEW THIS WEEK");
    expect(quiet.bodyText).not.toContain("DASHBOARD SERVER");
  });

  it("shouts when the self-test fails or store phones are silent", () => {
    const bad = buildErrorDigest({
      views: [],
      crashFree: [],
      health: { selfTest: { lastAt: hoursAgo(5), ok: false }, store: { lastAt: hoursAgo(40), reportsYesterday: 0 }, users: { day: "2026-12-06", count: 1830 }, silence: { hours: 40, expected: 30.5, level: "critical" } },
      now,
      dashUrl: "https://dad.test",
    });
    expect(bad.bodyText).toContain("Self-test: FAILING. App reports are being lost.");
    expect(bad.bodyText).toContain("Store phones: silent. About 31 reports were expected and none came.");
  });
});
