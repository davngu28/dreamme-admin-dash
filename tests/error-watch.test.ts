import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildIssueViews,
  computeHealth,
  errorUrgents,
  overviewOnly,
  versionAtLeast,
  type DailyLike,
  type ErrorHealth,
  type Heartbeat,
  type IssueLike,
} from "@/lib/errors/view";

const { sbGet, sbUpsert, send } = vi.hoisted(() => ({ sbGet: vi.fn(), sbUpsert: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/revenue-plan/db", () => ({ sbGet: (...a: unknown[]) => sbGet(...a), sbUpsert: (...a: unknown[]) => sbUpsert(...a), sbAll: vi.fn() }));
vi.mock("@/lib/support/mailer", () => ({ mailerConfigured: () => true, sendOperationalAlert: (...a: unknown[]) => send(...a) }));

const now = new Date("2026-12-01T15:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

const issue = (over: Partial<IssueLike> = {}): IssueLike => ({
  id: 1,
  title: "Error: boom",
  culprit: null,
  platform: "javascript",
  status: "unresolved",
  regressed_at: null,
  first_seen: hoursAgo(5),
  last_seen: hoursAgo(1),
  event_count: 12,
  user_count: 6,
  handled: true,
  mechanism: "onunhandledrejection",
  store_events: 12,
  store_users: 6,
  store_first_seen: hoursAgo(5),
  store_last_seen: hoursAgo(1),
  ...over,
});

const hb = (source: string, h: number): Heartbeat => ({ source, last_at: hoursAgo(h), last_release: null, events: 1 });
const quietHealth: ErrorHealth = { selfTest: { lastAt: hoursAgo(0.1), ok: true }, store: { lastAt: hoursAgo(1), reportsYesterday: 3 }, users: { day: "2026-11-30", count: 400 }, silence: null };

describe("versionAtLeast", () => {
  it("compares numerically", () => {
    expect(versionAtLeast("1.6.0", "1.6.0")).toBe(true);
    expect(versionAtLeast("1.10.0", "1.6.0")).toBe(true);
    expect(versionAtLeast("1.5.9", "1.6.0")).toBe(false);
    expect(versionAtLeast("2", "1.6.0")).toBe(true);
  });
});

describe("computeHealth", () => {
  const users = (day: string, version: string, n: number) => ({ day, version, users: n });

  it("passes the self-test inside 40 minutes and fails it after", () => {
    expect(computeHealth({ heartbeats: [hb("canary", 0.3)], versionUsers: [], daily: [] }, now).selfTest.ok).toBe(true);
    expect(computeHealth({ heartbeats: [hb("canary", 1)], versionUsers: [], daily: [] }, now).selfTest.ok).toBe(false);
    expect(computeHealth({ heartbeats: [], versionUsers: [], daily: [] }, now).selfTest).toEqual({ lastAt: null, ok: false });
  });

  it("counts only reporting versions, on the fuller of the two newest days", () => {
    const h = computeHealth(
      { heartbeats: [], versionUsers: [users("2026-12-01", "1.6.0", 40), users("2026-11-30", "1.6.0", 300), users("2026-11-30", "1.6.1", 20), users("2026-11-30", "1.5.9", 1800)], daily: [] },
      now,
    );
    expect(h.users).toEqual({ day: "2026-11-30", count: 320 });
  });

  it("does not call a silence while few people run a reporting build", () => {
    const h = computeHealth({ heartbeats: [], versionUsers: [users("2026-11-30", "1.6.0", 12)], daily: [] }, now);
    expect(h.silence?.level).toBeNull();
  });

  it("calls a silence when ~5 reports were expected, critical at ~15", () => {
    // 500 people a day * 0.01 * 24h = 5 expected.
    const warn = computeHealth({ heartbeats: [hb("store", 24)], versionUsers: [users("2026-11-30", "1.6.0", 500)], daily: [] }, now);
    expect(warn.silence?.level).toBe("warning");
    // Never had a store report: judged over 24 h. 1,600 * 0.01 = 16 expected.
    const crit = computeHealth({ heartbeats: [], versionUsers: [users("2026-11-30", "1.6.0", 1600)], daily: [] }, now);
    expect(crit.silence?.hours).toBe(24);
    expect(crit.silence?.level).toBe("critical");
    const fine = computeHealth({ heartbeats: [hb("store", 0.5)], versionUsers: [users("2026-11-30", "1.6.0", 5000)], daily: [] }, now);
    expect(fine.silence).toBeNull();
  });

  it("counts yesterday's store reports only", () => {
    const daily: DailyLike[] = [
      { issue_id: 1, day: "2026-11-30", events: 4, source: "store" },
      { issue_id: 2, day: "2026-11-30", events: 9, source: "simulator" },
      { issue_id: 3, day: "2026-12-01", events: 2, source: "store" },
    ];
    expect(computeHealth({ heartbeats: [], versionUsers: [], daily }, now).store.reportsYesterday).toBe(4);
  });
});

describe("errorUrgents with sources", () => {
  it("alerts on store users only, not simulator or test-build users", () => {
    const views = buildIssueViews([issue({ id: 1, user_count: 9, store_users: 1, store_events: 1, event_count: 9 })], [], now);
    expect(errorUrgents(views, quietHealth, now)).toEqual([]);
  });

  it("raises a new store crash as critical", () => {
    const views = buildIssueViews([issue({ id: 7, handled: false, mechanism: "onerror", store_users: 4 })], [], now);
    const [a] = errorUrgents(views, quietHealth, now);
    expect(a).toMatchObject({ id: "errors:new:7", level: "critical" });
    expect(a.title).toMatch(/^New crash/);
  });

  it("spikes on store events, not simulator events", () => {
    const quiet = Array.from({ length: 7 }, (_, k) => ({ issue_id: 1, day: new Date(now.getTime() - (k + 1) * 86_400_000).toISOString().slice(0, 10), events: 1, source: "store" }));
    const old = issue({ first_seen: hoursAgo(300), store_first_seen: hoursAgo(300) });
    const sim = buildIssueViews([old], [...quiet, { issue_id: 1, day: "2026-12-01", events: 50, source: "simulator" }], now);
    expect(errorUrgents(sim, quietHealth, now)).toEqual([]);
    const store = buildIssueViews([old], [...quiet, { issue_id: 1, day: "2026-12-01", events: 50, source: "store" }], now);
    expect(errorUrgents(store, quietHealth, now).map((a) => a.id)).toEqual(["errors:spike:1"]);
  });

  it("flags a new issue on a test phone, Overview only", () => {
    const views = buildIssueViews(
      [issue({ id: 3, store_events: 0, store_users: 0, store_first_seen: null, store_last_seen: null, user_count: 1, event_count: 1 })],
      [{ issue_id: 3, day: "2026-12-01", events: 1, source: "prerelease" }],
      now,
    );
    const alerts = errorUrgents(views, quietHealth, now);
    expect(alerts.map((a) => a.id)).toEqual(["errors:prerelease:3"]);
    expect(overviewOnly(alerts[0])).toBe(true);
  });

  it("ignores simulator-only issues", () => {
    const views = buildIssueViews(
      [issue({ id: 4, store_events: 0, store_users: 0, store_first_seen: null, store_last_seen: null })],
      [{ issue_id: 4, day: "2026-12-01", events: 3, source: "simulator" }],
      now,
    );
    expect(views[0].testOnly).toBe(true);
    expect(errorUrgents(views, quietHealth, now)).toEqual([]);
  });

  it("raises the self-test failure and the silence", () => {
    const health: ErrorHealth = {
      selfTest: { lastAt: hoursAgo(2), ok: false },
      store: { lastAt: hoursAgo(30), reportsYesterday: 0 },
      users: { day: "2026-11-30", count: 900 },
      silence: { hours: 30, expected: 11.25, level: "warning" },
    };
    const alerts = errorUrgents([], health, now);
    expect(alerts.map((a) => [a.id, a.level])).toEqual([
      ["errors:self-test", "critical"],
      ["errors:silent", "warning"],
    ]);
    expect(alerts[1].detail).toContain("900 people");
  });

  it("warns when the watch has never run, and when alerts can't be emailed", () => {
    const never: ErrorHealth = { ...quietHealth, selfTest: { lastAt: null, ok: false } };
    expect(errorUrgents([], never, now).map((a) => a.id)).toEqual(["errors:watch-not-running"]);
    expect(errorUrgents([], quietHealth, now, { mailer: false }).map((a) => a.id)).toEqual(["errors:no-mailer"]);
  });

  it("only reports a comeback once store phones see it again", () => {
    const resolvedThenSim = issue({ id: 5, first_seen: hoursAgo(300), store_first_seen: hoursAgo(300), regressed_at: hoursAgo(2), store_last_seen: hoursAgo(50) });
    expect(errorUrgents(buildIssueViews([resolvedThenSim], [], now), quietHealth, now)).toEqual([]);
    const resolvedThenStore = { ...resolvedThenSim, store_last_seen: hoursAgo(1) };
    expect(errorUrgents(buildIssueViews([resolvedThenStore], [], now), quietHealth, now).map((a) => a.id)).toEqual(["errors:regressed:5"]);
  });
});

describe("alert emails", () => {
  beforeEach(() => {
    sbGet.mockReset();
    sbUpsert.mockReset();
    send.mockReset();
  });
  const alert = (id: string, fingerprint = "f", level: "critical" | "warning" = "warning") => ({ id, fingerprint, level, title: `T ${id}`, detail: "d" });

  it("emails new alerts once, in one message, and records them", async () => {
    const { emailNewAlerts } = await import("@/lib/errors/watch");
    sbGet.mockResolvedValue([{ alert_id: "errors:new:1", fingerprint: "f" }]);
    const r = await emailNewAlerts([alert("errors:new:1"), alert("errors:silent", "x", "critical"), alert("errors:prerelease:9")], "https://dash.example");
    expect(r.sent).toEqual(["errors:silent"]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].subject).toBe("Errors: T errors:silent");
    expect(send.mock.calls[0][0].bodyText).toContain("https://dash.example/?tab=errors");
    expect(sbUpsert).toHaveBeenCalledWith("err_alerts_sent", [expect.objectContaining({ alert_id: "errors:silent", fingerprint: "x" })], "alert_id,fingerprint");
  });

  it("does not record an alert when the email fails, so the next run retries", async () => {
    const { emailNewAlerts } = await import("@/lib/errors/watch");
    sbGet.mockResolvedValue([]);
    send.mockRejectedValue(new Error("smtp down"));
    await expect(emailNewAlerts([alert("errors:self-test")], "https://dash.example")).rejects.toThrow("smtp down");
    expect(sbUpsert).not.toHaveBeenCalled();
  });

  it("sends nothing for Overview-only alerts", async () => {
    const { emailNewAlerts } = await import("@/lib/errors/watch");
    const r = await emailNewAlerts([alert("errors:prerelease:2")], "https://dash.example");
    expect(r).toEqual({ sent: [], skipped: "nothing to send" });
    expect(sbGet).not.toHaveBeenCalled();
  });

  it("words the Overview rows", async () => {
    const { errorOpsRows } = await import("@/lib/errors/watch");
    const rows = errorOpsRows(quietHealth, now);
    expect(rows.map((r) => [r.key, r.state, r.urgent])).toEqual([
      ["errors-self-test", "ok", false],
      ["errors-store", "ok", false],
    ]);
    expect(rows[1].note).toBe("from store phones: 3 yesterday · 400 people a day on 1.6.0+");
  });
});
