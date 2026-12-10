/**
 * Where the creator tabs live after the Dec 10, 2026 swap:
 *   sidebar "Creators" (id `creators`): To review + Team.
 *   sidebar "Creator Pipeline" (id `creator-pipeline`): Calls, Inbox, Applicants, All creators, and the
 *   Instagram + TikTok database that used to be the sidebar Creators tab (view `database`).
 * Old links keep working: `?tab=creator-leads` opens the database inside the Pipeline, and
 * `?tab=creator-pipeline&view=team` opens Team in its new home. Pure, so it is tested.
 */

export const CREATORS_VIEWS = ["review", "team"] as const;
export type CreatorsView = (typeof CREATORS_VIEWS)[number];
export const PIPELINE_VIEWS = ["today", "inbox", "applicants", "all", "database"] as const;
export type PipelineView = (typeof PIPELINE_VIEWS)[number];

/** Tab ids that moved, and where they open now. */
const MOVED: Record<string, { tab: string; view: string }> = {
  "creator-leads": { tab: "creator-pipeline", view: "database" },
};

/** `?tab=` and `?view=` from a link -> the tab to open and the view inside it (null = the tab's default). */
export function resolveTabLink(tab: string | null, view: string | null): { tab: string | null; view: string | null } {
  if (!tab) return { tab: null, view: null };
  const moved = MOVED[tab];
  if (moved) return { tab: moved.tab, view: moved.view };
  // Team moved out of the Pipeline into the sidebar Creators tab.
  if (tab === "creator-pipeline" && view === "team") return { tab: "creators", view: "team" };
  if (tab === "creators") return { tab, view: (CREATORS_VIEWS as readonly string[]).includes(view ?? "") ? view : null };
  if (tab === "creator-pipeline") return { tab, view: (PIPELINE_VIEWS as readonly string[]).includes(view ?? "") ? view : null };
  return { tab, view: null };
}
