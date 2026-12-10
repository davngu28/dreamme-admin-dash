"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { ToastProvider } from "./ui";
import { Gate } from "./Gate";
import { NAV_ITEMS, Sidebar, visibleNavItems, type DashId } from "./Shell";
import {
  MobileTabBar,
  MobileScreenTitle,
  MoreSheet,
  tabForDash,
  type MobileTab,
} from "./MobileTabBar";
import { useIsMobile } from "@/lib/useIsMobile";
import { resolveTabLink, type CreatorsView, type PipelineView } from "@/lib/creator-tabs";
import { Overview } from "./Overview";
import { ComingSoon } from "./ComingSoon";
import { TweaksPanel, type Tweaks } from "./TweaksPanel";
import { API } from "@/lib/supabase";
import type { DashState } from "@/lib/types";

// Every tab but Overview loads its code when first opened, so the first page
// load downloads the landing screen instead of all ~30 tabs (it was one 1 MB
// chunk). ssr: false because App is client-only behind the Gate anyway.
function TabLoading() {
  return (
    <div style={{ padding: "40px 0", font: "400 13px var(--font-ui)", color: "var(--ink-3)" }}>Loading…</div>
  );
}
const ContentPipeline = dynamic(() => import("./ContentPipeline").then((m) => m.ContentPipeline), { ssr: false, loading: TabLoading });
const CaptionLibrary = dynamic(() => import("./CaptionLibrary").then((m) => m.CaptionLibrary), { ssr: false, loading: TabLoading });
const HookAnalytics = dynamic(() => import("./HookAnalytics").then((m) => m.HookAnalytics), { ssr: false, loading: TabLoading });
const SpyTool = dynamic(() => import("./SpyTool").then((m) => m.SpyTool), { ssr: false, loading: TabLoading });
const ViralSlideshows = dynamic(() => import("./ViralSlideshows").then((m) => m.ViralSlideshows), { ssr: false, loading: TabLoading });
const OurSlideshows = dynamic(() => import("./OurSlideshows").then((m) => m.OurSlideshows), { ssr: false, loading: TabLoading });
const SpendDashboard = dynamic(() => import("./SpendDashboard").then((m) => m.SpendDashboard), { ssr: false, loading: TabLoading });
const GrowthAI = dynamic(() => import("./GrowthAI").then((m) => m.GrowthAI), { ssr: false, loading: TabLoading });
const MarketingEfficiency = dynamic(() => import("./MarketingEfficiency").then((m) => m.MarketingEfficiency), { ssr: false, loading: TabLoading });
const SwitchbackTest = dynamic(() => import("./SwitchbackTest").then((m) => m.SwitchbackTest), { ssr: false, loading: TabLoading });
const TrialEmails = dynamic(() => import("./TrialEmails").then((m) => m.TrialEmails), { ssr: false, loading: TabLoading });
const Mmp = dynamic(() => import("./mmp/Mmp").then((m) => m.Mmp), { ssr: false, loading: TabLoading });
const AppleAds = dynamic(() => import("./asa/AppleAds").then((m) => m.AppleAds), { ssr: false, loading: TabLoading });
const AsoTab = dynamic(() => import("./aso/AsoTab").then((m) => m.AsoTab), { ssr: false, loading: TabLoading });
const CompetitorAdsTab = dynamic(() => import("./competitor-ads/CompetitorAdsTab").then((m) => m.CompetitorAdsTab), { ssr: false, loading: TabLoading });
const AprilPlan = dynamic(() => import("./plan/AprilPlan").then((m) => m.AprilPlan), { ssr: false, loading: TabLoading });
const Errors = dynamic(() => import("./errors/Errors").then((m) => m.Errors), { ssr: false, loading: TabLoading });
const CreatorsTab = dynamic(() => import("./CreatorsTab").then((m) => m.CreatorsTab), { ssr: false, loading: TabLoading });
const CreatorPerformance = dynamic(() => import("./CreatorPerformance").then((m) => m.CreatorPerformance), { ssr: false, loading: TabLoading });
const CreatorPipeline = dynamic(() => import("./CreatorPipeline").then((m) => m.CreatorPipeline), { ssr: false, loading: TabLoading });
const StoreReviews = dynamic(() => import("./StoreReviews").then((m) => m.StoreReviews), { ssr: false, loading: TabLoading });
const CreativeAnalytics = dynamic(() => import("./CreativeAnalytics").then((m) => m.CreativeAnalytics), { ssr: false, loading: TabLoading });
const FeatureRequestsDashboard = dynamic(() => import("./FeatureRequestsDashboard").then((m) => m.FeatureRequestsDashboard), { ssr: false, loading: TabLoading });
const Roadmap = dynamic(() => import("./Roadmap").then((m) => m.Roadmap), { ssr: false, loading: TabLoading });
const ExperimentLog = dynamic(() => import("./ExperimentLog").then((m) => m.ExperimentLog), { ssr: false, loading: TabLoading });
const AppAnalytics = dynamic(() => import("./AppAnalytics").then((m) => m.AppAnalytics), { ssr: false, loading: TabLoading });
const Resources = dynamic(() => import("./Resources").then((m) => m.Resources), { ssr: false, loading: TabLoading });
const Knowledge = dynamic(() => import("./Knowledge").then((m) => m.Knowledge), { ssr: false, loading: TabLoading });
const SynthIDResearch = dynamic(() => import("./SynthIDResearch").then((m) => m.SynthIDResearch), { ssr: false, loading: TabLoading });
const ImageStudio = dynamic(() => import("./ImageStudio").then((m) => m.ImageStudio), { ssr: false, loading: TabLoading });
const AccessoryStudio = dynamic(() => import("./AccessoryStudio").then((m) => m.AccessoryStudio), { ssr: false, loading: TabLoading });
const BackgroundStudio = dynamic(() => import("./BackgroundStudio").then((m) => m.BackgroundStudio), { ssr: false, loading: TabLoading });
const Integrations = dynamic(() => import("./Integrations").then((m) => m.Integrations), { ssr: false, loading: TabLoading });
const ClipperAdmin = dynamic(() => import("./ClipperAdmin").then((m) => m.ClipperAdmin), { ssr: false, loading: TabLoading });
const SupportInbox = dynamic(() => import("./SupportInbox").then((m) => m.SupportInbox), { ssr: false, loading: TabLoading });


const TWEAK_DEFAULTS: Tweaks = { theme: "light", gridSize: 4 };

export function App() {
  const isMobile = useIsMobile();
  const [hydrated, setHydrated] = React.useState(false);
  const [authed, setAuthed] = React.useState(false);
  const [role, setRole] = React.useState<"admin" | "user">("user");
  // Who is signed in, from /api/auth/me (null until checked or when signed out).
  const [authChecked, setAuthChecked] = React.useState(false);
  const [accountKind, setAccountKind] = React.useState<string | null>(null);
  const [googleReady, setGoogleReady] = React.useState(true);
  const [viewAs, setViewAs] = React.useState<"admin" | "user">("user");

  const [state, setState] = React.useState<DashState>({
    items: [],
    savedCaptions: [],
  });
  const [loading, setLoading] = React.useState(true);
  const [syncError, setSyncError] = React.useState<string | null>(null);

  const [current, setCurrent] = React.useState<DashId>("overview");
  // The view inside a tab that a ?tab=&view= link asked for. Only the first screen uses it.
  const [linkView, setLinkView] = React.useState<{ tab: string; view: string | null } | null>(null);
  const viewFor = (tab: string) => (linkView?.tab === tab ? linkView.view : null);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [tweaks, setTweaks] = React.useState<Tweaks>(TWEAK_DEFAULTS);
  const [tweaksOpen, setTweaksOpen] = React.useState(false);
  // Mobile-only: Pipeline vs Before are separate tabs in the bottom bar, but
  // share the ContentPipeline screen under the hood. The parent owns the
  // mode so the tab bar selection and the screen stay in sync.
  const [mobilePipelineMode, setMobilePipelineMode] = React.useState<
    "after" | "before"
  >("after");
  // Unread support-thread count for the sidebar badge (admin only).
  const [supportUnread, setSupportUnread] = React.useState(0);
  // Threads unanswered >24h: red "!" + Support Inbox pinned to the top.
  const [supportAttention, setSupportAttention] = React.useState(0);
  // Creators waiting on a reply (Creator Pipeline, Inbox view).
  const [creatorWaiting, setCreatorWaiting] = React.useState(0);
  const [creatorReview, setCreatorReview] = React.useState(0);

  // Hydrate from storage after mount to avoid SSR/CSR mismatch
  React.useEffect(() => {
    try {
      // Clear the old localStorage key so a value stored by a previous build
      // can't keep demoting this browser.
      localStorage.removeItem("dreamme.viewAs");
      // Deliberately NOT restoring the last-visited tab. Every launch lands on
      // Overview (the `current` initial state), because the whole point of that
      // screen is to be the thing you see before you go looking for anything
      // else — and a remembered tab meant one trip to Support left you landing
      // on Support every morning after.
      //
      // Viewers can't see Overview (adminOnly), so the visibleNavItems bounce
      // below drops them onto Content Pipeline as before.
      //
      // ?tab= still wins, so a link from elsewhere (a Trello ticket, a
      // bookmark) lands where it points. Validated against NAV_ITEMS — never
      // trust the param.
      // Moved tabs (old ?tab=creator-leads, the Pipeline's old Team view) are
      // resolved first, so their old links still land on the right screen.
      const params = new URLSearchParams(window.location.search);
      const link = resolveTabLink(params.get("tab"), params.get("view"));
      if (link.tab && NAV_ITEMS.some((n) => n.id === link.tab)) {
        setCurrent(link.tab as DashId);
        setLinkView({ tab: link.tab, view: link.view });
      }
      const savedTweaks = localStorage.getItem("dreamme.tweaks");
      if (savedTweaks) {
        setTweaks({ ...TWEAK_DEFAULTS, ...JSON.parse(savedTweaks) });
      }
    } catch {}
    setHydrated(true);
  }, []);

  // Sign-in lives in an HttpOnly cookie the page can't read, so ask the
  // server who this is. 401 shows the sign-in screen. On localhost in dev the
  // server answers as an admin without a sign-in (kind "dev").
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as
          | {
              ok?: boolean;
              googleConfigured?: boolean;
              account?: { kind: string; role: "admin" | "user" };
            }
          | null;
        if (cancelled) return;
        if (res.ok && body?.account) {
          const r = body.account.role === "admin" ? "admin" : "user";
          // A few components still read the role from sessionStorage.
          sessionStorage.setItem("dreamme.role", r);
          setRole(r);
          // viewAs is read from sessionStorage, NOT localStorage, and is
          // cleared when the browser closes. It exists so an admin can preview
          // what a creator sees; it is a debug affordance, not a saved
          // preference. (In localStorage it silently demoted the browser
          // forever after one click of the sidebar toggle.)
          const savedView = sessionStorage.getItem("dreamme.viewAs");
          setViewAs(r === "admin" && (savedView === "admin" || savedView === "user") ? savedView : r);
          setAccountKind(body.account.kind);
          setAuthed(true);
        } else {
          setGoogleReady(body?.googleConfigured !== false);
          setAuthed(false);
        }
      } catch {
        if (!cancelled) setAuthed(false);
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // No tab persistence: nothing reads it back, so writing it would only leave
  // a stale key behind for the next person to wonder about.

  React.useEffect(() => {
    // Wait for sign-in: before it, viewAs is the "user" placeholder, and
    // writing that would demote an admin when /api/auth/me reads it back.
    if (!hydrated || !authed) return;
    // sessionStorage: the viewer preview lasts for this browser session only.
    sessionStorage.setItem("dreamme.viewAs", viewAs);
  }, [viewAs, hydrated, authed]);

  React.useEffect(() => {
    // Must wait for hydration AND auth: viewAs starts at "user" and only
    // becomes "admin" once storage is read — or, in a FRESH browser, only
    // when the Gate's onEnter fires. Running earlier bounces the adminOnly
    // landing tab (Overview) to Content Pipeline behind the password gate,
    // and the bounce is never undone because Content Pipeline is legal for
    // admins too. That was the "fresh browser always lands on Content
    // Pipeline" bug (2026-08-07): hydration alone didn't cover the
    // no-saved-session case, where the true role arrives at login, not at
    // hydration. Nothing is visible before auth anyway, so deferring the
    // bounce costs nothing.
    if (!hydrated || !authed) return;
    const allowed = visibleNavItems(viewAs).map((n) => n.id);
    if (!allowed.includes(current)) setCurrent(allowed[0]);
  }, [viewAs, current, hydrated, authed]);

  React.useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem("dreamme.tweaks", JSON.stringify(tweaks));
    document.documentElement.setAttribute("data-theme", tweaks.theme);
  }, [tweaks, hydrated]);

  const refresh = React.useCallback(async () => {
    try {
      setSyncError(null);
      const data = await API.fetchAll();
      setState(data);
    } catch (e) {
      console.error(e);
      setSyncError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authed) return;
    refresh();
    // Skip background polls while the tab is hidden (saves Supabase quota).
    // The guard lives here, not inside refresh(), so the *initial* load always
    // runs — otherwise a tab that starts hidden is stranded on the loading
    // screen forever, since the early return skipped setLoading(false).
    const id = setInterval(() => {
      if (!document.hidden) refresh();
    }, 120000);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authed, refresh]);

  // Poll the support unread and creator inbox counts for the sidebar badges (admin only).
  React.useEffect(() => {
    if (!authed || role !== "admin") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/support/threads?countOnly=1", {
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as
          | { ok?: boolean; unreadCount?: number; needsAttentionCount?: number }
          | null;
        if (!cancelled && body?.ok && typeof body.unreadCount === "number") {
          setSupportUnread(body.unreadCount);
        }
        if (!cancelled && body?.ok && typeof body.needsAttentionCount === "number") {
          setSupportAttention(body.needsAttentionCount);
        }
      } catch {}
      try {
        const res = await fetch("/api/creator-inbox?countOnly=1", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { ok?: boolean; waiting?: number } | null;
        if (!cancelled && body?.ok && typeof body.waiting === "number") setCreatorWaiting(body.waiting);
      } catch {}
    };
    poll();
    const id = setInterval(() => {
      if (!document.hidden) poll();
    }, 60000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [authed, role]);

  // Keyboard shortcut: Cmd/Ctrl+. to toggle Tweaks panel
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        e.preventDefault();
        setTweaksOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!hydrated || !authChecked) return null;

  // Make the dev bypass obvious so it's never silently "logged in".
  const devBadge = accountKind === "dev" ? (
    <div
      style={{
        position: "fixed",
        bottom: 8,
        left: 8,
        zIndex: 9999,
        padding: "3px 8px",
        borderRadius: 6,
        fontSize: 10,
        fontFamily: "var(--font-geist-mono), monospace",
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        background: "#8B5CF6",
        color: "#fff",
        pointerEvents: "none",
        opacity: 0.85,
      }}
    >
      dev · localhost · auth bypassed
    </div>
  ) : null;

  if (!authed) {
    return (
      <ToastProvider>
        <Gate googleReady={googleReady} />
      </ToastProvider>
    );
  }

  const logout = async () => {
    try {
      await fetch("/api/auth/signout", { method: "POST" });
    } catch {}
    sessionStorage.removeItem("dreamme.auth");
    sessionStorage.removeItem("dreamme.role");
    sessionStorage.removeItem("dreamme.viewAs");
    // Local dev answers "signed in" without a cookie, so just reload there.
    if (accountKind === "dev") window.location.reload();
    else setAuthed(false);
  };

  const currentItem =
    NAV_ITEMS.find((x) => x.id === current) ?? NAV_ITEMS[0];

  let screen: React.ReactNode;
  if (loading) {
    screen = <LoadingScreen />;
  } else if (current === "overview") {
    // Defense-in-depth: nav hides it for non-admins, but the dash id persists
    // in localStorage so re-check the role at render time.
    screen = role === "admin"
      ? <Overview onNavigate={setCurrent} />
      : <ComingSoon item={currentItem} />;
  } else if (current === "content") {
    screen = (
      <ContentPipeline
        state={state}
        setState={setState}
        gridSize={tweaks.gridSize}
        refresh={refresh}
        syncError={syncError}
        // Only parent-drive the mode on mobile — desktop keeps its existing
        // segmented-control behavior inside ContentPipeline itself.
        modeOverride={isMobile ? mobilePipelineMode : undefined}
        onModeOverrideChange={isMobile ? setMobilePipelineMode : undefined}
      />
    );
  } else if (current === "captions") {
    screen = (
      <CaptionLibrary
        state={state}
        setState={setState}
        gridSize={tweaks.gridSize}
        refresh={refresh}
      />
    );
  } else if (current === "hooks") {
    screen = <HookAnalytics />;
  } else if (current === "spy") {
    screen = <SpyTool />;
  } else if (current === "viral-slideshows") {
    // Defense-in-depth: nav hides it for non-admins, but the dash id persists
    // in localStorage so re-check the role at render time.
    screen = role === "admin" ? <ViralSlideshows /> : <ComingSoon item={currentItem} />;
  } else if (current === "our-slideshows") {
    screen = role === "admin" ? <OurSlideshows /> : <ComingSoon item={currentItem} />;
  } else if (current === "spend") {
    screen = <SpendDashboard />;
  } else if (current === "growth") {
    // Admin-only surface (same defense-in-depth as SynthID/ImageStudio):
    // nav hides it for non-admins, but the dash id persists in localStorage
    // so re-check the role at render time.
    screen = role === "admin" ? <GrowthAI /> : <ComingSoon item={currentItem} />;
  } else if (current === "marketing") {
    screen = <MarketingEfficiency />;
  } else if (current === "mmp") {
    screen = role === "admin" ? <Mmp /> : <ComingSoon item={currentItem} />;
  } else if (current === "apple-ads") {
    screen = role === "admin" ? <AppleAds /> : <ComingSoon item={currentItem} />;
  } else if (current === "aso") {
    screen = role === "admin" ? <AsoTab /> : <ComingSoon item={currentItem} />;
  } else if (current === "competitor-ads") {
    screen = role === "admin" ? <CompetitorAdsTab /> : <ComingSoon item={currentItem} />;
  } else if (current === "plan") {
    screen = role === "admin" ? <AprilPlan /> : <ComingSoon item={currentItem} />;
  } else if (current === "stepdown") {
    screen = role === "admin" ? <SwitchbackTest /> : <ComingSoon item={currentItem} />;
  } else if (current === "trial-emails") {
    screen = role === "admin" ? <TrialEmails /> : <ComingSoon item={currentItem} />;
  } else if (current === "creatives") {
    screen = role === "admin" ? <CreativeAnalytics /> : <ComingSoon item={currentItem} />;
  } else if (current === "roadmap") {
    screen = role === "admin" ? <Roadmap /> : <ComingSoon item={currentItem} />;
  } else if (current === "experiments") {
    screen = role === "admin" ? <ExperimentLog /> : <ComingSoon item={currentItem} />;
  } else if (current === "app-analytics") {
    screen = role === "admin" ? <AppAnalytics /> : <ComingSoon item={currentItem} />;
  } else if (current === "requests") {
    screen = <FeatureRequestsDashboard />;
  } else if (current === "knowledge") {
    screen = role === "admin" ? <Knowledge /> : <ComingSoon item={currentItem} />;
  } else if (current === "resources") {
    screen = <Resources isAdmin={role === "admin"} />;
  } else if (current === "synthid-research") {
    // Defense-in-depth: nav is hidden for non-admins via visibleNavItems(),
    // but the dash id can persist in localStorage so re-check role at render
    // time and bounce non-admins back to a safe default.
    screen = role === "admin"
      ? <SynthIDResearch />
      : <ComingSoon item={currentItem} />;
  } else if (current === "image-studio") {
    screen = role === "admin"
      ? <ImageStudio />
      : <ComingSoon item={currentItem} />;
  } else if (current === "accessory-studio") {
    screen = role === "admin"
      ? <AccessoryStudio />
      : <ComingSoon item={currentItem} />;
  } else if (current === "backgrounds") {
    screen = role === "admin"
      ? <BackgroundStudio />
      : <ComingSoon item={currentItem} />;
  } else if (current === "integrations") {
    screen = role === "admin"
      ? <Integrations />
      : <ComingSoon item={currentItem} />;
  } else if (current === "clippers") {
    // Defense-in-depth: nav hides it for non-admins, but the dash id can
    // persist in localStorage so re-check role at render.
    screen = role === "admin"
      ? <ClipperAdmin />
      : <ComingSoon item={currentItem} />;
  } else if (current === "errors") {
    screen = role === "admin" ? <Errors /> : <ComingSoon item={currentItem} />;
  } else if (current === "creators") {
    screen = role === "admin"
      ? <CreatorsTab initialView={viewFor("creators") as CreatorsView | null} onReviewCount={setCreatorReview} />
      : <ComingSoon item={currentItem} />;
  } else if (current === "creator-pipeline") {
    screen = role === "admin"
      ? <CreatorPipeline onInboxCount={setCreatorWaiting} initialView={viewFor("creator-pipeline") as PipelineView | null} />
      : <ComingSoon item={currentItem} />;
  } else if (current === "creator-performance") {
    screen = role === "admin" ? <CreatorPerformance /> : <ComingSoon item={currentItem} />;
  } else if (current === "reviews") {
    screen = role === "admin" ? <StoreReviews isAdmin /> : <ComingSoon item={currentItem} />;
  } else if (current === "support") {
    screen = role === "admin"
      ? <SupportInbox
          onUnreadChange={setSupportUnread}
          onAttentionChange={setSupportAttention}
        />
      : <ComingSoon item={currentItem} />;
  } else {
    screen = <ComingSoon item={currentItem} />;
  }

  return (
    <ToastProvider>
      {devBadge}
      <AppShell
        current={current}
        setCurrent={setCurrent}
        logout={logout}
        sidebarCollapsed={sidebarCollapsed}
        setSidebarCollapsed={setSidebarCollapsed}
        role={role}
        viewAs={viewAs}
        setViewAs={setViewAs}
        mobilePipelineMode={mobilePipelineMode}
        setMobilePipelineMode={setMobilePipelineMode}
        badges={{ support: supportUnread, "creator-pipeline": creatorWaiting, creators: creatorReview }}
        alerts={supportAttention > 0 ? { support: true } : undefined}
      >
        {screen}
      </AppShell>
      <TweaksPanel
        tweaks={tweaks}
        setTweaks={setTweaks}
        visible={tweaksOpen}
        onClose={() => setTweaksOpen(false)}
      />
    </ToastProvider>
  );
}

function AppShell({
  current,
  setCurrent,
  logout,
  sidebarCollapsed,
  setSidebarCollapsed,
  role,
  viewAs,
  setViewAs,
  mobilePipelineMode,
  setMobilePipelineMode,
  badges,
  alerts,
  children,
}: {
  current: DashId;
  setCurrent: (id: DashId) => void;
  logout: () => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  role: "admin" | "user";
  viewAs: "admin" | "user";
  setViewAs: (v: "admin" | "user") => void;
  mobilePipelineMode: "after" | "before";
  setMobilePipelineMode: (v: "after" | "before") => void;
  badges?: Partial<Record<DashId, number>>;
  alerts?: Partial<Record<DashId, boolean>>;
  children: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  const [moreOpen, setMoreOpen] = React.useState(false);

  if (isMobile) {
    const tab: MobileTab = tabForDash(current, mobilePipelineMode);
    // Screen title shown in the 54px top bar. Transformation is its own tab
    // so we label the screen accordingly; otherwise fall back to the nav
    // item's label (with a friendly name for Content Pipeline).
    const navLabel = NAV_ITEMS.find((n) => n.id === current)?.label ?? "";
    const title =
      current === "content"
        ? mobilePipelineMode === "before"
          ? "Transformation"
          : "Pipeline"
        : navLabel;

    const handleTabChange = (next: MobileTab) => {
      if (next === "overview") {
        setCurrent("overview");
      } else if (next === "pipeline") {
        setCurrent("content");
        setMobilePipelineMode("after");
      } else if (next === "before") {
        setCurrent("content");
        setMobilePipelineMode("before");
      } else if (next === "captions") {
        setCurrent("captions");
      } else if (next === "hooks") {
        setCurrent("hooks");
      } else if (next === "support") {
        setCurrent("support");
      }
    };

    // Support gets a bottom-bar slot (with unread badge) for admins only.
    const supportInBar = role === "admin" && viewAs === "admin";

    return (
      <div style={{ minHeight: "100vh" }}>
        <MobileScreenTitle title={title} />
        <main
          key={`${current}-${mobilePipelineMode}`}
          style={{
            // Bottom padding clears the 52px tab bar + home indicator safe
            // area so content never hides behind the fixed nav. Horizontal
            // padding matches the previous mobile shell so existing screens
            // that assume a padded main don't need to change; screens that
            // want full-bleed rails / hero images use negative margins.
            padding:
              "12px 16px calc(72px + env(safe-area-inset-bottom))",
            animation: "fadeIn 280ms ease",
          }}
        >
          {children}
        </main>
        <MobileTabBar
          tab={tab}
          onTabChange={handleTabChange}
          onOpenMore={() => setMoreOpen(true)}
          showSupport={supportInBar}
          supportBadge={supportInBar ? (badges?.support ?? 0) : 0}
        />
        <MoreSheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          current={current}
          onNavigate={(id) => setCurrent(id)}
          role={role}
          viewAs={viewAs}
          setViewAs={setViewAs}
          onLogout={logout}
          excludeIds={supportInBar ? ["overview", "support"] : []}
        />
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        minHeight: "100vh",
        alignItems: "stretch",
      }}
    >
      <Sidebar
        current={current}
        setCurrent={setCurrent}
        onLogout={logout}
        collapsed={sidebarCollapsed}
        setCollapsed={setSidebarCollapsed}
        role={role}
        viewAs={viewAs}
        setViewAs={setViewAs}
        badges={badges}
        alerts={alerts}
      />
      <main
        key={current}
        style={{
          flex: 1,
          padding: "40px 44px 80px",
          maxWidth: 1400,
          width: "100%",
          animation: "fadeIn 280ms ease",
        }}
      >
        {children}
      </main>
    </div>
  );
}

function LoadingScreen() {
  return (
    <div style={{ padding: 80, textAlign: "center", color: "var(--ink-3)" }}>
      <div
        className="serif"
        style={{ fontSize: 28, fontStyle: "italic", marginBottom: 8 }}
      >
        Syncing with Supabase…
      </div>
      <div style={{ fontSize: 13 }}>
        Fetching deliveries and caption library.
      </div>
    </div>
  );
}
