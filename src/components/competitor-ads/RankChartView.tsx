"use client";

/**
 * The Ads view's Chart layout: every ranked creative as a dot, delivery rank
 * up, days live across. One chart per brand, because a rank only means
 * something inside its own brand. The ad under the pointer shows beside the
 * chart (under it on a phone), so nothing hides behind a tooltip.
 *
 * Mouse: hover shows an ad, click opens it. Touch: tap shows it, the button
 * opens it. Keyboard: the chart is one stop, arrows walk the ads by rank,
 * Enter opens.
 */

import * as React from "react";
import { Button } from "../ui";
import { SIGNALS, type AdView } from "@/lib/competitor-ads-tab/logic";
import { MAX_RANK, buildRankChart, nearestDot, type Dot, type DotGroup } from "@/lib/competitor-ads-tab/rank-chart";
import { AdFrame, Empty, H2, MoveText, adHeadline, daysText, num, top20Text } from "./parts";

const FILL: Record<DotGroup, string> = { breakout: "var(--cat-1)", lasting: "var(--chart-line)", other: "var(--ink-4)" };
const GROUP_LABEL: Record<DotGroup, string> = { breakout: "Breakout", lasting: `Long-running, or ${SIGNALS.persistDays}+ days in the top ${SIGNALS.topRank}`, other: "Other ads" };

/** Breakouts are circles, long-running ads diamonds, the rest small circles, so color is never the only cue. */
function Mark({ group, x, y, on }: { group: DotGroup; x: number; y: number; on?: boolean }) {
  const ring = { stroke: on ? "var(--ink)" : "var(--surface)", strokeWidth: on ? 2 : 1.5 };
  if (group === "lasting") {
    const r = on ? 8.5 : 6.5;
    return <path d={`M${x},${y - r}L${x + r},${y}L${x},${y + r}L${x - r},${y}Z`} fill={FILL.lasting} {...ring} />;
  }
  return <circle cx={x} cy={y} r={group === "other" ? (on ? 6.5 : 4) : on ? 8 : 6} fill={FILL[group]} {...ring} />;
}

export function RankChartView({ all, shown, brands, isMobile, onOpen }: { all: AdView[]; shown: AdView[]; /** Brand names to draw, in order. */ brands: string[]; isMobile: boolean; onOpen: (a: AdView) => void }) {
  const withDots = brands.filter((b) => shown.some((a) => a.brand === b && a.rank.now != null));
  if (!withDots.length) return <Empty title="No ranked ads to draw">These ads have no rank today. Try Cards or List, or clear the filters.</Empty>;
  return (
    <div>
      <p style={{ margin: 0, maxWidth: 760, font: "400 14px/1.5 var(--font-ui)", color: "var(--ink-2)" }}>
        Higher means Meta shows the ad more. Further left means it is newer. Ads at the top left got there fastest.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 18px", marginTop: 10 }}>
        {(["breakout", "lasting", "other"] as const).map((g) => (
          <span key={g} style={{ display: "inline-flex", alignItems: "center", gap: 6, font: "400 13px var(--font-ui)", color: "var(--ink-2)" }}>
            <svg width={18} height={18} aria-hidden>
              <Mark group={g} x={9} y={9} />
            </svg>
            {GROUP_LABEL[g]}
          </span>
        ))}
      </div>
      {withDots.map((b) => (
        <BrandChart key={b} brand={b} titled={brands.length > 1} shown={shown.filter((a) => a.brand === b)} brandAds={all.filter((a) => a.brand === b)} isMobile={isMobile} onOpen={onOpen} />
      ))}
    </div>
  );
}

function BrandChart({ brand, titled, shown, brandAds, isMobile, onOpen }: { brand: string; titled: boolean; shown: AdView[]; brandAds: AdView[]; isMobile: boolean; onOpen: (a: AdView) => void }) {
  const boxRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(isMobile ? 340 : 800);
  React.useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = isMobile ? 400 : 520;
  const chart = React.useMemo(() => buildRankChart(shown, brandAds, width, height), [shown, brandAds, width, height]);
  const { dots, plot } = chart;
  const ranked = brandAds.filter((a) => a.rank.now != null).length;
  const showLine = ranked >= SIGNALS.minField;

  const [pickedId, setPickedId] = React.useState<string | null>(null);
  // Start on the best-ranked ad, and go back to it when a filter removes the picked one.
  const picked = dots.find((d) => d.ad.id === pickedId) ?? dots[0] ?? null;
  const pointer = React.useRef<string>("mouse");

  const at = (e: React.PointerEvent | React.MouseEvent, reach: number): Dot | null => {
    const r = boxRef.current!.getBoundingClientRect();
    return nearestDot(dots, e.clientX - r.left, e.clientY - r.top, reach);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!picked) return;
    const i = dots.indexOf(picked);
    const go = (n: number) => {
      e.preventDefault();
      setPickedId(dots[Math.min(dots.length - 1, Math.max(0, n))].ad.id);
    };
    if (e.key === "ArrowDown" || e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(dots.length - 1);
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(picked.ad);
    }
  };

  const axis: React.CSSProperties = { font: "400 12px var(--font-ui)", fill: "var(--ink-3)", fontVariantNumeric: "tabular-nums" };
  const named: React.CSSProperties = { font: "500 12px var(--font-ui)", fill: "var(--ink-2)" };

  return (
    <section aria-label={`${brand} ads by rank and days live`}>
      {titled ? <H2>{brand}</H2> : <div style={{ height: 16 }} />}
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 1fr) 236px", gap: isMobile ? 12 : 28, alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>
          <div
            ref={boxRef}
            role="group"
            tabIndex={dots.length ? 0 : -1}
            aria-label={`Chart of ${dots.length} ${brand} ads. Arrow keys move through the ads by rank, Enter opens one.`}
            className="cad-focus"
            onKeyDown={onKey}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse") return;
              const d = at(e, 26);
              if (d) setPickedId(d.ad.id);
            }}
            onPointerDown={(e) => {
              pointer.current = e.pointerType;
            }}
            onClick={(e) => {
              const d = at(e, pointer.current === "mouse" ? 26 : 34);
              if (!d) return;
              setPickedId(d.ad.id);
              if (pointer.current === "mouse") onOpen(d.ad);
            }}
            style={{ position: "relative", height, borderRadius: 10, cursor: "pointer" }}
          >
            <svg width={width} height={height} aria-hidden style={{ position: "absolute", inset: 0, display: "block" }}>
              {chart.yTicks.map((t) => (
                <g key={t.value}>
                  <line x1={plot.left} x2={plot.right} y1={t.y} y2={t.y} stroke={showLine && t.value === SIGNALS.topRank ? "var(--ink-3)" : "var(--chart-grid)"} strokeWidth={1} strokeDasharray={showLine && t.value === SIGNALS.topRank ? "4 4" : undefined} />
                  <text x={plot.left - 8} y={t.y + 4} textAnchor="end" style={axis}>
                    #{t.value}
                  </text>
                </g>
              ))}
              {chart.splitX != null && <line x1={chart.splitX} x2={chart.splitX} y1={4} y2={plot.bottom + 8} stroke="var(--line-2)" strokeWidth={1} />}
              {chart.splitX != null && (
                <>
                  <text x={plot.left} y={14} style={named}>
                    {isMobile ? "First 30 days" : "Live 30 days or less"}
                  </text>
                  <text x={plot.right} y={14} textAnchor="end" style={named}>
                    {isMobile ? "Over 30" : "Over 30 days"}
                  </text>
                </>
              )}
              {showLine && (
                <text x={(chart.splitX ?? plot.right) - 8} y={chart.yOf(SIGNALS.topRank) - 6} textAnchor="end" style={{ ...named, paintOrder: "stroke", stroke: "var(--bg)", strokeWidth: 4 }}>
                  Top {SIGNALS.topRank}
                </text>
              )}
              {chart.xTicks.map((t) => (
                <text key={t.label} x={t.x} y={plot.bottom + 20} textAnchor="middle" style={axis}>
                  {t.label}
                </text>
              ))}
              <text x={plot.left} y={height - 4} style={named}>
                Days live
              </text>
              {/* Grey first, then the two named groups, then the picked ad on top. */}
              {(["other", "lasting", "breakout"] as const).map((g) => dots.filter((d) => d.group === g && d !== picked).map((d) => <Mark key={d.ad.id} group={g} x={d.x} y={d.y} />))}
              {picked && <Mark group={picked.group} x={picked.x} y={picked.y} on />}
            </svg>
          </div>
          {chart.hidden > 0 && (
            <p style={{ margin: "6px 0 0", font: "400 12.5px var(--font-ui)", color: "var(--ink-2)" }}>
              {num(chart.hidden)} {chart.hidden === 1 ? "creative" : "creatives"} ranked below #{MAX_RANK} not shown.
            </p>
          )}
        </div>
        {picked ? <PickedAd dot={picked} isMobile={isMobile} onOpen={onOpen} /> : <p style={{ margin: 0, font: "400 13px/1.5 var(--font-ui)", color: "var(--ink-2)" }}>Every ad here ranks below #{MAX_RANK}.</p>}
      </div>
    </section>
  );
}

/** The picked ad: its creative, its hook and the numbers the dot stands for. */
function PickedAd({ dot, isMobile, onOpen }: { dot: Dot; isMobile: boolean; onOpen: (a: AdView) => void }) {
  const { ad } = dot;
  const t20 = top20Text(ad.top20);
  // A mouse opens an ad by clicking its dot (reaching for a button would cross other dots); touch needs the button.
  const [canHover, setCanHover] = React.useState(false);
  React.useEffect(() => setCanHover(window.matchMedia("(hover: hover)").matches), []);
  const frame: React.CSSProperties = { width: isMobile ? 92 : "100%", height: isMobile ? 164 : 300, objectFit: "contain", objectPosition: isMobile ? "top" : "center", borderRadius: 10, background: "var(--bg-2)", display: "block", flex: "none" };
  const rows: [string, string][] = [
    ["Days live", num(ad.runDays)],
    [`Days to top ${SIGNALS.topRank}`, t20.to],
    [`Days in top ${SIGNALS.topRank}`, t20.days],
  ];
  return (
    <div aria-live="polite" style={{ display: isMobile ? "flex" : "block", gap: 14, minWidth: 0 }}>
      <AdFrame
        src={ad.thumb}
        adArchiveId={ad.thumbFrom ?? ad.adArchiveId}
        style={frame}
        fallback={
          <span style={{ ...frame, display: "grid", placeItems: "center", padding: 12, boxSizing: "border-box", textAlign: "center", font: "400 12px/1.4 var(--font-ui)", color: "var(--ink-2)" }}>
            {ad.mediaType === "none" ? "Meta hides this ad unless you're logged in" : "No frame captured"}
          </span>
        }
      />
      <div style={{ minWidth: 0, flex: 1, marginTop: isMobile ? 0 : 12 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, fontVariantNumeric: "tabular-nums" }}>
          <span style={{ font: "650 20px var(--font-ui)", color: "var(--ink)" }}>#{dot.rank}</span>
          <span style={{ font: "400 13px var(--font-ui)" }}>
            <MoveText ad={ad} />
          </span>
        </div>
        {/* Room for three lines always, so the numbers below don't jump from ad to ad. */}
        <div style={{ minHeight: isMobile ? 0 : "4.2em", margin: "4px 0 10px", font: "500 13.5px/1.4 var(--font-ui)", color: "var(--ink)" }}>
          <span style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{adHeadline(ad)}</span>
        </div>
        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "1fr auto", gap: "5px 12px", font: "400 13px var(--font-ui)", fontVariantNumeric: "tabular-nums" }}>
          {rows.map(([k, v]) => (
            <React.Fragment key={k}>
              <dt style={{ color: "var(--ink-2)" }}>{k}</dt>
              <dd style={{ margin: 0, textAlign: "right", fontWeight: 600, color: "var(--ink)" }}>{v}</dd>
            </React.Fragment>
          ))}
        </dl>
        <div style={{ marginTop: 12 }}>
          {canHover ? (
            <span style={{ font: "400 12.5px var(--font-ui)", color: "var(--ink-2)" }}>Click the dot to open the ad</span>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => onOpen(ad)}>
              Open ad
            </Button>
          )}
        </div>
        <span className="sr-only" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>
          {GROUP_LABEL[dot.group]}, live {daysText(ad.runDays)}
        </span>
      </div>
    </div>
  );
}
