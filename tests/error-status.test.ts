import { describe, expect, it } from "vitest";
import { summarize, versionKey } from "@/lib/errors/event";
import { newestVersion, parseStatusAction, statusNote, statusPatch } from "@/lib/errors/view";

const now = new Date("2026-12-03T15:00:00Z");

describe("versionKey", () => {
  it("pads to four numbers so Postgres compares arrays the way versions compare", () => {
    expect(versionKey("1.6.0")).toEqual([1, 6, 0, 0]);
    expect(versionKey("1.6")).toEqual([1, 6, 0, 0]);
    expect(versionKey("1.10.2")).toEqual([1, 10, 2, 0]);
    expect(versionKey("2")).toEqual([2, 0, 0, 0]);
  });

  it("is null for anything that is not plain numbers", () => {
    expect(versionKey(null)).toBeNull();
    expect(versionKey("")).toBeNull();
    expect(versionKey("1.6.0-beta")).toBeNull();
    expect(versionKey("3f2a9c1")).toBeNull();
    expect(versionKey("1.2.3.4.5")).toBeNull();
  });

  it("rides on every summarized event", () => {
    expect(summarize({ platform: "javascript", release: "com.dreamme.app@1.6.1+1.0.96", message: "x" }, now).version_key).toEqual([1, 6, 1, 0]);
    expect(summarize({ platform: "javascript", release: "dad-self-test", message: "x" }, now).version_key).toBeNull();
  });
});

describe("newestVersion", () => {
  it("picks the highest by number and skips junk", () => {
    expect(newestVersion(["1.5.9", "1.10.0", null, "1.6.0", "dev", undefined])).toBe("1.10.0");
    expect(newestVersion([null, "nope"])).toBeNull();
  });
});

describe("parseStatusAction", () => {
  it("reads each kind of change", () => {
    expect(parseStatusAction({ status: "unresolved" })).toEqual({ status: "unresolved" });
    expect(parseStatusAction({ status: "resolved" })).toEqual({ status: "resolved" });
    expect(parseStatusAction({ status: "resolved", nextVersion: true })).toEqual({ status: "resolved", nextVersion: true });
    expect(parseStatusAction({ status: "ignored" })).toEqual({ status: "ignored" });
    expect(parseStatusAction({ status: "ignored", days: 7 })).toEqual({ status: "ignored", days: 7 });
    expect(parseStatusAction({ status: "ignored", moreUsers: 10 })).toEqual({ status: "ignored", moreUsers: 10 });
  });

  it("refuses anything else", () => {
    expect(parseStatusAction({ status: "deleted" })).toBeNull();
    expect(parseStatusAction(null)).toBeNull();
    expect(parseStatusAction({ status: "ignored", days: 0 })).toBeNull();
    expect(parseStatusAction({ status: "ignored", days: 1.5 })).toBeNull();
    expect(parseStatusAction({ status: "ignored", days: "7" })).toBeNull();
    expect(parseStatusAction({ status: "ignored", moreUsers: -1 })).toBeNull();
    expect(parseStatusAction({ status: "ignored", days: 9999 })).toBeNull();
  });
});

describe("statusPatch", () => {
  const ctx = { now, by: "Dan", userCount: 18, newestVersion: "1.6.0", newestKey: [1, 6, 0, 0] };

  it("a plain resolve reopens on anything: no version is stored", () => {
    expect(statusPatch({ status: "resolved" }, ctx)).toMatchObject({ status: "resolved", resolved_in_version: null, resolved_version_key: null, snooze_until: null, snooze_until_users: null, status_changed_by: "Dan" });
  });

  it("resolve in next version stores the newest version and its key", () => {
    expect(statusPatch({ status: "resolved", nextVersion: true }, ctx)).toMatchObject({ status: "resolved", resolved_in_version: "1.6.0", resolved_version_key: [1, 6, 0, 0] });
  });

  it("falls back to a plain resolve when no version is known", () => {
    expect(statusPatch({ status: "resolved", nextVersion: true }, { ...ctx, newestVersion: null, newestKey: null })).toMatchObject({ resolved_in_version: null, resolved_version_key: null });
  });

  it("snoozes for days, or until more users", () => {
    expect(statusPatch({ status: "ignored", days: 7 }, ctx)).toMatchObject({ status: "ignored", snooze_until: "2026-12-10T15:00:00.000Z", snooze_until_users: null });
    expect(statusPatch({ status: "ignored", moreUsers: 10 }, ctx)).toMatchObject({ status: "ignored", snooze_until: null, snooze_until_users: 28 });
    expect(statusPatch({ status: "ignored" }, ctx)).toMatchObject({ status: "ignored", snooze_until: null, snooze_until_users: null });
  });

  it("reopening clears everything a resolve or snooze left behind", () => {
    expect(statusPatch({ status: "unresolved" }, ctx)).toEqual({
      status: "unresolved",
      status_changed_at: now.toISOString(),
      status_changed_by: "Dan",
      resolved_in_version: null,
      resolved_version_key: null,
      snooze_until: null,
      snooze_until_users: null,
    });
  });
});

describe("statusNote", () => {
  const base = { user_count: 18, resolved_in_version: null, snooze_until: null, snooze_until_users: null };

  it("says how an issue was put aside", () => {
    expect(statusNote({ ...base, status: "resolved", resolved_in_version: "1.6.0" }, now)).toBe("Resolved for versions after 1.6.0");
    expect(statusNote({ ...base, status: "ignored", snooze_until: "2026-12-10T15:00:00Z" }, now)).toBe("Snoozed until Dec 10");
    expect(statusNote({ ...base, status: "ignored", snooze_until_users: 28 }, now)).toBe("Ignored until 10 more users hit it");
    expect(statusNote({ ...base, status: "ignored", snooze_until_users: 19 }, now)).toBe("Ignored until 1 more user hits it");
  });

  it("says when a snooze has run out but no report has come yet", () => {
    expect(statusNote({ ...base, status: "ignored", snooze_until: "2026-12-01T00:00:00Z" }, now)).toBe("Snooze over, reopens on the next report");
  });

  it("is null for a plain status", () => {
    expect(statusNote({ ...base, status: "resolved" }, now)).toBeNull();
    expect(statusNote({ ...base, status: "ignored" }, now)).toBeNull();
    expect(statusNote({ ...base, status: "unresolved", resolved_in_version: "1.6.0" }, now)).toBeNull();
  });
});
