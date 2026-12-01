import { describe, expect, it } from "vitest";
import { appVersionOf, isCrashEvent, summarize } from "@/lib/errors/event";
import {
  compareVersionsDesc,
  crashFreeByVersion,
  crashFreeUrgents,
  errorUrgents,
  pct,
  versionUsersFresh,
  type CrashDaily,
  type ErrorHealth,
  type VersionUsers,
} from "@/lib/errors/view";

// 10:00 Eastern on Dec 3; the window is Nov 27 .. Dec 3 (Eastern days).
const now = new Date("2026-12-03T15:00:00Z");
const users = (day: string, version: string, n: number): VersionUsers => ({ day, version, users: n });
const crashed = (day: string, version: string, n: number): CrashDaily => ({ day, version, users: n });

describe("isCrashEvent (the Sentry SDKs' session rule)", () => {
  const ex = (handled: boolean | null, type = "onerror") => ({ mechanism: { type, handled } });

  it("is a crash when any exception was not handled", () => {
    expect(isCrashEvent([ex(true), ex(false)], "error")).toBe(true);
    expect(isCrashEvent([ex(true)], "fatal")).toBe(false);
    expect(isCrashEvent([ex(null)], "error")).toBe(false);
    expect(isCrashEvent([{ mechanism: null }], "fatal")).toBe(false);
  });

  it("falls back to level fatal only when there is no exception", () => {
    expect(isCrashEvent([], "fatal")).toBe(true);
    expect(isCrashEvent([], "error")).toBe(false);
  });

  it("leaves out app hangs and ANRs (Sentry ends those sessions as abnormal)", () => {
    expect(isCrashEvent([ex(false, "AppHang")], "fatal")).toBe(false);
    expect(isCrashEvent([ex(false, "ANR")], "error")).toBe(false);
    expect(isCrashEvent([ex(false, "anr_foreground")], "error")).toBe(false);
    expect(isCrashEvent([ex(false, "mach")], "fatal")).toBe(true);
    expect(isCrashEvent([ex(false, "signalhandler")], "fatal")).toBe(true);
  });

  it("counts a watchdog termination (the first real store report, Dec 1 2026)", () => {
    // sentry-cocoa ends that session as crashed (captureFatalEvent), unlike a hang.
    expect(isCrashEvent([ex(false, "watchdog_termination")], "fatal")).toBe(true);
  });
});

describe("appVersionOf", () => {
  it("reads the app version out of a release string", () => {
    expect(appVersionOf("com.dreamme.app@1.6.0+1.0.94")).toBe("1.6.0");
    expect(appVersionOf("com.dreamme.app@1.6.0+38")).toBe("1.6.0");
    expect(appVersionOf("com.dreamme.app@1.10")).toBe("1.10");
    expect(appVersionOf("1.6.1")).toBe("1.6.1");
  });

  it("is null when there is no numeric version", () => {
    expect(appVersionOf(null)).toBeNull();
    expect(appVersionOf("dad-self-test")).toBeNull();
    expect(appVersionOf("dad@3f2a9c1")).toBeNull();
    expect(appVersionOf("com.dreamme.app@1.6.0-beta+2")).toBeNull();
  });
});

describe("summarize: crash and version", () => {
  it("flags an unhandled native crash and carries the version", () => {
    const s = summarize(
      {
        event_id: "a".repeat(32),
        platform: "cocoa",
        level: "fatal",
        release: "com.dreamme.app@1.6.0+1.0.94",
        exception: { values: [{ type: "EXC_BAD_ACCESS", value: "crash", mechanism: { type: "mach", handled: false } }] },
      },
      now,
    );
    expect(s.crash).toBe(true);
    expect(s.version).toBe("1.6.0");
  });

  it("does not flag React Native's handled promise rejection", () => {
    const s = summarize(
      {
        platform: "javascript",
        level: "error",
        release: "com.dreamme.app@1.6.0+1.0.94",
        exception: { values: [{ type: "Error", value: "x", mechanism: { type: "onunhandledrejection", handled: true } }] },
      },
      now,
    );
    expect(s.crash).toBe(false);
  });
});

describe("crashFreeByVersion", () => {
  it("divides crashed people by Mixpanel users per version, per user-day", () => {
    const out = crashFreeByVersion(
      [users("2026-12-02", "1.6.0", 1000), users("2026-12-03", "1.6.0", 400), users("2026-12-02", "1.6.1", 100), users("2026-12-03", "1.6.1", 600)],
      [crashed("2026-12-02", "1.6.0", 4), crashed("2026-12-03", "1.6.0", 3), crashed("2026-12-03", "1.6.1", 14)],
      now,
    );
    expect(out.map((v) => v.version)).toEqual(["1.6.1", "1.6.0"]);
    const [b, a] = out;
    expect(a.users).toBe(1400);
    expect(a.crashed).toBe(7);
    expect(a.crashFree).toBeCloseTo(0.995, 5);
    expect(a.days).toHaveLength(7);
    expect(a.days.at(-1)).toEqual({ day: "2026-12-03", users: 400, crashed: 3 });
    expect(a.days[0].day).toBe("2026-11-27");
    expect(b.crashFree).toBeCloseTo(1 - 14 / 700, 5);
    expect(b.latestUsers).toBe(600);
    // Bigger of the last two days: Dec 2 had 1,100 people, Dec 3 so far 1,000.
    expect(b.share).toBeCloseTo(600 / 1100, 5);
    expect(a.enough && b.enough).toBe(true);
  });

  it("marks versions that still report to sentry.io and ones with too few users", () => {
    const out = crashFreeByVersion([users("2026-12-03", "1.5.9", 1800), users("2026-12-03", "1.6.0", 12)], [], now);
    expect(out.find((v) => v.version === "1.5.9")?.reporting).toBe(false);
    const v160 = out.find((v) => v.version === "1.6.0");
    expect(v160?.reporting).toBe(true);
    expect(v160?.enough).toBe(false);
    expect(v160?.crashFree).toBe(1);
  });

  it("ignores days outside the window and never goes below zero", () => {
    const out = crashFreeByVersion([users("2026-11-20", "1.6.0", 500), users("2026-12-03", "1.6.0", 2)], [crashed("2026-12-03", "1.6.0", 3)], now);
    expect(out[0].users).toBe(2);
    expect(out[0].crashFree).toBe(0);
  });

  it("sorts versions numerically, newest first", () => {
    expect(["1.9.0", "1.10.0", "1.6", "1.6.1"].sort(compareVersionsDesc)).toEqual(["1.10.0", "1.9.0", "1.6.1", "1.6"]);
  });
});

describe("pct", () => {
  it("rounds down, so a version with crashes never reads 100%", () => {
    expect(pct(0.9996)).toBe("99.9%");
    expect(pct(1)).toBe("100%");
    expect(pct(0.9834)).toBe("98.3%");
    expect(pct(0.99)).toBe("99.0%");
  });
});

describe("crashFreeUrgents", () => {
  const build = (u: VersionUsers[], c: CrashDaily[]) => crashFreeUrgents(crashFreeByVersion(u, c, now));

  it("stays quiet for a handful of users, however bad the rate", () => {
    expect(build([users("2026-12-03", "1.6.0", 12)], [crashed("2026-12-03", "1.6.0", 6)])).toEqual([]);
  });

  it("stays quiet when few people crashed, even under 99%", () => {
    expect(build([users("2026-12-03", "1.6.0", 300)], [crashed("2026-12-03", "1.6.0", 4)])).toEqual([]);
  });

  it("warns when a version is under 99% crash-free since yesterday", () => {
    const out = build([users("2026-12-02", "1.6.0", 900), users("2026-12-03", "1.6.0", 500)], [crashed("2026-12-02", "1.6.0", 12), crashed("2026-12-03", "1.6.0", 9)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "errors:crash-free:1.6.0", level: "warning", fingerprint: "warning" });
    expect(out[0].title).toBe("Version 1.6.0 is crashing: 98.5% crash-free");
    expect(out[0].detail).toContain("21 people of 1,400 on 1.6.0 crashed since yesterday");
  });

  it("is critical under 97% with 10+ people crashed", () => {
    const out = build([users("2026-12-03", "1.6.1", 400)], [crashed("2026-12-03", "1.6.1", 20)]);
    expect(out[0]).toMatchObject({ level: "critical", fingerprint: "critical" });
  });

  it("does not judge on crashes older than yesterday", () => {
    expect(build([users("2026-11-29", "1.6.0", 900), users("2026-12-03", "1.6.0", 900)], [crashed("2026-11-29", "1.6.0", 80)])).toEqual([]);
  });

  it("warns when the newest version crashes at least twice as often as the one before", () => {
    const out = build(
      [users("2026-12-03", "1.6.0", 2000), users("2026-12-03", "1.6.1", 1000)],
      [crashed("2026-12-03", "1.6.0", 4), crashed("2026-12-03", "1.6.1", 8)],
    );
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("Version 1.6.1 crashes more than 1.6.0");
    expect(out[0].fingerprint).toBe("worse-than:1.6.0");
    expect(out[0].detail).toContain("99.2% crash-free against 99.8% on 1.6.0");
  });

  it("never uses a version that reports to sentry.io as the baseline", () => {
    // 1.5.9 has no crash rows here by construction; it must not make 1.6.0 look worse.
    const out = build([users("2026-12-03", "1.5.9", 2000), users("2026-12-03", "1.6.0", 1000)], [crashed("2026-12-03", "1.6.0", 8)]);
    expect(out).toEqual([]);
  });

  it("says a bad version once, not as both rules", () => {
    const out = build(
      [users("2026-12-03", "1.6.0", 2000), users("2026-12-03", "1.6.1", 1000)],
      [crashed("2026-12-03", "1.6.0", 2), crashed("2026-12-03", "1.6.1", 30)],
    );
    expect(out.map((a) => a.title)).toEqual(["Version 1.6.1 is crashing: 97.0% crash-free"]);
  });
});

describe("versionUsersFresh", () => {
  const row = (hoursAgo: number): VersionUsers => ({ day: "2026-12-03", version: "1.6.0", users: 10, fetched_at: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString() });

  it("is fresh while Mixpanel was read in the last 8 hours", () => {
    expect(versionUsersFresh([row(30), row(2)], now)).toBe(true);
    expect(versionUsersFresh([row(9), row(30)], now)).toBe(false);
  });

  it("is not fresh with no rows, or rows that carry no read time", () => {
    expect(versionUsersFresh([], now)).toBe(false);
    expect(versionUsersFresh([users("2026-12-03", "1.6.0", 10)], now)).toBe(false);
  });
});

describe("errorUrgents with crash-free", () => {
  it("includes the crash-free alert, and it can be emailed", () => {
    const health: ErrorHealth = { selfTest: { lastAt: now.toISOString(), ok: true }, store: { lastAt: now.toISOString(), reportsYesterday: 3 }, users: { day: "2026-12-02", count: 400 }, silence: null };
    const crashFree = crashFreeByVersion([users("2026-12-03", "1.6.1", 400)], [crashed("2026-12-03", "1.6.1", 20)], now);
    const out = errorUrgents([], health, now, { crashFree });
    expect(out.map((a) => a.id)).toEqual(["errors:crash-free:1.6.1"]);
  });
});
