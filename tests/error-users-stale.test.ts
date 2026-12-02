import { beforeEach, describe, expect, it, vi } from "vitest";

const { sbGet, sbUpsert, send } = vi.hoisted(() => ({ sbGet: vi.fn(), sbUpsert: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/revenue-plan/db", () => ({
  sbGet: (...a: unknown[]) => sbGet(...a),
  sbUpsert: (...a: unknown[]) => sbUpsert(...a),
  sbAll: vi.fn(async () => []),
  MissingTableError: class MissingTableError extends Error {},
}));
vi.mock("@/lib/support/mailer", () => ({ mailerConfigured: () => true, sendOperationalAlert: (...a: unknown[]) => send(...a) }));

import { buildErrorDigest } from "@/lib/errors/digest";
import { errorOpsRows, loadErrorWatch } from "@/lib/errors/watch";
import { computeHealth, crashFreeByVersion, errorUrgents, overviewOnly, usersStaleOf, VERSION_USERS_STALE_HOURS, type Heartbeat, type VersionUsers } from "@/lib/errors/view";

// 21:35 UTC on Dec 1 2026; Mixpanel last read at 16:44 (the real outage).
const now = new Date("2026-12-01T21:35:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const hb = (source: string, h: number): Heartbeat => ({ source, last_at: hoursAgo(h), last_release: null, events: 1 });
const ERR = 'Mixpanel 403: {"error":"Service account does not have access to this project"}';

describe("usersStaleOf", () => {
  it("is not stale inside the window", () => {
    expect(VERSION_USERS_STALE_HOURS).toBe(6);
    expect(usersStaleOf({ lastAt: hoursAgo(4.9), error: ERR }, now)).toBeNull();
    expect(usersStaleOf({ lastAt: hoursAgo(6), error: null }, now)).toBeNull();
  });

  it("is stale once two refreshes were missed, and carries the error", () => {
    const s = usersStaleOf({ lastAt: hoursAgo(6.5), error: ERR }, now);
    expect(s).toMatchObject({ lastAt: hoursAgo(6.5), error: ERR });
    expect(s?.hours).toBeCloseTo(6.5, 5);
  });

  it("never read at all is not stale (that is the not-counted-yet state)", () => {
    expect(usersStaleOf({ lastAt: null, error: ERR }, now)).toBeNull();
    expect(usersStaleOf(null, now)).toBeNull();
    expect(usersStaleOf(undefined, now)).toBeNull();
  });
});

describe("computeHealth with stale user counts", () => {
  // 3,000 people a day on 1.6.0 and no store report for 30 hours: a critical silence, normally.
  const versionUsers: VersionUsers[] = [{ day: "2026-12-01", version: "1.6.0", users: 3000 }];
  const base = { heartbeats: [hb("canary", 0.1), hb("store", 30)], versionUsers, daily: [] };

  it("judges silence on fresh counts", () => {
    const h = computeHealth({ ...base, usersRefresh: { lastAt: hoursAgo(1), error: null } }, now);
    expect(h.silence?.level).toBe("critical");
    expect(h.usersStale).toBeNull();
  });

  it("pauses the silence check on stale counts and says so", () => {
    const h = computeHealth({ ...base, usersRefresh: { lastAt: hoursAgo(7), error: ERR } }, now);
    expect(h.silence).toBeNull();
    expect(h.usersStale).toMatchObject({ lastAt: hoursAgo(7), error: ERR });
    // The frozen count is still shown, so the row can name it.
    expect(h.users.count).toBe(3000);
  });

  it("behaves as before when no refresh state is passed", () => {
    const h = computeHealth(base, now);
    expect(h.silence?.level).toBe("critical");
    expect(h.usersStale).toBeNull();
  });
});

describe("errorUrgents: errors:users-stale", () => {
  const health = (h: number, error: string | null = ERR) =>
    computeHealth({ heartbeats: [hb("canary", 0.1), hb("store", 1)], versionUsers: [], daily: [], usersRefresh: { lastAt: hoursAgo(h), error } }, now);

  it("raises one warning for the Overview (not emailed: it is not urgent), fingerprinted by the last good read", () => {
    const out = errorUrgents([], health(7), now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "errors:users-stale", level: "warning", fingerprint: hoursAgo(7), title: "User counts per app version are stale" });
    expect(out[0].detail).toContain("Mixpanel was last read 7h ago");
    expect(out[0].detail).toContain("Last error: Mixpanel 403");
    expect(out[0].detail).toContain("Crash-free alerts and the no-reports check are paused");
    expect(overviewOnly(out[0])).toBe(true);
  });

  it("keeps the same fingerprint for the whole outage, so it is emailed once", () => {
    const a = errorUrgents([], health(7), now)[0];
    const later = new Date(now.getTime() + 5 * 3_600_000);
    const b = errorUrgents([], computeHealth({ heartbeats: [], versionUsers: [], daily: [], usersRefresh: { lastAt: hoursAgo(7), error: ERR } }, later), later).find((x) => x.id === "errors:users-stale");
    expect(b?.fingerprint).toBe(a.fingerprint);
  });

  it("says nothing while the counts are fresh, and words it without an error when none was kept", () => {
    expect(errorUrgents([], health(2), now)).toEqual([]);
    expect(errorUrgents([], health(9, null), now)[0].detail).not.toContain("Last error");
  });
});

describe("errorOpsRows: the App error reports row", () => {
  it("goes late and names the stale count", () => {
    const h = computeHealth({ heartbeats: [hb("canary", 0.1), hb("store", 1)], versionUsers: [{ day: "2026-12-01", version: "1.6.0", users: 8 }], daily: [], usersRefresh: { lastAt: hoursAgo(7), error: ERR } }, now);
    const row = errorOpsRows(h, now).find((r) => r.key === "errors-store");
    expect(row?.state).toBe("late");
    expect(row?.note).toContain("user counts stale (Mixpanel last read 7h ago): the no-reports check is paused");
    expect(row?.note).toContain("8 people a day on 1.6.0+");
    expect(row?.urgent).toBe(false);
  });

  it("stays ok on fresh counts", () => {
    const h = computeHealth({ heartbeats: [hb("canary", 0.1), hb("store", 1)], versionUsers: [{ day: "2026-12-01", version: "1.6.0", users: 8 }], daily: [], usersRefresh: { lastAt: hoursAgo(1), error: null } }, now);
    const row = errorOpsRows(h, now).find((r) => r.key === "errors-store");
    expect(row?.state).toBe("ok");
    expect(row?.note).not.toContain("stale");
  });
});

describe("loadErrorWatch", () => {
  beforeEach(() => {
    sbGet.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  const answer = (lastAt: string, state: unknown[]) =>
    sbGet.mockImplementation(async (_p: string, path: string) => {
      if (path.startsWith("err_issues")) return [];
      if (path.startsWith("err_heartbeat")) return [hb("canary", 0.1), hb("store", 1)];
      if (path.startsWith("err_version_users?select=fetched_at")) return [{ fetched_at: lastAt }];
      if (path.startsWith("err_version_users")) return [{ day: "2026-12-01", version: "1.6.1", users: 400, fetched_at: lastAt }];
      if (path.startsWith("err_crash_daily")) return [{ day: "2026-12-01", version: "1.6.1", users: 30 }];
      if (path.startsWith("err_watch_state")) return state;
      throw new Error(`unexpected ${path}`);
    });

  it("on stale counts: raises users-stale and holds the crash-free alert back", async () => {
    answer(hoursAgo(7), [{ value: { ok: false, error: ERR, at: hoursAgo(0.2) } }]);
    const w = await loadErrorWatch(now);
    vi.useRealTimers();
    expect(w.health.usersStale).toMatchObject({ error: ERR });
    expect(w.alerts.map((a) => a.id)).toEqual(["errors:users-stale"]);
    // The panel still gets its rows.
    expect(w.crashFree[0]).toMatchObject({ version: "1.6.1", crashed: 30 });
  });

  it("on fresh counts: the crash-free alert fires and nothing is called stale", async () => {
    answer(hoursAgo(1), [{ value: { ok: true, error: null, at: hoursAgo(1) } }]);
    const w = await loadErrorWatch(now);
    vi.useRealTimers();
    expect(w.health.usersStale).toBeNull();
    expect(w.alerts.map((a) => a.id)).toEqual(["errors:crash-free:1.6.1"]);
  });

  it("an old error is not quoted once a later refresh succeeded", async () => {
    answer(hoursAgo(7), [{ value: { ok: true, error: null, at: hoursAgo(7) } }]);
    const w = await loadErrorWatch(now);
    vi.useRealTimers();
    expect(w.health.usersStale?.error).toBeNull();
  });

  it("works before migration 0132 (no state table): stale, without an error text", async () => {
    sbGet.mockImplementation(async (_p: string, path: string) => {
      if (path.startsWith("err_watch_state")) throw new Error("err_watch_state does not exist yet");
      if (path.startsWith("err_issues")) return [];
      if (path.startsWith("err_heartbeat")) return [hb("canary", 0.1)];
      if (path.startsWith("err_version_users?select=fetched_at")) return [{ fetched_at: hoursAgo(7) }];
      return [];
    });
    const w = await loadErrorWatch(now);
    vi.useRealTimers();
    expect(w.health.usersStale).toMatchObject({ lastAt: hoursAgo(7), error: null });
  });
});

describe("the weekly digest", () => {
  it("says the crash-free numbers are out of date", () => {
    const health = computeHealth({ heartbeats: [hb("canary", 0.1), hb("store", 1)], versionUsers: [], daily: [], usersRefresh: { lastAt: hoursAgo(30), error: ERR } }, now);
    const d = buildErrorDigest({ views: [], crashFree: crashFreeByVersion([], [], now), health, now, dashUrl: "https://dad.test" });
    expect(d.bodyText).toContain("User counts: STALE. Mixpanel was last read 30 hours ago");
    expect(d.bodyText).toContain("Last error: Mixpanel 403");
  });
});
