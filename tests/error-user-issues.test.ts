import { beforeEach, describe, expect, it, vi } from "vitest";

const { sbGet } = vi.hoisted(() => ({ sbGet: vi.fn() }));
vi.mock("@/lib/revenue-plan/db", () => ({
  sbGet: (...a: unknown[]) => sbGet(...a),
  sbAll: vi.fn(),
  MissingTableError: class MissingTableError extends Error {},
}));

import { summarize, userKeyFor } from "@/lib/errors/event";
import { listUserIssues } from "@/lib/errors/store";
import { userIssueList } from "@/lib/errors/view";

const USER = "0b6f1c2e-1111-4222-8333-444455556666";
const issue = (id: number, over: Record<string, unknown> = {}) => ({ id, title: `Error ${id}`, culprit: null, platform: "javascript", status: "unresolved" as const, handled: true, mechanism: "generic", ...over });

beforeEach(() => sbGet.mockReset());

describe("userKeyFor", () => {
  it("is the same key ingest counts a signed-in user under", () => {
    const s = summarize({ platform: "javascript", message: "x", user: { id: USER } }, new Date("2026-12-03T15:00:00Z"));
    expect(s.user_key).toBe(userKeyFor(USER));
    expect(userKeyFor(USER)).toMatch(/^[0-9a-f]{32}$/);
    expect(userKeyFor(USER)).not.toContain(USER.slice(0, 8));
  });
});

describe("userIssueList", () => {
  it("orders by when the user last hit each issue and leaves ignored issues out", () => {
    const out = userIssueList(
      [
        { issue_id: 1, first_seen: "2026-11-20T10:00:00Z", last_seen: "2026-12-01T10:00:00Z", events: 4 },
        { issue_id: 2, first_seen: "2026-12-02T10:00:00Z", last_seen: "2026-12-02T10:00:00Z", events: 1 },
        { issue_id: 3, first_seen: "2026-12-03T10:00:00Z", last_seen: "2026-12-03T10:00:00Z", events: 9 },
        { issue_id: 99, first_seen: "2026-12-03T11:00:00Z" },
      ],
      [issue(1, { handled: false, mechanism: "onerror", status: "resolved" }), issue(2), issue(3, { status: "ignored" })],
    );
    expect(out.map((i) => i.id)).toEqual([2, 1]);
    expect(out[1]).toMatchObject({ crash: true, status: "resolved", times: 4, lastHit: "2026-12-01T10:00:00Z" });
  });

  it("falls back to the first time when last_seen is not there yet", () => {
    const out = userIssueList([{ issue_id: 1, first_seen: "2026-11-20T10:00:00Z" }], [issue(1)]);
    expect(out[0]).toMatchObject({ lastHit: "2026-11-20T10:00:00Z", times: null });
  });
});

describe("listUserIssues", () => {
  it("refuses anything that is not an app user id", async () => {
    expect(await listUserIssues("not-a-uuid")).toBeNull();
    expect(await listUserIssues(`${USER}&select=*`)).toBeNull();
    expect(sbGet).not.toHaveBeenCalled();
  });

  it("looks the user up by hash, never by id", async () => {
    sbGet.mockResolvedValueOnce([{ issue_id: 7, first_seen: "2026-12-01T10:00:00Z", last_seen: "2026-12-02T10:00:00Z", events: 2 }]).mockResolvedValueOnce([issue(7)]);
    const out = await listUserIssues(USER);
    expect(out).toHaveLength(1);
    const first = String(sbGet.mock.calls[0][1]);
    expect(first).toContain(`user_key=in.(${userKeyFor(USER)})`);
    expect(first).not.toContain(USER);
    expect(String(sbGet.mock.calls[1][1])).toContain("id=in.(7)");
  });

  it("returns an empty list, and asks for no issues, when the user has none", async () => {
    sbGet.mockResolvedValueOnce([]);
    expect(await listUserIssues(USER)).toEqual([]);
    expect(sbGet).toHaveBeenCalledTimes(1);
  });

  it("still works before migration 0130 (no last_seen column)", async () => {
    sbGet
      .mockRejectedValueOnce(new Error('Supabase 400 (err_issue_users): {"code":"42703","message":"column err_issue_users.last_seen does not exist"}'))
      .mockResolvedValueOnce([{ issue_id: 7, first_seen: "2026-12-01T10:00:00Z" }])
      .mockResolvedValueOnce([issue(7)]);
    const out = await listUserIssues(USER);
    expect(out?.[0]).toMatchObject({ id: 7, times: null, lastHit: "2026-12-01T10:00:00Z" });
    expect(String(sbGet.mock.calls[1][1])).not.toContain("last_seen");
  });
});
