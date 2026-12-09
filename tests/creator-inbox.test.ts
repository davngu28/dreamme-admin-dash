import { describe, expect, it } from "vitest";
import { inboxWarnings, isWaiting, waitingCount, type InboxCheck, type InboxThread } from "@/lib/creator-inbox";

const T = "2026-01-05T15:00:00+00:00";
const thread = (p: Partial<InboxThread>): InboxThread => ({
  source: "trybe", thread_id: "t1", name: "Test Creator", last_at: T, last_from: "creator", last_text: "Made-up message", url: null, done_at: null, ...p,
});

describe("isWaiting", () => {
  it("is waiting when the creator spoke last, not when we did", () => {
    expect(isWaiting(thread({}))).toBe(true);
    expect(isWaiting(thread({ last_from: "us" }))).toBe(false);
  });
  it("stays cleared for the message that was cleared, whatever the timestamp format", () => {
    expect(isWaiting(thread({ done_at: "2026-01-05T15:00:00.000Z" }))).toBe(false);
  });
  it("comes back when the creator writes again", () => {
    expect(isWaiting(thread({ last_at: "2026-01-05T15:00:01Z", done_at: T }))).toBe(true);
  });
  it("counts only waiting chats", () => {
    expect(waitingCount([thread({}), thread({ done_at: T }), thread({ last_from: "us" })])).toBe(1);
  });
});

describe("inboxWarnings", () => {
  const now = Date.parse("2026-01-05T16:00:00Z");
  const check = (source: InboxCheck["source"], p: Partial<InboxCheck> = {}): InboxCheck => ({ source, last_try_at: T, last_ok_at: T, error: null, ...p });
  const run = (checks: InboxCheck[], at = now) => inboxWarnings(checks, at, (s) => s, (iso) => iso);

  it("is quiet when all three were read recently", () => {
    expect(run([check("sideshift"), check("trybe"), check("kora")])).toEqual([]);
  });
  it("says so when a platform was never read, failed, or is old", () => {
    const w = run([check("trybe", { error: "Connector was off." }), check("kora", { last_ok_at: "2026-01-05T10:00:00Z" })]);
    expect(w).toHaveLength(3);
    expect(w[0]).toContain("sideshift hasn't been checked yet");
    expect(w[1]).toContain("trybe couldn't be read");
    expect(w[2]).toContain("kora was last checked");
  });
});
