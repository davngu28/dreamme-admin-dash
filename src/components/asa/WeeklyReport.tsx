"use client";

/**
 * Weekly report on the Apple Ads tab (/api/asa/weekly, saved each Monday by
 * /api/cron/asa-weekly). Shows last week against the week before, how many
 * matured trials paid, each campaign's 28-day status, and proposed changes.
 * Proposals are suggestions: nothing here changes Apple Ads.
 */

import * as React from "react";
import { Button, useToast } from "../ui";
import { Icons } from "../Icons";
import { Card, SectionHeader, thStyle, fam, type Family } from "../porcelain";
import { int, pct, shortDate, tableCard, tdStyle, usd } from "../plan/format";
import type { LineStatus, Proposal, Role, WeeklyReport as Report } from "@/lib/asa/weekly";

interface Payload {
  ok: boolean;
  error?: string;
  weeks: { week_start: string; week_end: string; generated_at: string }[];
  report: Report | null;
}

const STATUS: Record<LineStatus, { label: string; family: Family }> = {
  working: { label: "Working", family: "success" },
  in_between: { label: "In between", family: "warning" },
  failing: { label: "Failing", family: "danger" },
  too_little_data: { label: "Too little data", family: "neutral" },
  not_serving: { label: "Hardly shown", family: "warning" },
  off: { label: "Off", family: "neutral" },
  ended: { label: "Ended", family: "neutral" },
};
const ROLE: Record<Role, string> = { brand: "Brand", competitor: "Competitors", niche: "Niche", generic: "Generic", other: "Other" };
const TONE: Record<Proposal["tone"], Family> = { danger: "danger", warning: "warning", success: "success", info: "info" };

const range = (a: string, b: string) => `${shortDate(a)} to ${shortDate(b)}`;

export function WeeklyReport() {
  const [data, setData] = React.useState<Payload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [week, setWeek] = React.useState<string>("");
  const [building, setBuilding] = React.useState(false);
  const toast = useToast();

  const load = React.useCallback(async (w: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/asa/weekly${w ? `?week=${w}` : ""}`, { cache: "no-store" });
      const body = (await res.json()) as Payload;
      if (!body.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    load(week);
  }, [load, week]);

  const build = async () => {
    setBuilding(true);
    try {
      const res = await fetch("/api/asa/weekly", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = await res.json();
      if (!body.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      toast(`Built the report for ${range(body.report.week_start, body.report.week_end)}`);
      setWeek("");
      await load("");
    } catch (e) {
      toast(`Couldn't build the report: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBuilding(false);
    }
  };

  const r = data?.report ?? null;
  const controls = (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      {data && data.weeks.length > 1 && (
        <select
          value={week || r?.week_start || ""}
          onChange={(e) => setWeek(e.target.value)}
          aria-label="Week"
          style={{ font: "500 13px var(--font-ui)", padding: "6px 10px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--ink)" }}
        >
          {data.weeks.map((w) => (
            <option key={w.week_start} value={w.week_start}>
              {range(w.week_start, w.week_end)}
            </option>
          ))}
        </select>
      )}
      <Button size="sm" variant="secondary" icon={<Icons.Refresh />} onClick={build} disabled={building}>
        {building ? "Building…" : "Rebuild last week"}
      </Button>
    </div>
  );

  return (
    <>
      <SectionHeader
        family="accent"
        icon="Clock"
        title="Weekly report"
        meta={r ? `${range(r.week_start, r.week_end)} · built Mondays` : "built Mondays"}
        right={controls}
        style={{ marginTop: 8 }}
      />
      {error && <Card><span style={{ color: fam("danger").text, font: "400 13.5px var(--font-ui)" }}>Couldn&apos;t load the weekly report: {error}</span></Card>}
      {!error && !data && <div style={{ height: 160, borderRadius: 16, background: "var(--bg-2)" }} aria-busy="true" />}
      {!error && data && !r && (
        <Card>
          <div style={{ font: "400 13.5px/1.5 var(--font-ui)", color: "var(--ink-2)", maxWidth: 640 }}>
            No report saved yet. The first one is built on Monday morning; Rebuild last week makes it now.
          </div>
        </Card>
      )}
      {r && <ReportBody r={r} />}
    </>
  );
}

function ReportBody({ r }: { r: Report }) {
  const w = r.week;
  const p = r.prev_week;
  const cpt = (b: Report["week"]) => (b.cost_per_trial != null ? `${usd(b.cost_per_trial)} each` : "no trials");
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Card>
        <div style={{ font: "650 17px/1.35 var(--font-ui)", color: "var(--ink)", textWrap: "balance" }}>
          {usd(w.spend)} spent, {int(w.trials)} trial{w.trials === 1 ? "" : "s"} ({cpt(w)})
        </div>
        <div style={{ font: "400 13.5px/1.55 var(--font-ui)", color: "var(--ink-2)", marginTop: 6, maxWidth: 760 }}>
          The week before: {usd(p.spend)}, {int(p.trials)} trial{p.trials === 1 ? "" : "s"} ({cpt(p)}). {int(w.impressions)} impressions, {int(w.taps)} taps and {int(w.tap_installs)} tap installs this week.
          {" "}
          {r.paid.trials > 0
            ? `Of ${int(r.paid.trials)} trials old enough to have paid (${range(r.paid.from, r.paid.to)}), ${int(r.paid.paid)} paid (${pct(r.paid.rate)})${r.paid.cost_per_paid != null ? `, ${usd(r.paid.cost_per_paid)} of spend per paying user` : ""}.`
            : `No trials from ${range(r.paid.from, r.paid.to)} are old enough to show who paid yet.`}
          {r.measured_since ? ` Apple Ads trials are tracked from ${shortDate(r.measured_since)}, so spend before then is left out of every cost per trial.` : ""}
        </div>

        <div style={{ font: "650 14px var(--font-ui)", color: "var(--ink)", margin: "20px 0 10px" }}>Proposed changes</div>
        {r.proposals.length === 0 ? (
          <div style={{ font: "400 13.5px var(--font-ui)", color: "var(--ink-2)" }}>Nothing to change this week.</div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {r.proposals.map((x, i) => (
              <ProposalLine key={i} p={x} />
            ))}
          </div>
        )}
        <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-2)", marginTop: 16 }}>
          Nothing here changes Apple Ads. Ask Claude to apply a change; it goes live only after you say yes.
        </div>
      </Card>

      <Card pad="0">
        <div style={tableCard}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 540 }}>
            <thead>
              <tr>
                <th style={thStyle("left")}>Campaign, last 28 days</th>
                <th style={thStyle("left")}>Lane</th>
                <th style={thStyle()}>Spend</th>
                <th style={thStyle()}>Trials</th>
                <th style={thStyle()}>Per trial</th>
              </tr>
            </thead>
            <tbody>
              {r.campaigns.map((c) => {
                const s = STATUS[c.status];
                return (
                  <tr key={c.campaign_id} style={{ verticalAlign: "top" }}>
                    <td style={{ ...tdStyle("left"), maxWidth: 420 }}>
                      <div style={{ color: "var(--ink)", fontWeight: 550 }}>{c.name}</div>
                      <div style={{ font: "400 12.5px/1.45 var(--font-ui)", color: "var(--ink-2)", marginTop: 2 }}>
                        <span style={{ color: s.family === "neutral" ? "var(--ink-2)" : fam(s.family).text, fontWeight: 600 }}>{s.label}</span>{c.verdict ? ` · ${c.verdict}` : ""}
                      </div>
                    </td>
                    <td style={{ ...tdStyle("left"), color: "var(--ink-2)" }}>{ROLE[c.role]}</td>
                    <td style={tdStyle()}>{usd(c.last28.spend)}</td>
                    <td style={tdStyle()}>{int(c.last28.trials)}</td>
                    <td style={tdStyle()}>{usd(c.last28.cost_per_trial)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function ProposalLine({ p }: { p: Proposal }) {
  const f = fam(TONE[p.tone]);
  const Icon = p.tone === "danger" ? Icons.Octagon : p.tone === "warning" ? Icons.TriAlert : p.tone === "success" ? Icons.Trend : Icons.InfoCircle;
  const where = p.scope === "structure" ? p.target : p.campaign && p.campaign !== p.target ? `${p.target} · ${p.campaign}` : p.target;
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
      <span style={{ color: f.solid, flex: "none", marginTop: 2 }}>
        <Icon size={16} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ font: "600 13.5px/1.4 var(--font-ui)", color: "var(--ink)" }}>
          {p.action}
          <span style={{ fontWeight: 400, color: "var(--ink-2)" }}> · {where}</span>
        </div>
        <div style={{ font: "400 13px/1.45 var(--font-ui)", color: "var(--ink-2)", marginTop: 2 }}>{p.reason}</div>
      </div>
    </div>
  );
}
