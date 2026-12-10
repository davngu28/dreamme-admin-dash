"use client";

/**
 * Sidebar Creators tab (since Dec 10, 2026): the people making videos for us right now.
 *   To review: every video creators sent on Sideshift, Trybe and Kora, with Approve / Request changes / Reject.
 *   Team: who signed for paid ads or UGC, what they sent and who is waiting (moved here from the Creator Pipeline).
 * The Instagram + TikTok database that used to live here is now a view of the Creator Pipeline tab.
 */

import * as React from "react";
import { PageHeader } from "./Shell";
import { useToast } from "./ui";
import { Segmented } from "./porcelain";
import { CreatorReview, type DecideFn } from "./CreatorReview";
import { CreatorTeam } from "./CreatorTeam";
import { Viewer } from "./CreatorViewer";
import { reviewQueue, withDecisions, type Submission } from "@/lib/creator-review";
import type { CreatorsView } from "@/lib/creator-tabs";
import type { PipelineCreator } from "@/lib/creative-pipeline";
import type { TeamCheck, TeamMember } from "@/lib/creator-team";

async function getJson<T>(url: string, pick: (j: Record<string, unknown>) => T): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!j.ok) throw new Error(String(j.error ?? `HTTP ${res.status}`));
  return pick(j);
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CreatorsTab({ initialView, onReviewCount }: { initialView?: CreatorsView | null; onReviewCount?: (n: number) => void }) {
  const [view, setView] = React.useState<string>(initialView ?? "review");
  const [now, setNow] = React.useState(() => Date.now());
  const [subs, setSubs] = React.useState<Submission[] | null>(null);
  const [subsError, setSubsError] = React.useState<string | null>(null);
  const [team, setTeam] = React.useState<{ members: TeamMember[]; checks: TeamCheck[] } | null>(null);
  const [teamError, setTeamError] = React.useState<string | null>(null);
  const [cards, setCards] = React.useState<PipelineCreator[] | null>(null);
  const [viewer, setViewer] = React.useState<{ id: string; index: number; applicant?: boolean } | null>(null);
  const toast = useToast();

  const loadSubs = React.useCallback(async () => {
    try {
      setSubs(await getJson("/api/creator-submissions", (j) => j.submissions as Submission[]));
      setSubsError(null);
    } catch (e) {
      setSubsError(message(e));
    }
  }, []);

  React.useEffect(() => {
    loadSubs();
    getJson("/api/creator-team", (j) => ({ members: j.members as TeamMember[], checks: j.checks as TeamCheck[] }))
      .then((t) => { setTeam(t); setTeamError(null); })
      .catch((e) => setTeamError(message(e)));
    // Team rows take their two clips from the creator's pipeline card.
    getJson("/api/creative-pipeline", (j) => j.creators as PipelineCreator[]).then(setCards).catch(() => setCards([]));
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [loadSubs]);

  const toReview = subs ? reviewQueue(subs, now).to_review.length : null;
  React.useEffect(() => { if (toReview != null) onReviewCount?.(toReview); }, [toReview, onReviewCount]);

  const decide: DecideFn = async (s, decision, note) => {
    const same = (x: Submission) => x.source === s.source && x.submission_id === s.submission_id;
    try {
      const res = await fetch("/api/creator-submissions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: s.source, submission_id: s.submission_id, decision, note }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; submission?: Submission };
      if (!j.ok || !j.submission) return j.error ?? `Couldn't save (HTTP ${res.status}). Try again.`;
      setSubs((all) => all && all.map((x) => (same(x) ? j.submission! : x)));
      return null;
    } catch (e) {
      console.error("creator-submissions save failed", e);
      toast(`Couldn't save that for ${s.creator_name}. Try again.`);
      return "Couldn't reach the dashboard. Try again.";
    }
  };

  const saveTeamNote = async (m: TeamMember, note: string | null) => {
    const same = (x: TeamMember) => x.source === m.source && x.member_id === m.member_id && x.team === m.team;
    const apply = (n: string | null) => setTeam((t) => t && { ...t, members: t.members.map((x) => (same(x) ? { ...x, note: n } : x)) });
    apply(note);
    try {
      const res = await fetch("/api/creator-team", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: m.source, member_id: m.member_id, team: m.team, note }) });
      const j = await res.json().catch(() => ({}));
      if (!j.ok) throw new Error(String(j.error ?? res.status));
    } catch (e) {
      apply(m.note);
      console.error("creator-team note save failed", e);
      toast(`Couldn't save the note for ${m.name}. Try again.`);
    }
  };

  const byId = new Map((cards ?? []).map((c) => [c.id, c]));
  // Decisions made here move videos out of "to review" on the Team list too, before the next refresh.
  const members = team ? withDecisions(team.members, subs ?? []) : null;
  const openRow = viewer ? byId.get(viewer.id) : null;
  const open = openRow && viewer?.applicant && openRow.review ? { ...openRow, videos: openRow.review.videos } : openRow;

  return (
    <div>
      <PageHeader title="Creators" subtitle="Videos creators sent you, and who's making paid ads and UGC for us" />
      <div style={{ margin: "0 0 18px" }}>
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: "review", label: `To review${toReview == null ? "" : ` (${toReview})`}` },
            { value: "team", label: "Team" },
          ]}
        />
      </div>
      {view === "team" ? (
        <CreatorTeam
          members={members}
          checks={team?.checks ?? []}
          error={teamError}
          now={now}
          act={{
            card: (m) => (m.pipeline_id ? byId.get(m.pipeline_id) : undefined),
            onOpenVideo: (c, index, applicant) => setViewer({ id: c.id, index, applicant }),
            onNote: saveTeamNote,
          }}
        />
      ) : (
        <CreatorReview submissions={subs} error={subsError} now={now} onDecide={decide} />
      )}
      {open && viewer && (
        <Viewer creator={open} index={viewer.index} onClose={() => setViewer(null)} onIndex={(i) => setViewer({ ...viewer, index: i })} />
      )}
    </div>
  );
}
