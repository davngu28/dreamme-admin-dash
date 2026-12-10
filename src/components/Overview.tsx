"use client";

/**
 * Overview — the landing screen. One question: is the business working right
 * now? Organic reach, the north-star trial-start number, today's outgoing
 * content, support load, paid, and whether the pipeline actually ran.
 *
 * Everything comes from a single GET /api/overview, because several of the
 * tables behind it (support_threads, social_posts, slideshow_batches) are
 * service-role only and have no anon read policy.
 */

import * as React from "react";
import type { DashId } from "./Shell";
import { PageHeader } from "./Shell";
import { Icons } from "./Icons";
import { useIsMobile } from "@/lib/useIsMobile";
import type { OverviewPayload } from "@/lib/overview";
import { DOUBLESPEED_PAUSED } from "@/lib/doublespeedPause";
import { Card, ErrorBanner, HeroCard, StatStrip } from "./porcelain";
import { ViewsPanel } from "./overview/ViewsPanel";
import { AttributionPanel } from "./overview/AttributionPanel";
import { MorningPanel } from "./overview/MorningPanel";
import { PaidPanel } from "./overview/PaidPanel";
import { MrrPanel } from "./overview/MrrPanel";
import { NeedsAttention } from "./overview/NeedsAttention";
import {
  OpsPanel,
  QueuePanel,
  SupportPanel,
  TodayPanel,
  TopPostsPanel,
} from "./overview/panels";
import { fmtMoney, fmtNum, fmtPct, relTime } from "./overview/shared";
import { ExperimentsPanel } from "./overview/ExperimentsPanel";
import { CompetitorsPanel } from "./overview/CompetitorsPanel";
import { CreatorsPanel } from "./overview/CreatorsPanel";
import { TRIAL_PANEL_ID, TrialInsightPanel, type TrialPanel } from "./overview/TrialInsightPanel";
import type { TrialInsights } from "@/lib/trial-insights";

const REFRESH_MS = 120_000;

/**
 * Sections the Overview can hide. Stored per browser; organic views and top
 * posts start hidden because Doublespeed is paused and they read stale.
 */
type SectionId =
  | "mrr"
  | "attribution"
  | "paid"
  | "competitors"
  | "experiments"
  | "creators"
  | "views"
  | "morning"
  | "today"
  | "queue"
  | "support"
  | "ops"
  | "topPosts";

const SECTION_LABELS: Record<SectionId, string> = {
  mrr: "MRR growth",
  attribution: "Where they heard about us",
  paid: "Paid",
  competitors: "Competitor ads",
  experiments: "Experiments",
  creators: "Creators",
  views: "Organic views",
  morning: "This morning’s posts",
  today: "Going out today",
  queue: "Account queue",
  support: "Support",
  ops: "Pipeline health",
  topPosts: "Top posts",
};

const DOUBLESPEED_ONLY = new Set<SectionId>(["morning", "today", "queue"]);
const SECTION_ORDER = (Object.keys(SECTION_LABELS) as SectionId[]).filter(
  (id) => !(DOUBLESPEED_PAUSED && DOUBLESPEED_ONLY.has(id)),
);
const DEFAULT_HIDDEN: SectionId[] = ["views", "topPosts"];
const HIDDEN_KEY = "dad.overview.hidden.v1";

function useHiddenSections() {
  const [hidden, setHidden] = React.useState<Set<SectionId>>(() => new Set(DEFAULT_HIDDEN));
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(HIDDEN_KEY);
      if (raw) {
        const ids = (JSON.parse(raw) as string[]).filter(
          (x): x is SectionId => x in SECTION_LABELS,
        );
        setHidden(new Set(ids));
      }
    } catch {
      // private window or blocked storage: keep the defaults
    }
  }, []);
  const toggle = React.useCallback((id: SectionId) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
      } catch {
        // not persisted, still applies for this visit
      }
      return next;
    });
  }, []);
  return { hidden, toggle };
}

function SectionsMenu({
  hidden,
  onToggle,
}: {
  hidden: Set<SectionId>;
  onToggle: (id: SectionId) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const hiddenCount = SECTION_ORDER.filter((id) => hidden.has(id)).length;
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          padding: "8px 14px",
          borderRadius: 999,
          border: "1px solid var(--line-2)",
          background: open ? "var(--neutral-soft)" : "transparent",
          font: "600 13px var(--font-ui)",
          color: "var(--ink-2)",
          cursor: "pointer",
          whiteSpace: "nowrap",
        }}
      >
        <Icons.Layers size={14} stroke="currentColor" />
        Sections{hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ""}
      </button>
      {open && (
        <div
          role="menu"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 6px)",
            zIndex: 30,
            minWidth: 240,
            background: "var(--surface)",
            border: "1px solid var(--line-2)",
            borderRadius: 12,
            boxShadow: "var(--shadow-card)",
            padding: 6,
          }}
        >
          <div
            style={{
              font: "650 10.5px var(--font-ui)",
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              color: "var(--ink-3)",
              padding: "6px 10px 4px",
            }}
          >
            Show on Overview
          </div>
          {SECTION_ORDER.map((id) => (
            <label
              key={id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 10px",
                borderRadius: 8,
                font: "500 13px var(--font-ui)",
                color: "var(--ink)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={!hidden.has(id)}
                onChange={() => onToggle(id)}
                style={{ accentColor: "var(--accent)", width: 15, height: 15, margin: 0 }}
              />
              {SECTION_LABELS[id]}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** Two columns on desktop, collapsing to one when a side has nothing shown. */
function TwoCol({
  left,
  right,
  isMobile,
}: {
  left: React.ReactNode[];
  right: React.ReactNode[];
  isMobile: boolean;
}) {
  const l = left.filter(Boolean);
  const r = right.filter(Boolean);
  if (l.length === 0 && r.length === 0) return null;
  const single = isMobile || l.length === 0 || r.length === 0;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: single ? "1fr" : "1fr 1fr",
        gap: single ? 0 : 24,
        alignItems: "start",
      }}
    >
      {l.length > 0 && <div style={{ minWidth: 0 }}>{l}</div>}
      {r.length > 0 && <div style={{ minWidth: 0 }}>{r}</div>}
    </div>
  );
}

/**
 * Manual poll. The screen already refreshes on a 2-minute timer, but trial
 * starts land in rc_events within seconds of happening, so when you're watching
 * the number you want it now rather than up to two minutes from now.
 */
function RefreshButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const [hover, setHover] = React.useState(false);
  return (
    <button
      onClick={onClick}
      disabled={busy}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 7,
        padding: "8px 14px",
        borderRadius: 999,
        border: `1px solid ${hover && !busy ? "var(--ink-4)" : "var(--line-2)"}`,
        background: hover && !busy ? "var(--neutral-soft)" : "transparent",
        font: "600 13px var(--font-ui)",
        color: busy ? "var(--ink-4)" : "var(--ink-2)",
        cursor: busy ? "default" : "pointer",
        transition: "background 140ms ease, border-color 140ms ease",
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          display: "inline-flex",
          animation: busy ? "spin 900ms linear infinite" : "none",
        }}
      >
        <Icons.Refresh size={14} stroke="currentColor" />
      </span>
      {busy ? "Refreshing…" : "Refresh"}
    </button>
  );
}

export function Overview({ onNavigate }: { onNavigate: (id: DashId) => void }) {
  const isMobile = useIsMobile();
  const [data, setData] = React.useState<OverviewPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [refreshing, setRefreshing] = React.useState(false);
  // Bumped by the Refresh button only: the Creators card has its own route and skips the 2-minute poll.
  const [refreshKey, setRefreshKey] = React.useState(0);
  const { hidden, toggle } = useHiddenSections();
  const show = (id: SectionId) => !hidden.has(id);
  // Clicking the yesterday tile or the today tile opens its panel under the row.
  const [trialPanel, setTrialPanel] = React.useState<TrialPanel | null>(null);
  const [insights, setInsights] = React.useState<TrialInsights | null>(null);
  const [insightsError, setInsightsError] = React.useState<string | null>(null);
  const togglePanel = (p: TrialPanel) => setTrialPanel((cur) => (cur === p ? null : p));

  // fresh: skip the server cache (Refresh button, after queuing posts). The
  // 2-minute poll reads the cached copy, which refreshes itself in the background.
  const load = React.useCallback(async (fresh = false) => {
    // Trial insights load beside the overview and never block it.
    fetch(fresh ? "/api/overview/trial-insights?fresh=1" : "/api/overview/trial-insights", { cache: "no-store" })
      .then((r) => r.json())
      .then((b: { ok: boolean; error?: string } & TrialInsights) => {
        if (!b.ok) throw new Error(b.error ?? "failed");
        setInsights(b);
        setInsightsError(null);
      })
      .catch((e) => setInsightsError(e instanceof Error ? e.message : String(e)));
    try {
      const res = await fetch(fresh ? "/api/overview?fresh=1" : "/api/overview", { cache: "no-store" });
      const body = (await res.json()) as
        | ({ ok: true } & OverviewPayload)
        | { ok: false; error: string };
      if (!body.ok) throw new Error(body.error);
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
    // Same pattern as App.tsx: skip polls while the tab is hidden, and catch
    // up the moment it comes back.
    const id = setInterval(() => {
      if (!document.hidden) load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const ns = data?.northStar ?? null;
  const rev = data?.revenue ?? null;

  // A new format the competitor card is already showing isn't repeated up here.
  // With the card hidden, or before its job has caught it, the alert stays.
  const inCard = new Set(
    show("competitors")
      ? (data?.competitors?.brands ?? []).flatMap((b) =>
          b.newFormats.map((f) => `competitor-format:${b.pageId}:${f.format}`),
        )
      : [],
  );
  const alerts = data?.urgent?.filter((a) => !inCard.has(a.id)) ?? null;

  return (
    <div>
      <PageHeader
        eyebrow="DreamMe"
        title="Overview"
        subtitle={
          data
            ? `Updated ${relTime(data.generatedAt)} · auto-refreshes every 2 min`
            : loading
              ? "Loading…"
              : undefined
        }
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <SectionsMenu hidden={hidden} onToggle={toggle} />
            <RefreshButton
              busy={refreshing}
              onClick={async () => {
                setRefreshing(true);
                setRefreshKey((k) => k + 1);
                try {
                  await load(true);
                } finally {
                  setRefreshing(false);
                }
              }}
            />
          </div>
        }
      />

      {error && <ErrorBanner>Couldn&apos;t load the overview — {error}</ErrorBanner>}
      {/* Section failures are listed in Needs attention; this is the fallback when that failed too. */}
      {data && data.urgent == null && data.errors.length > 0 && (
        <ErrorBanner>
          Some sections failed to load: {data.errors.join(" · ")}
        </ErrorBanner>
      )}

      {loading && !data ? (
        <Card>
          <div
            style={{
              font: "400 13px var(--font-ui)",
              color: "var(--ink-3)",
              padding: "20px 0",
              textAlign: "center",
            }}
          >
            Loading overview…
          </div>
        </Card>
      ) : (
        <>
          <NeedsAttention alerts={alerts} onNavigate={onNavigate} />

          {/* North star + the money numbers next to it. */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "1fr" : "minmax(230px, 1fr) 2.2fr",
              gap: 14,
              marginBottom: 4,
            }}
          >
            <HeroCard
              label="Trial starts · yesterday"
              value={ns?.trialStartsYesterday != null ? fmtNum(ns.trialStartsYesterday) : "—"}
              delta={
                ns?.deltaPct != null
                  ? `${ns.deltaPct > 0 ? "+" : ""}${ns.deltaPct.toFixed(1)}%`
                  : undefined
              }
              deltaUp={(ns?.deltaPct ?? 0) >= 0}
              spark={ns?.spark}
              onOpen={() => togglePanel("why")}
              open={trialPanel === "why"}
              openLabel="Why it moved"
              controls={TRIAL_PANEL_ID}
              note={
                ns?.stale
                  ? "No RevenueCat webhook events landed for yesterday — check the pipeline"
                  : ns?.avg7d != null
                    ? `vs ${ns.avg7d} avg over the prior 7 days`
                    : undefined
              }
            />
            <StatStrip
              minColWidth={isMobile ? 130 : 150}
              stats={[
                {
                  // The day basis lives in the label, not the note: days are
                  // Eastern rather than UTC (a UTC day would roll over at 8pm
                  // and look like a reset), and the note now has to carry the
                  // onboarding ratio instead. Mixpanel's project timezone is
                  // Eastern too, which is what makes that ratio valid.
                  label: "Trials today · ET",
                  value: ns?.trialStartsToday != null ? fmtNum(ns.trialStartsToday) : "—",
                  // StatStrip notes are nowrap + ellipsis in a ~124px cell
                  // (measured, and it is 124px on desktop too — the strip is
                  // four columns inside a narrow panel). "onboarding starts"
                  // needs 202px and "starts · ET" breaks the first time
                  // onboarding hits four digits, so this is the longest form
                  // that survives a spike day: 115px at 100.0% of 1,013.
                  // The pace estimate; the onboarding ratio moved into the panel.
                  // "on pace for 1,234" is 98px, inside the 124px cell.
                  note:
                    insights?.pace && !insights.pace.early
                      ? `on pace for ${fmtNum(insights.pace.projected)}`
                      : ns?.trialStartRatePct != null && ns.onboardingStartsToday != null
                        ? `${ns.trialStartRatePct}% of ${fmtNum(ns.onboardingStartsToday)} starts`
                        : "live",
                  onOpen: () => togglePanel("pace"),
                  open: trialPanel === "pace",
                  controls: TRIAL_PANEL_ID,
                },
                {
                  label: "MRR",
                  value: fmtMoney(rev?.mrr),
                  // Last complete day's change; the MRR growth card below has the rest.
                  delta:
                    data?.mrr?.lastDay != null
                      ? `${data.mrr.lastDay.change < 0 ? "−" : "+"}${fmtMoney(Math.abs(data.mrr.lastDay.change))}`
                      : undefined,
                  deltaFamily:
                    data?.mrr?.lastDay == null
                      ? undefined
                      : data.mrr.lastDay.change > 0
                        ? "success"
                        : data.mrr.lastDay.change < 0
                          ? "danger"
                          : "neutral",
                  note: data?.mrr?.d30 != null ? `${data.mrr.d30.pct >= 0 ? "+" : "−"}${Math.abs(data.mrr.d30.pct).toFixed(1)}% 30d` : undefined,
                },
                {
                  label: "Trials, 7d",
                  value: fmtNum(ns?.last7d),
                  note: "complete days",
                },
                { label: "Active subs", value: fmtNum(rev?.activeSubscriptions) },
              ]}
            />
          </div>

          {trialPanel && (
            <TrialInsightPanel
              panel={trialPanel}
              insights={insights}
              error={insightsError}
              onboardingToday={ns?.onboardingStartsToday ?? null}
            />
          )}

          {show("mrr") && <MrrPanel mrr={data?.mrr ?? null} />}

          {show("attribution") && (
            <AttributionPanel attribution={data?.attribution ?? null} />
          )}

          {show("paid") && (
            <PaidPanel paid={data?.paid ?? null} onOpen={() => onNavigate("marketing")} />
          )}

          {show("competitors") && (
            <CompetitorsPanel section={data?.competitors ?? null} onNavigate={onNavigate} />
          )}

          {/* What we're testing — a decision surface, so it sits with the money
              sections rather than down with the pipelines. */}
          {show("experiments") && (
            <ExperimentsPanel section={data?.experiments ?? null} onNavigate={onNavigate} />
          )}

          {show("creators") && <CreatorsPanel onNavigate={onNavigate} refreshKey={refreshKey} />}

          {show("views") && <ViewsPanel views={data?.views ?? null} />}

          {/* Did the machines run — sits under the reach numbers it feeds. */}
          {!DOUBLESPEED_PAUSED && show("morning") && (
            <MorningPanel morning={data?.morning ?? null} onQueued={() => load(true)} />
          )}

          <TwoCol
            isMobile={isMobile}
            left={
              DOUBLESPEED_PAUSED
                ? [
                    show("support") && (
                      <SupportPanel
                        key="support"
                        support={data?.support ?? null}
                        onOpen={() => onNavigate("support")}
                      />
                    ),
                  ]
                : [
                    show("today") && (
                      <TodayPanel
                        key="today"
                        today={data?.today ?? null}
                        onOpen={() => onNavigate("our-slideshows")}
                      />
                    ),
                    show("queue") && <QueuePanel key="queue" queue={data?.queue ?? null} />,
                  ]
            }
            right={[
              !DOUBLESPEED_PAUSED && show("support") && (
                <SupportPanel
                  key="support"
                  support={data?.support ?? null}
                  onOpen={() => onNavigate("support")}
                />
              ),
              show("ops") && <OpsPanel key="ops" ops={data?.ops ?? null} />,
            ]}
          />

          {show("topPosts") && <TopPostsPanel posts={data?.topPosts ?? null} />}

          {SECTION_ORDER.some((id) => hidden.has(id)) && (
            <div style={{ marginTop: 28, font: "400 12.5px var(--font-ui)", color: "var(--ink-3)" }}>
              Hidden:{" "}
              {SECTION_ORDER.filter((id) => hidden.has(id))
                .map((id) => SECTION_LABELS[id])
                .join(", ")}
              . Turn them back on from Sections at the top.
            </div>
          )}

          <div style={{ height: 40 }} />
        </>
      )}
    </div>
  );
}
