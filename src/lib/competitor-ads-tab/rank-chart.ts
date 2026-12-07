/**
 * Geometry for the Ads view's Chart layout: rank (best at the top) against
 * days live. Pure, so the drawing and the pointer agree on where a dot is.
 *
 * The first 30 days take most of the width because most ads are younger than
 * that; older ads share a column on the right with its own scale. 30 days is
 * also where the tab starts calling an ad long-running.
 */

import { inSet } from "./filters";
import { SIGNALS, type AdView } from "./logic";

export const SPLIT_DAYS = 30;
/** Ranks below this are left off: that far down, the order says little. */
export const MAX_RANK = 100;
const OLD_SHARE = 0.24;

export type DotGroup = "breakout" | "lasting" | "other";
export interface Dot {
  ad: AdView;
  rank: number;
  days: number;
  group: DotGroup;
  x: number;
  y: number;
}
export interface RankChart {
  dots: Dot[];
  /** Ranked ads below MAX_RANK, not drawn. */
  hidden: number;
  yTicks: { value: number; y: number }[];
  xTicks: { label: string; x: number }[];
  /** Where the over-30-days column starts; null when the brand has none. */
  splitX: number | null;
  plot: { left: number; right: number; top: number; bottom: number };
  yOf: (rank: number) => number;
}

/**
 * Breakouts as in the Breakouts set. "lasting" is the Long-running set plus ads
 * that have held the top 20 for a week, so a 17-day-old #1 isn't "other".
 * An ad that is both is drawn as a breakout: the climb is the news.
 */
export const groupOf = (a: AdView): DotGroup => {
  if (inSet(a, "rising")) return "breakout";
  const holding = a.rank.now != null && a.rank.now <= SIGNALS.topRank && (a.top20?.days ?? 0) >= SIGNALS.persistDays;
  return holding || inSet(a, "lasting") ? "lasting" : "other";
};

/**
 * `brandAds` (every live ad of the brand) sets the scales, so filtering hides
 * dots without moving the ones that stay.
 */
export function buildRankChart(shown: AdView[], brandAds: AdView[], width: number, height: number): RankChart {
  const plot = { left: 40, right: width - 12, top: 30, bottom: height - 40 };
  const inRange = (a: AdView) => a.rank.now != null && a.rank.now <= MAX_RANK && a.runDays != null;
  const scale = brandAds.filter(inRange);
  const worst = Math.max(10, ...scale.map((a) => a.rank.now!));
  const lowest = Math.min(MAX_RANK, Math.ceil(worst / 10) * 10);
  const oldest = Math.max(0, ...scale.map((a) => a.runDays!));
  const hasOld = oldest > SPLIT_DAYS;
  const w = plot.right - plot.left;
  const splitX = hasOld ? plot.right - w * OLD_SHARE : null;
  const youngEnd = splitX != null ? splitX - 14 : plot.right - 8;
  const youngStart = plot.left + 10;
  const oldStart = (splitX ?? 0) + 16;
  const oldEnd = plot.right - 10;

  const yOf = (rank: number) => plot.top + ((rank - 1) / (lowest - 1)) * (plot.bottom - plot.top);
  const xOf = (days: number) =>
    days <= SPLIT_DAYS ? youngStart + (days / SPLIT_DAYS) * (youngEnd - youngStart) : oldStart + ((days - SPLIT_DAYS) / Math.max(1, oldest - SPLIT_DAYS)) * (oldEnd - oldStart);

  const dots = shown
    .filter(inRange)
    .map((ad) => ({ ad, rank: ad.rank.now!, days: ad.runDays!, group: groupOf(ad), x: xOf(ad.runDays!), y: yOf(ad.rank.now!) }))
    .sort((a, b) => a.rank - b.rank);

  const steps = lowest > 50 ? [1, 20, 40, 60, 80, 100] : [1, 10, 20, 30, 40, 50];
  const xTicks = [0, 10, 20, 30].map((d) => ({ label: String(d), x: xOf(d) }));
  if (hasOld) xTicks.push({ label: String(oldest), x: xOf(oldest) });

  return {
    dots,
    hidden: shown.filter((a) => a.rank.now != null && a.rank.now > MAX_RANK).length,
    yTicks: steps.filter((v) => v <= lowest).map((value) => ({ value, y: yOf(value) })),
    xTicks,
    splitX,
    plot,
    yOf,
  };
}

/** The dot closest to a point, within `reach` pixels. */
export function nearestDot(dots: Dot[], x: number, y: number, reach: number): Dot | null {
  let best: Dot | null = null;
  let bestD = reach * reach;
  for (const d of dots) {
    const dist = (d.x - x) ** 2 + (d.y - y) ** 2;
    if (dist <= bestD) {
      best = d;
      bestD = dist;
    }
  }
  return best;
}
