import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ingest } = vi.hoisted(() => ({ ingest: vi.fn() }));
vi.mock("@/lib/errors/store", () => ({ ingestEvent: (...a: unknown[]) => ingest(...a) }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));

import { summarize } from "@/lib/errors/event";
import { buildServerEvent, parseStack, reportServerError, resetServerReportThrottle, serverReportingOn, withErrorReport } from "@/lib/errors/server-report";
import { buildIssueViews, errorUrgents, isCrash, type DailyLike, type ErrorHealth, type IssueLike } from "@/lib/errors/view";

const now = new Date("2026-12-03T15:00:00Z");
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  ingest.mockReset();
  ingest.mockResolvedValue({ status: "ok" });
  resetServerReportThrottle();
  vi.stubEnv("ERRORS_SERVER_REPORT", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "3f2a9c1d00aa");
});
afterEach(() => vi.unstubAllEnvs());

describe("serverReportingOn", () => {
  it("is on in production, off elsewhere, and the flag overrides both ways", () => {
    vi.stubEnv("ERRORS_SERVER_REPORT", "");
    expect(serverReportingOn()).toBe(true);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(serverReportingOn()).toBe(false);
    vi.stubEnv("ERRORS_SERVER_REPORT", "1");
    expect(serverReportingOn()).toBe(true);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("ERRORS_SERVER_REPORT", "0");
    expect(serverReportingOn()).toBe(false);
  });
});

describe("parseStack", () => {
  it("turns V8 lines into Sentry frames, oldest first, marking library frames", () => {
    const frames = parseStack(
      [
        "Error: boom",
        "    at syncAll (/var/task/.next/server/app/api/cron/sync-mixpanel/route.js:12:34)",
        "    at async handleGET (file:///var/task/.next/server/chunks/123.js:5:6)",
        "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
        "    at /var/task/node_modules/next/dist/server/base-server.js:1:2",
      ].join("\n"),
    );
    expect(frames).toHaveLength(4);
    expect(frames.at(-1)).toEqual({ function: "syncAll", filename: ".next/server/app/api/cron/sync-mixpanel/route.js", lineno: 12, colno: 34, in_app: true });
    expect(frames.at(-2)).toMatchObject({ function: "handleGET", filename: ".next/server/chunks/123.js", in_app: true });
    expect(frames[1]).toMatchObject({ function: "process.processTicksAndRejections", in_app: false });
    expect(frames[0]).toMatchObject({ function: null, filename: "node_modules/next/dist/server/base-server.js", in_app: false });
  });

  it("copes with no stack", () => {
    expect(parseStack(undefined)).toEqual([]);
  });
});

describe("buildServerEvent", () => {
  it("is a node event with its own fingerprint per route and error", () => {
    const ev = buildServerEvent(new TypeError("fetch failed"), { route: "/api/cron/sync-mixpanel", kind: "cron" }, now);
    expect(ev).toMatchObject({ platform: "node", environment: "production", release: "dad@3f2a9c1", transaction: "/api/cron/sync-mixpanel" });
    expect(ev.fingerprint).toEqual(["dad-server", "/api/cron/sync-mixpanel", "TypeError", "fetch failed"]);
    const s = summarize(ev, now);
    expect(s.title).toBe("TypeError: fetch failed");
    expect(s.culprit).toBe("/api/cron/sync-mixpanel");
    expect(s.handled).toBe(false);
    expect(s.version).toBeNull();
    expect(s.user_key).toBeNull();
  });

  it("never groups with the app's JavaScript error of the same name", () => {
    const server = summarize(buildServerEvent(new TypeError("fetch failed"), { route: "/api/cron/a", kind: "cron" }, now), now);
    const app = summarize({ platform: "javascript", exception: { values: [{ type: "TypeError", value: "fetch failed" }] } }, now);
    const otherRoute = summarize(buildServerEvent(new TypeError("fetch failed"), { route: "/api/cron/b", kind: "cron" }, now), now);
    expect(server.fingerprint).not.toBe(app.fingerprint);
    expect(server.fingerprint).not.toBe(otherRoute.fingerprint);
  });

  it("groups the same failure with different numbers and ids into one issue", () => {
    const a = summarize(buildServerEvent(new Error("Mixpanel 429 after 3 tries for 2026-12-01"), { route: "/api/cron/x", kind: "cron" }, now), now);
    const b = summarize(buildServerEvent(new Error("Mixpanel 429 after 5 tries for 2026-12-02"), { route: "/api/cron/x", kind: "cron" }, now), now);
    expect(a.fingerprint).toBe(b.fingerprint);
  });

  it("names a 5xx answer by its status and marks it handled", () => {
    const ev = buildServerEvent(new Error("Supabase service role not configured"), { route: "/api/cron/spend", kind: "cron", status: 500 }, now);
    const s = summarize(ev, now);
    expect(s.title).toBe("HTTP 500: Supabase service role not configured");
    expect(s.handled).toBe(true);
    expect(s.mechanism).toBe("http-5xx");
  });

  it("describes things that are not Errors", () => {
    expect(summarize(buildServerEvent("plain string", { route: "/r", kind: "request" }, now), now).title).toBe("Error: plain string");
    expect(summarize(buildServerEvent({ code: 7 }, { route: "/r", kind: "request" }, now), now).title).toBe('Error: {"code":7}');
  });
});

describe("reportServerError", () => {
  it("writes straight to err_ingest with the server flag", async () => {
    expect(await reportServerError(new Error("boom"), { route: "/api/cron/x", kind: "cron" }, now)).toBe(true);
    expect(ingest).toHaveBeenCalledTimes(1);
    const [summary, payload, opts] = ingest.mock.calls[0];
    expect(summary.platform).toBe("node");
    expect(payload.tags).toMatchObject({ runtime: "dad-server", route: "/api/cron/x", kind: "cron" });
    expect(opts).toEqual({ server: true });
  });

  it("is silent outside production", async () => {
    vi.stubEnv("ERRORS_SERVER_REPORT", "");
    vi.stubEnv("VERCEL_ENV", "development");
    expect(await reportServerError(new Error("boom"), { route: "/api/cron/x", kind: "cron" }, now)).toBe(false);
    expect(ingest).not.toHaveBeenCalled();
  });

  it("never reports the tracker's own routes", async () => {
    for (const route of ["/api/errors", "/api/errors/issue/3", "/api/1/envelope", "/api/cron/error-watch", "/api/cron/error-digest", "/api/health"]) {
      expect(await reportServerError(new Error("boom"), { route, kind: "request" }, now)).toBe(false);
    }
    expect(ingest).not.toHaveBeenCalled();
  });

  it("sends the same failure once a minute", async () => {
    const ctx = { route: "/api/cron/x", kind: "cron" as const };
    expect(await reportServerError(new Error("boom 1"), ctx, now)).toBe(true);
    expect(await reportServerError(new Error("boom 2"), ctx, new Date(now.getTime() + 5_000))).toBe(false);
    expect(await reportServerError(new Error("other"), ctx, new Date(now.getTime() + 6_000))).toBe(true);
    expect(await reportServerError(new Error("boom 3"), ctx, new Date(now.getTime() + 61_000))).toBe(true);
    expect(ingest).toHaveBeenCalledTimes(3);
  });

  it("stops at 20 a minute per instance", async () => {
    let sent = 0;
    for (let k = 0; k < 30; k++) {
      if (await reportServerError(new Error(`kind ${"abcdefghijklmnopqrstuvwxyzABCD"[k]}`), { route: "/api/cron/x", kind: "cron" }, now)) sent += 1;
    }
    expect(sent).toBe(20);
  });

  it("does not report the same error object twice (wrapper, then onRequestError)", async () => {
    const e = new Error("boom");
    expect(await reportServerError(e, { route: "/api/cron/x", kind: "cron" }, now)).toBe(true);
    expect(await reportServerError(e, { route: "/api/cron/x", kind: "request" }, new Date(now.getTime() + 120_000))).toBe(false);
  });

  it("swallows a failing ingest", async () => {
    ingest.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await reportServerError(new Error("boom"), { route: "/api/cron/x", kind: "cron" }, now)).toBe(false);
    spy.mockRestore();
  });
});

describe("withErrorReport", () => {
  it("passes a good answer through untouched and reports nothing", async () => {
    const res = new Response("{}", { status: 200 });
    const out = await withErrorReport("/api/cron/x", async () => res)();
    await flush();
    expect(out).toBe(res);
    expect(ingest).not.toHaveBeenCalled();
  });

  it("reports a 5xx answer with its error text, and still returns it", async () => {
    const handler = withErrorReport("/api/cron/x", async (_req: Request) => Response.json({ ok: false, error: "Mixpanel 429" }, { status: 500 }));
    const out = await handler(new Request("https://dad.test/api/cron/x"));
    await flush();
    expect(out.status).toBe(500);
    expect(await out.json()).toEqual({ ok: false, error: "Mixpanel 429" });
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest.mock.calls[0][0].title).toBe("HTTP 500: Mixpanel 429");
    expect(ingest.mock.calls[0][1].tags).toMatchObject({ status: "500", method: "GET" });
  });

  it("does not report a 401 or a 404", async () => {
    await withErrorReport("/api/cron/x", async () => Response.json({ ok: false, error: "unauthorized" }, { status: 401 }))();
    await flush();
    expect(ingest).not.toHaveBeenCalled();
  });

  it("reports a throw and rethrows it", async () => {
    const boom = new Error("exploded");
    await expect(
      withErrorReport("/api/cron/x", async () => {
        throw boom;
      })(),
    ).rejects.toBe(boom);
    await flush();
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest.mock.calls[0][0].title).toBe("Error: exploded");
  });
});

describe("server issues in the views and alerts", () => {
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const health: ErrorHealth = { selfTest: { lastAt: hoursAgo(0.1), ok: true }, store: { lastAt: hoursAgo(1), reportsYesterday: 3 }, users: { day: "2026-12-02", count: 400 }, silence: null };
  const issue = (over: Partial<IssueLike> = {}): IssueLike => ({
    id: 9,
    title: "HTTP 500: Mixpanel 429",
    culprit: "/api/cron/sync-mixpanel",
    platform: "node",
    status: "unresolved",
    regressed_at: null,
    first_seen: hoursAgo(2),
    last_seen: hoursAgo(1),
    event_count: 1,
    user_count: 0,
    handled: true,
    mechanism: "http-5xx",
    store_events: 1,
    store_users: 0,
    store_first_seen: hoursAgo(2),
    store_last_seen: hoursAgo(1),
    ...over,
  });
  const daily: DailyLike[] = [{ issue_id: 9, day: "2026-12-03", events: 1, source: "server" }];

  it("counts server events as production and is not test-only", () => {
    const [v] = buildIssueViews([issue()], daily, now);
    expect(v.storeSeries.at(-1)).toBe(1);
    expect(v.testOnly).toBe(false);
  });

  it("never calls a server error a crash", () => {
    expect(isCrash({ platform: "node", handled: false, mechanism: "onRequestError" })).toBe(false);
  });

  it("alerts on a new server error after one event", () => {
    const out = errorUrgents(buildIssueViews([issue()], daily, now), health, now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "errors:new:9", level: "warning", title: "New server error: HTTP 500: Mixpanel 429" });
    expect(out[0].detail).toBe("1 time on the dashboard's server since it first appeared (/api/cron/sync-mixpanel).");
  });

  it("keeps slots for a new app crash when many crons fail at once", () => {
    const servers = [11, 12, 13, 14].map((id) => issue({ id, title: `HTTP 500: cron ${id}`, last_seen: hoursAgo(0.1) }));
    const crash = issue({ id: 20, title: "EXC_BAD_ACCESS: crash", platform: "cocoa", handled: false, mechanism: "mach", store_users: 30, user_count: 30, store_events: 40, last_seen: hoursAgo(3) });
    const rows: DailyLike[] = [...servers, crash].map((i) => ({ issue_id: i.id, day: "2026-12-03", events: 1, source: i.platform === "node" ? "server" : "store" }));
    const out = errorUrgents(buildIssueViews([...servers, crash], rows, now), health, now);
    expect(out[0]).toMatchObject({ id: "errors:new:20", level: "critical" });
    expect(out.filter((a) => a.title.startsWith("New server error"))).toHaveLength(3);
    expect(out).toHaveLength(4);
  });

  it("still needs 3 users or 10 events for an app issue", () => {
    const app = issue({ platform: "javascript", store_users: 1, user_count: 1 });
    expect(errorUrgents(buildIssueViews([app], [{ issue_id: 9, day: "2026-12-03", events: 1, source: "store" }], now), health, now)).toEqual([]);
  });

  it("stays quiet for a server error from a preview or local run (prerelease source)", () => {
    const preview = issue({ store_events: 0, store_first_seen: null, store_last_seen: null });
    const out = errorUrgents(buildIssueViews([preview], [{ issue_id: 9, day: "2026-12-03", events: 1, source: "prerelease" }], now), health, now);
    expect(out.every((a) => a.id.startsWith("errors:prerelease:"))).toBe(true);
  });
});
