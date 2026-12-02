/**
 * Builds and saves the weekly Apple Ads report from the asa_* tables
 * (never calls Apple, never changes a campaign). Logic: ./weekly.ts.
 */
import { spGet, spPost } from "@/lib/support/db";
import { addDays, matchCampaign, type AsaCampaignRow, type AsaDailyRow, type AsaKeywordDailyRow, type AsaTest } from "./logic";
import { orgToday } from "./read";
import { buildWeeklyReport, lastFullWeek, LOOKBACK_DAYS, PAID_MATURE_DAYS, PAID_WINDOW_DAYS, type KeywordInfo, type SearchTermInfo, type TrialRow, type WeeklyReport } from "./weekly";

interface OutcomeRow {
  event_at: string;
  app_user_id: string | null;
  asa_campaign: string | null;
  asa_keyword: string | null;
  paid: boolean;
}

const num = <T extends object>(rows: T[], keys: (keyof T)[]): T[] =>
  rows.map((r) => {
    const o = { ...r } as Record<string, unknown>;
    for (const k of keys) if (o[k as string] != null) o[k as string] = Number(o[k as string]);
    return o as T;
  });

export async function computeWeeklyReport(opts: { weekStart?: string; now?: Date } = {}): Promise<WeeklyReport> {
  const now = opts.now ?? new Date();
  const today = orgToday(now);
  const wk = opts.weekStart ? { start: opts.weekStart, end: addDays(opts.weekStart, 6) } : lastFullWeek(today);
  // Earliest day any part of the report needs: the 56-day paid window that ends 9 days before the week ends.
  const from = [addDays(wk.start, -7), addDays(wk.end, -(LOOKBACK_DAYS - 1)), addDays(wk.end, -(PAID_MATURE_DAYS + PAID_WINDOW_DAYS))].sort()[0];

  const [campaigns, tests, daily, kwDaily, keywords, terms, outcomes, first] = await Promise.all([
    spGet<AsaCampaignRow[]>("asa_campaigns?select=*&order=campaign_id"),
    spGet<AsaTest[]>("asa_tests?select=*"),
    spGet<AsaDailyRow[]>(`asa_campaign_daily?select=day,campaign_id,impressions,taps,tap_installs,view_installs,spend&day=gte.${from}&day=lte.${wk.end}&order=day`),
    spGet<AsaKeywordDailyRow[]>(`asa_keyword_daily?select=day,keyword_id,campaign_id,ad_group_id,keyword,match_type,bid,impressions,taps,tap_installs,view_installs,spend&day=gte.${addDays(wk.end, -(LOOKBACK_DAYS - 1))}&day=lte.${wk.end}&impressions=gt.0&order=day`),
    spGet<KeywordInfo[]>("asa_keywords?select=keyword_id,campaign_id,keyword,match_type,status,bid&deleted=eq.false"),
    spGet<(SearchTermInfo & { window_end: string })[]>("asa_search_terms?select=campaign_id,keyword,search_term,impressions,taps,tap_installs,spend,window_end&order=spend.desc&limit=500"),
    // A day of slack on each side; trials are re-bucketed to New York days below.
    spGet<OutcomeRow[]>(`asa_trial_outcomes?select=event_at,app_user_id,asa_campaign,asa_keyword,paid&event_at=gte.${addDays(from, -1)}T00:00:00Z&event_at=lt.${addDays(wk.end, 2)}T00:00:00Z&order=event_at`),
    spGet<{ event_at: string }[]>("asa_trial_outcomes?select=event_at&order=event_at.asc&limit=1"),
  ]);
  // PostgREST returns at most 1,000 rows; a capped keyword fetch would make keywords look unshown.
  // Zero-impression rows are skipped above (they add nothing), which keeps this far below the cap.
  if (kwDaily.length >= 1000) throw new Error(`asa_keyword_daily returned ${kwDaily.length} rows and may be capped; page the fetch`);

  const campaignsN = num(campaigns, ["campaign_id", "daily_budget"]);
  const seen = new Set<string>();
  const trials: TrialRow[] = [];
  for (const o of outcomes) {
    const who = o.app_user_id ?? o.event_at;
    if (seen.has(who)) continue; // one trial per person
    seen.add(who);
    trials.push({ day: orgToday(new Date(o.event_at)), campaign_id: matchCampaign(o.asa_campaign, campaignsN), keyword: o.asa_keyword, paid: !!o.paid });
  }

  return buildWeeklyReport({
    weekStart: wk.start,
    weekEnd: wk.end,
    today,
    generatedAt: now.toISOString(),
    campaigns: campaignsN,
    tests: num(tests, ["campaign_id", "keep_cost_per_trial", "stop_cost_per_trial", "length_days"]),
    daily: num(daily, ["campaign_id", "impressions", "taps", "tap_installs", "view_installs", "spend"]),
    keywordDaily: num(kwDaily, ["campaign_id", "keyword_id", "ad_group_id", "impressions", "taps", "tap_installs", "view_installs", "spend", "bid"]),
    keywords: num(keywords, ["keyword_id", "campaign_id", "bid"]),
    searchTerms: num(terms, ["campaign_id", "impressions", "taps", "tap_installs", "spend"]),
    trials,
    measuredSince: first[0] ? orgToday(new Date(first[0].event_at)) : null,
  });
}

export async function saveWeeklyReport(r: WeeklyReport): Promise<void> {
  await spPost("asa_weekly_reports", [{ week_start: r.week_start, week_end: r.week_end, generated_at: r.generated_at, report: r }], {
    onConflict: "week_start",
    resolution: "merge",
  });
}

export async function listWeeklyReports(): Promise<{ week_start: string; week_end: string; generated_at: string }[]> {
  return spGet("asa_weekly_reports?select=week_start,week_end,generated_at&order=week_start.desc&limit=52");
}

export async function getWeeklyReport(weekStart?: string): Promise<WeeklyReport | null> {
  const q = weekStart
    ? `asa_weekly_reports?select=report&week_start=eq.${weekStart}&limit=1`
    : "asa_weekly_reports?select=report&order=week_start.desc&limit=1";
  const rows = await spGet<{ report: WeeklyReport }[]>(q);
  return rows[0]?.report ?? null;
}
