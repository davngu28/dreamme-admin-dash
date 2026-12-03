import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sbGet, sbUpsert, segmentationOn, jql } = vi.hoisted(() => ({ sbGet: vi.fn(), sbUpsert: vi.fn(), segmentationOn: vi.fn(), jql: vi.fn() }));
vi.mock("@/lib/revenue-plan/db", () => ({
  sbGet: (...a: unknown[]) => sbGet(...a),
  sbUpsert: (...a: unknown[]) => sbUpsert(...a),
  sbAll: vi.fn(async () => []),
  MissingTableError: class MissingTableError extends Error {},
}));
vi.mock("@/lib/support/mailer", () => ({ mailerConfigured: () => true, sendOperationalAlert: vi.fn() }));
vi.mock("@/lib/vendors/mixpanel", () => ({ mixpanelConfigured: () => true, segmentationOn: (...a: unknown[]) => segmentationOn(...a), jql: (...a: unknown[]) => jql(...a) }));

import { runErrorWatch } from "@/lib/errors/watch";

const ERR = 'Mixpanel 403: {"error":"Service account does not have access to this project"}';
const fetchMock = vi.fn();
/** Everything the watch wrote to err_watch_state, newest last. */
const savedAll = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).includes("/rest/v1/err_watch_state"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { key: string; value: { ok: boolean; error: string | null; at: string } });
/** The version-users refresh only (the release canary records its own, under canary_refresh). */
const saved = () => savedAll().filter((r) => r.key === "version_users_refresh");

beforeEach(() => {
  sbGet.mockReset();
  sbUpsert.mockReset();
  segmentationOn.mockReset();
  jql.mockReset();
  jql.mockResolvedValue([]);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("ERRORS_DSN_PUBLIC_KEY", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const dbWith = (lastFetch: string | null) =>
  sbGet.mockImplementation(async (_p: string, path: string) => {
    if (path.startsWith("err_version_users?select=fetched_at")) return lastFetch ? [{ fetched_at: lastFetch }] : [];
    return [];
  });

describe("runErrorWatch records how the Mixpanel refresh went", () => {
  it("keeps the real error text when Mixpanel refuses", async () => {
    dbWith(new Date(Date.now() - 5 * 3_600_000).toISOString());
    segmentationOn.mockRejectedValue(new Error(ERR));
    const out = await runErrorWatch("https://dad.test", { dry: true });
    expect(out.versionUsers).toEqual({ error: ERR });
    const rows = saved();
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("version_users_refresh");
    expect(rows[0].value).toMatchObject({ ok: false, error: ERR });
  });

  it("records a success, which clears the old error", async () => {
    dbWith(new Date(Date.now() - 5 * 3_600_000).toISOString());
    segmentationOn.mockResolvedValue(new Map([["1.6.0", new Map([["2026-12-01", 8]])]]));
    await runErrorWatch("https://dad.test", { dry: true });
    expect(sbUpsert).toHaveBeenCalledWith("err_version_users", expect.any(Array), "day,version");
    expect(saved().map((r) => r.value)).toEqual([expect.objectContaining({ ok: true, error: null })]);
  });

  it("records nothing when no refresh was due", async () => {
    dbWith(new Date(Date.now() - 1 * 3_600_000).toISOString());
    await runErrorWatch("https://dad.test", { dry: true });
    expect(segmentationOn).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
  });

  it("a failing state write never fails the watch", async () => {
    dbWith(new Date(Date.now() - 5 * 3_600_000).toISOString());
    segmentationOn.mockRejectedValue(new Error(ERR));
    fetchMock.mockImplementation(async (url: unknown) => {
      if (String(url).includes("err_watch_state")) throw new Error("network down");
      return new Response("{}", { status: 200 });
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await runErrorWatch("https://dad.test", { dry: true });
    spy.mockRestore();
    expect(out.ok).toBe(true);
  });

  it("records the release canary's Mixpanel read under its own key, and its failure never fails the watch", async () => {
    dbWith(new Date(Date.now() - 1 * 3_600_000).toISOString());
    jql.mockRejectedValue(new Error(ERR));
    const out = await runErrorWatch("https://dad.test", { dry: true });
    expect(out.ok).toBe(true);
    const rows = savedAll().filter((r) => r.key === "canary_refresh");
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toMatchObject({ ok: false, error: ERR });
    expect(saved()).toEqual([]);
  });

  it("gives up on a Mixpanel read that hangs, so the urgent emails still go out", async () => {
    vi.useFakeTimers();
    try {
      dbWith(new Date(Date.now() - 1 * 3_600_000).toISOString());
      jql.mockImplementation(() => new Promise(() => undefined));
      const run = runErrorWatch("https://dad.test", { dry: true });
      await vi.advanceTimersByTimeAsync(41_000);
      const out = await run;
      expect(out.ok).toBe(true);
      expect(out.canary).toEqual({ error: "Mixpanel JQL gave no answer in 40 s" });
      expect(savedAll().filter((r) => r.key === "canary_refresh")[0].value.error).toContain("gave no answer in 40 s");
    } finally {
      vi.useRealTimers();
    }
  });
});
