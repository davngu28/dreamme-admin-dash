import { describe, expect, it } from "vitest";
import { buildErrorDigest, isoWeekKey } from "@/lib/errors/digest";
import { gradeIssues } from "@/lib/errors/urgency";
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
    issue(7, { title: "Error: one person", store_users: 1, user_count: 1 }),
  ];
  // People per issue lately: 1 is a crash hitting 14 people today; 2 hit 44 this week; 4 came back for 2; 7 is one person.
  const reach = [
    { issue_id: 1, users_24h: 14, users_7d: 60 },
    { issue_id: 2, users_24h: 4, users_7d: 44 },
    { issue_id: 4, users_24h: 1, users_7d: 2 },
    { issue_id: 7, users_24h: 0, users_7d: 1 },
  ];
  const daily = [...rows(1, "store", 127, 80), ...rows(2, "store", 61, 0), ...rows(3, "server", 9, 0), ...rows(4, "store", 12, 0), ...rows(5, "store", 300, 300), ...rows(6, "prerelease", 40, 0), ...rows(7, "store", 1, 0)];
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
  const d = buildErrorDigest({ views: gradeIssues(buildIssueViews(issues, daily, now), { now, reach }), crashFree, health, now, dashUrl: "https://dad.test" });

  it("leads the subject with what is urgent, then the newest judged version's crash-free rate", () => {
    expect(d.subject).toBe("Errors this week: 1 urgent, 3 soon, 98.3% crash-free on 1.6.1");
    expect(d.weekKey).toBe("2026-W50");
  });

  it("counts production only: ignored and test-build issues stay out", () => {
    expect(d.bodyText).toContain("210 error reports from store phones and the server in the last 7 days (80 the week before). 2 new issues, 1 came back.");
    expect(d.bodyText).not.toContain("ignored one");
    expect(d.bodyText).not.toContain("only on test builds");
  });

  it("lists crash-free per reporting version and skips versions on sentry.io", () => {
    expect(d.bodyText).toContain("1.6.1: 98.3% crash-free, 98.3% since yesterday (23 people crashed, about 820 people a day, 42.4% of users)");
    expect(d.bodyText).toContain("1.6.0: 99.7% crash-free");
    expect(d.bodyText).not.toMatch(/^1\.5\.9:/m);
  });

  it("groups every open issue under its urgency grade, most urgent first, each with its reason", () => {
    const urgent = d.bodyText.indexOf("URGENT: fix now (1)");
    const soon = d.bodyText.indexOf("SOON: this week (3)");
    const later = d.bodyText.indexOf("LATER: roadmap (1)");
    expect(urgent).toBeGreaterThan(0);
    expect(soon).toBeGreaterThan(urgent);
    expect(later).toBeGreaterThan(soon);
    expect(d.bodyText).toContain("URGENT: fix now (1)\n- TypeError: Cannot read property 'dose' of undefined [crash]\n  14 people crashed in 24h; 127 this week (80 the week before)");
    expect(d.bodyText).toContain("- EXC_BAD_ACCESS: KERN_INVALID_ADDRESS [crash, new]\n  44 people crashed this week, 4 of them in 24h; 61 this week (0 the week before)");
    expect(d.bodyText).toContain("- Error: came back [came back]\n  came back after it was resolved (2 people this week); 12 this week (0 the week before)");
    expect(d.bodyText).toContain("- HTTP 500: Mixpanel 429 [server, new]\n  failed 9 times this week; 9 this week (0 the week before)");
    expect(d.bodyText).toContain("LATER: roadmap (1)\n- Error: one person\n  1 person this week; 1 this week (0 the week before)");
  });

  it("keeps the server section", () => {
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
    expect(quiet.subject).toBe("Errors this week: 0 urgent, 0 soon, 0 reports");
    expect(quiet.bodyText).toContain("No one opened 1.6.0 or later this week.");
    expect(quiet.bodyText).toContain("URGENT: fix now (0)\nNothing urgent.");
    expect(quiet.bodyText).toContain("LATER: roadmap (0)\nNone.");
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
