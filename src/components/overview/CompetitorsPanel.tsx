"use client";

/**
 * Overview > Competitor ads: what changed at MeAgain and Shotsy since
 * yesterday. Written once a day by /api/cron/competitor-digest, so it says
 * which day it describes. Three questions, in order: which ads just reached
 * the top 20, are they trying a new format, and which formats get there (and
 * how fast). Counts, not rates: most formats have only a few winners.
 */

import * as React from "react";
import type { CompetitorSection } from "@/lib/competitor-digest";
import { daysPhrase, resultPhrase, type AdNote, type BrandResults } from "@/lib/competitor-ads-tab/format-results";
import { useIsMobile } from "@/lib/useIsMobile";
import type { DashId } from "../Shell";
import { Card, InfoWell, SectionHeader, fam } from "../porcelain";
import { EmptyState, GoToLink, fmtNum, relTime, shortDay } from "./shared";

const MAX_ADS = 4;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const small: React.CSSProperties = { font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)" };
const body: React.CSSProperties = { font: "400 13px/1.5 var(--font-ui)", color: "var(--ink-2)" };

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 20 }}>
      <h4 style={{ font: "600 13px/1.4 var(--font-ui)", color: "var(--ink-1)", margin: "0 0 6px" }}>{title}</h4>
      {children}
    </div>
  );
}

function AdRow({ ad }: { ad: AdNote }) {
  const speed =
    ad.daysTo == null
      ? ad.startedAt
        ? `running since ${shortDay(ad.startedAt.slice(0, 10))}`
        : null
      : ad.daysTo === 0
        ? "on launch day"
        : `${ad.daysTo} ${ad.daysTo === 1 ? "day" : "days"} after ${ad.copies > 1 ? "the video first ran" : "launch"}`;
  return (
    <li style={{ padding: "6px 0" }}>
      <a
        href={`https://www.facebook.com/ads/library/?id=${ad.adArchiveId}`}
        target="_blank"
        rel="noreferrer"
        style={{ font: "500 13px/1.45 var(--font-ui)", color: "var(--ink-1)", textDecorationColor: "var(--line-2)", textUnderlineOffset: 3, overflowWrap: "anywhere" }}
      >
        {ad.hook ?? "Ad with no text"}
      </a>
      <div style={small}>{[ad.label ? cap(ad.label) : "Format unknown (Meta hides the video)", speed].filter(Boolean).join(", ")}</div>
    </li>
  );
}

function FormatTable({ brand, isMobile }: { brand: BrandResults; isMobile: boolean }) {
  const won = brand.formats.filter((f) => f.reached);
  const none = brand.formats.filter((f) => !f.reached);
  const cell: React.CSSProperties = { ...body, padding: "7px 16px 7px 0", textAlign: "left", verticalAlign: "top", borderTop: "1px solid var(--line)" };
  const head: React.CSSProperties = { ...small, fontWeight: 500, padding: "0 16px 6px 0", textAlign: "left" };
  return (
    <>
      {won.length > 0 &&
        (isMobile ? (
          won.map((f) => (
            <div key={f.format} style={{ padding: "7px 0" }}>
              <div style={{ font: "500 13px/1.45 var(--font-ui)", color: "var(--ink-1)" }}>{cap(f.label)}</div>
              <div style={small}>{resultPhrase(f, true)}</div>
            </div>
          ))
        ) : (
          <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 720 }}>
            <thead>
              <tr>
                <th style={head}>Format</th>
                <th style={head}>Reached the top 20</th>
                <th style={head}>How long it took</th>
              </tr>
            </thead>
            <tbody>
              {won.map((f) => (
                <tr key={f.format}>
                  <td style={{ ...cell, fontWeight: 500, color: "var(--ink-1)" }}>{cap(f.label)}</td>
                  <td style={{ ...cell, fontVariantNumeric: "tabular-nums" }}>
                    {f.reached} of {fmtNum(f.launched)} ads
                  </td>
                  <td style={cell}>{f.daysTo.length ? cap(daysPhrase(f.daysTo)) : "Not known"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      {none.length > 0 && (
        <div style={{ ...small, marginTop: 8 }}>
          {won.length ? "None there yet: " : "No format has an ad there yet: "}
          {none.map((f) => `${f.label} (${f.launched})`).join(", ")}.
        </div>
      )}
    </>
  );
}

/** A brand with too few live ads to rank: what it launched, and what it kept. */
function unrankedLine(b: BrandResults): string {
  const top = [...b.formats].sort((x, y) => y.launched - x.launched).slice(0, 2);
  const live = b.formats.reduce((n, f) => n + f.live, 0);
  const launched = b.launched ? `They launched ${b.launched} since ${shortDay(b.since!)}${top.length ? `, mostly ${top.map((f) => `${f.label} (${f.launched})`).join(" and ")}` : ""}; ${live} of those still run.` : "";
  return `Only ${b.liveAds} ${b.liveAds === 1 ? "ad is" : "ads are"} live, too few for a top 20 to mean much. ${launched}`.trim();
}

export function CompetitorsPanel({ section, onNavigate }: { section: CompetitorSection | null; onNavigate: (id: DashId) => void }) {
  const isMobile = useIsMobile();
  const right = <GoToLink label="Open" onClick={() => onNavigate("competitor-ads")} />;
  if (!section) {
    return (
      <section>
        <SectionHeader family="info" icon="Trend" title="Competitor ads" right={right} />
        <EmptyState title="No check has run yet">It runs every morning. New formats and ads that reach the top 20 show here.</EmptyState>
      </section>
    );
  }
  const reached = section.brands.filter((b) => b.reachedToday.length);
  const fresh = section.brands.flatMap((b) => b.newFormats.map((f) => ({ b, f })));
  const hidden = section.brands.filter((b) => b.left.hidden);
  const behind = section.brands.filter((b) => b.rankDay !== section.day);
  const footnote = (
    <div style={{ ...small, marginTop: 18, maxWidth: "60ch" }}>
      Top 20 is Meta’s own order by impressions. Copies of one video count once, from the day the first copy launched.
      {hidden.map((b) => ` ${fmtNum(b.left.hidden)} ${b.brand} ads are left out of the formats because Meta hides their video${b.left.hiddenReached ? ` (${b.left.hiddenReached} of them reached the top 20)` : ""}.`)}
    </div>
  );
  return (
    <section>
      <SectionHeader
        family="info"
        icon="Trend"
        title="Competitor ads"
        meta={section.stopped ? "check has stopped" : `checked ${relTime(section.generatedAt)}`}
        right={right}
      />
      <Card>
        <div style={{ font: "600 14px/1.45 var(--font-ui)", color: "var(--ink-1)" }}>{section.headline}</div>

        {section.stopped && (
          <InfoWell style={{ marginTop: 14, color: fam("danger").text, background: fam("danger").soft }}>
            The daily check last ran {relTime(section.generatedAt)}, so “today” below means {shortDay(section.day)}.
          </InfoWell>
        )}
        {behind.length > 0 && (
          <InfoWell style={{ marginTop: 14 }}>
            {behind.map((b) => `${b.brand} had no ranks on ${shortDay(section.day)}${b.rankDay ? `; the newest are from ${shortDay(b.rankDay)}` : ""}.`).join(" ")}
          </InfoWell>
        )}

        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1.25fr)", columnGap: 40 }}>
          <div>
            {reached.map((b) => (
              <Block key={b.pageId} title={`New in ${b.brand}’s top 20`}>
                <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {b.reachedToday.slice(0, MAX_ADS).map((ad) => (
                    <AdRow key={ad.adArchiveId} ad={ad} />
                  ))}
                </ul>
                {b.reachedToday.length > MAX_ADS && <div style={small}>And {b.reachedToday.length - MAX_ADS} more.</div>}
              </Block>
            ))}

            <Block title="New formats">
              {fresh.length === 0 && <div style={body}>None in the last 30 days.</div>}
              {fresh.map(({ b, f }) => (
                <div key={b.pageId + f.format} style={{ padding: "6px 0" }}>
                  <div style={{ font: "500 13px/1.45 var(--font-ui)", color: "var(--ink-1)" }}>
                    {b.brand}: {f.label}
                  </div>
                  <div style={body}>
                    Started {shortDay(f.firstSeen.slice(0, 10))}. {resultPhrase(f, b.rankable)}
                  </div>
                  {f.example && <div style={{ ...small, overflowWrap: "anywhere" }}>Example: “{f.example.length > 120 ? `${f.example.slice(0, 119)}…` : f.example}”</div>}
                </div>
              ))}
            </Block>
            {!isMobile && footnote}
          </div>
          <div>
            {section.brands.map((b) =>
              b.rankable ? (
                <Block key={b.pageId} title={`Which formats work for ${b.brand}`}>
                  <div style={{ ...small, marginBottom: 8 }}>Ads launched since {shortDay(b.since!)}</div>
                  <FormatTable brand={b} isMobile={isMobile} />
                </Block>
              ) : (
                <Block key={b.pageId} title={b.brand}>
                  <div style={{ ...body, maxWidth: "75ch" }}>{unrankedLine(b)}</div>
                </Block>
              ),
            )}
            {isMobile && footnote}
          </div>
        </div>
      </Card>
    </section>
  );
}
