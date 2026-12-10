"use client";

/**
 * Team view of the Creator Pipeline tab: the creators who signed with us, one
 * list for paid ads and one for UGC, grouped by who is holding things up.
 * Rows come from team_load.py (Sideshift, Trybe, Kora). Each row also shows the
 * two videos saved on the creator's pipeline card, and a note Dan can type
 * (creator_team.note, which a refresh never overwrites).
 */

import * as React from "react";
import { Button } from "./ui";
import { ErrorBanner, FilterPill, InfoWell, InitialsAvatar, hueFromName } from "./porcelain";
import { SOURCE_LABEL, VideoTile } from "./creator-parts";
import type { CreatorVideo, PipelineCreator } from "@/lib/creative-pipeline";
import { useElementWidth } from "@/lib/useElementWidth";
import { useIsMobile } from "@/lib/useIsMobile";
import {
  TEAM_GROUPS, TEAM_GROUP_LABEL, UGC_QUIET_DAYS, groupTeam, statusLine, teamRows, teamWarnings, videosSent,
  type Team, type TeamCheck, type TeamGroup, type TeamMember,
} from "@/lib/creator-team";

const label = (s: string) => SOURCE_LABEL[s] ?? s;
const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" }) : null);
const clock = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `today at ${time}` : `${shortDate(iso)} at ${time}`;
};

const GROUP_HINT: Record<TeamGroup, string> = {
  you: "Videos to review, or something you owe them.",
  them: "Signed, and the next video is theirs to send.",
  up: "Nothing waiting on either side.",
  no_call: "On the platform roster with no call in the pipeline and nothing sent.",
  talked: "Had a call, never signed.",
};

function videosCell(m: TeamMember): { main: string; sub: string | null } {
  if (!m.signed_at) return { main: "No contract yet", sub: null };
  if (m.team === "paid") {
    const sent = videosSent(m);
    if (sent == null) return { main: "Not counted", sub: null };
    const bits = [m.approved ? `${m.approved} approved` : null, m.pending ? `${m.pending} to review` : null, m.revisions ? `${m.revisions} with changes asked` : null].filter(Boolean);
    return { main: `${sent} sent`, sub: bits.length ? bits.join(", ") : null };
  }
  if (m.videos_30d == null) return { main: "Not counted", sub: null };
  return {
    main: `${m.videos_30d} video${m.videos_30d === 1 ? "" : "s"}`,
    sub: m.posts_30d != null && m.posts_30d !== m.videos_30d ? `${m.posts_30d} posts, last 30 days` : "last 30 days",
  };
}

/** The two clips from before: the Applicants-view pair first, else the card's first two. */
export function teamVideos(c: PipelineCreator | undefined): { videos: CreatorVideo[]; applicant: boolean } {
  const review = c?.review?.videos ?? [];
  if (review.length) return { videos: review.slice(0, 2), applicant: true };
  return { videos: (c?.videos ?? []).slice(0, 2), applicant: false };
}

export interface TeamActions {
  card: (m: TeamMember) => PipelineCreator | undefined;
  onOpenVideo: (c: PipelineCreator, index: number, applicant: boolean) => void;
  onNote: (m: TeamMember, note: string | null) => void;
}

function NoteInput({ m, onNote }: { m: TeamMember; onNote: TeamActions["onNote"] }) {
  const [text, setText] = React.useState(m.note ?? "");
  React.useEffect(() => setText(m.note ?? ""), [m.note]);
  return (
    <input
      value={text}
      placeholder="Notes"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== (m.note ?? "") && onNote(m, text.trim() || null)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      aria-label={`Notes for ${m.name}`}
      style={{ width: "100%", boxSizing: "border-box", font: "400 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "7px 10px" }}
    />
  );
}

const COLS = "36px minmax(150px, 1.2fr) 150px minmax(0, 2fr) 150px";

function MemberRow({ m, now, first, stacked, act }: { m: TeamMember; now: number; first: boolean; stacked: boolean; act: TeamActions }) {
  const v = videosCell(m);
  const card = act.card(m);
  const clips = teamVideos(card);
  const reviewing = (m.pending ?? 0) > 0;
  const meta = [label(m.source), m.team === "ugc" ? m.campaign : null].filter(Boolean).join(", ");
  const call = shortDate(m.call_at);
  return (
    <li
      style={{
        display: "grid", gridTemplateColumns: stacked ? "36px minmax(0, 1fr)" : COLS, gap: stacked ? "8px 12px" : 16,
        alignItems: stacked ? "start" : "center", padding: stacked ? 16 : "14px 22px", borderTop: first ? "none" : "1px solid var(--line)",
      }}
    >
      <InitialsAvatar name={m.name} hue={hueFromName(m.name)} size={36} />
      <div style={{ minWidth: 0 }}>
        <div style={{ font: "650 15px var(--font-ui)", color: "var(--ink)", overflowWrap: "anywhere" }}>{m.name}</div>
        <div style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)", marginTop: 2 }}>
          {meta}{call ? `, call ${call}` : m.team === "paid" ? ", no call on record" : ""}
        </div>
      </div>
      <div style={{ gridColumn: stacked ? 2 : undefined, minWidth: 0 }}>
        <div style={{ font: "650 14px var(--font-ui)", color: v.main === "Not counted" || !m.signed_at ? "var(--ink-3)" : "var(--ink)", fontVariantNumeric: "tabular-nums" }}>{v.main}</div>
        {v.sub && <div style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)", marginTop: 2 }}>{v.sub}</div>}
      </div>
      <div style={{ gridColumn: stacked ? 2 : undefined, minWidth: 0 }}>
        <div style={{ font: "500 14px/1.45 var(--font-ui)", color: "var(--ink)" }}>{statusLine(m, now)}</div>
        {card?.notes && (
          <div style={{ font: "400 13px/1.45 var(--font-ui)", color: "var(--ink-3)", marginTop: 3, overflowWrap: "anywhere" }}>From the call card: {card.notes}</div>
        )}
      </div>
      <div style={{ gridColumn: stacked ? 2 : undefined, justifySelf: stacked ? "start" : "end" }}>
        {m.review_url && (
          <Button variant={reviewing ? "primary" : undefined} onClick={() => window.open(m.review_url!, "_blank", "noopener")}>
            {reviewing ? "Review" : "Open"} in {label(m.source)}
          </Button>
        )}
      </div>
      <div style={{ gridColumn: stacked ? 2 : "2 / -1", display: "flex", gap: 12, alignItems: "flex-start", flexWrap: stacked ? "wrap" : "nowrap", minWidth: 0 }}>
        {clips.videos.length > 0 && card && (
          <div style={{ display: "flex", gap: 8, flex: "none" }}>
            {clips.videos.map((vid, i) => (
              <VideoTile key={vid.video_url ?? vid.preview_url ?? i} v={vid} w={stacked ? 96 : 104} onOpen={() => act.onOpenVideo(card, i, clips.applicant)} />
            ))}
          </div>
        )}
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          <NoteInput m={m} onNote={act.onNote} />
          {clips.videos.length === 0 && (
            <div style={{ font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", marginTop: 6 }}>No videos loaded for {m.name.split(" ")[0]} yet.</div>
          )}
        </div>
      </div>
    </li>
  );
}

function GroupList({ group, rows, now, team, stacked, act }: { group: TeamGroup; rows: TeamMember[]; now: number; team: Team; stacked: boolean; act: TeamActions }) {
  return (
    <section style={{ marginTop: 28 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "2px 10px", flexWrap: "wrap", margin: "0 0 10px" }}>
        <h3 style={{ margin: 0, font: "650 16px var(--font-ui)", color: "var(--ink)" }}>
          {TEAM_GROUP_LABEL[group]} <span style={{ color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>{rows.length}</span>
        </h3>
        <span style={{ font: "400 13px var(--font-ui)", color: "var(--ink-3)" }}>{team === "ugc" && group === "them" ? `Signed, and no post in ${UGC_QUIET_DAYS} days or more.` : GROUP_HINT[group]}</span>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 16, boxShadow: "var(--shadow-card)" }}>
        {rows.map((m, i) => <MemberRow key={`${m.source}:${m.member_id}:${m.team}`} m={m} now={now} first={i === 0} stacked={stacked} act={act} />)}
      </ul>
    </section>
  );
}

export function CreatorTeam({ members, checks, error, now, act }: { members: TeamMember[] | null; checks: TeamCheck[]; error: string | null; now: number; act: TeamActions }) {
  // The table needs about 760px; the sidebar takes part of the window, so measure the space itself.
  const phone = useIsMobile();
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const stacked = phone || (width > 0 && width < 760);
  return <div ref={ref}><TeamBody members={members} checks={checks} error={error} now={now} stacked={stacked} act={act} /></div>;
}

function TeamBody({ members, checks, error, now, stacked, act }: { members: TeamMember[] | null; checks: TeamCheck[]; error: string | null; now: number; stacked: boolean; act: TeamActions }) {
  const [team, setTeam] = React.useState<Team>("paid");
  if (!members) {
    return error ? <ErrorBanner>Couldn&apos;t load the team. {error}</ErrorBanner> : <div aria-busy="true" style={{ height: 320, borderRadius: 16, background: "var(--bg-2)" }} />;
  }
  const paid = teamRows(members, "paid");
  const ugc = teamRows(members, "ugc");
  const groups = groupTeam(team === "paid" ? paid : ugc, now);
  const warnings = teamWarnings(checks, now, label);
  const read = checks.filter((c) => c.last_ok_at).map((c) => c.last_ok_at!).sort()[0];
  const signed = (rows: TeamMember[]) => rows.filter((m) => m.signed_at).length;
  return (
    <div>
      {warnings.map((w) => <ErrorBanner key={w}>{w}</ErrorBanner>)}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <FilterPill label="Paid ads" count={signed(paid)} selected={team === "paid"} onClick={() => setTeam("paid")} />
        <FilterPill label="UGC" count={signed(ugc)} selected={team === "ugc"} onClick={() => setTeam("ugc")} />
        {!stacked && read && (
          <span style={{ font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", marginLeft: 6, fontVariantNumeric: "tabular-nums" }}>
            Videos and posts as of {clock(read)}
          </span>
        )}
      </div>
      {stacked && read && (
        <p style={{ margin: "10px 0 0", font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>Videos and posts as of {clock(read)}</p>
      )}
      {TEAM_GROUPS.some((g) => groups[g].length) ? (
        TEAM_GROUPS.map((g) => (groups[g].length ? <GroupList key={g} group={g} rows={groups[g]} now={now} team={team} stacked={stacked} act={act} /> : null))
      ) : (
        <InfoWell style={{ marginTop: 16 }}>Nobody on the {team === "paid" ? "paid ads" : "UGC"} team yet.</InfoWell>
      )}
    </div>
  );
}
