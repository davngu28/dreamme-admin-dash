"use client";

/**
 * Creator Pipeline tab: every creator we are talking to about UGC or paid ad
 * videos, wherever we found them (Sideshift, Trybe, Kora, Instagram). The
 * default view is today's calls in time order: who they are, where they came
 * from, which program, and a few of their videos that play on hover.
 * Rows are loaded by DreamMe\Claude tools\creative-pipeline; only the rating,
 * verdict and notes are edited here.
 */

import * as React from "react";
import { PageHeader } from "./Shell";
import { useToast } from "./ui";
import { CategoryTag, ErrorBanner, FilterPill, InfoWell, Segmented, SourceTag, type Family } from "./porcelain";
import { useIsMobile } from "@/lib/useIsMobile";
import type { CreatorVideo, PipelineCreator, Stage } from "@/lib/creative-pipeline";

// Text over video is always light on a dark scrim, in both themes.
const SCRIM = "linear-gradient(to top, rgba(0,0,0,0.72), rgba(0,0,0,0))";
const BACKDROP = "rgba(20, 18, 16, 0.78)";
const ON_MEDIA = "#FFFFFF";

const SOURCE_LABEL: Record<string, string> = {
  sideshift: "Sideshift", trybe: "Trybe", kora: "Kora", instagram: "Instagram", tiktok: "TikTok", unknown: "Source unknown",
};
const STAGE_LABEL: Record<Stage, string> = {
  applied: "Applied", call_booked: "Call booked", yes: "Yes", maybe: "Maybe", passed: "Pass", no_show: "No-show",
};
const VERDICTS: { stage: Stage; family: Family }[] = [
  { stage: "yes", family: "success" },
  { stage: "maybe", family: "warning" },
  { stage: "passed", family: "neutral" },
  { stage: "no_show", family: "danger" },
];

type CreatorPatch = { stage?: Stage; rating?: number | null; notes?: string };
const RATINGS = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

const num = (n: number | null | undefined) =>
  n == null ? null : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n);
const PLATFORM: Record<string, [short: string, long: string]> = {
  tiktok: ["TikTok", "TikTok"], instagram: ["Insta", "Instagram"], facebook: ["FB", "Facebook"], youtube: ["YT", "YouTube"], upload: ["Portfolio", "Portfolio upload"],
};
const viewsLabel = (v: CreatorVideo) => (v.views ? `${num(v.views)} views` : "");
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

const linkStyle: React.CSSProperties = { font: "500 12.5px var(--font-ui)", color: "var(--accent-text)", textDecoration: "none" };

function VideoTile({ v, w, onOpen }: { v: CreatorVideo; w: number; onOpen: () => void }) {
  const ref = React.useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const src = v.preview_url || v.video_url;
  const start = () => {
    const el = ref.current;
    if (!el) return;
    setPlaying(true);
    el.play().catch(() => setPlaying(false));
  };
  const stop = () => {
    const el = ref.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    setPlaying(false);
  };
  return (
    <button
      type="button"
      onClick={onOpen}
      onMouseEnter={start}
      onMouseLeave={stop}
      onFocus={start}
      onBlur={stop}
      title={v.caption ?? undefined}
      aria-label={`Play video with sound${v.caption ? `: ${v.caption.slice(0, 80)}` : ""}`}
      style={{
        position: "relative", width: w, aspectRatio: "9 / 16", flex: "none", padding: 0, border: "1px solid var(--line)", borderRadius: 12,
        overflow: "hidden", background: "var(--bg-2)", cursor: "pointer",
        transform: playing ? "translateY(-2px)" : "none", boxShadow: playing ? "var(--shadow-lg)" : "var(--shadow-xs)",
        transition: "transform 180ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 180ms cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      {src ? (
        <video
          ref={ref}
          src={src}
          poster={v.thumbnail ?? undefined}
          muted
          loop
          playsInline
          preload={v.thumbnail ? "none" : "metadata"}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : v.thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={v.thumbnail} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      ) : null}
      <span
        style={{
          position: "absolute", left: 0, right: 0, bottom: 0, padding: "18px 8px 6px", background: SCRIM, color: ON_MEDIA,
          font: `600 ${w < 110 ? 10 : 11}px var(--font-ui)`, textAlign: "left", fontVariantNumeric: "tabular-nums", display: "flex", justifyContent: "space-between", gap: 4, whiteSpace: "nowrap",
        }}
      >
        <span>{viewsLabel(v)}</span>
        <span style={{ fontWeight: 500, opacity: 0.85 }}>{PLATFORM[v.platform]?.[0] ?? ""}</span>
      </span>
    </button>
  );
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
  const [notes, setNotes] = React.useState(c.notes ?? "");
  React.useEffect(() => setNotes(c.notes ?? ""), [c.notes]);
  const st = callState(c, now);
  const tracks = c.track === "both" ? ["paid_ads", "ugc"] : c.track ? [c.track] : [];
  const handleLinks = [
    c.handles?.tiktok && { label: `TikTok @${c.handles.tiktok}`, href: `https://www.tiktok.com/@${c.handles.tiktok}` },
    c.handles?.instagram && { label: `Instagram @${c.handles.instagram}`, href: `https://www.instagram.com/${c.handles.instagram}/` },
  ].filter(Boolean) as { label: string; href: string }[];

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
          <SourceTag size={10.5}>{SOURCE_LABEL[c.source] ?? c.source}</SourceTag>
          {tracks.map((t) => (
            <CategoryTag key={t} family={t === "paid_ads" ? "accent" : "info"} size={10.5}>{t === "paid_ads" ? "Paid ads" : "UGC"}</CategoryTag>
          ))}
          {!tracks.length && <CategoryTag family="neutral" size={10.5}>Program not set</CategoryTag>}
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
        <div style={{ marginTop: 8, display: "flex", gap: 14, flexWrap: "wrap" }}>
          {handleLinks.map((h) => <a key={h.href} href={h.href} target="_blank" rel="noreferrer" style={linkStyle}>{h.label}</a>)}
          {c.source_url && <a href={c.source_url} target="_blank" rel="noreferrer" style={linkStyle}>Open in {SOURCE_LABEL[c.source] ?? "source"}</a>}
        </div>
        <div style={{ marginTop: 14, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {VERDICTS.map(({ stage, family }) => {
            const on = c.stage === stage;
            return (
              <button
                key={stage}
                type="button"
                aria-pressed={on}
                onClick={() => onPatch({ stage: on ? (c.call_at ? "call_booked" : "applied") : stage })}
                style={{
                  font: "600 12.5px var(--font-ui)", borderRadius: 10, padding: "6px 13px", cursor: "pointer",
                  background: on ? `var(--${family}-soft)` : "var(--surface)", color: on ? `var(--${family}-text)` : "var(--ink-2)",
                  border: `1px solid ${on ? `var(--${family})` : "var(--line)"}`,
                }}
              >
                {STAGE_LABEL[stage]}
              </button>
            );
          })}
          <input
            value={notes}
            placeholder="Notes from the call"
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== (c.notes ?? "") && onPatch({ notes })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-label={`Notes for ${c.name}`}
            style={{ flex: "1 1 220px", minWidth: 160, font: "400 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "7px 10px" }}
          />
        </div>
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

export function CreatorPipeline() {
  const [creators, setCreators] = React.useState<PipelineCreator[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [view, setView] = React.useState("today");
  const [stage, setStage] = React.useState<Stage | "all">("all");
  const [source, setSource] = React.useState("all");
  const [now, setNow] = React.useState(() => Date.now());
  const [viewer, setViewer] = React.useState<{ id: string; index: number } | null>(null);
  const toast = useToast();

  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/creative-pipeline", { cache: "no-store" });
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
        setCreators(j.creators);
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

  const all = creators ?? [];
  const today = new Date(now);
  const todays = all.filter((c) => c.call_at && sameDay(c.call_at, today));
  const nextId = todays.find((c) => !callState(c, now).done)?.id ?? null;
  const sources = Array.from(new Set(all.map((c) => c.source)));
  const filtered = all.filter((c) => (stage === "all" || c.stage === stage) && (source === "all" || c.source === source));
  const shown = view === "today" ? todays : filtered;
  const open = viewer ? all.find((c) => c.id === viewer.id) : null;
  const left = todays.filter((c) => !callState(c, now).done).length;
  const loadedAt = all.reduce((m, c) => (c.loaded_at > m ? c.loaded_at : m), "");

  return (
    <div>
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
              options={[
                { value: "today", label: `Calls today (${todays.length})` },
                { value: "all", label: `All creators (${all.length})` },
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
          {shown.length === 0 ? (
            <InfoWell>
              {view === "today"
                ? "No creator calls on the calendar today. Booked calls show up here with the creator's source, program and videos once they're loaded."
                : "No creators match these filters."}
            </InfoWell>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {shown.map((c) => (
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
        <Viewer creator={open} index={viewer.index} onClose={() => setViewer(null)} onIndex={(i) => setViewer({ id: open.id, index: i })} />
      )}
    </div>
  );
}
