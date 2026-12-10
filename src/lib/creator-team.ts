/**
 * Team view of the Creator Pipeline tab: the creators who signed with us, one
 * list for paid ads and one for UGC, sorted by who is holding things up. Pure
 * helpers, shared by the component, the API route and tests. Database calls are
 * in creator-team-db.ts.
 */
export const TEAM_SOURCES = ["sideshift", "trybe", "kora"] as const;
export type TeamSource = (typeof TEAM_SOURCES)[number];
export type Team = "paid" | "ugc";

export interface TeamMember {
  source: TeamSource;
  member_id: string;
  team: Team;
  name: string;
  campaign: string | null;
  pipeline_id: string | null;
  call_at: string | null;
  signed_at: string | null;
  on_team: boolean;
  pipeline_stage: string | null;
  pending: number | null;
  approved: number | null;
  revisions: number | null;
  rejected: number | null;
  oldest_pending_at: string | null;
  last_upload_at: string | null;
  videos_30d: number | null;
  posts_30d: number | null;
  last_post_at: string | null;
  review_url: string | null;
  note: string | null;
  waiting_on: "you" | "them" | null;
  loaded_at: string;
}

export interface TeamCheck {
  source: TeamSource;
  last_try_at: string;
  last_ok_at: string | null;
  error: string | null;
}

export type TeamGroup = "you" | "them" | "up" | "no_call" | "talked";
export const TEAM_GROUPS: TeamGroup[] = ["you", "them", "up", "no_call", "talked"];
export const TEAM_GROUP_LABEL: Record<TeamGroup, string> = {
  you: "Waiting on you",
  them: "Waiting on them",
  up: "Up to date",
  no_call: "On the roster, no call on record",
  talked: "Talked, not signed",
};

/** A UGC creator who hasn't posted in this many days is waiting on them. */
export const UGC_QUIET_DAYS = 4;
const DAY = 86_400_000;

/** Every upload they sent for review, or null when uploads weren't counted. */
export function videosSent(m: TeamMember): number | null {
  const parts = [m.pending, m.approved, m.revisions, m.rejected];
  return parts.every((n) => n == null) ? null : parts.reduce<number>((s, n) => s + (n ?? 0), 0);
}

/** Paid ads: uploads sent. UGC: videos posted this month. Null when not counted. */
export function videoCount(m: TeamMember): number | null {
  return m.team === "paid" ? videosSent(m) : m.videos_30d;
}

export function teamGroup(m: TeamMember, now: number): TeamGroup {
  // A video to review always sits with you, whatever a note says.
  if ((m.pending ?? 0) > 0) return "you";
  // Otherwise a hand-set waiting_on wins, so "said yes, brief not sent" can sit with you before any contract.
  if (m.waiting_on) return m.waiting_on;
  if (!m.signed_at) return "talked";
  const sent = videoCount(m) ?? 0;
  if (!m.call_at && sent === 0 && !m.last_post_at) return "no_call";
  if (m.team === "paid") {
    // Asked for changes and nothing new came back yet, or nothing sent at all.
    if ((m.revisions ?? 0) > 0 || sent === 0) return "them";
    return "up";
  }
  const last = m.last_post_at ? Date.parse(m.last_post_at) : NaN;
  return Number.isFinite(last) && now - last < UGC_QUIET_DAYS * DAY ? "up" : "them";
}

/** Who is on this team's list at all: signed and still here, or talked to and not signed. */
export function teamRows(members: TeamMember[], team: Team): TeamMember[] {
  return members.filter((m) => m.team === team && (m.on_team || !m.signed_at));
}

export function groupTeam(members: TeamMember[], now: number): Record<TeamGroup, TeamMember[]> {
  const out = { you: [], them: [], up: [], no_call: [], talked: [] } as Record<TeamGroup, TeamMember[]>;
  for (const m of members) out[teamGroup(m, now)].push(m);
  const at = (s: string | null) => (s ? Date.parse(s) : Infinity);
  // Longest wait first where someone is waiting; newest call first elsewhere.
  out.you.sort((a, b) => at(a.oldest_pending_at) - at(b.oldest_pending_at) || a.name.localeCompare(b.name));
  out.them.sort((a, b) => at(a.signed_at) - at(b.signed_at) || a.name.localeCompare(b.name));
  const newest = (s: string | null) => (s ? Date.parse(s) : 0);
  for (const g of ["up", "no_call", "talked"] as const) {
    out[g].sort((a, b) => newest(b.call_at) - newest(a.call_at) || a.name.localeCompare(b.name));
  }
  return out;
}

export function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null;
}

/** "today", "1 day", "5 days". */
export function waitLabel(iso: string | null, now: number): string | null {
  const d = daysSince(iso, now);
  return d == null ? null : d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"}`;
}

/** One plain line on where this person stands. The hand-written note shows separately. */
export function statusLine(m: TeamMember, now: number): string {
  const g = teamGroup(m, now);
  if (!m.signed_at) {
    const said: Record<string, string> = { yes: "Said yes, not signed yet", maybe: "Maybe", passed: "Passed", not_fit: "Not a fit" };
    return said[m.pipeline_stage ?? ""] ?? (m.call_at ? "Call done, no verdict yet" : "Not signed");
  }
  if (g === "no_call") return "On the roster, nothing sent yet";
  const pending = m.pending ?? 0;
  if (pending > 0) {
    const since = waitLabel(m.oldest_pending_at, now);
    return `${pending} video${pending === 1 ? "" : "s"} to review${since ? ` (waiting ${since === "today" ? "since today" : since})` : ""}`;
  }
  if (m.team === "paid") {
    if ((m.revisions ?? 0) > 0) return "You asked for changes, waiting on the new version";
    const sent = videosSent(m);
    if (!sent) {
      const w = waitLabel(m.signed_at, now);
      return w ? `Signed ${w === "today" ? "today" : `${w} ago`}, no video yet` : "Signed, no video yet";
    }
    return `${m.approved ?? 0} approved, nothing waiting`;
  }
  if (!m.last_post_at) return "Signed, no posts yet";
  const w = waitLabel(m.last_post_at, now);
  return `Last post ${w === "today" ? "today" : `${w} ago`}`;
}

/** Sources whose last read failed or is over a day old. The list is a snapshot, so say how old. */
export function teamWarnings(checks: TeamCheck[], now: number, label: (s: string) => string): string[] {
  const out: string[] = [];
  for (const s of TEAM_SOURCES) {
    const c = checks.find((x) => x.source === s);
    if (!c?.last_ok_at) out.push(`${label(s)} hasn't been read yet, so its creators may be missing.`);
    else if (c.error) out.push(`${label(s)} couldn't be read on the last refresh (${c.error}). Its numbers are from ${new Date(c.last_ok_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`);
    else if (now - Date.parse(c.last_ok_at) > DAY) out.push(`${label(s)} was last read ${waitLabel(c.last_ok_at, now)} ago.`);
  }
  return out;
}
