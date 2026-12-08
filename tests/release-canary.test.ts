import { describe, expect, it } from "vitest";
import {
  aggregateCanary,
  binomialAtMost,
  canaryStaleOf,
  canaryStaleUrgent,
  canaryUrgents,
  judgeCanary,
  RELOG_WINDOW_SECONDS,
  type CanaryDaily,
  type CanaryUserRow,
} from "@/lib/errors/canary";
import { crashFreeAlerts, crashFreeByPlatform, emailable, errorUrgents, type CrashDailyOs, type ErrorHealth, type PlatformUsers, type VersionUsers } from "@/lib/errors/view";
import { crashFreeByVersion } from "@/lib/errors/view";

// ---------------------------------------------------------------------------
// The replay: meal_logged -> meal_logged within 45 s, per Eastern day, from
// Mixpanel funnels read on 2026-12-02. Counts only, no user ids. Daily numbers
// for the older versions are the day's share (2 decimals) times its loggers,
// so they are within a person or two; the hourly cuts on new versions are exact.

const row = (day: string, platform: string, version: string, mealLoggers: number, mealRelog: number, extra: Partial<CanaryDaily> = {}): CanaryDaily => ({
  day,
  platform,
  version,
  loggers: mealLoggers,
  relog: mealRelog,
  meal_loggers: mealLoggers,
  meal_relog: mealRelog,
  session_users: 0,
  sessions: 0,
  ...extra,
});

const ANDROID_154: [string, number, number][] = [
  ["2026-11-24", 41, 10],
  ["2026-11-25", 35, 8],
  ["2026-11-26", 29, 6],
  ["2026-11-27", 30, 3],
  ["2026-11-28", 34, 4],
  ["2026-11-29", 35, 6],
  ["2026-11-30", 39, 4],
  ["2026-12-01", 43, 10],
];
const IOS_158: [string, number, number][] = [
  ["2026-11-24", 491, 113],
  ["2026-11-25", 456, 78],
  ["2026-11-26", 359, 65],
  ["2026-11-27", 401, 80],
  ["2026-11-28", 410, 74],
  ["2026-11-29", 229, 44],
  ["2026-11-30", 81, 22],
  ["2026-12-01", 29, 7],
];
const IOS_159: [string, number, number][] = [
  ["2026-11-28", 6, 0],
  ["2026-11-29", 231, 42],
  ["2026-11-30", 495, 99],
  ["2026-12-01", 542, 114],
];

const history = (): CanaryDaily[] => [
  ...ANDROID_154.map(([d, n, k]) => row(d, "android", "1.5.4", n, k)),
  ...IOS_158.map(([d, n, k]) => row(d, "ios", "1.5.8", n, k)),
  ...IOS_159.map(([d, n, k]) => row(d, "ios", "1.5.9", n, k)),
  row("2026-12-01", "ios", "1.6.0", 11, 1),
];

/** Dec 2 2026 at `hour`:05 Eastern (UTC-5), with what the new versions had by then. */
const at = (hour: number) => new Date(`2026-12-02T${String(hour + 5).padStart(2, "0")}:05:00Z`);
const dec2 = (android: [number, number] | null, ios: [number, number]) => [
  ...history(),
  ...(android ? [row("2026-12-02", "android", "1.6.0", android[0], android[1], { session_users: 64, sessions: 267 })] : []),
  row("2026-12-02", "ios", "1.6.0", ios[0], ios[1], { session_users: 599, sessions: 1216 }),
];
const find = (rows: CanaryDaily[], now: Date, platform: string, version: string) => {
  const v = judgeCanary(rows, now).find((x) => x.platform === platform && x.version === version);
  if (!v) throw new Error(`${platform} ${version} not judged`);
  return v;
};

describe("release canary replay, Dec 2 2026 (Android 1.6.0 froze after the first log)", () => {
  it("says nothing while fewer than 15 people have logged on the new version", () => {
    // By 10:00 Eastern 8 people had logged a meal on Android 1.6.0, by 12:00 eleven. None logged again.
    expect(find(dec2([8, 0], [83, 20]), at(10), "android", "1.6.0").verdict).toBe("few");
    expect(find(dec2([11, 0], [158, 38]), at(12), "android", "1.6.0").verdict).toBe("few");
  });

  it("fires at the 13:00 Eastern run: 0 of 16 against about 18% on Android 1.5.4", () => {
    const v = find(dec2([16, 0], [158, 38]), at(13), "android", "1.6.0");
    expect(v.isNew).toBe(true);
    expect(v.previous?.version).toBe("1.5.4");
    expect(v.previous?.loggers).toBe(286);
    expect(v.previous?.relog).toBe(51);
    expect(v.verdict).toBe("low");
    expect(v.level).toBe("warning");
    expect(v.p).toBeGreaterThan(0.03);
    expect(v.p).toBeLessThan(0.05);
  });

  it("is still a warning with all 18 loggers of the day (critical needs about 24 at zero)", () => {
    const v = find(dec2([18, 0], [236, 51]), at(16), "android", "1.6.0");
    expect(v.verdict).toBe("low");
    expect(v.level).toBe("warning");
    expect(find(dec2([24, 0], [236, 51]), at(16), "android", "1.6.0").level).toBe("critical");
  });

  it("would not have fired on the 60 s window the brief asked for: 3 of 18 logged again 50-54 s later", () => {
    expect(RELOG_WINDOW_SECONDS).toBe(45);
    expect(find(dec2([18, 3], [236, 57]), at(16), "android", "1.6.0").verdict).toBe("ok");
  });

  it("never fires on iOS 1.6.0, at any hourly cut", () => {
    // [loggers, relogged] on Dec 2 before 07:00, 08:00, 09:00, 10:00, 13:00 and so far at 16:00 Eastern.
    const cuts: [number, [number, number]][] = [
      [7, [16, 4]],
      [8, [30, 7]],
      [9, [57, 14]],
      [10, [83, 20]],
      [13, [158, 38]],
      [16, [236, 51]],
    ];
    for (const [hour, ios] of cuts) {
      const v = find(dec2(null, ios), at(hour), "ios", "1.6.0");
      expect(v.isNew).toBe(true);
      expect(v.previous?.version).toBe("1.5.9");
      expect(v.verdict).toBe("ok");
    }
  });

  it("never fires on iOS 1.5.9 in its first two days (Nov 28-29)", () => {
    // Nov 29 before 07:00, 08:00, 09:00, 10:00, 11:00, 12:00 Eastern, then the full day.
    const cuts: [number, [number, number]][] = [
      [7, [4, 0]],
      [8, [10, 2]],
      [9, [14, 2]],
      [10, [33, 6]],
      [11, [56, 12]],
      [12, [78, 17]],
      [23, [231, 42]],
    ];
    const before = [
      ...IOS_158.filter(([d]) => d <= "2026-11-28").map(([d, n, k]) => row(d, "ios", "1.5.8", n, k)),
      ...[
        ["2026-11-21", 430, 82],
        ["2026-11-22", 418, 75],
        ["2026-11-23", 496, 114],
      ].map(([d, n, k]) => row(d as string, "ios", "1.5.8", n as number, k as number)),
      row("2026-11-28", "ios", "1.5.9", 6, 0),
    ];
    for (const [hour, c] of cuts) {
      const now = new Date(`2026-11-29T${String(hour).padStart(2, "0")}:05:00-05:00`);
      const v = find([...before, row("2026-11-29", "ios", "1.5.9", c[0], c[1])], now, "ios", "1.5.9");
      expect(v.isNew).toBe(true);
      expect(v.previous?.version).toBe("1.5.8");
      expect(["ok", "few"]).toContain(v.verdict);
    }
  });

  it("never judges a version that is not new, however low it reads", () => {
    const rows = [...history(), row("2026-12-02", "android", "1.5.4", 16, 0)];
    const v = find(rows, at(16), "android", "1.5.4");
    expect(v.isNew).toBe(false);
    expect(v.verdict).toBe("not-new");
    expect(canaryUrgents(judgeCanary(rows, at(16)))).toEqual([]);
  });

  it("skips an earlier version too small to compare with (Android 1.5.9 had 5 users for a day)", () => {
    const rows = [...dec2([18, 0], [236, 51]), row("2026-11-29", "android", "1.5.9", 2, 1)];
    expect(find(rows, at(16), "android", "1.6.0").previous?.version).toBe("1.5.4");
  });
});

describe("release canary replay, Dec 7-8 2026 (iOS 1.6.1 was healthy, and was emailed at 1 of 16)", () => {
  // iOS 1.6.0 as stored in release_canary_daily, Dec 1-6. With Dec 7-8 it was 760 of 2,790 at the email.
  const IOS_160: [string, number, number][] = [
    ["2026-12-01", 11, 1],
    ["2026-12-02", 326, 83],
    ["2026-12-03", 485, 131],
    ["2026-12-04", 506, 131],
    ["2026-12-05", 441, 110],
    ["2026-12-06", 466, 130],
    ["2026-12-07", 530, 168],
  ];
  const judged = (loggers: number, relog: number, utcHour: number) =>
    find(
      [
        row("2026-11-30", "ios", "1.5.9", 495, 125),
        ...IOS_160.map(([d, n, k]) => row(d, "ios", "1.6.0", n, k)),
        row("2026-12-08", "ios", "1.6.1", loggers, relog),
      ],
      new Date(`2026-12-08T${String(utcHour).padStart(2, "0")}:00:15Z`),
      "ios",
      "1.6.1",
    );

  it("stays quiet on the numbers that were emailed, and on the read five hours later", () => {
    const emailed = judged(16, 1, 9);
    expect(emailed.isNew).toBe(true);
    expect(emailed.previous?.version).toBe("1.6.0");
    expect(emailed.p).toBeLessThan(0.05);
    expect(emailed.verdict).toBe("ok");
    expect(judged(63, 11, 14).verdict).toBe("ok");
  });

  it("stays quiet at every hour in between", () => {
    // Rebuilt from the app's meals table (both platforms, so a few more people than Mixpanel's iOS count).
    const cuts: [number, number, number][] = [
      [5, 16, 3],
      [6, 18, 3],
      [8, 21, 3],
      [9, 22, 3],
      [10, 23, 3],
      [11, 25, 4],
      [12, 38, 7],
      [13, 52, 11],
      [14, 78, 18],
    ];
    for (const [hour, n, k] of cuts) expect(judged(n, k, hour).verdict).toBe("ok");
  });

  it("would still have fired at the same size if nobody had logged again", () => {
    expect(judged(15, 0, 9)).toMatchObject({ verdict: "low", level: "critical" });
  });

  it("still fires when a few people get through a broken build, as a warning first", () => {
    expect(judged(24, 1, 12)).toMatchObject({ verdict: "low", level: "warning" });
    expect(judged(40, 1, 13)).toMatchObject({ verdict: "low", level: "critical" });
  });
});

describe("judgeCanary edges", () => {
  it("orders versions as numbers: 1.5.10 comes after 1.5.9", () => {
    const base = ["2026-11-25", "2026-11-26", "2026-11-27"].flatMap((d) => [row(d, "ios", "1.5.9", 100, 20), row(d, "ios", "1.5.2", 100, 20)]);
    const v = find([...base, row("2026-12-02", "ios", "1.5.10", 40, 8)], at(16), "ios", "1.5.10");
    expect(v.isNew).toBe(true);
    expect(v.previous?.version).toBe("1.5.9");
  });

  it("calls nothing new on a first run with no history", () => {
    const rows = [row("2026-12-01", "android", "1.6.0", 30, 0), row("2026-12-02", "android", "1.6.0", 30, 0), row("2026-12-02", "android", "1.5.4", 200, 40)];
    const v = find(rows, at(16), "android", "1.6.0");
    expect(v.isNew).toBe(false);
    expect(v.verdict).toBe("not-new");
  });

  it("has no verdict without an earlier version on the same platform", () => {
    const rows = [row("2026-11-24", "android", "1.6.0", 0, 0, { loggers: 0, session_users: 1, sessions: 1 }), row("2026-12-02", "android", "1.7.0", 40, 0)];
    expect(find(rows, at(16), "android", "1.7.0").verdict).toBe("no-baseline");
  });

  it("needs both halves: under half the earlier share AND unlikely by chance", () => {
    // 1 of 16 is 6%, under half of 18%, but happens by chance about 1 time in 6.
    expect(find(dec2([16, 1], [158, 38]), at(13), "android", "1.6.0").verdict).toBe("ok");
    // 60 of 600 is clearly not chance, but 10% is not under half of 18%.
    expect(find(dec2([600, 60], [158, 38]), at(13), "android", "1.6.0").verdict).toBe("ok");
  });

  it("carries sessions per person for reading alongside, with none for a version that sent no sessions", () => {
    const v = find(dec2([18, 0], [236, 51]), at(16), "android", "1.6.0");
    expect(v.sessionsPerUser).toBeCloseTo(267 / 64, 5);
    expect(v.previous?.sessionsPerUser).toBeNull();
  });
});

describe("canaryUrgents", () => {
  const alerts = canaryUrgents(judgeCanary(dec2([16, 0], [158, 38]), at(13)));

  it("raises one alert, for Android 1.6.0, and it is emailed", () => {
    expect(alerts).toHaveLength(1);
    const a = alerts[0];
    expect(a.id).toBe("errors:canary:android:1.6.0");
    expect(a.level).toBe("warning");
    expect(a.fingerprint).toBe("warning");
    expect(a.title).toBe("Android 1.6.0 may be broken: people log once and stop");
    expect(a.detail).toContain("0 of 16 people who logged a meal on Android 1.6.0");
    expect(a.detail).toContain("On 1.5.4 it was 51 of 286 (18%)");
    expect(a.detail).toContain("Sessions per person: 4.2 (1.5.4 sent no session counts)");
    expect(emailable(a)).toBe(true);
  });

  it("reaches the Overview through errorUrgents", () => {
    const health: ErrorHealth = { selfTest: { lastAt: at(13).toISOString(), ok: true }, store: { lastAt: at(12).toISOString(), reportsYesterday: 3 }, users: { day: null, count: null }, silence: null };
    expect(errorUrgents([], health, at(13), { extra: alerts }).map((a) => a.id)).toEqual(["errors:canary:android:1.6.0"]);
  });
});

describe("canary staleness", () => {
  const now = at(13);
  it("is fresh within 3 hours, stale after, and 'never read' only once a read has failed", () => {
    expect(canaryStaleOf({ lastAt: new Date(now.getTime() - 2 * 3_600_000).toISOString(), error: null }, now)).toBeNull();
    expect(canaryStaleOf({ lastAt: new Date(now.getTime() - 4 * 3_600_000).toISOString(), error: "Mixpanel JQL 403: no access" }, now)?.hours).toBeCloseTo(4, 5);
    expect(canaryStaleOf({ lastAt: null, error: null }, now)).toBeNull();
    expect(canaryStaleOf({ lastAt: null, error: "Mixpanel JQL 403: no access" }, now)).toEqual({ lastAt: null, hours: null, error: "Mixpanel JQL 403: no access" });
  });

  it("says so on the Overview, and is not emailed", () => {
    const a = canaryStaleUrgent(canaryStaleOf({ lastAt: null, error: "Mixpanel JQL 403: no access" }, now), now);
    expect(a?.id).toBe("errors:canary-stale");
    expect(a?.detail).toContain("never read");
    expect(a?.detail).toContain("Mixpanel JQL 403");
    expect(a && emailable(a)).toBe(false);
    expect(canaryStaleUrgent(null, now)).toBeNull();
  });
});

describe("aggregateCanary", () => {
  // 15:00 UTC on Dec 2 is 10:00 Eastern.
  const t0 = Date.parse("2026-12-02T15:00:00Z");
  const s = (sec: number) => t0 + sec * 1000;
  const user = (fields: Partial<CanaryUserRow>): CanaryUserRow => ({ platform: "android", version: "1.6.0", meals: [], others: [], sessions: [], ...fields });
  const days = ["2026-12-01", "2026-12-02"];

  it("counts a person who logged two meals within 45 s, and not one who took 50 s", () => {
    const out = aggregateCanary([user({ meals: [s(0), s(45)] }), user({ meals: [s(0), s(50)] }), user({ meals: [s(0)] })], days);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ day: "2026-12-02", platform: "android", version: "1.6.0", meal_loggers: 3, meal_relog: 1, loggers: 3, relog: 1 });
  });

  it("finds a quick pair anywhere in the day, whatever order the times arrive in", () => {
    const out = aggregateCanary([user({ meals: [s(4000), s(0), s(4020)] })], days);
    expect(out[0].meal_relog).toBe(1);
  });

  it("keeps the all-log-types measure apart from the meal one", () => {
    const out = aggregateCanary([user({ meals: [s(0)], others: [s(20)] }), user({ others: [s(0), s(300)] })], days);
    expect(out[0]).toMatchObject({ meal_loggers: 1, meal_relog: 0, loggers: 2, relog: 1 });
  });

  it("counts sessions and the people who had them", () => {
    const out = aggregateCanary([user({ sessions: [s(0), s(60), s(120)] }), user({ sessions: [s(0)], meals: [s(5)] })], days);
    expect(out[0]).toMatchObject({ session_users: 2, sessions: 4, meal_loggers: 1 });
  });

  it("buckets by Eastern day and drops days outside the ones asked for", () => {
    const lateEvening = Date.parse("2026-12-02T03:30:00Z"); // 22:30 Eastern on Dec 1
    const tooOld = Date.parse("2026-11-30T12:00:00Z");
    const out = aggregateCanary([user({ meals: [lateEvening, tooOld, s(0)] })], days);
    expect(out.map((r) => [r.day, r.meal_loggers])).toEqual([
      ["2026-12-01", 1],
      ["2026-12-02", 1],
    ]);
  });

  it("splits a person who used two versions in a day, and skips rows without a platform or version", () => {
    const out = aggregateCanary(
      [user({ version: "1.5.4", meals: [s(0)] }), user({ meals: [s(3600)] }), user({ platform: null, meals: [s(0)] }), user({ version: "undefined", meals: [s(0)] }), user({ platform: "iOS", version: "1.6.0", meals: [s(0)] })],
      days,
    );
    expect(out.map((r) => `${r.platform} ${r.version} ${r.meal_loggers}`)).toEqual(["android 1.6.0 1", "android 1.5.4 1", "ios 1.6.0 1"]);
  });
});

describe("binomialAtMost", () => {
  it("matches hand-worked values", () => {
    expect(binomialAtMost(0, 16, 0.18)).toBeCloseTo(Math.pow(0.82, 16), 10);
    expect(binomialAtMost(1, 3, 0.5)).toBeCloseTo(0.5, 10);
    expect(binomialAtMost(3, 3, 0.5)).toBe(1);
    expect(binomialAtMost(0, 0, 0.5)).toBe(1);
  });
  it("stays finite for large samples", () => {
    const p = binomialAtMost(100, 5000, 0.2);
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(1e-50);
    expect(binomialAtMost(1000, 5000, 0.2)).toBeGreaterThan(0.45);
  });
});

// ---------------------------------------------------------------------------
// Crash-free by platform (migration 0135).

describe("crash-free by platform", () => {
  // 10:00 Eastern on Dec 3; judged days are Dec 2 and Dec 3.
  const now = new Date("2026-12-03T15:00:00Z");
  const pu = (day: string, platform: string, users: number, version = "1.6.0"): PlatformUsers => ({ day, version, platform, users });
  const cd = (day: string, os: string, users: number, version = "1.6.0"): CrashDailyOs => ({ day, version, os, users });
  const all = (day: string, users: number, version = "1.6.0"): VersionUsers => ({ day, version, users });

  it("gives each platform its own rows", () => {
    const out = crashFreeByPlatform([pu("2026-12-02", "ios", 600), pu("2026-12-02", "android", 64)], [cd("2026-12-02", "android", 4)], now);
    expect(out.ios?.[0]).toMatchObject({ version: "1.6.0", users: 600, crashed: 0, crashFree: 1 });
    expect(out.android?.[0]).toMatchObject({ version: "1.6.0", users: 64, crashed: 4, enough: false });
    expect(out.android?.[0].crashFree).toBeCloseTo(1 - 4 / 64, 10);
  });

  it("leaves a platform out until it has user counts", () => {
    expect(crashFreeByPlatform([pu("2026-12-02", "ios", 600)], [cd("2026-12-02", "android", 4)], now)).not.toHaveProperty("android");
    expect(crashFreeByPlatform([], [], now)).toEqual({});
  });

  it("names the platform in the alert, and that alert replaces the all-platforms one", () => {
    const platforms = crashFreeByPlatform([pu("2026-12-02", "ios", 1200), pu("2026-12-02", "android", 300)], [cd("2026-12-02", "android", 12), cd("2026-12-02", "ios", 2)], now);
    const overall = crashFreeByVersion([all("2026-12-02", 1500)], [{ day: "2026-12-02", version: "1.6.0", users: 14 }], now);
    const alerts = crashFreeAlerts(overall, platforms);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].id).toBe("errors:crash-free:android:1.6.0");
    expect(alerts[0].title).toBe("Android 1.6.0 is crashing: 96.0% crash-free");
    expect(alerts[0].level).toBe("critical");
    expect(emailable(alerts[0])).toBe(true);
  });

  it("an Android problem no longer hides inside a healthy overall number", () => {
    // 12 of 300 on Android crashed (96%); with iOS added the version reads 99.2%.
    const platforms = crashFreeByPlatform([pu("2026-12-02", "ios", 1200), pu("2026-12-02", "android", 300)], [cd("2026-12-02", "android", 12)], now);
    const overall = crashFreeByVersion([all("2026-12-02", 1500)], [{ day: "2026-12-02", version: "1.6.0", users: 12 }], now);
    expect(crashFreeAlerts(overall).map((a) => a.id)).toEqual([]);
    expect(crashFreeAlerts(overall, platforms).map((a) => a.id)).toEqual(["errors:crash-free:android:1.6.0"]);
  });

  it("keeps the same floor, so Android at today's size is shown but never alerted on", () => {
    // About 64 people a day: 128 user-days over the two judged days, under the 200 floor.
    const platforms = crashFreeByPlatform([pu("2026-12-02", "android", 64), pu("2026-12-03", "android", 64)], [cd("2026-12-02", "android", 9)], now);
    expect(crashFreeAlerts([], platforms)).toEqual([]);
  });

  it("falls back to the all-platforms alert when there is no split yet", () => {
    const overall = crashFreeByVersion([all("2026-12-02", 1500)], [{ day: "2026-12-02", version: "1.6.0", users: 40 }], now);
    expect(crashFreeAlerts(overall, {}).map((a) => a.id)).toEqual(["errors:crash-free:1.6.0"]);
  });
});
