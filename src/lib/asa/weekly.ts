/**
 * Weekly Apple Ads report: pure logic, no I/O (builder: weekly-build.ts),
 * pinned by tests/asa-weekly.test.ts.
 *
 * Judged on cost per trial against the keep/stop bars (asa_tests, else the
 * defaults below), never on cost per install. Every line has a status that
 * keeps "not shown enough", "too little data" and "shown and failed" apart,
 * so a keyword that never served is not paused as a failure.
 *
 * Proposals are suggestions only. Nothing here changes Apple Ads; Claude
 * applies a proposal in a session once Dan says yes.
 */
import { addDays, humanReason, sumRows, type AsaCampaignRow, type AsaDailyRow, type AsaKeywordDailyRow, type AsaTest, type Totals } from "./logic";

export const DEFAULT_KEEP = 15; // $ per trial; the paid-ads bar is ~$15.30 a trial
export const DEFAULT_STOP = 25;
export const LOOKBACK_DAYS = 28;
export const MIN_IMPRESSIONS = 20; // under this in 28 days = not shown enough to judge
export const PAID_MATURE_DAYS = 9; // 7-day trial + 2 days for the renewal to land
export const PAID_WINDOW_DAYS = 56;

export type Role = "brand" | "competitor" | "niche" | "generic" | "other";
export type LineStatus = "off" | "ended" | "not_serving" | "too_little_data" | "failing" | "in_between" | "working";

export interface TrialRow {
  day: string; // New York day of the trial start
  campaign_id: number | null;
  keyword: string | null;
  paid: boolean;
}
export interface KeywordInfo {
  keyword_id: number;
  campaign_id: number;
  keyword: string;
  match_type: string | null;
  status: string | null;
  bid: number | null;
}
export interface SearchTermInfo {
  campaign_id: number;
  keyword: string | null;
  search_term: string | null;
  impressions: number;
  taps: number;
  tap_installs: number;
  spend: number;
}

export interface Block extends Totals {
  trials: number;
  cost_per_trial: number | null;
}
export interface CampaignLine {
  campaign_id: number;
  name: string;
  role: Role;
  daily_budget: number | null;
  keep: number;
  stop: number;
  week: Block;
  last28: Block;
  capped_days_7: number;
  status: LineStatus;
  verdict: string;
}
export interface KeywordLine {
  keyword_id: number;
  campaign_id: number;
  campaign: string;
  keyword: string;
  match_type: string | null;
  bid: number | null;
  last28: Block;
  status: LineStatus;
}
export interface Proposal {
  scope: "campaign" | "keyword" | "search_term" | "structure";
  target: string;
  campaign: string | null;
  action: string;
  reason: string;
  tone: "success" | "warning" | "danger" | "info";
}
export interface WeeklyReport {
  version: 1;
  /** First Apple Ads trial seen in RevenueCat; trial-judged windows never start before it. */
  measured_since: string | null;
  week_start: string;
  week_end: string;
  generated_at: string;
  week: Block;
  prev_week: Block;
  paid: { from: string; to: string; trials: number; paid: number; rate: number | null; spend: number; cost_per_paid: number | null };
  campaigns: CampaignLine[];
  keywords: KeywordLine[];
  proposals: Proposal[];
  structure: { role: Role; label: string; campaigns: string[]; serving: boolean }[];
}

/** Monday..Sunday week that ended before `today` (a New York day). */
export function lastFullWeek(today: string): { start: string; end: string } {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const end = addDays(today, -(dow === 0 ? 7 : dow)); // the Sunday before today
  return { start: addDays(end, -6), end };
}

export function campaignRole(name: string): Role {
  const n = name.toLowerCase();
  if (/copycat|competitor|conquest/.test(n)) return "competitor";
  if (/drug|pet|niche/.test(n)) return "niche";
  if (/non.?brand|generic/.test(n)) return "generic";
  if (/brand/.test(n)) return "brand";
  return "other";
}

const ROLE_LABEL: Record<Role, string> = {
  brand: "Brand (people typing our name)",
  competitor: "Competitors and copycats",
  niche: "Niche (drug names, pet)",
  generic: "Generic (glp-1 tracker)",
  other: "Other",
};

const inRange = (d: string, from: string, to: string) => d >= from && d <= to;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function block(rows: Pick<AsaDailyRow, keyof Totals>[], trials: number): Block {
  const t = sumRows(rows);
  return { ...t, trials, cost_per_trial: trials > 0 ? round2(t.spend / trials) : null };
}

/**
 * The status of a campaign or keyword over the last 28 days. Order matters:
 * a line that was hardly shown is "not serving" even with spend, and a line
 * with little spend and few trials is "too little data", never "failing".
 */
export function lineStatus(b: Block, keep: number, stop: number, opts: { off?: boolean; ended?: boolean } = {}): LineStatus {
  if (opts.ended) return "ended";
  if (opts.off) return "off";
  if (b.impressions < MIN_IMPRESSIONS) return "not_serving";
  if (b.trials === 0 && b.spend >= 2 * keep) return "failing";
  if (b.trials < 3 && b.spend < 2 * keep) return "too_little_data";
  const cpt = b.cost_per_trial;
  if (cpt == null) return "too_little_data";
  if (cpt > stop) return "failing";
  if (cpt <= keep) return "working";
  return "in_between";
}

const money = (n: number) => `$${n.toFixed(2)}`;

function verdictText(s: LineStatus, b: Block, keep: number, stop: number, role: Role): string {
  switch (s) {
    case "off": return "";
    case "ended": return "";
    case "not_serving": return `Hardly shown: ${b.impressions} impressions in 28 days, too few to judge.`;
    case "too_little_data": return `Too little data: ${b.trials} trial${b.trials === 1 ? "" : "s"} on ${money(b.spend)} in 28 days.`;
    case "failing": return b.trials === 0
      ? `${money(b.spend)} in 28 days and no trials.`
      : `${money(b.cost_per_trial!)} a trial, above the ${money(stop)} stop line.`;
    case "in_between": return `${money(b.cost_per_trial!)} a trial, between keep (${money(keep)}) and stop (${money(stop)}).`;
    case "working": return role === "brand"
      ? `${money(b.cost_per_trial!)} a trial. Defends our name; most of these people were coming anyway.`
      : `${money(b.cost_per_trial!)} a trial, under the ${money(keep)} keep line.`;
  }
}

export function buildWeeklyReport(input: {
  weekStart: string;
  weekEnd: string;
  today: string;
  generatedAt: string;
  campaigns: AsaCampaignRow[];
  tests: AsaTest[];
  daily: AsaDailyRow[];
  keywordDaily: AsaKeywordDailyRow[];
  keywords: KeywordInfo[];
  searchTerms: SearchTermInfo[];
  trials: TrialRow[];
  /** First day an Apple Ads trial was ever attributed (New York day), or null if none yet. */
  measuredSince: string | null;
}): WeeklyReport {
  const { weekStart, weekEnd } = input;
  const from28 = addDays(weekEnd, -(LOOKBACK_DAYS - 1));
  const prevStart = addDays(weekStart, -7);
  const prevEnd = addDays(weekStart, -1);
  const last7From = weekStart;
  const live = input.campaigns.filter((c) => !c.deleted);
  const nameOf = (id: number) => live.find((c) => c.campaign_id === id)?.name ?? String(id);

  const trialsIn = (from: string, to: string, f: (t: TrialRow) => boolean = () => true) =>
    input.trials.filter((t) => inRange(t.day, from, to) && f(t)).length;
  const dailyIn = (from: string, to: string, f: (d: AsaDailyRow) => boolean = () => true) =>
    input.daily.filter((d) => inRange(d.day, from, to) && f(d));

  // Before the first attributed trial, spend bought trials we can't see, so
  // every window judged on trials starts no earlier than that day.
  const since = input.measuredSince;
  const clamp = (from: string) => (since && since > from ? since : from);
  const blockIn = (from: string, to: string, f: (d: { campaign_id: number | null }) => boolean = () => true): Block => {
    const a = clamp(from);
    if (a > to) return block([], 0);
    return block(dailyIn(a, to, f), trialsIn(a, to, f));
  };
  const week = blockIn(weekStart, weekEnd);
  const prev = blockIn(prevStart, prevEnd);

  // Paid: only trials old enough to have renewed.
  const paidTo = addDays(weekEnd, -PAID_MATURE_DAYS);
  const paidFrom = clamp(addDays(paidTo, -(PAID_WINDOW_DAYS - 1)));
  const matured = input.trials.filter((t) => inRange(t.day, paidFrom, paidTo));
  const paidN = matured.filter((t) => t.paid).length;
  const paidSpend = paidFrom > paidTo ? 0 : sumRows(dailyIn(paidFrom, paidTo)).spend;

  const proposals: Proposal[] = [];

  const campaigns: CampaignLine[] = live.map((c) => {
    const t = input.tests.find((x) => Number(x.campaign_id) === c.campaign_id);
    const keep = t ? Number(t.keep_cost_per_trial) : DEFAULT_KEEP;
    const stop = t ? Number(t.stop_cost_per_trial) : DEFAULT_STOP;
    const role = campaignRole(c.name);
    const mine = (d: { campaign_id: number | null }) => d.campaign_id === c.campaign_id;
    const wk = block(dailyIn(weekStart, weekEnd, mine), trialsIn(weekStart, weekEnd, mine));
    const l28 = blockIn(from28, weekEnd, mine);
    const cap = c.daily_budget ?? 0;
    const capped = cap > 0 ? dailyIn(last7From, weekEnd, mine).filter((d) => d.spend >= 0.95 * cap).length : 0;
    const reasons = c.serving_reasons ?? [];
    const ended = reasons.includes("CAMPAIGN_END_DATE_REACHED") || (!!c.end_time && Date.parse(c.end_time) < Date.parse(input.generatedAt));
    // On but held back by something other than its budget (no ad group on, no payment method...).
    const held = c.status === "ENABLED" && c.serving_status === "NOT_RUNNING" && !ended &&
      reasons.some((x) => x !== "DAILY_CAP_EXHAUSTED" && x !== "BUDGET_EXHAUSTED");
    const status = lineStatus(l28, keep, stop, { off: c.status !== "ENABLED" || held, ended });
    const verdict = held ? `On hold: ${reasons.map(humanReason).join(", ")}.` : verdictText(status, l28, keep, stop, role);
    const line: CampaignLine = {
      campaign_id: c.campaign_id, name: c.name, role, daily_budget: c.daily_budget, keep, stop,
      week: wk, last28: l28, capped_days_7: capped, status, verdict,
    };

    if (status === "working" && capped >= 3 && cap > 0) {
      proposals.push({
        scope: "campaign", target: c.name, campaign: c.name, tone: "success",
        action: `Raise the daily budget from $${cap} to $${Math.ceil(cap * 1.5)}`,
        reason: `${money(l28.cost_per_trial!)} a trial and it hit its cap on ${capped} of 7 days, so searches went unserved.`,
      });
    } else if (status === "failing") {
      proposals.push({
        scope: "campaign", target: c.name, campaign: c.name, tone: "danger",
        action: "Pause the campaign", reason: line.verdict,
      });
    }
    return line;
  });

  // Keywords: 28-day blocks, trials matched by campaign + keyword text.
  const keywordLines: KeywordLine[] = [];
  for (const k of input.keywords) {
    const camp = campaigns.find((c) => c.campaign_id === k.campaign_id);
    if (!camp || camp.status === "off" || camp.status === "ended" || k.status !== "ACTIVE") continue;
    const kFrom = clamp(from28);
    const rows = input.keywordDaily.filter((d) => d.keyword_id === k.keyword_id && inRange(d.day, kFrom, weekEnd));
    const kw = k.keyword.trim().toLowerCase();
    const trials = trialsIn(kFrom, weekEnd, (t) => t.campaign_id === k.campaign_id && (t.keyword ?? "").trim().toLowerCase() === kw);
    const b = block(rows, trials);
    const status = lineStatus(b, camp.keep, camp.stop);
    keywordLines.push({
      keyword_id: k.keyword_id, campaign_id: k.campaign_id, campaign: camp.name, keyword: k.keyword,
      match_type: k.match_type, bid: k.bid, last28: b, status,
    });
    const bid = k.bid ?? 0;
    if (status === "failing") {
      proposals.push({
        scope: "keyword", target: k.keyword, campaign: camp.name, tone: "danger",
        action: "Pause this keyword",
        reason: b.trials === 0 ? `${money(b.spend)} and ${b.taps} taps in 28 days, no trials.` : `${money(b.cost_per_trial!)} a trial.`,
      });
    } else if (status === "working" && camp.role !== "brand" && b.trials >= 3 && b.cost_per_trial! <= camp.keep / 2 && bid > 0) {
      // Not on brand: most brand searchers come anyway, so a higher bid buys little.
      proposals.push({
        scope: "keyword", target: k.keyword, campaign: camp.name, tone: "success",
        action: `Raise the bid from $${bid.toFixed(2)} to $${(bid * 1.15).toFixed(2)}`,
        reason: `${money(b.cost_per_trial!)} a trial on ${b.trials} trials, well under the ${money(camp.keep)} keep line.`,
      });
    }
  }
  // Hardly-shown keywords: one grouped note per campaign, not a pause.
  for (const c of campaigns) {
    // Brand terms are searched rarely; a higher bid already failed to show "dreamme" (Nov 29).
    if (c.status === "off" || c.status === "ended" || c.role === "brand") continue;
    const quiet = keywordLines.filter((k) => k.campaign_id === c.campaign_id && k.status === "not_serving");
    if (quiet.length === 0) continue;
    const list = quiet.slice(0, 6).map((k) => `"${k.keyword}"`).join(", ") + (quiet.length > 6 ? ` and ${quiet.length - 6} more` : "");
    proposals.push({
      scope: "keyword", target: `${quiet.length} keyword${quiet.length === 1 ? "" : "s"}`, campaign: c.name, tone: "info",
      action: "Leave them, or try a 50% higher bid for one week",
      reason: `Under ${MIN_IMPRESSIONS} impressions in 28 days: ${list}. If a higher bid doesn't bring impressions, few people search them.`,
    });
  }

  // Search terms: winners to add as exact keywords, spenders with no installs as negatives.
  const exact = new Set(input.keywords.filter((k) => (k.match_type ?? "").toUpperCase() === "EXACT").map((k) => `${k.campaign_id}|${k.keyword.trim().toLowerCase()}`));
  for (const s of input.searchTerms) {
    const term = (s.search_term ?? "").trim().toLowerCase();
    if (!term) continue;
    if (s.tap_installs >= 2 && !exact.has(`${s.campaign_id}|${term}`)) {
      proposals.push({
        scope: "search_term", target: term, campaign: nameOf(s.campaign_id), tone: "success",
        action: "Add as an exact keyword",
        reason: `${s.tap_installs} installs from ${s.taps} taps, matched through ${s.keyword ? `"${s.keyword}"` : "Search Match"}.`,
      });
    } else if (s.spend >= 5 && s.tap_installs === 0) {
      proposals.push({
        scope: "search_term", target: term, campaign: nameOf(s.campaign_id), tone: "warning",
        action: "Add as a negative keyword", reason: `${money(s.spend)} spent, ${s.taps} taps, no installs.`,
      });
    }
  }

  // Structure: brand, competitor and niche lanes, each on and serving.
  const structure = (["brand", "competitor", "niche", "generic"] as Role[]).map((role) => {
    const cs = campaigns.filter((c) => c.role === role && c.status !== "off" && c.status !== "ended");
    return { role, label: ROLE_LABEL[role], campaigns: cs.map((c) => c.name), serving: cs.some((c) => c.status !== "not_serving") };
  });
  for (const s of structure) {
    if (s.role === "generic") continue;
    if (s.campaigns.length === 0) {
      proposals.push({ scope: "structure", target: s.label, campaign: null, tone: "info", action: "No campaign is on for this lane", reason: "Decide whether to start one." });
    } else if (!s.serving) {
      proposals.push({ scope: "structure", target: s.label, campaign: null, tone: "warning", action: "This lane is on but hardly shown", reason: `${s.campaigns.join(", ")}: under ${MIN_IMPRESSIONS} impressions in 28 days.` });
    }
  }

  const order: Record<Proposal["tone"], number> = { danger: 0, warning: 1, success: 2, info: 3 };
  proposals.sort((a, b) => order[a.tone] - order[b.tone]);

  keywordLines.sort((a, b) => b.last28.spend - a.last28.spend || b.last28.impressions - a.last28.impressions);

  return {
    version: 1,
    measured_since: since,
    week_start: weekStart,
    week_end: weekEnd,
    generated_at: input.generatedAt,
    week,
    prev_week: prev,
    paid: {
      from: paidFrom, to: paidTo, trials: matured.length, paid: paidN,
      rate: matured.length > 0 ? paidN / matured.length : null,
      spend: paidSpend, cost_per_paid: paidN > 0 ? round2(paidSpend / paidN) : null,
    },
    campaigns: campaigns.sort((a, b) => b.last28.spend - a.last28.spend),
    keywords: keywordLines.slice(0, 40),
    proposals,
    structure,
  };
}
