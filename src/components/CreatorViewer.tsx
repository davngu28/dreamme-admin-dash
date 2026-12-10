"use client";

/** Full-size player for a creator's saved videos (Creator Pipeline rows and Team rows). */

import * as React from "react";
import { BACKDROP, linkStyle, PLATFORM, viewsLabel } from "./creator-parts";
import type { PipelineCreator } from "@/lib/creative-pipeline";

export function Viewer({ creator, index, onClose, onIndex }: { creator: PipelineCreator; index: number; onClose: () => void; onIndex: (i: number) => void }) {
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
