"use client";

import * as React from "react";
import type { Urgency } from "@/lib/errors/view";
import { URGENCY_LABEL, URGENCY_MEANING } from "@/lib/errors/urgency";

export const ago = (iso: string | null | undefined, now = Date.now()) => {
  if (!iso) return "never";
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
};

export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export const n = (v: number) => v.toLocaleString("en-US");

/** "com.dreamme.app@1.5.9+1.0.95" -> "1.5.9 (1.0.95)" */
export const shortRelease = (r: string | null | undefined) => {
  if (!r) return "—";
  const m = r.match(/@([^+]+)(?:\+(.+))?$/);
  return m ? (m[2] ? `${m[1]} (${m[2]})` : m[1]) : r;
};

export const PLATFORM_LABEL: Record<string, string> = {
  javascript: "JavaScript",
  cocoa: "iOS native",
  java: "Android native",
  native: "Native",
  node: "Dashboard server",
};

/** Daily events as bars. Real counts, so the tallest bar is the busiest day. */
export function Bars({ values, height = 22, width = 84, highlightLast, fluid, label = "Daily events", max: sharedMax }: { values: number[]; height?: number; width?: number; highlightLast?: boolean; fluid?: boolean; label?: string; max?: number }) {
  // sharedMax puts several rows on one scale, so their bars can be compared.
  const max = Math.max(1, sharedMax ?? 0, ...values);
  const gap = 1.5;
  const w = (width - gap * (values.length - 1)) / values.length;
  return (
    <svg
      width={fluid ? "100%" : width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={fluid ? "none" : undefined}
      role="img"
      aria-label={`${label}: ${values.join(", ")}`}
      style={{ display: "block" }}
    >
      {values.map((v, i) => {
        const h = v === 0 ? 1.5 : Math.max(2, (v / max) * height);
        const last = i === values.length - 1;
        return (
          <rect
            key={i}
            x={i * (w + gap)}
            y={height - h}
            width={w}
            height={h}
            rx={1}
            fill={v === 0 ? "var(--line-2)" : last && highlightLast ? "var(--danger)" : "var(--chart-bar)"}
          />
        );
      })}
    </svg>
  );
}

const URGENCY_STYLE: Record<Urgency, React.CSSProperties> = {
  urgent: { background: "var(--danger)", color: "var(--on-solid)" },
  soon: { background: "var(--warning-soft)", color: "var(--warning-text)" },
  later: { background: "var(--neutral-soft)", color: "var(--neutral-text)" },
  none: { background: "transparent", color: "var(--ink-3)", boxShadow: "inset 0 0 0 1px var(--line-2)" },
};

/**
 * The urgency grade of an issue. The one filled label in the list on purpose:
 * it is what Dan scans for, and "Urgent" is the only solid one.
 */
export function UrgencyBadge({ grade, title }: { grade: Urgency; title?: string }) {
  return (
    <span
      title={title ?? `${URGENCY_LABEL[grade]}: ${URGENCY_MEANING[grade]}`}
      style={{ display: "inline-block", font: "650 11.5px/1 var(--font-ui)", padding: "5px 9px", borderRadius: 999, whiteSpace: "nowrap", ...URGENCY_STYLE[grade] }}
    >
      {URGENCY_LABEL[grade]}
    </span>
  );
}

/** Plain coloured words, not pills: they label, they don't do anything. */
export function Flag({ kind, children }: { kind: "danger" | "warning" | "info" | "neutral"; children: React.ReactNode }) {
  const color = { danger: "var(--danger-text)", warning: "var(--warning-text, var(--warning))", info: "var(--info)", neutral: "var(--ink-3)" }[kind];
  return <span style={{ font: "650 12px var(--font-ui)", color, whiteSpace: "nowrap" }}>{children}</span>;
}
