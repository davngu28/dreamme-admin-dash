/**
 * "To review" view of the sidebar Creators tab: every video a creator sent us on Sideshift, Trybe or Kora,
 * in one queue, with Approve / Request changes / Reject.
 *
 * The DAD server can't reach the platforms' review inboxes (Kora and Trybe reviews are only in their AI
 * connectors, Sideshift's REST has no submissions route), so this works like the Inbox and Team views:
 *   1. team_load.py stores each upload in creator_submissions (migration 0150) with a re-hosted copy of the video.
 *   2. Dan's click stores his decision and note on the row. Nothing is sent from the page.
 *   3. A Claude session runs review-send (DreamMe\Claude tools\creative-pipeline\review_send.py), shows Dan
 *      the decisions and notes, and on his yes calls each platform's review tool, then stamps sent_at.
 * Pure helpers shared by the component, the API route and tests. Database calls are in creator-review-db.ts.
 */
import type { TeamMember, TeamSource } from "./creator-team";

export type Decision = "approve" | "revise" | "reject";
export type PlatformStatus = "pending" | "approved" | "revisions" | "rejected";

export interface Submission {
  source: TeamSource;
  submission_id: string;
  /** The platform's creator id, the same as creator_team.member_id. */
  member_id: string;
  team: "paid" | "ugc" | null;
  creator_name: string;
  campaign: string | null;
  title: string | null;
  /** What the creator wrote with the upload. */
  creator_note: string | null;
  status: PlatformStatus;
  version: number | null;
  revises_id: string | null;
  submitted_at: string | null;
  video_url: string | null;
  poster_url: string | null;
  /** True when the re-hosted copy was cut short (our storage takes files up to 50 MB). */
  trimmed: boolean;
  transcript: string | null;
  review_url: string | null;
  decision: Decision | null;
  /** Shown to the creator by every platform, word for word. */
  decision_note: string | null;
  decided_at: string | null;
  sent_at: string | null;
  send_error: string | null;
  loaded_at: string;
}

export const DECISION_LABEL: Record<Decision, string> = { approve: "Approve", revise: "Request changes", reject: "Reject" };
/** What the row says once a decision is stored. */
export const DECIDED_LABEL: Record<Decision, string> = { approve: "Approved", revise: "Changes requested", reject: "Rejected" };
export const SOURCE_DECISIONS: Record<TeamSource, Decision[]> = {
  sideshift: ["approve", "revise", "reject"],
  trybe: ["approve", "revise", "reject"],
  // Kora's review has approve and request changes only.
  kora: ["approve", "revise"],
};
export const NOTE_MAX = 2000;

/** Where a row stands for Dan. */
export type ReviewState = "to_review" | "to_send" | "send_failed" | "sent" | "closed";

export function reviewState(s: Submission): ReviewState {
  if (s.status !== "pending" && !s.decision) return "closed"; // decided on the platform itself
  if (!s.decision) return "to_review";
  if (s.sent_at) return "sent";
  if (s.send_error) return "send_failed";
  return "to_send";
}

/** Null when the decision can be stored, else why not (shown to Dan as is). */
export function checkDecision(s: Pick<Submission, "source" | "status" | "sent_at">, decision: Decision | null, note: string | null): string | null {
  if (s.sent_at) return "Already sent to the platform, so it can't be changed here.";
  if (s.status !== "pending") return "This video was already reviewed on the platform.";
  if (decision == null) return null; // undo
  if (!SOURCE_DECISIONS[s.source].includes(decision)) return "Kora has no reject. Request changes instead.";
  if (decision === "revise" && !note?.trim()) return "Write what to change: the creator sees this note.";
  if ((note ?? "").length > NOTE_MAX) return `Keep the note under ${NOTE_MAX} characters.`;
  return null;
}

export interface ReviewQueue {
  to_review: Submission[];
  to_send: Submission[];
  send_failed: Submission[];
  /** Sent from here, or closed on the platform, in the last `recentDays`. Newest first. */
  done: Submission[];
}

const at = (s: string | null, fallback: number) => (s ? Date.parse(s) : fallback);

export function reviewQueue(subs: Submission[], now: number, recentDays = 14): ReviewQueue {
  const out: ReviewQueue = { to_review: [], to_send: [], send_failed: [], done: [] };
  const since = now - recentDays * 86_400_000;
  for (const s of subs) {
    const st = reviewState(s);
    if (st === "to_review") out.to_review.push(s);
    else if (st === "to_send") out.to_send.push(s);
    else if (st === "send_failed") out.send_failed.push(s);
    else if (at(s.sent_at ?? s.decided_at ?? s.submitted_at, 0) >= since) out.done.push(s);
  }
  // Longest wait first in the queue; newest first in the history.
  out.to_review.sort((a, b) => at(a.submitted_at, Infinity) - at(b.submitted_at, Infinity) || a.creator_name.localeCompare(b.creator_name));
  out.to_send.sort((a, b) => at(a.decided_at, 0) - at(b.decided_at, 0));
  out.send_failed.sort((a, b) => at(a.decided_at, 0) - at(b.decided_at, 0));
  out.done.sort((a, b) => at(b.sent_at ?? b.decided_at ?? b.submitted_at, 0) - at(a.sent_at ?? a.decided_at ?? a.submitted_at, 0));
  return out;
}

/**
 * Team counts come from the 8am/8pm refresh, so a video Dan just decided here would still read "to review"
 * there. Move each decided upload out of `pending` into the count it will land in, so the two views agree.
 * Only uploads the platform still calls pending are moved; once the platform changes, the refresh has it.
 */
export function withDecisions(members: TeamMember[], subs: Submission[]): TeamMember[] {
  const moved = new Map<string, { n: number; approved: number; revisions: number; rejected: number }>();
  for (const s of subs) {
    if (s.status !== "pending" || !s.decision) continue;
    const k = `${s.source}:${s.member_id}`;
    const m = moved.get(k) ?? { n: 0, approved: 0, revisions: 0, rejected: 0 };
    m.n += 1;
    if (s.decision === "approve") m.approved += 1;
    else if (s.decision === "revise") m.revisions += 1;
    else m.rejected += 1;
    moved.set(k, m);
  }
  if (!moved.size) return members;
  return members.map((mem) => {
    const d = moved.get(`${mem.source}:${mem.member_id}`);
    if (!d || mem.pending == null || mem.team !== "paid") return mem;
    const take = Math.min(d.n, mem.pending);
    if (!take) return mem;
    const share = (k: number) => Math.round((k * take) / d.n);
    return {
      ...mem,
      pending: mem.pending - take,
      approved: (mem.approved ?? 0) + share(d.approved),
      revisions: (mem.revisions ?? 0) + share(d.revisions),
      rejected: (mem.rejected ?? 0) + share(d.rejected),
      oldest_pending_at: mem.pending - take > 0 ? mem.oldest_pending_at : null,
    };
  });
}

/** "Version 2" when the platform numbers them and this isn't the first. */
/** What the player box says when we have no copy of the video. Copies are made only for videos
 *  waiting on Dan, at the 8 AM / 8 PM refresh; decided ones are watched on the platform. */
export function noCopyText(s: Pick<Submission, "source" | "status">, platform: string): string {
  if (s.status === "pending") return `This video shows up here after the next refresh (8 AM or 8 PM). Until then, watch it on ${platform}.`;
  return `Watch this one on ${platform}. Copies are kept only for videos waiting on you.`;
}

export function versionLabel(s: Submission): string | null {
  if (s.version && s.version > 1) return `Version ${s.version}`;
  if (s.revises_id) return "New version";
  return null;
}
