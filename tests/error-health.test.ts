import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { healthAnswer } from "@/lib/errors/health-check";

const now = new Date("2026-12-03T15:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

describe("healthAnswer", () => {
  it("is ok while the self-test got through in the last 40 minutes", () => {
    expect(healthAnswer({ dbOk: true, canaryAt: minutesAgo(12) }, now)).toEqual({ ok: true, status: 200, db: "ok", watch: "ok", watchAgeMinutes: 12, at: now.toISOString() });
    expect(healthAnswer({ dbOk: true, canaryAt: minutesAgo(40) }, now).status).toBe(200);
  });

  it("fails when the watch has gone stale", () => {
    expect(healthAnswer({ dbOk: true, canaryAt: minutesAgo(41) }, now)).toMatchObject({ ok: false, status: 503, db: "ok", watch: "stale", watchAgeMinutes: 41 });
  });

  it("fails when the self-test never ran, or the database can't be reached", () => {
    expect(healthAnswer({ dbOk: true, canaryAt: null }, now)).toMatchObject({ ok: false, status: 503, watch: "never" });
    expect(healthAnswer({ dbOk: false, canaryAt: minutesAgo(1) }, now)).toMatchObject({ ok: false, status: 503, db: "down", watch: "unknown", watchAgeMinutes: null });
  });
});

describe("GET /api/health", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("answers 200 without any sign-in, and gives nothing away", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify([{ last_at: minutesAgo(5) }]), { status: 200 }));
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, db: "ok", watch: "ok", watchAgeMinutes: 5, at: now.toISOString() });
    expect(JSON.stringify(body)).not.toContain("service-key");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 503 when the database is down or errors", async () => {
    fetchMock.mockRejectedValue(new Error("timeout"));
    const { GET, HEAD } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, db: "down" });
    expect((await HEAD()).status).toBe(503);
  });

  it("answers 503 when the watch is stale", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify([{ last_at: minutesAgo(90) }]), { status: 200 }));
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, watch: "stale", watchAgeMinutes: 90 });
  });

  it("reads the database at most once every 30 seconds", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify([{ last_at: minutesAgo(5) }]), { status: 200 }));
    const { GET } = await import("@/app/api/health/route");
    await GET();
    await GET();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(now.getTime() + 31_000));
    await GET();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
