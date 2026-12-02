import { beforeEach, describe, expect, it, vi } from "vitest";

const { sbGet, sbUpsert, sbAll, send } = vi.hoisted(() => ({ sbGet: vi.fn(), sbUpsert: vi.fn(), sbAll: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/revenue-plan/db", () => ({
  sbGet: (...a: unknown[]) => sbGet(...a),
  sbUpsert: (...a: unknown[]) => sbUpsert(...a),
  sbAll: (...a: unknown[]) => sbAll(...a),
  MissingTableError: class MissingTableError extends Error {},
}));
vi.mock("@/lib/support/mailer", () => ({ mailerConfigured: () => true, sendOperationalAlert: (...a: unknown[]) => send(...a) }));

import { CRITICAL_SERVER_ROUTES, gradeIssue, gradeIssues, releaseVersion, urgencyRank, type IssueReach } from "@/lib/errors/urgency";
import { buildIssueViews, emailable, errorUrgents, overviewOnly, type DailyLike, type ErrorHealth, type IssueLike } from "@/lib/errors/view";
import { emailNewAlerts } from "@/lib/errors/watch";
import { MissingTableError } from "@/lib/revenue-plan/db";

// 13:30 UTC on Dec 2 2026.
const now = new Date("2026-12-02T13:30:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const day = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString().slice(0, 10);
const health: ErrorHealth = { selfTest: { lastAt: hoursAgo(0.1), ok: true }, store: { lastAt: hoursAgo(1), reportsYesterday: 3 }, users: { day: "2026-12-01", count: 400 }, silence: null };

const issue = (over: Partial<IssueLike> = {}): IssueLike => ({
  id: 1,
  title: "EXC_BAD_ACCESS: crash",
  culprit: null,
  platform: "cocoa",
  status: "unresolved",
  regressed_at: null,
  first_seen: hoursAgo(30),
  last_seen: hoursAgo(1),
  last_release: "com.dreamme.app@1.6.0+1.0.94",
  event_count: 40,
  user_count: 20,
  handled: false,
  mechanism: "mach",
  store_events: 40,
  store_users: 20,
  store_first_seen: hoursAgo(30),
  store_last_seen: hoursAgo(1),
  ...over,
});
/** One graded view. `series` is [yesterday, today] production events. */
const grade = (i: IssueLike, opts: { reach?: IssueReach[] | null; series?: [number, number]; source?: string; versionUsers?: Map<string, number>; extra?: DailyLike[] } = {}) => {
  const [y, t] = opts.series ?? [1, 1];
  const source = opts.source ?? (i.platform === "node" ? "server" : "store");
  const daily: DailyLike[] = [{ issue_id: i.id, day: day(1), events: y, source }, { issue_id: i.id, day: day(0), events: t, source }, ...(opts.extra ?? [])];
  const [v] = buildIssueViews([i], daily, now);
  return gradeIssue(v, { now, reach: opts.reach === undefined ? [] : opts.reach, versionUsers: opts.versionUsers });
};
const reach = (users_24h: number, users_7d = users_24h): IssueReach[] => [{ issue_id: 1, users_24h, users_7d }];

describe("releaseVersion", () => {
  it("reads the app version like the ingest does", () => {
    expect(releaseVersion("com.dreamme.app@1.6.0+1.0.94")).toBe("1.6.0");
    expect(releaseVersion("dad@d073807")).toBeNull();
    expect(releaseVersion(null)).toBeNull();
  });
});

describe("gradeIssue: app issues", () => {
  it("None for anything that needs no action", () => {
    expect(grade(issue({ status: "resolved" }))).toEqual({ grade: "none", reason: "resolved" });
    expect(grade(issue({ status: "resolved", resolved_in_version: "1.6.0" })).reason).toBe("resolved for versions after 1.6.0");
    expect(grade(issue({ status: "ignored" }))).toEqual({ grade: "none", reason: "ignored" });
    expect(grade(issue({ status: "ignored", snooze_until: hoursAgo(-24) })).reason).toBe("snoozed");
    expect(grade(issue({ store_events: 0, store_users: 0, store_first_seen: null, store_last_seen: null }), { source: "prerelease" })).toEqual({ grade: "none", reason: "test builds only, never on a store phone" });
  });

  it("Urgent: a crash hitting 10+ people in 24 hours", () => {
    expect(grade(issue(), { reach: reach(10, 15) })).toEqual({ grade: "urgent", reason: "10 people crashed in 24h" });
    expect(grade(issue(), { reach: reach(9, 15) }).grade).toBe("soon");
  });

  it("Urgent: a crash hitting 1% of the version's daily users (with at least 3 people)", () => {
    const versionUsers = new Map([["1.6.0", 280]]);
    expect(grade(issue(), { reach: reach(4, 6), versionUsers })).toEqual({ grade: "urgent", reason: "4 people crashed in 24h, 1.4% of 1.6.0 users" });
    expect(grade(issue(), { reach: reach(2, 6), versionUsers }).grade).toBe("soon");
    // 4 of 800 is 0.5%: not a real share.
    expect(grade(issue(), { reach: reach(4, 6), versionUsers: new Map([["1.6.0", 800]]) }).grade).toBe("soon");
  });

  it("never calls a share on a handful of users (8 people on 1.6.0, 3 crashed)", () => {
    const g = grade(issue(), { reach: reach(3, 3), versionUsers: new Map([["1.6.0", 8]]) });
    expect(g).toEqual({ grade: "soon", reason: "3 people crashed this week, 3 of them in 24h" });
  });

  it("an error that is not a crash needs 50 people, or 5% of the version with 10+", () => {
    const handled = issue({ handled: true, mechanism: "onunhandledrejection", platform: "javascript" });
    expect(grade(handled, { reach: reach(49, 49) }).grade).toBe("soon");
    expect(grade(handled, { reach: reach(50, 50) })).toEqual({ grade: "urgent", reason: "50 people hit it in 24h" });
    expect(grade(handled, { reach: reach(12, 12), versionUsers: new Map([["1.6.0", 200]]) })).toEqual({ grade: "urgent", reason: "12 people hit it in 24h, 6.0% of 1.6.0 users" });
  });

  it("Soon: 3+ people this week, spiking, or back after a fix", () => {
    expect(grade(issue(), { reach: reach(0, 3) })).toEqual({ grade: "soon", reason: "3 people crashed this week" });
    expect(grade(issue({ regressed_at: hoursAgo(20) }), { reach: reach(1, 1) })).toEqual({ grade: "soon", reason: "came back after it was resolved (1 person this week)" });
    expect(grade(issue({ handled: true, platform: "javascript" }), { reach: reach(1, 2), series: [1, 30] })).toEqual({ grade: "soon", reason: "spiking: 30 reports today (2 people this week)" });
  });

  it("Later: one or two people (Dan's rule), or nobody lately", () => {
    expect(grade(issue({ store_users: 1 }), { reach: reach(1, 1) })).toEqual({ grade: "later", reason: "1 person this week" });
    expect(grade(issue({ store_users: 2 }), { reach: reach(0, 2) })).toEqual({ grade: "later", reason: "2 people this week" });
    expect(grade(issue({ store_users: 40 }), { reach: [] })).toEqual({ grade: "later", reason: "no one in the last 7 days" });
  });

  it("before migration 0133 (no reach view) it falls back to everyone who ever hit it, if it is still happening", () => {
    expect(grade(issue({ store_users: 12, store_last_seen: hoursAgo(2) }), { reach: null })).toEqual({ grade: "urgent", reason: "12 people crashed so far" });
    expect(grade(issue({ store_users: 12, store_last_seen: hoursAgo(60) }), { reach: null }).grade).toBe("soon");
    expect(grade(issue({ store_users: 12, store_last_seen: hoursAgo(24 * 9) }), { reach: null })).toEqual({ grade: "later", reason: "no one in the last 7 days" });
  });
});

describe("gradeIssue: server issues", () => {
  const server = (over: Partial<IssueLike> = {}) => issue({ platform: "node", title: "HTTP 500: answered 500", culprit: "/api/cron/scrape", mechanism: "http-5xx", handled: true, user_count: 0, store_users: 0, ...over });

  it("knows which routes users or money depend on", () => {
    for (const r of ["/api/cron/trial-emails", "/api/cron/trial-pings", "/api/cron/capi-trial-engaged", "/api/cron/attr-capi", "/api/cron/support-poll", "/api/cron/sync-revenuecat", "/api/attr/install", "/api/support/gmail-push", "/l", "/i/abc"]) {
      expect(CRITICAL_SERVER_ROUTES.test(r), r).toBe(true);
    }
    for (const r of ["/api/cron/scrape", "/api/cron/generate", "/api/cron/sync-tiktok-ads", "/api/cron/sync-mixpanel", "/api/overview", "/library"]) {
      expect(CRITICAL_SERVER_ROUTES.test(r), r).toBe(false);
    }
  });

  it("Later: a daily cron that failed once (the Dec 2 scrape / generate / TikTok emails)", () => {
    expect(grade(server({ store_first_seen: hoursAgo(7), store_last_seen: hoursAgo(7) }), { series: [0, 1] })).toEqual({ grade: "later", reason: "failed once this week" });
  });

  it("Soon: trial emails timing out 8 times overnight, but not for the last 8 hours", () => {
    const g = grade(server({ culprit: "/api/cron/trial-emails", title: "Error: Supabase 500", store_first_seen: hoursAgo(15), store_last_seen: hoursAgo(8) }), { series: [3, 5] });
    expect(g).toEqual({ grade: "soon", reason: "failed 8 times this week, not right now" });
  });

  it("Urgent: a route users or money depend on, 3+ failures since yesterday and still failing", () => {
    const g = grade(server({ culprit: "/api/cron/trial-emails", store_first_seen: hoursAgo(3), store_last_seen: hoursAgo(0.2) }), { series: [0, 3] });
    expect(g).toEqual({ grade: "urgent", reason: "failed 3 times since yesterday and still failing; users or money depend on this route" });
    expect(grade(server({ culprit: "/api/cron/trial-emails", store_last_seen: hoursAgo(0.2) }), { series: [0, 2] }).grade).toBe("later");
  });

  it("Urgent: any route that keeps failing for hours", () => {
    const g = grade(server({ store_first_seen: hoursAgo(9), store_last_seen: hoursAgo(0.3) }), { series: [4, 10] });
    expect(g).toEqual({ grade: "urgent", reason: "failing for 9 hours: 14 times since yesterday, and still failing" });
    // The same count, but it stopped three hours ago.
    expect(grade(server({ store_first_seen: hoursAgo(9), store_last_seen: hoursAgo(3) }), { series: [4, 10] }).grade).toBe("soon");
    // Still failing, but it only started an hour ago: not "for hours" yet.
    expect(grade(server({ store_first_seen: hoursAgo(1), store_last_seen: hoursAgo(0.1) }), { series: [0, 14] }).grade).toBe("soon");
  });

  it("a server error from a preview or local run is None (never production)", () => {
    expect(grade(server({ store_events: 0, store_first_seen: null, store_last_seen: null }), { source: "prerelease" }).grade).toBe("none");
  });
});

describe("gradeIssues and ordering", () => {
  it("attaches a grade to every view, and ranks Urgent first", () => {
    const views = gradeIssues(buildIssueViews([issue(), issue({ id: 2, status: "ignored" })], [{ issue_id: 1, day: day(0), events: 5, source: "store" }], now), { now, reach: reach(12) });
    expect(views.map((v) => v.urgency.grade)).toEqual(["urgent", "none"]);
    expect(["none", "later", "urgent", "soon", undefined].sort((a, b) => urgencyRank(a as never) - urgencyRank(b as never))).toEqual(["urgent", "soon", "later", "none", undefined]);
  });
});

describe("only Urgent emails", () => {
  const graded = (i: IssueLike, r: IssueReach[], series: [number, number] = [1, 1]) =>
    gradeIssues(buildIssueViews([i], [{ issue_id: i.id, day: day(1), events: series[0], source: i.platform === "node" ? "server" : "store" }, { issue_id: i.id, day: day(0), events: series[1], source: i.platform === "node" ? "server" : "store" }], now), { now, reach: r });

  it("an Urgent issue gets one alert, critical, in place of its new / spiking lines", () => {
    const out = errorUrgents(graded(issue(), reach(12, 12)), health, now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "errors:urgent:1", level: "critical", title: "Urgent crash: EXC_BAD_ACCESS: crash", detail: "12 people crashed in 24h." });
    expect(emailable(out[0])).toBe(true);
  });

  it("a new issue that is only Soon stays on the Overview and is not emailed", () => {
    const out = errorUrgents(graded(issue({ store_users: 4, user_count: 4, store_first_seen: hoursAgo(5), first_seen: hoursAgo(5) }), reach(4, 4)), health, now);
    expect(out.map((a) => a.id)).toEqual(["errors:new:1"]);
    expect(emailable(out[0])).toBe(false);
    expect(overviewOnly(out[0])).toBe(true);
  });

  it("a new server error that failed once is not emailed (the five emails of Dec 2)", () => {
    const server = issue({ platform: "node", title: "HTTP 500: answered 500", culprit: "/api/cron/scrape", handled: true, mechanism: "http-5xx", user_count: 0, store_users: 0, store_events: 1, store_first_seen: hoursAgo(7), store_last_seen: hoursAgo(7) });
    const out = errorUrgents(graded(server, [], [0, 1]), health, now);
    expect(out.map((a) => a.id)).toEqual(["errors:new:1"]);
    expect(emailable(out[0])).toBe(false);
  });

  it("the system alerts: outages email, the rest do not", () => {
    const a = (id: string, level: "critical" | "warning" = "warning", fingerprint = "f") => ({ id, level, fingerprint });
    expect(emailable(a("errors:self-test", "critical"))).toBe(true);
    expect(emailable(a("errors:silent", "critical"))).toBe(true);
    expect(emailable(a("errors:silent", "warning"))).toBe(false);
    expect(emailable(a("errors:crash-free:1.6.1", "warning", "warning"))).toBe(true);
    expect(emailable(a("errors:crash-free:1.6.1", "critical", "critical"))).toBe(true);
    expect(emailable(a("errors:crash-free:1.6.1", "warning", "worse-than:1.6.0"))).toBe(false);
    for (const id of ["errors:new:3", "errors:regressed:3", "errors:spike:3", "errors:users-stale", "errors:prerelease:3", "errors:watch-not-running", "errors:no-mailer"]) {
      expect(emailable(a(id)), id).toBe(false);
    }
  });

  it("when a grade later moves up to Urgent, that is when it emails; and only once", async () => {
    sbGet.mockReset();
    sbUpsert.mockReset();
    send.mockReset();
    const i = issue({ store_users: 4, user_count: 4, store_first_seen: hoursAgo(5), first_seen: hoursAgo(5) });
    // Day one: Soon. Nothing is sent.
    sbGet.mockResolvedValue([]);
    const soon = errorUrgents(graded(i, reach(4, 4)), health, now);
    expect((await emailNewAlerts(soon, "https://dad.test")).sent).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    // Later it reaches 12 people in a day: Urgent, one email.
    const urgent = errorUrgents(graded(i, reach(12, 12)), health, now);
    expect((await emailNewAlerts(urgent, "https://dad.test")).sent).toEqual(["errors:urgent:1"]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].subject).toBe("Errors: Urgent crash: EXC_BAD_ACCESS: crash");
    expect(send.mock.calls[0][0].bodyText).toContain("Only urgent problems are emailed");
    // The next run finds it already sent.
    sbGet.mockResolvedValue([{ alert_id: urgent[0].id, fingerprint: urgent[0].fingerprint }]);
    expect((await emailNewAlerts(urgent, "https://dad.test")).skipped).toBe("already emailed");
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("loadErrorWatch grades from the reach view", () => {
  beforeEach(() => {
    sbGet.mockReset();
    sbAll.mockReset();
  });

  it("uses err_issue_reach, and works without it", async () => {
    const { loadErrorWatch } = await import("@/lib/errors/watch");
    const row = { ...issue(), fingerprint: "x", level: "fatal", type: "EXC_BAD_ACCESS", value: null, status_changed_at: null, status_changed_by: null, first_release: null, sample_count: 1 };
    const answer = (withReach: boolean) => {
      sbGet.mockImplementation(async (_p: string, path: string) => {
        if (path.startsWith("err_issues")) return [row];
        if (path.startsWith("err_heartbeat")) return [{ source: "canary", last_at: hoursAgo(0.1), last_release: null, events: 1 }];
        return [];
      });
      sbAll.mockImplementation(async (_p: string, path: string) => {
        if (path.startsWith("err_issue_reach")) {
          if (!withReach) throw new MissingTableError("err_issue_reach does not exist yet");
          return [{ issue_id: 1, users_24h: 11, users_7d: 11 }];
        }
        return [{ issue_id: 1, day: day(0), release: "", source: "store", events: 3 }];
      });
    };
    answer(true);
    expect((await loadErrorWatch(now)).views[0].urgency).toEqual({ grade: "urgent", reason: "11 people crashed in 24h" });
    // Before migration 0133: everyone who ever hit it (20), since it is still happening.
    answer(false);
    expect((await loadErrorWatch(now)).views[0].urgency).toEqual({ grade: "urgent", reason: "20 people crashed so far" });
  });
});
