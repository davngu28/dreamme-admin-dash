import { describe, expect, it } from "vitest";
import { groupTeam, statusLine, teamGroup, teamRows, teamWarnings, videoCount, type TeamMember } from "@/lib/creator-team";

const NOW = Date.parse("2026-01-10T12:00:00Z");
const m = (p: Partial<TeamMember>): TeamMember => ({
  source: "sideshift", member_id: "c1", team: "paid", name: "Test Creator", campaign: null, pipeline_id: null,
  call_at: "2026-01-05T15:00:00Z", signed_at: "2026-01-05T16:00:00Z", on_team: true, pipeline_stage: null,
  pending: 0, approved: 0, revisions: 0, rejected: 0, oldest_pending_at: null, last_upload_at: null,
  videos_30d: null, posts_30d: null, last_post_at: null, review_url: null, note: null, waiting_on: null,
  loaded_at: "2026-01-10T11:00:00Z", ...p,
});

describe("teamGroup", () => {
  it("puts a video waiting for review on you", () => {
    expect(teamGroup(m({ pending: 1, approved: 2 }), NOW)).toBe("you");
  });
  it("puts signed with nothing sent, and changes asked, on them", () => {
    expect(teamGroup(m({}), NOW)).toBe("them");
    expect(teamGroup(m({ revisions: 1 }), NOW)).toBe("them");
  });
  it("is up to date when everything sent was approved", () => {
    expect(teamGroup(m({ approved: 2 }), NOW)).toBe("up");
  });
  it("keeps the roster people with no call and nothing sent apart", () => {
    expect(teamGroup(m({ call_at: null }), NOW)).toBe("no_call");
  });
  it("lists talked-but-not-signed on their own", () => {
    expect(teamGroup(m({ signed_at: null, pending: 0, pipeline_stage: "maybe" }), NOW)).toBe("talked");
  });
  it("never hides a video to review behind a note", () => {
    expect(teamGroup(m({ pending: 1, waiting_on: "them" }), NOW)).toBe("you");
  });
  it("lets a hand-set waiting_on win, even before signing", () => {
    expect(teamGroup(m({ approved: 3, waiting_on: "you" }), NOW)).toBe("you");
    expect(teamGroup(m({ signed_at: null, pipeline_stage: "yes", waiting_on: "you" }), NOW)).toBe("you");
    expect(statusLine(m({ signed_at: null, pipeline_stage: "yes", waiting_on: "you" }), NOW)).toBe("Said yes, not signed yet");
  });
  it("calls a UGC creator quiet after four days without a post", () => {
    const ugc = (last: string) => m({ team: "ugc", pending: null, approved: null, revisions: null, rejected: null, videos_30d: 3, posts_30d: 9, last_post_at: last });
    expect(teamGroup(ugc("2026-01-09T12:00:00Z"), NOW)).toBe("up");
    expect(teamGroup(ugc("2026-01-05T12:00:00Z"), NOW)).toBe("them");
  });
});

describe("counts", () => {
  it("never turns not counted into zero", () => {
    expect(videoCount(m({ pending: null, approved: null, revisions: null, rejected: null }))).toBeNull();
    expect(videoCount(m({ team: "ugc", videos_30d: null }))).toBeNull();
    expect(videoCount(m({ pending: 1, approved: 1, revisions: null, rejected: null }))).toBe(2);
  });
});

describe("statusLine", () => {
  it("says how long a video has waited", () => {
    expect(statusLine(m({ pending: 1, oldest_pending_at: "2026-01-08T12:00:00Z" }), NOW)).toBe("1 video to review (waiting 2 days)");
  });
  it("says how long since signing when nothing came in", () => {
    expect(statusLine(m({}), NOW)).toBe("Signed 4 days ago, no video yet");
  });
});

describe("lists", () => {
  it("drops people who left, keeps the ones who never signed", () => {
    const rows = [m({ member_id: "a" }), m({ member_id: "b", on_team: false }), m({ member_id: "c", on_team: false, signed_at: null }), m({ member_id: "d", team: "ugc" })];
    expect(teamRows(rows, "paid").map((r) => r.member_id)).toEqual(["a", "c"]);
  });
  it("puts the longest wait first", () => {
    const g = groupTeam([m({ name: "B", pending: 1, oldest_pending_at: "2026-01-09T00:00:00Z" }), m({ name: "A", pending: 1, oldest_pending_at: "2026-01-07T00:00:00Z" })], NOW);
    expect(g.you.map((r) => r.name)).toEqual(["A", "B"]);
  });
  it("warns when a platform failed or was never read", () => {
    const w = teamWarnings([{ source: "sideshift", last_try_at: "2026-01-10T11:00:00Z", last_ok_at: "2026-01-10T11:00:00Z", error: null }], NOW, (s) => s);
    expect(w).toHaveLength(2);
  });
});
