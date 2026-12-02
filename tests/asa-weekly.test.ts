import { describe, expect, it } from "vitest";
import type { AsaCampaignRow, AsaDailyRow, AsaKeywordDailyRow } from "@/lib/asa/logic";
import { addDays } from "@/lib/asa/logic";
import { block, buildWeeklyReport, campaignRole, lastFullWeek, lineStatus, type KeywordInfo, type TrialRow } from "@/lib/asa/weekly";

const camp = (over: Partial<AsaCampaignRow> = {}): AsaCampaignRow => ({
  campaign_id: 1, name: "DreamMe Brand Defense", status: "ENABLED", serving_status: "RUNNING", display_status: "RUNNING",
  serving_reasons: [], daily_budget: 15, start_time: null, end_time: null, countries: ["US"], deleted: false, synced_at: "", ...over,
});
const day = (d: string, campaign_id: number, spend: number, impressions = 10): AsaDailyRow => ({ day: d, campaign_id, impressions, taps: 2, tap_installs: 1, view_installs: 0, spend });
const days = (end: string, n: number, f: (d: string) => AsaDailyRow) => Array.from({ length: n }, (_, i) => f(addDays(end, -i)));

describe("weekly report: dates and lanes", () => {
  it("picks the Monday-Sunday week before today", () => {
    expect(lastFullWeek("2026-12-07")).toEqual({ start: "2026-11-30", end: "2026-12-06" }); // Monday
    expect(lastFullWeek("2026-12-02")).toEqual({ start: "2026-11-23", end: "2026-11-29" }); // Wednesday
    expect(lastFullWeek("2026-12-06")).toEqual({ start: "2026-11-23", end: "2026-11-29" }); // Sunday: that week isn't over
  });
  it("sorts our campaign names into lanes", () => {
    expect(campaignRole("DreamMe Brand Defense")).toBe("brand");
    expect(campaignRole("NonBrand Drugs Exact (US)")).toBe("niche");
    expect(campaignRole("Pet Tracker + Copycats Exact (US)")).toBe("competitor");
    expect(campaignRole("DreamMe Search Results - GLP1 - NonBrand - Feb2026")).toBe("generic");
    expect(campaignRole("Generic GLP-1 Tracker Exact (US)")).toBe("generic");
  });
});

describe("weekly report: status keeps 'not shown' apart from 'failed'", () => {
  it("calls a hardly-shown line not serving even with some spend", () => {
    expect(lineStatus(block([day("2026-11-20", 1, 3, 4)], 0), 15, 25)).toBe("not_serving");
  });
  it("calls little spend and few trials too little data", () => {
    expect(lineStatus(block([day("2026-11-20", 1, 12, 300)], 0), 15, 25)).toBe("too_little_data");
    expect(lineStatus(block([day("2026-11-20", 1, 20, 300)], 2), 15, 25)).toBe("too_little_data");
  });
  it("fails a line that was shown, spent twice the keep bar and got nothing", () => {
    expect(lineStatus(block([day("2026-11-20", 1, 30, 300)], 0), 15, 25)).toBe("failing");
  });
  it("judges cost per trial against keep and stop", () => {
    expect(lineStatus(block([day("2026-11-20", 1, 40, 300)], 4), 15, 25)).toBe("working");
    expect(lineStatus(block([day("2026-11-20", 1, 60, 300)], 3), 15, 25)).toBe("in_between");
    expect(lineStatus(block([day("2026-11-20", 1, 90, 300)], 3), 15, 25)).toBe("failing");
  });
  it("puts paused and ended first", () => {
    const b = block([day("2026-11-20", 1, 90, 300)], 0);
    expect(lineStatus(b, 15, 25, { off: true })).toBe("off");
    expect(lineStatus(b, 15, 25, { ended: true })).toBe("ended");
  });
});

describe("weekly report: build", () => {
  const weekStart = "2026-11-23";
  const weekEnd = "2026-11-29";
  const base = {
    weekStart, weekEnd, today: "2026-12-02", generatedAt: "2026-12-02T13:30:00Z", tests: [],
    keywordDaily: [] as AsaKeywordDailyRow[], keywords: [] as KeywordInfo[], searchTerms: [],
    measuredSince: null as string | null,
  };

  it("never judges trials on spend from before the first attributed trial", () => {
    const daily = days(weekEnd, 80, (d) => day(d, 1, 4, 30));
    const r = buildWeeklyReport({ ...base, measuredSince: "2026-11-18", campaigns: [camp()], daily, trials: [] });
    expect(r.measured_since).toBe("2026-11-18");
    expect(r.campaigns[0].last28.spend).toBe(48); // Nov 18-29
    expect(r.prev_week.spend).toBe(20); // Nov 18-22, not Nov 16-22
    expect(r.paid.from).toBe("2026-11-18");
    expect(r.paid.spend).toBe(12); // Nov 18-20
  });

  it("proposes no bid changes on the brand lane", () => {
    const keywords: KeywordInfo[] = [{ keyword_id: 7, campaign_id: 1, keyword: "dreamme", match_type: "EXACT", status: "ACTIVE", bid: 2 }];
    const kd = days(weekEnd, 28, (d) => day(d, 1, 1, 50)).map((r): AsaKeywordDailyRow => ({ ...r, keyword_id: 7, ad_group_id: 1, keyword: "dreamme", match_type: "EXACT", bid: 2 }));
    const trials = Array.from({ length: 20 }, (_, i): TrialRow => ({ day: addDays(weekEnd, -i), campaign_id: 1, keyword: "dreamme", paid: false }));
    const r = buildWeeklyReport({ ...base, keywords, keywordDaily: kd, campaigns: [camp()], daily: days(weekEnd, 28, (d) => day(d, 1, 1, 50)), trials });
    expect(r.proposals.some((p) => p.scope === "keyword" && /bid/i.test(p.action))).toBe(false);
  });

  it("counts the week, the week before and paid only on matured trials", () => {
    const daily = days(weekEnd, 35, (d) => day(d, 1, 2, 30));
    const trials: TrialRow[] = [
      { day: "2026-11-24", campaign_id: 1, keyword: "dream me", paid: false }, // this week, too young to judge
      { day: "2026-11-25", campaign_id: 1, keyword: "dream me", paid: false },
      { day: "2026-11-17", campaign_id: 1, keyword: "dream me", paid: true }, // week before, matured
      { day: "2026-11-10", campaign_id: 1, keyword: "dreamme app", paid: false },
    ];
    const r = buildWeeklyReport({ ...base, campaigns: [camp()], daily, trials });
    expect(r.week.spend).toBe(14);
    expect(r.week.trials).toBe(2);
    expect(r.week.cost_per_trial).toBe(7);
    expect(r.prev_week.trials).toBe(1);
    expect(r.paid.to).toBe("2026-11-20");
    expect(r.paid.trials).toBe(2);
    expect(r.paid.paid).toBe(1);
    expect(r.campaigns[0].status).toBe("working");
  });

  it("proposes a bigger budget only for a working campaign that hit its cap", () => {
    const daily = days(weekEnd, 28, (d) => day(d, 1, 15, 50));
    const trials = Array.from({ length: 60 }, (_, i): TrialRow => ({ day: addDays(weekEnd, -(i % 28)), campaign_id: 1, keyword: null, paid: false }));
    const r = buildWeeklyReport({ ...base, campaigns: [camp()], daily, trials });
    expect(r.proposals.some((p) => p.action.startsWith("Raise the daily budget from $15 to $23"))).toBe(true);
  });

  it("never proposes pausing a keyword that was hardly shown", () => {
    const keywords: KeywordInfo[] = [{ keyword_id: 9, campaign_id: 2, keyword: "shotsy", match_type: "EXACT", status: "ACTIVE", bid: 3 }];
    const keywordDaily = [{ ...day("2026-11-25", 2, 2, 2), keyword_id: 9, ad_group_id: 1, keyword: "shotsy", match_type: "EXACT", bid: 3 }];
    const r = buildWeeklyReport({
      ...base, keywords, keywordDaily,
      campaigns: [camp({ campaign_id: 2, name: "Pet Tracker + Copycats Exact (US)", daily_budget: 5 })],
      daily: [day("2026-11-25", 2, 2, 2)], trials: [],
    });
    expect(r.keywords[0].status).toBe("not_serving");
    expect(r.proposals.some((p) => p.action === "Pause this keyword")).toBe(false);
    expect(r.proposals.some((p) => p.tone === "info" && p.reason.includes('"shotsy"'))).toBe(true);
  });

  it("pauses a keyword that was shown, spent and brought no trials", () => {
    const keywords: KeywordInfo[] = [{ keyword_id: 9, campaign_id: 3, keyword: "glp 1 tracker", match_type: "EXACT", status: "ACTIVE", bid: 4 }];
    const kd = days(weekEnd, 10, (d) => day(d, 3, 4, 80)).map((r): AsaKeywordDailyRow => ({ ...r, keyword_id: 9, ad_group_id: 1, keyword: "glp 1 tracker", match_type: "EXACT", bid: 4 }));
    const r = buildWeeklyReport({
      ...base, keywords, keywordDaily: kd,
      campaigns: [camp({ campaign_id: 3, name: "Generic GLP-1 Tracker Exact (US)", daily_budget: 50 })],
      daily: days(weekEnd, 10, (d) => day(d, 3, 4, 80)), trials: [],
    });
    expect(r.proposals.find((p) => p.scope === "keyword" && p.tone === "danger")?.action).toBe("Pause this keyword");
    expect(r.proposals.find((p) => p.scope === "campaign")?.action).toBe("Pause the campaign");
  });

  it("flags a lane that is on but hardly shown, and a missing lane", () => {
    const r = buildWeeklyReport({
      ...base,
      campaigns: [camp(), camp({ campaign_id: 2, name: "Pet Tracker + Copycats Exact (US)" })],
      daily: [...days(weekEnd, 28, (d) => day(d, 1, 2, 30)), day("2026-11-25", 2, 0.5, 2)], trials: [],
    });
    const s = r.proposals.filter((p) => p.scope === "structure");
    expect(s.find((p) => p.target.startsWith("Competitors"))?.action).toBe("This lane is on but hardly shown");
    expect(s.find((p) => p.target.startsWith("Niche"))?.action).toBe("No campaign is on for this lane");
  });

  it("treats an end date reached or an on-hold campaign as not live", () => {
    const r = buildWeeklyReport({
      ...base,
      campaigns: [
        camp({ campaign_id: 4, name: "NonBrand Drugs Exact (US)", serving_status: "NOT_RUNNING", serving_reasons: ["CAMPAIGN_END_DATE_REACHED"], end_time: "2026-12-02T04:59:00Z" }),
        camp({ campaign_id: 5, name: "DreamMe Search Results - GLP1 - NonBrand - Feb2026", serving_status: "NOT_RUNNING", serving_reasons: ["NO_AVAILABLE_AD_GROUPS"] }),
      ],
      daily: [], trials: [],
    });
    expect(r.campaigns.find((c) => c.campaign_id === 4)?.status).toBe("ended");
    const held = r.campaigns.find((c) => c.campaign_id === 5);
    expect(held?.status).toBe("off");
    expect(held?.verdict).toBe("On hold: no ad group is on.");
  });
});
