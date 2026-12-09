"use client";

/**
 * Applicants view of the Creator Pipeline tab: people waiting on an answer on
 * Sideshift and Trybe, graded and sorted best first, with two videos each.
 * Refreshed every 12 hours; nothing here accepts, declines or messages anyone.
 */

import * as React from "react";
import { ErrorBanner, FilterPill, InfoWell } from "./porcelain";
import { ProfileLinks, SOURCE_LABEL, SourceAndProgram, VerdictBar, VideoTile, type CreatorPatch } from "./creator-parts";
import { useIsMobile } from "@/lib/useIsMobile";
import type { PipelineCreator, Stage } from "@/lib/creative-pipeline";
import { approvalText, queueGroup, queueWarnings, type CreatorReview, type QueueGroup, type QueueRun } from "@/lib/creator-queue";

const RECOMMEND: Record<CreatorReview["recommend"], string> = { yes: "Say yes", maybe: "Maybe", check_first: "Check first" };
const CAMERA: Record<CreatorReview["camera"], string> = { strong: "Strong", good: "Good", ok: "OK", not_seen: "Not seen talking" };
const CONFIDENCE: Record<CreatorReview["confidence"], string> = { high: "High", medium: "Medium", low: "Low" };
const GROUPS: { key: QueueGroup; title: string; note: string }[] = [
  { key: "A", title: "A", note: "Best fits" },
  { key: "B", title: "B", note: "Good, with something to weigh up" },
  { key: "borderline", title: "Borderline C", note: "Not a clear yes. Each one says why it might be worth it" },
];
const DECISIONS: { key: string; label: string; stages: Stage[] }[] = [
  { key: "open", label: "To decide", stages: ["applied", "call_booked"] },
  { key: "yes", label: "Yes", stages: ["yes", "signed", "video_in"] },
  { key: "maybe", label: "Maybe", stages: ["maybe"] },
  { key: "passed", label: "Pass", stages: ["passed", "no_show", "not_fit"] },
];

const when = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `today at ${time}` : `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} at ${time}`;
};

function Fact({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <dt style={{ font: "500 12px var(--font-ui)", color: "var(--ink-3)" }}>{label}</dt>
      <dd style={{ margin: "2px 0 0", font: "650 13.5px/1.4 var(--font-ui)", color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
        {value}
        {detail && <span style={{ display: "block", font: "400 12.5px/1.45 var(--font-ui)", color: "var(--ink-2)" }}>{detail}</span>}
      </dd>
    </div>
  );
}

export function ApplicantRow({ c, onPatch, onOpenVideo }: { c: PipelineCreator; onPatch: (p: CreatorPatch) => void; onOpenVideo: (i: number) => void }) {
  const stacked = useIsMobile(1160);
  const r = c.review!;
  const contact = c.call_at || c.stage === "call_booked" ? "Call booked" : r.messaged ? "Already messaged" : null;
  const who = [r.age, r.place, r.glp1].filter(Boolean).join("  ·  ");
  const isA = c.grade?.[0] === "A";
  const check = [...r.conflicts, ...r.checks].join(" ");
  return (
    <article
      style={{
        display: "grid", gridTemplateColumns: stacked ? "1fr" : "64px minmax(0, 1fr) 308px", gap: stacked ? 14 : 22, alignItems: "start",
        padding: stacked ? 16 : "20px 22px", background: "var(--surface)", borderRadius: 16, border: "1px solid var(--line)", boxShadow: "var(--shadow-card)",
      }}
    >
      <div
        aria-label={`Grade ${c.grade}`}
        style={{ font: "700 34px/1 var(--font-ui)", color: isA ? "var(--success-text)" : r.borderline ? "var(--ink-3)" : "var(--ink)" }}
      >
        {c.grade}
      </div>

      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h4 style={{ margin: 0, font: "650 17px var(--font-ui)", color: "var(--ink)" }}>{c.name}</h4>
          <SourceAndProgram c={c} />
          {contact && <span style={{ font: "600 12.5px var(--font-ui)", color: "var(--info-text)" }}>{contact}</span>}
        </div>
        {who && <div style={{ marginTop: 5, font: "500 13px var(--font-ui)", color: "var(--ink-2)" }}>{who}</div>}
        <p style={{ margin: "10px 0 0", font: "400 14px/1.55 var(--font-ui)", color: "var(--ink)", maxWidth: "68ch" }}>
          <strong style={{ fontWeight: 650 }}>{RECOMMEND[r.recommend]}.</strong> {r.why}
        </p>
        {r.borderline && (
          <p style={{ margin: "6px 0 0", font: "400 13.5px/1.55 var(--font-ui)", color: "var(--ink-2)", maxWidth: "68ch" }}>
            <strong style={{ fontWeight: 650 }}>Why borderline:</strong> {r.borderline}
          </p>
        )}
        <dl style={{ margin: "14px 0 0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px 20px" }}>
          <Fact label="On camera" value={CAMERA[r.camera]} detail={r.camera_why} />
          <Fact label="Approval rate" value={approvalText(r.approval)} />
          <Fact label="Confidence" value={CONFIDENCE[r.confidence]} detail={r.confidence_why} />
        </dl>
        {check && (
          <p style={{ margin: "14px 0 0", padding: "9px 12px", borderRadius: 10, background: "var(--warning-soft)", font: "400 13px/1.5 var(--font-ui)", color: "var(--warning-text)" }}>
            <strong style={{ fontWeight: 650 }}>Check:</strong> {check}
          </p>
        )}
        <div style={{ marginTop: 12 }}><ProfileLinks c={c} /></div>
        <VerdictBar c={c} placeholder="Notes" onPatch={onPatch} />
      </div>

      <div>
        <div style={{ display: "flex", gap: 8 }}>
          {r.videos.slice(0, 2).map((v, i) => <VideoTile key={v.video_url || i} v={v} w={150} onOpen={() => onOpenVideo(i)} />)}
        </div>
        {r.video_note && <p style={{ margin: r.videos.length ? "8px 0 0" : 0, font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)" }}>{r.video_note}</p>}
      </div>
    </article>
  );
}

export function ApplicantsView({
  queue, run, now, onPatch, onOpenVideo,
}: {
  queue: PipelineCreator[]; run: QueueRun | null; now: number;
  onPatch: (c: PipelineCreator, p: CreatorPatch) => void; onOpenVideo: (c: PipelineCreator, i: number) => void;
}) {
  const [decision, setDecision] = React.useState("open");
  const [source, setSource] = React.useState<string | null>(null);
  const [fresh, setFresh] = React.useState(false);
  const stages = DECISIONS.find((d) => d.key === decision)!.stages;
  const inDecision = queue.filter((c) => stages.includes(c.stage));
  const untouched = (c: PipelineCreator) => !c.review!.messaged && !c.call_at && c.stage !== "call_booked";
  const shown = inDecision.filter((c) => (!source || c.source === source) && (!fresh || untouched(c)));
  const sources = Array.from(new Set(queue.map((c) => c.source))).sort();

  return (
    <div>
      {queueWarnings(run, now, (s) => SOURCE_LABEL[s] ?? s, when).map((w) => <ErrorBanner key={w}>{w}</ErrorBanner>)}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "0 0 4px" }}>
        {DECISIONS.map((d) => (
          <FilterPill key={d.key} label={d.label} count={queue.filter((c) => d.stages.includes(c.stage)).length} selected={decision === d.key} onClick={() => setDecision(d.key)} />
        ))}
        <span style={{ width: 1, alignSelf: "stretch", background: "var(--line)", margin: "0 4px" }} />
        {sources.map((s) => (
          <FilterPill key={s} label={SOURCE_LABEL[s] ?? s} count={inDecision.filter((c) => c.source === s).length} selected={source === s} onClick={() => setSource(source === s ? null : s)} />
        ))}
        <FilterPill label="Not contacted yet" count={inDecision.filter(untouched).length} selected={fresh} onClick={() => setFresh(!fresh)} />
      </div>
      {run && (
        <p style={{ margin: "10px 0 0", font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
          Updated {when(run.finished_at)}. Refreshes about 8 AM and 8 PM when the PC is on and Claude is open.
          {run.backlog > 0 && ` ${run.backlog} more waiting to be graded.`}
        </p>
      )}
      {GROUPS.map((g) => {
        const people = shown.filter((c) => queueGroup(c) === g.key);
        if (!people.length) return null;
        return (
          <section key={g.key} aria-label={`${g.title}, ${people.length} people`}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "28px 0 12px" }}>
              <h3 style={{ margin: 0, font: "650 18px var(--font-ui)", color: "var(--ink)" }}>{g.title} <span style={{ fontVariantNumeric: "tabular-nums" }}>({people.length})</span></h3>
              <span style={{ font: "400 13px var(--font-ui)", color: "var(--ink-3)" }}>{g.note}</span>
            </div>
            <div style={{ display: "grid", gap: 12 }}>
              {people.map((c) => <ApplicantRow key={c.id} c={c} onPatch={(p) => onPatch(c, p)} onOpenVideo={(i) => onOpenVideo(c, i)} />)}
            </div>
          </section>
        );
      })}
      {!shown.length && (
        <InfoWell style={{ marginTop: 16 }}>
          {queue.length ? "Nobody matches these filters." : "No graded applicants yet. They show up here after the first refresh."}
        </InfoWell>
      )}
    </div>
  );
}
