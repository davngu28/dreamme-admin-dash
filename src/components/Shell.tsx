"use client";

import * as React from "react";
import { Icons, type IconName } from "./Icons";
import { useIsMobile } from "@/lib/useIsMobile";
import {
  groupNavItems,
  itemsToShow,
  UNGROUPED,
  useNavCollapsed,
} from "@/lib/nav-groups";

export type DashId =
  | "overview"
  | "knowledge"
  | "content"
  | "captions"
  | "analytics"
  | "comments"
  | "hooks"
  | "spy"
  | "viral-slideshows"
  | "our-slideshows"
  | "poster"
  | "resources"
  | "spend"
  | "growth"
  | "marketing"
  | "mmp"
  | "apple-ads"
  | "aso"
  | "competitor-ads"
  | "plan"
  | "stepdown"
  | "trial-emails"
  | "creatives"
  | "roadmap"
  | "requests"
  | "experiments"
  | "app-analytics"
  | "errors"
  | "synthid-research"
  | "image-studio"
  | "accessory-studio"
  | "backgrounds"
  | "integrations"
  | "clippers"
  | "creators"
  | "creator-pipeline"
  | "creator-performance"
  | "support"
  | "reviews";

export interface NavItem {
  id: DashId;
  label: string;
  icon: IconName;
  status: "live" | "soon";
  desc: string;
  adminOnly?: boolean;
  /** Porcelain: quiet group label rendered above this item */
  group?: string;
}

export const NAV_ITEMS: NavItem[] = [
  // adminOnly because it surfaces revenue and ad spend — which also means the
  // visibleNavItems/allowed[0] bounce in App.tsx sends viewers to Content
  // Pipeline with no extra branching.
  { id: "overview", label: "Overview", icon: "Sparkles", status: "live", desc: "Everything at a glance", adminOnly: true, group: "Home" },
  // adminOnly, and its API routes also check a passphrase of their own (the vault holds private notes).
  { id: "knowledge", label: "Knowledge", icon: "BookmarkFilled", status: "live", desc: "Playbooks, research and notes from the vault", adminOnly: true },
  { id: "content", label: "Content Pipeline", icon: "Sun", status: "live", desc: "Daily 3-persona output", group: "Content" },
  { id: "captions", label: "Caption Library", icon: "Chat", status: "live", desc: "All captions, searchable" },
  { id: "comments", label: "Comment Monitoring", icon: "ChatLines", status: "soon", desc: "Replies across personas", adminOnly: true },
  { id: "spy", label: "Spy Tool", icon: "Search", status: "live", desc: "What's going viral in GLP-1", adminOnly: true },
  { id: "viral-slideshows", label: "Viral Slideshows", icon: "Film", status: "live", desc: "Collect TikTok slideshow images for analysis", adminOnly: true },
  { id: "our-slideshows", label: "Our Slideshows", icon: "Layers", status: "live", desc: "Text-card decks we generate daily", adminOnly: true },
  { id: "hooks", label: "Hook Analytics", icon: "Music", status: "live", desc: "What's stopping the scroll" },
  { id: "resources", label: "Resources", icon: "Bookmark", status: "live", desc: "Creator toolkit & references" },
  { id: "spend", label: "Spend", icon: "Dollar", status: "live", desc: "AI + business expenses", adminOnly: true, group: "Growth" },
  { id: "growth", label: "Growth AI", icon: "Spark", status: "live", desc: "Creative analytics + AI marketing brain", adminOnly: true },
  { id: "marketing", label: "Marketing Efficiency", icon: "Trend", status: "live", desc: "Blended CAC / MER · paid vs revenue", adminOnly: true },
  { id: "mmp", label: "MMP", icon: "Link", status: "live", desc: "In-house AppsFlyer: what it does, what we have, what's left", adminOnly: true },
  // adminOnly: ad spend. Read-only toward Apple Ads.
  { id: "apple-ads", label: "Apple Ads", icon: "Search", status: "live", desc: "Search ads: spend, trials, keywords, the drug-name test", adminOnly: true },
  { id: "aso", label: "App Store", icon: "Star", status: "live", desc: "Search downloads and conversion, ranks vs MeAgain and Shotsy, ratings, ASO plan", adminOnly: true },
  { id: "competitor-ads", label: "Competitor ads", icon: "Search", status: "live", desc: "What MeAgain, Shotsy and other GLP-1 apps run on Meta: delivery ranks, breakouts, creators, store pages, hooks", adminOnly: true },
  { id: "plan", label: "April Plan", icon: "Chart", status: "live", desc: "Scorecard, value per trial, clippers, experiments, P&L", adminOnly: true },
  // id kept as "stepdown" so old ?tab=stepdown links still land here.
  { id: "stepdown", label: "Meta Switchback", icon: "Flask", status: "live", desc: "Meta holdout: spend vs plan, cost per extra trial", adminOnly: true },
  { id: "trial-emails", label: "Trial Emails", icon: "Send", status: "live", desc: "Day-0 and day-1 trialist emails, half held back", adminOnly: true },
  { id: "creatives", label: "Creatives", icon: "Image", status: "live", desc: "Meta ad performance + qualified CPA", adminOnly: true },
  // adminOnly: creator names and their videos. Was "creator-leads" (the Instagram + TikTok database) until
  // Dec 10, 2026; that is now a view of the Creator Pipeline and old links are sent there (src/lib/creator-tabs.ts).
  { id: "creators", label: "Creators", icon: "UserOutline", status: "live", desc: "Videos creators sent you to review, and your paid ads and UGC team", adminOnly: true },
  // adminOnly: creator names and emails.
  { id: "creator-pipeline", label: "Creator Pipeline", icon: "Film", status: "live", desc: "Creator calls, applicants, inbox, and the Instagram + TikTok creator database", adminOnly: true },
  { id: "creator-performance", label: "Creator Performance", icon: "Trend", status: "live", desc: "How each creator's videos are doing across Sideshift, Trybe and Kora", adminOnly: true },
  { id: "roadmap", label: "Roadmap", icon: "Grid", status: "live", desc: "What we're building now, next and later", adminOnly: true, group: "Product" },
  { id: "requests", label: "Feature Requests", icon: "Flag", status: "live", desc: "User-submitted product asks", adminOnly: true },
  { id: "experiments", label: "Experiments", icon: "Flask", status: "live", desc: "Every test and shipped change: hypothesis, result, decision", adminOnly: true },
  // adminOnly: conversion rates and revenue shares by plan.
  { id: "app-analytics", label: "App Analytics", icon: "UserOutline", status: "live", desc: "How people use the app, what keeps them and why they cancel", adminOnly: true },
  // adminOnly: samples carry app user ids.
  { id: "errors", label: "Errors", icon: "TriAlert", status: "live", desc: "App crashes and errors, grouped (our own Sentry)", adminOnly: true },
  { id: "image-studio", label: "Image Studio", icon: "Aperture", status: "live", desc: "Generate images + self-hosted MCP for Claude", adminOnly: true },
  { id: "accessory-studio", label: "Accessory Studio", icon: "Star", status: "live", desc: "New fish accessories as lootbox-style SVGs", adminOnly: true },
  { id: "backgrounds", label: "Backgrounds", icon: "Moon", status: "live", desc: "Shop home-screen backgrounds for Sushi", adminOnly: true },
  { id: "integrations", label: "Integrations", icon: "Grid", status: "live", desc: "Connect Meta (Login with Facebook) for the Ads MCP", adminOnly: true },
  { id: "clippers", label: "Clippers", icon: "Scissors", status: "live", desc: "Rev-share: videos, conversions, payouts", adminOnly: true },
  { id: "support", label: "Support Inbox", icon: "Inbox", status: "live", desc: "help@ email + in-app feedback triage", adminOnly: true, group: "Support" },
  { id: "reviews", label: "Store Reviews", icon: "Star", status: "live", desc: "App Store + Google Play reviews that need a reply", adminOnly: true },
];

export function visibleNavItems(viewAs: "admin" | "user"): NavItem[] {
  return viewAs === "admin" ? NAV_ITEMS : NAV_ITEMS.filter((n) => !n.adminOnly);
}

/**
 * Group heading in the sidebar: a button that folds its tabs away. A folded
 * group still shows the tab you're on (see itemsToShow in lib/nav-groups).
 */
function NavGroupHeading({
  label,
  expanded,
  controls,
  hiddenBadges,
  onToggle,
}: {
  label: string;
  expanded: boolean;
  controls: string;
  /** count pills on tabs hidden by the fold, summed */
  hiddenBadges: number;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-controls={controls}
      title={expanded ? `Collapse ${label}` : `Expand ${label}`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        width: "100%",
        padding: "10px 10px 5px",
        background: "transparent",
        border: "none",
        borderRadius: 6,
        font: "600 11px var(--font-ui)",
        color: "var(--ink-3)",
        textAlign: "left",
        transition: "color 140ms ease",
      }}
      onMouseEnter={(e) => (e.currentTarget.style.color = "var(--ink-2)")}
      onMouseLeave={(e) => (e.currentTarget.style.color = "var(--ink-3)")}
    >
      <span style={{ flex: 1 }}>{label}</span>
      {!expanded && hiddenBadges > 0 && (
        <span
          title={`${hiddenBadges} waiting in ${label}`}
          style={{
            minWidth: 16,
            height: 16,
            padding: "0 4px",
            borderRadius: 999,
            background: "var(--accent)",
            color: "var(--on-accent)",
            font: "650 9.5px var(--font-ui)",
            fontVariantNumeric: "tabular-nums",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {hiddenBadges > 99 ? "99+" : hiddenBadges}
        </span>
      )}
      <Icons.ChevronDown
        size={12}
        stroke="var(--ink-3)"
        style={{
          transform: expanded ? "none" : "rotate(-90deg)",
          transition: "transform 160ms ease",
          flexShrink: 0,
        }}
      />
    </button>
  );
}

/** Porcelain logo mark — the one true serif left in the product. */
export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        background: "linear-gradient(135deg, #C9B8F5, #E9C6DE)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        font: `italic 600 ${Math.round(size * 0.56)}px ui-serif, Georgia, serif`,
        color: "#453370",
        flexShrink: 0,
      }}
    >
      d
    </div>
  );
}

export function Sidebar({
  current,
  setCurrent,
  onLogout,
  collapsed,
  setCollapsed,
  role,
  viewAs,
  setViewAs,
  badges,
  alerts,
}: {
  current: DashId;
  setCurrent: (id: DashId) => void;
  onLogout: () => void;
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  role: "admin" | "user";
  viewAs: "admin" | "user";
  setViewAs: (v: "admin" | "user") => void;
  /** optional per-tab count pills (e.g. unread support threads) */
  badges?: Partial<Record<DashId, number>>;
  /**
   * Tabs that need action now (e.g. a support thread unanswered >24h).
   * They get a red "!" and jump to the top of the nav until cleared.
   */
  alerts?: Partial<Record<DashId, boolean>>;
}) {
  const w = collapsed ? 76 : 236;
  const visible = visibleNavItems(viewAs);
  const alerted = visible.filter((n) => alerts?.[n.id]);
  const rest = visible.filter((n) => !alerts?.[n.id]);
  // Alerted tabs stay pinned on top, outside any group, so a red "!" is
  // never folded away. The 76px icon rail has no headings, so it ignores
  // group collapse and lists every tab.
  const groups = groupNavItems(rest, NAV_ITEMS);
  const { isCollapsed, toggle } = useNavCollapsed();
  const renderItem = (item: NavItem) => {
    const active = current === item.id;
    const IconComp = Icons[item.icon];
    return (
        <button
        key={item.id}
          onClick={() => setCurrent(item.id)}
          title={collapsed ? item.label : undefined}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: collapsed ? "9px" : "6.5px 10px",
            justifyContent: collapsed ? "center" : "flex-start",
            background: active ? "var(--accent-soft)" : "transparent",
            border: "none",
            borderRadius: 10,
            fontFamily: "var(--font-ui)",
            fontSize: 13.5,
            fontWeight: active ? 600 : 500,
            color: active ? "var(--accent-text)" : "var(--ink-2)",
            textAlign: "left",
            transition: "background 140ms ease, color 140ms ease",
            position: "relative",
          }}
          onMouseEnter={(e) => {
            if (!active)
              e.currentTarget.style.background = "var(--neutral-soft)";
          }}
          onMouseLeave={(e) => {
            if (!active)
              e.currentTarget.style.background = "transparent";
          }}
        >
          <IconComp
            size={16}
            stroke={active ? "var(--accent)" : "var(--ink-3)"}
          />
          {!collapsed && (
            <>
              <span
                style={{
                  flex: 1,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {item.label}
              </span>
              {alerts?.[item.id] && (
                <span
                  aria-label="Needs attention"
                  title="A thread has gone more than 24h without a reply"
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 999,
                    background: "var(--danger)",
                    color: "var(--on-solid)",
                    font: "800 11.5px var(--font-ui)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  !
                </span>
              )}
              {!!badges?.[item.id] && (
                <span
                  style={{
                    minWidth: 18,
                    height: 18,
                    padding: "0 5px",
                    borderRadius: 999,
                    background: "var(--accent)",
                    color: "var(--on-accent)",
                    font: "650 10.5px var(--font-ui)",
                    fontVariantNumeric: "tabular-nums",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {badges[item.id]! > 99 ? "99+" : badges[item.id]}
                </span>
              )}
              {item.status === "soon" && (
                <span
                  style={{
                    font: "650 9px var(--font-ui)",
                    letterSpacing: "0.05em",
                    color: "var(--ink-3)",
                    background: "var(--neutral-soft)",
                    border: "1px solid var(--line)",
                    padding: "2px 6px",
                    borderRadius: 99,
                  }}
                >
                  SOON
                </span>
              )}
            </>
          )}
          {collapsed && (alerts?.[item.id] || !!badges?.[item.id]) && (
            <span
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: alerts?.[item.id] ? "var(--danger)" : "var(--accent)",
              }}
            />
          )}
          {collapsed && item.status === "soon" && (
            <span
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: "var(--ink-4)",
              }}
            />
          )}
        </button>
    );
  };

  return (
    <aside
      style={{
        width: w,
        minWidth: w,
        height: "100vh",
        position: "sticky",
        top: 0,
        background: "var(--bg)",
        borderRight: "1px solid var(--line)",
        display: "flex",
        flexDirection: "column",
        padding: "20px 12px 16px",
        transition:
          "width 240ms cubic-bezier(.4,0,.2,1), min-width 240ms cubic-bezier(.4,0,.2,1)",
        zIndex: 10,
        overflowY: "auto",
      }}
    >
      {/* Brand */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: collapsed ? "0 0 16px" : "0 10px 16px",
          justifyContent: collapsed ? "center" : "flex-start",
          cursor: "pointer",
        }}
        onClick={() => setCollapsed(!collapsed)}
      >
        <LogoMark />
        {!collapsed && (
          <div style={{ overflow: "hidden" }}>
            <div
              style={{
                font: "650 15px var(--font-ui)",
                color: "var(--ink)",
                whiteSpace: "nowrap",
              }}
            >
              DreamMe
            </div>
            <div
              style={{
                font: "600 9.5px var(--font-ui)",
                letterSpacing: "0.09em",
                color: "var(--ink-3)",
              }}
            >
              INTERNAL
            </div>
          </div>
        )}
      </div>

      <nav
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 2,
          flex: 1,
        }}
      >
        {alerted.map(renderItem)}
        {collapsed
          ? rest.map(renderItem)
          : groups.map(({ group, items }) => {
              const folded = group !== UNGROUPED && isCollapsed(group);
              const shown = itemsToShow(items, folded, current);
              const hiddenBadges = folded
                ? items
                    .filter((i) => i.id !== current)
                    .reduce((n, i) => n + (badges?.[i.id] ?? 0), 0)
                : 0;
              const listId = `nav-group-${group.toLowerCase() || "other"}`;
              return (
                <React.Fragment key={group || "_"}>
                  {group !== UNGROUPED && (
                    <NavGroupHeading
                      label={group}
                      expanded={!folded}
                      controls={listId}
                      hiddenBadges={hiddenBadges}
                      onToggle={() => toggle(group)}
                    />
                  )}
                  <div
                    id={listId}
                    style={{ display: "flex", flexDirection: "column", gap: 2 }}
                  >
                    {shown.map(renderItem)}
                  </div>
                </React.Fragment>
              );
            })}
      </nav>

      <div
        style={{
          marginTop: "auto",
          padding: collapsed ? "14px 0 0" : "14px 4px 0",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {role === "admin" && (
          <>
            {!collapsed ? (
              <div
                style={{
                  display: "flex",
                  background: "var(--bg-2)",
                  borderRadius: 10,
                  padding: 3,
                  gap: 2,
                }}
                title="Switch between admin and regular-user view"
              >
                <ViewToggleButton
                  label="Admin"
                  active={viewAs === "admin"}
                  onClick={() => setViewAs("admin")}
                />
                <ViewToggleButton
                  label="User"
                  active={viewAs === "user"}
                  onClick={() => setViewAs("user")}
                />
              </div>
            ) : (
              <button
                onClick={() =>
                  setViewAs(viewAs === "admin" ? "user" : "admin")
                }
                title={`View: ${viewAs}. Click to toggle.`}
                style={{
                  width: "100%",
                  padding: "7px 0",
                  background: "var(--bg-2)",
                  border: "none",
                  borderRadius: 10,
                  font: "650 12px var(--font-ui)",
                  color: "var(--ink)",
                  cursor: "pointer",
                }}
              >
                {viewAs === "admin" ? "A" : "U"}
              </button>
            )}
          </>
        )}
        <button
          onClick={onLogout}
          title={collapsed ? "Sign out" : undefined}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: collapsed ? "6px 0" : "2px 8px",
            justifyContent: collapsed ? "center" : "flex-start",
            width: "100%",
            background: "transparent",
            border: "none",
            font: "500 13px var(--font-ui)",
            color: "var(--ink-3)",
            textAlign: "left",
            cursor: "pointer",
            transition: "color 140ms ease",
          }}
          onMouseEnter={(e) => (e.currentTarget.style.color = "var(--ink-2)")}
          onMouseLeave={(e) => (e.currentTarget.style.color = "var(--ink-3)")}
        >
          <Icons.SignOut size={15} />
          {!collapsed && "Sign out"}
        </button>
      </div>
    </aside>
  );
}

function ViewToggleButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        flex: 1,
        textAlign: "center",
        padding: "5px 0",
        border: "none",
        borderRadius: 8,
        background: active ? "var(--surface)" : "transparent",
        boxShadow: active ? "var(--shadow-xs)" : "none",
        font: `${active ? 650 : 500} 12px var(--font-ui)`,
        color: active ? "var(--ink)" : "var(--ink-3)",
        cursor: "pointer",
        transition: "background 140ms ease, color 140ms ease",
      }}
      onMouseEnter={(e) => {
        if (!active) e.currentTarget.style.color = "var(--ink-2)";
      }}
      onMouseLeave={(e) => {
        if (!active) e.currentTarget.style.color = "var(--ink-3)";
      }}
    >
      {label}
    </button>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  tint,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** deprecated — Porcelain has no background aura; kept for call-site compat */
  tint?: string;
}) {
  void tint;
  const isMobile = useIsMobile();
  return (
    <div style={{ marginBottom: isMobile ? 20 : 26 }}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: isMobile ? 12 : 24,
          flexWrap: "wrap",
        }}
      >
        <div style={{ minWidth: 0, flex: isMobile ? "1 1 100%" : undefined }}>
          {eyebrow && (
            <div
              style={{
                font: "500 12px var(--font-ui)",
                color: "var(--ink-3)",
              }}
            >
              {eyebrow}
            </div>
          )}
          <h1
            style={{
              font: `700 ${isMobile ? 28 : 38}px/1.08 var(--font-display)`,
              margin: "7px 0 10px",
              letterSpacing: "-0.015em",
              color: "var(--ink)",
            }}
          >
            {title}
          </h1>
          {subtitle && !isMobile && (
            <p
              style={{
                font: "400 14px/1.55 var(--font-ui)",
                color: "var(--ink-2)",
                maxWidth: 600,
                margin: 0,
              }}
            >
              {subtitle}
            </p>
          )}
        </div>
        {actions && (
          <div
            style={{
              display: "flex",
              gap: isMobile ? 8 : 10,
              alignItems: "center",
              flexWrap: "wrap",
              width: isMobile ? "100%" : undefined,
            }}
          >
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
