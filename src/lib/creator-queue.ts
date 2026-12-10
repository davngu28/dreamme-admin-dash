/**
 * Applicants view of the Creator Pipeline tab: grades, order and freshness.
 * Pure helpers, shared by the component and tests. The rows are written by
 * DreamMe\Claude tools\creative-pipeline\queue\publish.py every 12 hours.
 */
import type { CreatorVideo, PipelineCreator } from "./creative-pipeline";

export interface CreatorReview {
  /** One or two plain sentences: what we'd do and why. */
  recommend: "yes" | "maybe" | "check_first";
  why: string;
  confidence: "high" | "medium" | "low";
  confidence_why: string;
  camera: "strong" | "good" | "ok" | "not_seen";
  camera_why: string;
  /** Approved out of reviewed, or a rate plus submissions when that's all the platform shows. */
  approval: { approved?: number; reviewed?: number; pct: number | null; submissions?: number | null } | null;
  age: number | null;
  place: string | null;
  glp1: string | null;
  conflicts: string[];
  checks: string[];
  /** Why they are in the borderline group. */
  borderline: string | null;
  messaged: boolean;
  /** Plain sentence shown when fewer than two videos were found. */
  video_note: string | null;
  videos: CreatorVideo[];
}

export interface QueueSource {
  ok: boolean;
  read: number | null;
  total: number | null;
  last_ok_at: string | null;
  error: string | null;
}
export interface QueueRun {
  finished_at: string;
  sources: Record<string, QueueSource>;
  backlog: number;
}

export type QueueGroup = "A" | "B" | "borderline";
export const STALE_HOURS = 14; // one 12-hour run plus slack

const GRADES = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-"];
const CONFIDENCE = { high: 0, medium: 1, low: 2 };

export function queueGroup(c: Pick<PipelineCreator, "grade" | "review">): QueueGroup | null {
  if (!c.grade || !c.review) return null;
  if (c.review.borderline) return "borderline";
  return c.grade[0] === "A" ? "A" : c.grade[0] === "B" ? "B" : null;
}

/** People still pending on the platform, best grade first, surer grades first within a grade. */
export function queueOrder(creators: PipelineCreator[]): PipelineCreator[] {
  return creators
    .filter((c) => c.queue_status === "open" && queueGroup(c))
    .sort(
      (a, b) =>
        GRADES.indexOf(a.grade!) - GRADES.indexOf(b.grade!) ||
        CONFIDENCE[a.review!.confidence] - CONFIDENCE[b.review!.confidence] ||
        a.name.localeCompare(b.name),
    );
}

export function approvalText(a: CreatorReview["approval"]): string {
  if (!a || a.pct == null) return "No record yet";
  if (a.reviewed) return `${a.pct}% (${a.approved} of ${a.reviewed} videos)`;
  return a.submissions ? `${a.pct}% of ${a.submissions} submissions` : `${a.pct}%`;
}

/** Problems worth a banner: a source that failed, or a list that is simply old. */
export function queueWarnings(run: QueueRun | null, now: number, label: (s: string) => string, when: (iso: string) => string): string[] {
  if (!run) return [];
  const out: string[] = [];
  if (now - Date.parse(run.finished_at) > STALE_HOURS * 3_600_000) {
    out.push(`This list is old. It last updated ${when(run.finished_at)}; the PC was probably off or Claude was closed.`);
  }
  for (const [s, r] of Object.entries(run.sources)) {
    if (!r.ok) {
      out.push(`${label(s)} couldn't be read on the last update, so its people are ${r.last_ok_at ? `from ${when(r.last_ok_at)}` : "missing"}.${r.error ? ` ${r.error}` : ""}`);
    }
  }
  return out;
}
