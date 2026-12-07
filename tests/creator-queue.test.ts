import { describe, expect, it } from "vitest";
import { approvalText, queueGroup, queueOrder, queueWarnings, type CreatorReview, type QueueRun, type QueueSource } from "@/lib/creator-queue";
import type { PipelineCreator } from "@/lib/creative-pipeline";

const review = (over: Partial<CreatorReview> = {}): CreatorReview => ({
  recommend: "yes", why: "", confidence: "medium", confidence_why: "", camera: "good", camera_why: "", approval: null, age: null, place: null,
  glp1: null, conflicts: [], checks: [], borderline: null, messaged: false, video_note: null, videos: [], ...over,
});
const person = (name: string, grade: string | null, over: Partial<CreatorReview> = {}, row: Partial<PipelineCreator> = {}) =>
  ({ id: name, name, grade, queue_status: "open", stage: "applied", review: grade ? review(over) : null, ...row }) as PipelineCreator;

describe("creator queue", () => {
  it("sorts best grade first, with plus and minus, then the surer grade", () => {
    const out = queueOrder([
      person("bminus", "B-"), person("a", "A"), person("bplus", "B+"), person("aminus", "A-"), person("b-low", "B", { confidence: "low" }),
      person("b-high", "B", { confidence: "high" }), person("cplus", "C+", { borderline: "why" }),
    ]);
    expect(out.map((c) => c.name)).toEqual(["a", "aminus", "bplus", "b-high", "b-low", "bminus", "cplus"]);
  });

  it("leaves out call-only rows, people who left, and plain Cs", () => {
    expect(queueOrder([person("call", null), person("gone", "A", {}, { queue_status: "gone" }), person("c", "C")])).toEqual([]);
  });

  it("puts anyone with a borderline reason in that group whatever the grade", () => {
    expect(queueGroup(person("canada", "B+", { borderline: "Lives in Canada." }))).toBe("borderline");
    expect(queueGroup(person("b", "B"))).toBe("B");
  });

  it("shows the number behind an approval rate", () => {
    expect(approvalText({ approved: 16, reviewed: 19, pct: 84 })).toBe("84% (16 of 19 videos)");
    expect(approvalText({ pct: 100, submissions: 28 })).toBe("100% of 28 submissions");
    expect(approvalText(null)).toBe("No record yet");
  });

  it("warns about an old list and about a source that failed", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const ok: QueueSource = { ok: true, read: 1, total: 1, last_ok_at: null, error: null };
    const run = (finished_at: string, trybe: QueueSource = ok): QueueRun => ({ finished_at, sources: { sideshift: ok, trybe }, backlog: 0 });
    const warn = (r: QueueRun | null) => queueWarnings(r, now, (s) => s, (iso) => iso);
    expect(warn(null)).toEqual([]);
    expect(warn(run("2026-12-08T01:00:00Z"))).toEqual([]);
    expect(warn(run("2026-12-07T12:00:00Z"))[0]).toContain("This list is old");
    expect(warn(run("2026-12-08T01:00:00Z", { ...ok, ok: false, error: "Sign in." }))[0]).toContain("trybe couldn't be read");
  });
});
