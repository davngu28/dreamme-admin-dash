"use client";

/**
 * Creator Pipeline tab: every creator we are talking to about UGC or paid ad
 * videos, wherever we found them (Sideshift, Trybe, Kora, Instagram). The
 * default view is today's calls in time order: who they are, where they came
 * from, which program, and a few of their videos that play on hover.
 * Rows are loaded by DreamMe\Claude tools\creative-pipeline; only the rating,
 * verdict and notes are edited here. The Applicants view (CreatorApplicants)
 * is the graded list of people waiting on an answer, and the Inbox view
 * (CreatorInbox) is who wrote to us last on Sideshift, Trybe and Kora. The Team
 * view (CreatorTeam) is who signed, how many videos they sent, and who is waiting.
 */

import * as React from "react";
import { PageHeader } from "./Shell";
import { useToast } from "./ui";
import { ErrorBanner, FilterPill, InfoWell, Segmented } from "./porcelain";
import { BACKDROP, linkStyle, PLATFORM, ProfileLinks, SOURCE_LABEL, SourceAndProgram, STAGE_LABEL, VerdictBar, VideoTile, viewsLabel, type CreatorPatch } from "./creator-parts";
import { ApplicantRow, ApplicantsView } from "./CreatorApplicants";
import { CreatorInbox } from "./CreatorInbox";
import { CreatorTeam } from "./CreatorTeam";
import { useIsMobile } from "@/lib/useIsMobile";
import { useElementWidth } from "@/lib/useElementWidth";
import type { PipelineCreator, Stage } from "@/lib/creative-pipeline";
import { queueOrder, type QueueRun } from "@/lib/creator-queue";
import { waitingCount, type InboxCheck, type InboxThread } from "@/lib/creator-inbox";
import type { TeamCheck, TeamMember } from "@/lib/creator-team";

const RATINGS = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const sameDay = (iso: string, d: Date) => new Date(iso).toDateString() === d.toDateString();

function callState(c: PipelineCreator, now: number): { label: string; live: boolean; done: boolean } {
  if (!c.call_at) return { label: "", live: false, done: false };
  const start = Date.parse(c.call_at);
  const end = c.call_end_at ? Date.parse(c.call_end_at) : start + 15 * 60_000;
  if (now >= end) return { label: "Done", live: false, done: true };
  if (now >= start) return { label: "Now", live: true, done: false };
  const mins = Math.round((start - now) / 60_000);
  if (mins < 60) return { label: `in ${mins} min`, live: false, done: false };
  return { label: `in ${Math.floor(mins / 60)}h ${mins % 60}m`, live: false, done: false };
}

function Viewer({ creator, index, onClose, onIndex }: { creator: PipelineCreator; index: number; onClose: () => void; onIndex: (i: number) => void }) {
  const v = creator.videos[index];
  const closeRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && index < creator.videos.length - 1) onIndex(index + 1);
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, creator.videos.length, onClose, onIndex]);
  if (!v) return null;
  const btn: React.CSSProperties = { font: "600 12.5px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "7px 12px", cursor: "pointer" };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${creator.name}, video ${index + 1} of ${creator.videos.length}`}
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 200, background: BACKDROP, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
    >
      <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", gap: 18, alignItems: "stretch", maxWidth: "min(860px, 100%)", maxHeight: "100%", flexWrap: "wrap", justifyContent: "center" }}>
        <video
          key={v.video_url || v.preview_url || index}
          src={v.video_url || v.preview_url || undefined}
          poster={v.thumbnail ?? undefined}
          controls
          autoPlay
          playsInline
          style={{ height: "min(82vh, 720px)", aspectRatio: "9 / 16", maxWidth: "100%", borderRadius: 16, background: "#000", display: "block" }}
        />
        <div style={{ width: 280, maxWidth: "100%", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 16, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12, overflow: "auto" }}>
          <div style={{ font: "650 15px var(--font-ui)", color: "var(--ink)" }}>{creator.name}</div>
          <div style={{ font: "500 12px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
            {[viewsLabel(v), PLATFORM[v.platform]?.[1] ?? v.platform].filter(Boolean).join(" · ")}
          </div>
          {v.caption && <div style={{ font: "400 12.5px/1.55 var(--font-ui)", color: "var(--ink-2)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{v.caption}</div>}
          {v.link && v.platform !== "upload" && <a href={v.link} target="_blank" rel="noreferrer" style={linkStyle}>Open the post</a>}
          <div style={{ marginTop: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" style={{ ...btn, opacity: index > 0 ? 1 : 0.4 }} disabled={index === 0} onClick={() => onIndex(index - 1)}>Previous</button>
            <button type="button" style={{ ...btn, opacity: index < creator.videos.length - 1 ? 1 : 0.4 }} disabled={index >= creator.videos.length - 1} onClick={() => onIndex(index + 1)}>Next</button>
            <button ref={closeRef} type="button" style={btn} onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function CreatorRow({
  c, now, next, showDate, onPatch, onOpenVideo,
}: {
  c: PipelineCreator; now: number; next: boolean; showDate: boolean;
  onPatch: (patch: CreatorPatch) => void; onOpenVideo: (i: number) => void;
}) {
  const isMobile = useIsMobile(1160); // the sidebar takes ~230px, so three columns need a wide window
  const st = callState(c, now);
  return (
    <article
      style={{
        display: "grid", gridTemplateColumns: isMobile ? "1fr" : "104px minmax(0, 1fr) 394px", gap: isMobile ? 14 : 22, alignItems: "start",
        padding: isMobile ? "16px 16px" : "18px 22px", background: "var(--surface)", borderRadius: 16,
        border: `1px solid ${next ? "var(--accent)" : "var(--line)"}`, boxShadow: next ? "var(--shadow-lg)" : "var(--shadow-card)",
        opacity: st.done && c.stage !== "call_booked" ? 0.72 : 1,
      }}
    >
      <div style={{ display: "flex", flexDirection: isMobile ? "row" : "column", alignItems: isMobile ? "baseline" : "flex-start", gap: isMobile ? 10 : 4 }}>
        {c.call_at ? (
          <>
            {showDate && <div style={{ font: "500 11.5px var(--font-ui)", color: "var(--ink-3)" }}>{new Date(c.call_at).toLocaleDateString([], { month: "short", day: "numeric" })}</div>}
            <div style={{ font: "650 19px var(--font-ui)", color: "var(--ink)", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.01em", whiteSpace: "nowrap" }}>{clock(c.call_at)}</div>
            <div style={{ font: "600 12px var(--font-ui)", color: st.live || next ? "var(--accent-text)" : "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
              {next && !st.live ? `Next, ${st.label}` : st.label}
            </div>
          </>
        ) : (
          <div style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)" }}>No call yet</div>
        )}
        {c.call_link && !st.done && (
          <a
            href={c.call_link}
            target="_blank"
            rel="noreferrer"
            style={{
              marginTop: isMobile ? 0 : 8, marginLeft: isMobile ? "auto" : 0, font: "650 12.5px var(--font-ui)", textDecoration: "none", borderRadius: 10, padding: "7px 12px",
              background: next || st.live ? "var(--accent)" : "var(--surface-2)", color: next || st.live ? "var(--on-accent)" : "var(--ink)",
              border: `1px solid ${next || st.live ? "var(--accent)" : "var(--line)"}`, whiteSpace: "nowrap",
            }}
          >
            Join call
          </a>
        )}
      </div>

      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {c.avatar_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.avatar_url} alt="" width={32} height={32} style={{ borderRadius: 999, objectFit: "cover", border: "1px solid var(--line)" }} />
          )}
          <h3 style={{ margin: 0, font: "650 17px var(--font-ui)", color: "var(--ink)", letterSpacing: "-0.01em" }}>{c.name}</h3>
          <SourceAndProgram c={c} />
          <select
            value={c.rating ?? ""}
            onChange={(e) => onPatch({ rating: e.target.value ? Number(e.target.value) : null })}
            aria-label={`Rating out of 10 for ${c.name}`}
            style={{
              font: "650 13px var(--font-ui)", fontVariantNumeric: "tabular-nums", borderRadius: 10, padding: "5px 8px", cursor: "pointer",
              background: c.rating ? "var(--accent-soft)" : "var(--surface)", color: c.rating ? "var(--accent-text)" : "var(--ink-3)",
              border: `1px solid ${c.rating ? "var(--accent)" : "var(--line)"}`,
            }}
          >
            <option value="">{c.rating ? "No rating" : "Rate"}</option>
            {RATINGS.map((n) => <option key={n} value={n}>{n}/10</option>)}
          </select>
        </div>
        {c.snippet && <p style={{ margin: "10px 0 0", font: "400 13.5px/1.55 var(--font-ui)", color: "var(--ink-2)", maxWidth: "68ch" }}>{c.snippet}</p>}
        {!!c.facts?.length && (
          <div style={{ marginTop: 8, font: "500 12px/1.6 var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>{c.facts.join("  ·  ")}</div>
        )}
        <ProfileLinks c={c} />
        <VerdictBar c={c} placeholder="Notes from the call" onPatch={onPatch} />
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        {c.videos?.length ? (
          c.videos.slice(0, 3).map((v, i) => <VideoTile key={v.video_url || v.link || i} v={v} w={isMobile ? 100 : 126} onOpen={() => onOpenVideo(i)} />)
        ) : (
          <div style={{ width: "100%", font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)", background: "var(--bg-2)", borderRadius: 12, padding: "14px 16px" }}>
            {c.handles?.tiktok || c.handles?.instagram ? "No videos on file. Check their profile links before the call." : "No videos or profile links on file yet."}
          </div>
        )}
      </div>
    </article>
  );
}

export function CreatorPipeline({ onInboxCount }: { onInboxCount?: (n: number) => void }) {
  const phone = useIsMobile();
  // Five view tabs need about 620px; the sidebar eats part of the window, so measure the page itself.
  const [rootRef, rootWidth] = useElementWidth<HTMLDivElement>();
  const narrow = phone || (rootWidth > 0 && rootWidth < 620);
  const [creators, setCreators] = React.useState<PipelineCreator[] | null>(null);
  const [queueRun, setQueueRun] = React.useState<QueueRun | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [view, setView] = React.useState("today");
  const [stage, setStage] = React.useState<Stage | "all">("all");
  const [source, setSource] = React.useState("all");
  const [now, setNow] = React.useState(() => Date.now());
  const [viewer, setViewer] = React.useState<{ id: string; index: number; applicant?: boolean } | null>(null);
  const [inbox, setInbox] = React.useState<{ threads: InboxThread[]; checks: InboxCheck[] } | null>(null);
  const [inboxError, setInboxError] = React.useState<string | null>(null);
  const [team, setTeam] = React.useState<{ members: TeamMember[]; checks: TeamCheck[] } | null>(null);
  const [teamError, setTeamError] = React.useState<string | null>(null);
  const toast = useToast();

  React.useEffect(() => {
    if (view !== "team" || team) return;
    (async () => {
      try {
        const res = await fetch("/api/creator-team", { cache: "no-store" });
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
        setTeam({ members: j.members, checks: j.checks });
        setTeamError(null);
      } catch (e) {
        setTeamError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [view, team]);

  const loadInbox = React.useCallback(async () => {
    try {
      const res = await fetch("/api/creator-inbox", { cache: "no-store" });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setInbox({ threads: j.threads, checks: j.checks });
      setInboxError(null);
    } catch (e) {
      setInboxError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    loadInbox();
    const t = setInterval(() => { if (!document.hidden) loadInbox(); }, 60_000);
    return () => clearInterval(t);
  }, [loadInbox]);
  const waiting = inbox ? waitingCount(inbox.threads) : null;
  React.useEffect(() => { if (waiting != null) onInboxCount?.(waiting); }, [waiting, onInboxCount]);

  const markDone = async (t: InboxThread, done: boolean) => {
    const apply = (done_at: string | null) =>
      setInbox((b) => b && { ...b, threads: b.threads.map((x) => (x.source === t.source && x.thread_id === t.thread_id ? { ...x, done_at } : x)) });
    const done_at = done ? t.last_at : null;
    apply(done_at);
    try {
      const res = await fetch("/api/creator-inbox", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: t.source, thread_id: t.thread_id, done_at }) });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
    } catch (e) {
      apply(t.done_at);
      console.error("creator-inbox save failed", e);
      toast(`Couldn't save that for ${t.name}. Try again.`);
    }
  };

  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/creative-pipeline", { cache: "no-store" });
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
        setCreators(j.creators);
        setQueueRun(j.queueRun ?? null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const patch = async (c: PipelineCreator, p: CreatorPatch) => {
    const apply = (x: Partial<PipelineCreator>) => setCreators((cs) => cs && cs.map((r) => (r.id === c.id ? { ...r, ...x } : r)));
    apply(p);
    let err = "";
    try {
      const res = await fetch("/api/creative-pipeline", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: c.id, ...p }) });
      const j = await res.json().catch(() => ({}));
      if (!j.ok) err = String(j.error ?? res.status);
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    if (err) {
      apply({ stage: c.stage, rating: c.rating, notes: c.notes });
      console.error("creative-pipeline save failed", err);
      toast(`Couldn't save that for ${c.name}. Try again.`);
    }
  };

  const saveTeamNote = async (m: TeamMember, note: string | null) => {
    const same = (x: TeamMember) => x.source === m.source && x.member_id === m.member_id && x.team === m.team;
    const apply = (n: string | null) => setTeam((t) => t && { ...t, members: t.members.map((x) => (same(x) ? { ...x, note: n } : x)) });
    apply(note);
    try {
      const res = await fetch("/api/creator-team", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: m.source, member_id: m.member_id, team: m.team, note }) });
      const j = await res.json().catch(() => ({}));
      if (!j.ok) throw new Error(String(j.error ?? res.status));
    } catch (e) {
      apply(m.note);
      console.error("creator-team note save failed", e);
      toast(`Couldn't save the note for ${m.name}. Try again.`);
    }
  };

  const rows = creators ?? [];
  const byId = new Map(rows.map((c) => [c.id, c]));
  const queue = queueOrder(rows);
  // Applicants who left the platform's list before anyone acted on them are history, not pipeline.
  const all = rows.filter((c) => !(c.queue_status === "gone" && !c.call_at && c.stage === "applied"));
  const today = new Date(now);
  const todays = all.filter((c) => c.call_at && sameDay(c.call_at, today));
  const nextId = todays.find((c) => !callState(c, now).done)?.id ?? null;
  const sources = Array.from(new Set(all.map((c) => c.source)));
  const filtered = all.filter((c) => (stage === "all" || c.stage === stage) && (source === "all" || c.source === source));
  const shown = view === "today" ? todays : filtered;
  const openRow = viewer ? rows.find((c) => c.id === viewer.id) : null;
  const open = openRow && viewer?.applicant && openRow.review ? { ...openRow, videos: openRow.review.videos } : openRow;
  const left = todays.filter((c) => !callState(c, now).done).length;
  const loadedAt = all.reduce((m, c) => (c.loaded_at > m ? c.loaded_at : m), "");

  return (
    <div ref={rootRef}>
      <PageHeader
        title="Creator Pipeline"
        subtitle="Every creator we're talking to about UGC or paid ad videos: where we found them, where they are, and what they make"
      />
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {!creators && !error && (
        <div aria-busy="true" style={{ display: "grid", gap: 12 }}>
          {[0, 1, 2].map((i) => <div key={i} style={{ height: 208, borderRadius: 16, background: "var(--bg-2)" }} />)}
        </div>
      )}
      {creators && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", margin: "0 0 16px" }}>
            <Segmented
              value={view}
              onChange={setView}
              size={narrow ? "sm" : "md"}
              options={[
                { value: "today", label: narrow ? "Calls" : `Calls today (${todays.length})` },
                { value: "inbox", label: `Inbox${waiting == null ? "" : ` (${waiting})`}` },
                { value: "team", label: "Team" },
                { value: "applicants", label: narrow ? "Applicants" : `Applicants (${queue.filter((c) => c.stage === "applied" || c.stage === "call_booked").length})` },
                { value: "all", label: narrow ? "All" : `All creators (${all.length})` },
              ]}
            />
            {view === "today" && todays.length > 0 && (
              <span style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
                {left ? `${left} to go` : "All done for today"}
                {loadedAt ? `, profiles pulled ${clock(loadedAt)}` : ""}
              </span>
            )}
          </div>
          {view === "all" && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 16px" }}>
              <FilterPill label="Every stage" count={all.length} selected={stage === "all"} onClick={() => setStage("all")} />
              {(Object.keys(STAGE_LABEL) as Stage[]).map((s) => {
                const n = all.filter((c) => c.stage === s).length;
                return n ? <FilterPill key={s} label={STAGE_LABEL[s]} count={n} selected={stage === s} onClick={() => setStage(s)} /> : null;
              })}
              {sources.length > 1 && <span style={{ width: 1, background: "var(--line)", margin: "0 4px" }} />}
              {sources.length > 1 && sources.map((s) => (
                <FilterPill key={s} label={SOURCE_LABEL[s] ?? s} count={all.filter((c) => c.source === s).length} selected={source === s} onClick={() => setSource(source === s ? "all" : s)} />
              ))}
            </div>
          )}
          {view === "team" ? (
            <CreatorTeam
              members={team?.members ?? null}
              checks={team?.checks ?? []}
              error={teamError}
              now={now}
              act={{
                card: (m) => (m.pipeline_id ? byId.get(m.pipeline_id) : undefined),
                onOpenVideo: (c, index, applicant) => setViewer({ id: c.id, index, applicant }),
                onNote: saveTeamNote,
              }}
            />
          ) : view === "inbox" ? (
            <CreatorInbox threads={inbox?.threads ?? null} checks={inbox?.checks ?? []} error={inboxError} now={now} onDone={markDone} />
          ) : view === "applicants" ? (
            <ApplicantsView queue={queue} run={queueRun} now={now} onPatch={patch} onOpenVideo={(c, index) => setViewer({ id: c.id, index, applicant: true })} />
          ) : shown.length === 0 ? (
            <InfoWell>
              {view === "today"
                ? "No creator calls on the calendar today. Booked calls show up here with the creator's source, program and videos once they're loaded."
                : "No creators match these filters."}
            </InfoWell>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {shown.map((c) => c.review && !c.call_at ? (
                <ApplicantRow key={c.id} c={c} onPatch={(p) => patch(c, p)} onOpenVideo={(i) => setViewer({ id: c.id, index: i, applicant: true })} />
              ) : (
                <CreatorRow
                  key={c.id}
                  c={c}
                  now={now}
                  next={view === "today" && c.id === nextId}
                  showDate={view === "all"}
                  onPatch={(p) => patch(c, p)}
                  onOpenVideo={(i) => setViewer({ id: c.id, index: i })}
                />
              ))}
            </div>
          )}
        </>
      )}
      {open && viewer && (
        <Viewer creator={open} index={viewer.index} onClose={() => setViewer(null)} onIndex={(i) => setViewer({ ...viewer, index: i })} />
      )}
    </div>
  );
}
