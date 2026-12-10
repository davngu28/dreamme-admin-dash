"use client";

/**
 * "To review" view of the sidebar Creators tab: every video creators sent on Sideshift, Trybe and Kora in one
 * queue, oldest first, each with Approve / Request changes / Reject and a note the creator will read.
 * A click only stores the decision (creator_submissions). It reaches the platform when a Claude session runs
 * review_send.py and Dan says yes in chat. Until then it can be taken back. See src/lib/creator-review.ts.
 */

import * as React from "react";
import { Button } from "./ui";
import { ErrorBanner, InfoWell, InitialsAvatar, hueFromName } from "./porcelain";
import { linkStyle, SOURCE_LABEL } from "./creator-parts";
import { useElementWidth } from "@/lib/useElementWidth";
import {
  DECIDED_LABEL, DECISION_LABEL, NOTE_MAX, SOURCE_DECISIONS, checkDecision, reviewQueue, reviewState, versionLabel,
  type Decision, type Submission,
} from "@/lib/creator-review";
import { waitLabel } from "@/lib/creator-team";

const label = (s: string) => SOURCE_LABEL[s] ?? s;
const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
const DECISION_VARIANT: Record<Decision, "primary" | "secondary" | "danger"> = { approve: "primary", revise: "secondary", reject: "danger" };
const DECIDED_COLOR: Record<Decision, string> = { approve: "var(--success-text)", revise: "var(--warning-text)", reject: "var(--danger-text)" };

export type DecideFn = (s: Submission, decision: Decision | null, note: string | null) => Promise<string | null>;

function sentLine(s: Submission, now: number): string {
  const bits = [label(s.source), s.campaign, versionLabel(s)];
  const w = s.submitted_at ? waitLabel(s.submitted_at, now) : null;
  if (w) bits.push(w === "today" ? "sent today" : `sent ${w} ago`);
  return bits.filter(Boolean).join(" · ");
}

function Player({ s, width }: { s: Submission; width: number }) {
  if (!s.video_url) {
    return (
      <div style={{ width, aspectRatio: "9 / 16", borderRadius: 14, background: "var(--bg-2)", display: "flex", alignItems: "center", justifyContent: "center", padding: 14, textAlign: "center", font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)" }}>
        No copy saved yet. Open it on {label(s.source)}.
      </div>
    );
  }
  return (
    <video
      src={s.video_url}
      poster={s.poster_url ?? undefined}
      controls
      playsInline
      preload={s.poster_url ? "none" : "metadata"}
      aria-label={`Video from ${s.creator_name}`}
      style={{ width, aspectRatio: "9 / 16", borderRadius: 14, background: "#000", display: "block", objectFit: "contain" }}
    />
  );
}

function DecisionPanel({ s, onDecide }: { s: Submission; onDecide: DecideFn }) {
  const [note, setNote] = React.useState(s.decision_note ?? "");
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<Decision | "undo" | null>(null);
  const noteRef = React.useRef<HTMLTextAreaElement>(null);
  const st = reviewState(s);
  const who = firstName(s.creator_name);

  const go = async (d: Decision | null) => {
    const why = checkDecision(s, d, note);
    if (why) {
      setProblem(why);
      if (d === "revise") noteRef.current?.focus();
      return;
    }
    setProblem(null);
    setBusy(d ?? "undo");
    const err = await onDecide(s, d, d ? note : null);
    setBusy(null);
    if (err) setProblem(err);
  };

  if (st !== "to_review" && s.decision) {
    const sent = st === "sent";
    return (
      <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
        <div style={{ font: "650 14px var(--font-ui)", color: DECIDED_COLOR[s.decision] }}>{DECIDED_LABEL[s.decision]}</div>
        {s.decision_note && (
          <div style={{ font: "400 13px/1.55 var(--font-ui)", color: "var(--ink-2)", background: "var(--bg-2)", borderRadius: 10, padding: "10px 12px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {s.decision_note}
          </div>
        )}
        <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: st === "send_failed" ? "var(--danger-text)" : "var(--ink-3)" }}>
          {sent
            ? `Sent to ${label(s.source)} ${shortDate(s.sent_at!)}.`
            : st === "send_failed"
              ? `Couldn't send to ${label(s.source)}: ${s.send_error}. It goes again on the next send.`
              : `Saved ${s.decided_at ? shortDate(s.decided_at) : ""}. ${who} hasn't been told yet.`}
        </div>
        {!sent && (
          <div>
            <Button size="sm" variant="ghost" disabled={busy != null} onClick={() => go(null)}>{busy === "undo" ? "Undoing…" : "Undo"}</Button>
          </div>
        )}
        {problem && <div role="alert" style={{ font: "500 12.5px var(--font-ui)", color: "var(--danger-text)" }}>{problem}</div>}
      </div>
    );
  }
  if (st === "closed") {
    return <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)" }}>Reviewed on {label(s.source)}: {s.status === "approved" ? "approved" : s.status === "revisions" ? "changes requested" : "rejected"}.</div>;
  }

  const allowed = SOURCE_DECISIONS[s.source];
  const id = `note-${s.source}-${s.submission_id}`;
  return (
    <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
      <label htmlFor={id} style={{ font: "600 12.5px var(--font-ui)", color: "var(--ink-2)" }}>
        Note to {who} <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>(they see this word for word)</span>
      </label>
      <textarea
        id={id}
        ref={noteRef}
        value={note}
        maxLength={NOTE_MAX}
        rows={4}
        onChange={(e) => { setNote(e.target.value); if (problem) setProblem(null); }}
        placeholder="Needed to request changes. Optional to approve or reject."
        style={{ width: "100%", boxSizing: "border-box", resize: "vertical", font: "400 13px/1.5 var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line-2)", borderRadius: 10, padding: "9px 11px" }}
      />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(["approve", "revise", "reject"] as Decision[]).map((d) => {
          const ok = allowed.includes(d);
          return (
            <Button
              key={d}
              size="sm"
              variant={DECISION_VARIANT[d]}
              disabled={!ok || busy != null}
              title={ok ? undefined : `${label(s.source)} has no reject. Request changes instead.`}
              onClick={() => go(d)}
            >
              {busy === d ? "Saving…" : DECISION_LABEL[d]}
            </Button>
          );
        })}
      </div>
      {!allowed.includes("reject") && <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)" }}>{label(s.source)} has no reject. Request changes instead.</div>}
      {problem && <div role="alert" style={{ font: "500 12.5px var(--font-ui)", color: "var(--danger-text)" }}>{problem}</div>}
    </div>
  );
}

function SubmissionRow({ s, now, stacked, onDecide }: { s: Submission; now: number; stacked: boolean; onDecide: DecideFn }) {
  const [showWords, setShowWords] = React.useState(false);
  return (
    <article
      style={{
        display: "grid", gridTemplateColumns: stacked ? "1fr" : "200px minmax(0, 1fr) minmax(260px, 340px)", gap: stacked ? 14 : 22,
        padding: stacked ? 16 : "18px 22px", background: "var(--surface)", borderRadius: 16, boxShadow: "var(--shadow-card)", alignItems: "start",
      }}
    >
      <div style={{ display: "flex", justifyContent: stacked ? "center" : "flex-start" }}>
        <Player s={s} width={stacked ? 220 : 200} />
      </div>
      <div style={{ minWidth: 0, display: "grid", gap: 8, alignContent: "start" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <InitialsAvatar name={s.creator_name} hue={hueFromName(s.creator_name)} size={30} />
          <h3 style={{ margin: 0, font: "650 16.5px var(--font-ui)", color: "var(--ink)" }}>{s.creator_name}</h3>
        </div>
        <div style={{ font: "500 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>{sentLine(s, now)}</div>
        {s.title && <div style={{ font: "600 13.5px/1.45 var(--font-ui)", color: "var(--ink)" }}>{s.title}</div>}
        {s.creator_note && (
          <div style={{ font: "400 13px/1.55 var(--font-ui)", color: "var(--ink-2)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxWidth: "62ch" }}>
            <span style={{ color: "var(--ink-3)" }}>{firstName(s.creator_name)} wrote: </span>{s.creator_note}
          </div>
        )}
        {s.trimmed && <div style={{ font: "400 12.5px var(--font-ui)", color: "var(--warning-text)" }}>This copy is cut short. Watch the full video on {label(s.source)} before approving.</div>}
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 2 }}>
          {s.transcript && (
            <button type="button" onClick={() => setShowWords((v) => !v)} style={{ ...linkStyle, background: "none", border: "none", padding: 0, cursor: "pointer" }} aria-expanded={showWords}>
              {showWords ? "Hide what they say" : "Read what they say"}
            </button>
          )}
          {s.review_url && <a href={s.review_url} target="_blank" rel="noreferrer" style={linkStyle}>Open on {label(s.source)}</a>}
        </div>
        {showWords && s.transcript && (
          <div style={{ font: "400 13px/1.6 var(--font-ui)", color: "var(--ink-2)", background: "var(--bg-2)", borderRadius: 10, padding: "10px 12px", whiteSpace: "pre-wrap", maxWidth: "62ch" }}>{s.transcript}</div>
        )}
      </div>
      {/* No key: the typed note survives a decision and an Undo, so fixing a typo needs no retyping. */}
      <DecisionPanel s={s} onDecide={onDecide} />
    </article>
  );
}

function Group({ title, hint, rows, now, stacked, onDecide }: { title: string; hint?: string; rows: Submission[]; now: number; stacked: boolean; onDecide: DecideFn }) {
  if (!rows.length) return null;
  return (
    <section style={{ display: "grid", gap: 12 }}>
      <div>
        <h2 style={{ margin: 0, font: "650 15px var(--font-ui)", color: "var(--ink)" }}>{title} <span style={{ color: "var(--ink-3)", fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{rows.length}</span></h2>
        {hint && <p style={{ margin: "4px 0 0", font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)", maxWidth: "70ch" }}>{hint}</p>}
      </div>
      {rows.map((s) => <SubmissionRow key={`${s.source}:${s.submission_id}`} s={s} now={now} stacked={stacked} onDecide={onDecide} />)}
    </section>
  );
}

export function CreatorReview({ submissions, error, now, onDecide }: { submissions: Submission[] | null; error: string | null; now: number; onDecide: DecideFn }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  // Three columns need about 760px of page; the sidebar takes part of the window, so measure the page itself.
  const stacked = width > 0 && width < 760;
  if (!submissions) {
    return <div ref={ref}>{error ? <ErrorBanner>Couldn&apos;t load the videos. {error}</ErrorBanner> : <div aria-busy="true" style={{ height: 420, borderRadius: 16, background: "var(--bg-2)" }} />}</div>;
  }
  const q = reviewQueue(submissions, now);
  const loaded = submissions.reduce((m, s) => (s.loaded_at > m ? s.loaded_at : m), "");
  return (
    <div ref={ref} style={{ display: "grid", gap: 28 }}>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {q.to_review.length === 0 ? (
        <InfoWell>
          Nothing waiting on you. New videos from Sideshift, Trybe and Kora show up here after each refresh{loaded ? ` (last one ${shortDate(loaded)} at ${new Date(loaded).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})` : ""}.
        </InfoWell>
      ) : (
        <Group title="To review" hint="Oldest first. Your choice is saved here, and nobody is told until you say go in Claude." rows={q.to_review} now={now} stacked={stacked} onDecide={onDecide} />
      )}
      <Group title="Not sent yet" hint="Decided here, not on the platform yet. Ask Claude to send your reviews; it shows you each one first. Undo works until then." rows={q.to_send} now={now} stacked={stacked} onDecide={onDecide} />
      <Group title="Couldn't send" rows={q.send_failed} now={now} stacked={stacked} onDecide={onDecide} />
      <Group title="Done in the last two weeks" rows={q.done} now={now} stacked={stacked} onDecide={onDecide} />
    </div>
  );
}
