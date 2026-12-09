"use client";

/** Pieces shared by the Creator Pipeline rows (CreatorPipeline, CreatorApplicants). */

import * as React from "react";
import { CategoryTag, SourceTag, type Family } from "./porcelain";
import { ROSTER_STAGES, type CreatorVideo, type PipelineCreator, type Stage } from "@/lib/creative-pipeline";

// Text over video is always light on a dark scrim, in both themes.
export const SCRIM = "linear-gradient(to top, rgba(0,0,0,0.72), rgba(0,0,0,0))";
export const BACKDROP = "rgba(20, 18, 16, 0.78)";
export const ON_MEDIA = "#FFFFFF";

export const SOURCE_LABEL: Record<string, string> = {
  sideshift: "Sideshift", trybe: "Trybe", kora: "Kora", instagram: "Instagram", tiktok: "TikTok", unknown: "Source unknown",
};
export const STAGE_LABEL: Record<Stage, string> = {
  applied: "Applied", call_booked: "Call booked", yes: "Yes", maybe: "Maybe",
  signed: "Signed", video_in: "Video in", not_fit: "Not a fit", passed: "Pass", no_show: "No-show",
};
export const VERDICTS: { stage: Stage; family: Family }[] = [
  { stage: "yes", family: "success" },
  { stage: "maybe", family: "warning" },
  { stage: "passed", family: "neutral" },
  { stage: "no_show", family: "danger" },
];
/** Shown instead of Yes / Maybe / Pass once the call has happened. */
export const AFTER_CALL: { stage: Stage; family: Family }[] = [
  { stage: "signed", family: "success" },
  { stage: "video_in", family: "info" },
  { stage: "not_fit", family: "neutral" },
  { stage: "no_show", family: "danger" },
];


export type CreatorPatch = { stage?: Stage; rating?: number | null; notes?: string };
export const num = (n: number | null | undefined) =>
  n == null ? null : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n);
export const PLATFORM: Record<string, [short: string, long: string]> = {
  tiktok: ["TikTok", "TikTok"], instagram: ["Insta", "Instagram"], facebook: ["FB", "Facebook"], youtube: ["YT", "YouTube"], upload: ["Portfolio", "Portfolio upload"],
};
export const viewsLabel = (v: CreatorVideo) => (v.views ? `${num(v.views)} views` : "");

export const linkStyle: React.CSSProperties = { font: "500 12.5px var(--font-ui)", color: "var(--accent-text)", textDecoration: "none" };

export function VideoTile({ v, w, onOpen }: { v: CreatorVideo; w: number; onOpen: () => void }) {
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

export function SourceAndProgram({ c }: { c: PipelineCreator }) {
  const tracks = c.track === "both" ? ["paid_ads", "ugc"] : c.track ? [c.track] : [];
  return (
    <>
      <SourceTag size={10.5}>{SOURCE_LABEL[c.source] ?? c.source}</SourceTag>
      {tracks.map((t) => (
        <CategoryTag key={t} family={t === "paid_ads" ? "accent" : "info"} size={10.5}>{t === "paid_ads" ? "Paid ads" : "UGC"}</CategoryTag>
      ))}
      {!tracks.length && <CategoryTag family="neutral" size={10.5}>Program not set</CategoryTag>}
    </>
  );
}

export function ProfileLinks({ c }: { c: PipelineCreator }) {
  const links = [
    c.handles?.tiktok && { label: `TikTok @${c.handles.tiktok}`, href: `https://www.tiktok.com/@${c.handles.tiktok}` },
    c.handles?.instagram && { label: `Instagram @${c.handles.instagram}`, href: `https://www.instagram.com/${c.handles.instagram}/` },
    c.source_url && { label: `Open in ${SOURCE_LABEL[c.source] ?? "source"}`, href: c.source_url },
  ].filter(Boolean) as { label: string; href: string }[];
  return (
    <div style={{ marginTop: 8, display: "flex", gap: 14, flexWrap: "wrap" }}>
      {links.map((h) => <a key={h.href} href={h.href} target="_blank" rel="noreferrer" style={linkStyle}>{h.label}</a>)}
    </div>
  );
}

export function VerdictBar({ c, placeholder, onPatch }: { c: PipelineCreator; placeholder: string; onPatch: (patch: CreatorPatch) => void }) {
  const [notes, setNotes] = React.useState(c.notes ?? "");
  React.useEffect(() => setNotes(c.notes ?? ""), [c.notes]);
  const callOver = !!c.call_at && Date.parse(c.call_end_at ?? c.call_at) <= Date.now();
  const afterCall = callOver || ROSTER_STAGES.includes(c.stage);
  return (
    <div style={{ marginTop: 14, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      {(afterCall ? AFTER_CALL : VERDICTS.filter((v) => v.stage !== "no_show" || c.call_at)).map(({ stage, family }) => {
        const on = c.stage === stage;
        return (
          <button
            key={stage}
            type="button"
            aria-pressed={on}
            onClick={() => onPatch({ stage: on ? (afterCall ? "yes" : c.call_at ? "call_booked" : "applied") : stage })}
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
        placeholder={placeholder}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => notes !== (c.notes ?? "") && onPatch({ notes })}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        aria-label={`Notes for ${c.name}`}
        style={{ flex: "1 1 220px", minWidth: 160, font: "400 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "7px 10px" }}
      />
    </div>
  );
}
