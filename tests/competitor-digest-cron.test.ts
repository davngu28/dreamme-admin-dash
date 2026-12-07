import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { build, save } = vi.hoisted(() => ({ build: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/competitor-digest", () => ({ buildCompetitorDigest: build, saveCompetitorDigest: save }));
vi.mock("@/lib/auth-ingest", () => ({ checkCronAuth: () => true }));
vi.mock("@/lib/errors/server-report", () => ({ withErrorReport: (_: string, fn: unknown) => fn }));

import { GET } from "@/app/api/cron/competitor-digest/route";

const call = async () => {
  const res = GET(new Request("http://localhost/api/cron/competitor-digest"));
  await vi.runAllTimersAsync();
  return res;
};

describe("competitor-digest cron", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    build.mockReset();
    save.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tries again after a database timeout", async () => {
    build.mockRejectedValueOnce(new Error("timeout")).mockResolvedValue({ day: "2030-01-02", headline: "h" });
    expect((await call()).status).toBe(200);
    expect(build).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("gives up after three tries and says why", async () => {
    build.mockRejectedValue(new Error("timeout"));
    const res = await call();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("timeout");
    expect(build).toHaveBeenCalledTimes(3);
    expect(save).not.toHaveBeenCalled();
  });
});
