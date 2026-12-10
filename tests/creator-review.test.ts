import { describe, expect, it } from "vitest";
import { checkDecision, noCopyText, reviewQueue, reviewState, versionLabel, withDecisions, type Submission } from "@/lib/creator-review";
import { resolveTabLink } from "@/lib/creator-tabs";
import { teamGroup, type TeamMember } from "@/lib/creator-team";

const NOW = Date.parse("2026-01-10T12:00:00Z");
const sub = (p: Partial<Submission>): Submission => ({
  source: "trybe", submission_id: "s1", member_id: "c1", team: "paid", creator_name: "Test Creator", campaign: null,
  title: null, creator_note: null, status: "pending", version: null, revises_id: null, submitted_at: "2026-01-08T12:00:00Z",
  video_url: "https://example.com/v.mp4", poster_url: null, trimmed: false, transcript: null, review_url: null,
  decision: null, decision_note: null, decided_at: null, sent_at: null, send_error: null, loaded_at: "2026-01-10T08:00:00Z", ...p,
});
const member = (p: Partial<TeamMember>): TeamMember => ({
  source: "trybe", member_id: "c1", team: "paid", name: "Test Creator", campaign: null, pipeline_id: null,
  call_at: "2026-01-05T15:00:00Z", signed_at: "2026-01-05T16:00:00Z", on_team: true, pipeline_stage: null,
  pending: 2, approved: 1, revisions: 0, rejected: 0, oldest_pending_at: "2026-01-08T12:00:00Z", last_upload_at: null,
  videos_30d: null, posts_30d: null, last_post_at: null, review_url: null, note: null, waiting_on: null,
  loaded_at: "2026-01-10T08:00:00Z", ...p,
});

describe("reviewState", () => {
  it("walks a video from the queue to sent", () => {
    expect(reviewState(sub({}))).toBe("to_review");
    expect(reviewState(sub({ decision: "approve", decided_at: "2026-01-10T09:00:00Z" }))).toBe("to_send");
    expect(reviewState(sub({ decision: "approve", send_error: "brand_required" }))).toBe("send_failed");
    expect(reviewState(sub({ decision: "approve", sent_at: "2026-01-10T10:00:00Z", status: "approved" }))).toBe("sent");
  });
  it("closes a video reviewed on the platform itself", () => {
    expect(reviewState(sub({ status: "approved" }))).toBe("closed");
  });
});

describe("checkDecision", () => {
  it("needs a note to request changes, since the creator reads it", () => {
    expect(checkDecision(sub({}), "revise", "  ")).toMatch(/Write what to change/);
    expect(checkDecision(sub({}), "revise", "Say the app name in the first line")).toBeNull();
    expect(checkDecision(sub({}), "approve", null)).toBeNull();
  });
  it("refuses reject on Kora instead of mapping it to something else", () => {
    expect(checkDecision(sub({ source: "kora" }), "reject", null)).toMatch(/Kora has no reject/);
    expect(checkDecision(sub({ source: "kora" }), "revise", "Shorter please")).toBeNull();
  });
  it("can't change or undo once sent, or once the platform moved on", () => {
    expect(checkDecision(sub({ sent_at: "2026-01-10T10:00:00Z" }), null, null)).toMatch(/Already sent/);
    expect(checkDecision(sub({ status: "approved" }), "approve", null)).toMatch(/already reviewed/);
    expect(checkDecision(sub({ decision: "approve" }), null, null)).toBeNull();
  });
});

describe("reviewQueue", () => {
  it("puts the longest wait first and keeps two weeks of history", () => {
    const q = reviewQueue([
      sub({ submission_id: "new", submitted_at: "2026-01-09T12:00:00Z" }),
      sub({ submission_id: "old", submitted_at: "2026-01-02T12:00:00Z" }),
      sub({ submission_id: "decided", decision: "revise", decision_note: "x", decided_at: "2026-01-10T09:00:00Z" }),
      sub({ submission_id: "recent", status: "approved", submitted_at: "2026-01-05T12:00:00Z" }),
      sub({ submission_id: "ancient", status: "approved", submitted_at: "2025-11-01T12:00:00Z" }),
    ], NOW);
    expect(q.to_review.map((s) => s.submission_id)).toEqual(["old", "new"]);
    expect(q.to_send.map((s) => s.submission_id)).toEqual(["decided"]);
    expect(q.done.map((s) => s.submission_id)).toEqual(["recent"]);
  });
});

describe("withDecisions", () => {
  it("moves a decided video out of the Team's to-review count before the next refresh", () => {
    const [m] = withDecisions([member({ pending: 1, approved: 1 })], [sub({ decision: "approve", decided_at: "2026-01-10T09:00:00Z" })]);
    expect(m.pending).toBe(0);
    expect(m.approved).toBe(2);
    expect(teamGroup(m, NOW)).toBe("up");
  });
  it("sends a creator with changes asked to 'waiting on them'", () => {
    const [m] = withDecisions([member({ pending: 1, approved: 0 })], [sub({ decision: "revise", decision_note: "x" })]);
    expect(teamGroup(m, NOW)).toBe("them");
  });
  it("leaves other creators, undecided videos and missing counts alone", () => {
    const members = [member({ member_id: "other" }), member({ pending: null })];
    const out = withDecisions(members, [sub({ decision: "approve" }), sub({ submission_id: "s2" })]);
    expect(out[0]).toEqual(members[0]);
    expect(out[1].pending).toBeNull();
  });
  it("never counts below zero when the two reads disagree", () => {
    const [m] = withDecisions([member({ pending: 1 })], [sub({ decision: "approve" }), sub({ submission_id: "s2", decision: "approve" })]);
    expect(m.pending).toBe(0);
  });
});

describe("versionLabel", () => {
  it("names re-sends only", () => {
    expect(versionLabel(sub({}))).toBeNull();
    expect(versionLabel(sub({ version: 2 }))).toBe("Version 2");
    expect(versionLabel(sub({ revises_id: "s0" }))).toBe("New version");
  });
});

describe("resolveTabLink", () => {
  it("sends old Creators links to the database inside the Pipeline", () => {
    expect(resolveTabLink("creator-leads", null)).toEqual({ tab: "creator-pipeline", view: "database" });
  });
  it("sends the Pipeline's old Team view to the sidebar Creators tab", () => {
    expect(resolveTabLink("creator-pipeline", "team")).toEqual({ tab: "creators", view: "team" });
  });
  it("keeps known views and drops unknown ones", () => {
    expect(resolveTabLink("creators", "review")).toEqual({ tab: "creators", view: "review" });
    expect(resolveTabLink("creators", "bogus")).toEqual({ tab: "creators", view: null });
    expect(resolveTabLink("creator-pipeline", "inbox")).toEqual({ tab: "creator-pipeline", view: "inbox" });
    expect(resolveTabLink("overview", "team")).toEqual({ tab: "overview", view: null });
    expect(resolveTabLink(null, "team")).toEqual({ tab: null, view: null });
  });
});

describe("noCopyText", () => {
  it("tells Dan when a waiting video will show up", () => {
    const t = noCopyText({ source: "kora", status: "pending" }, "Kora");
    expect(t).toContain("next refresh");
    expect(t).toContain("watch it on Kora");
    expect(t).not.toMatch(/No copy saved yet/);
  });
  it("sends decided videos to the platform", () => {
    expect(noCopyText({ source: "sideshift", status: "approved" }, "Sideshift")).toMatch(/^Watch this one on Sideshift\./);
  });
});
