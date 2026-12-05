/**
 * Daily retag of competitor ads (moved here from Outlier at Dan's request,
 * 2026-12-05). Fills format / angle / hook / offer / why_notable /
 * visual_format / messaging_theme on every competitor_ads row whose
 * visual_format is still null: new ads the scrape inserted without the Haiku
 * pass, and gated ads whose media was captured later
 * (/api/growth/competitors/capture clears visual_format so the real frame
 * gets read).
 *
 * The prompt, schema and theme registry are the same as Outlier's
 * (src/lib/competitor-ads.ts), so both write one vocabulary into the shared
 * table. The image type is read from the bytes: some stored frames are PNG
 * labelled image/jpeg, which the API rejects, and that once stalled the
 * retag on the same few rows.
 */
import { structuredCall } from "@/lib/growth-tools";
import { readExistingTags, themeRegistryOf } from "@/lib/growth-tagging";
import { VISUAL_FORMATS, VISUAL_FORMAT_ENUM_DESCRIPTION } from "@/lib/growth-tagging-shared";
import { pool, sbSelect, sbWrite } from "@/lib/competitor-ads";

const HAIKU = "claude-haiku-4-5-20251001";
export const RETAG_MAX_PER_RUN = 150;
const RETAG_CONCURRENCY = 6;
/** Stop starting new ads after this, so the run ends inside maxDuration. */
const RETAG_DEADLINE_MS = 230_000;

async function selectAll<T>(path: string): Promise<T[]> {
  // PostgREST returns at most 1,000 rows a read, so page through.
  const out: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await sbSelect<T>(`${path}&order=id&limit=1000&offset=${offset}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/**
 * The image's real type from its first bytes. Stored frames can be labelled
 * image/jpeg while holding a PNG (Meta's CDN serves some that way), and the
 * Anthropic API rejects a mismatched media_type, which left those ads untagged
 * and retried on every retag run.
 */
export function sniffImageMime(buf: Uint8Array, fallback: string): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "image/gif";
  if (buf.length >= 12 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return "image/webp";
  return fallback;
}

async function fetchImageBase64(url: string): Promise<{ data: string; mime: string } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const mime = sniffImageMime(buf, res.headers.get("content-type")?.split(";")[0] ?? "image/jpeg");
    return { data: buf.toString("base64"), mime };
  } catch {
    return null;
  }
}

/** The stored-row fields the analysis reads. */
export interface AdForAnalysis {
  pageId: string;
  pageName: string | null;
  isActive: boolean;
  startedAtISO: string | null;
  mediaType: string;
  coverUrl: string | null;
  body: string;
  title: string | null;
  ctaText: string | null;
  ctaType: string | null;
}

// --- analysis (same as Outlier) -------------------------------------------------

const ANALYZE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    format: {
      type: "string",
      description: "Creative execution, short label: 'UGC talking head', 'App screen demo', 'Static + text overlay', 'Before/after', 'Testimonial', 'Meme', etc.",
    },
    angle: {
      type: "string",
      description: "The persuasion angle in 2-5 Title Case words (e.g. 'All-In-One Tracking', 'Shame-Free Support', 'AI Does It For You').",
    },
    hook: { type: "string", description: "The opening hook — on-image text or first line of copy, verbatim-ish, ≤120 chars." },
    offer: { type: "string", description: "The offer/CTA framing if any ('free trial', 'quiz funnel', discount…), else empty string." },
    why_notable: {
      type: "string",
      description: "1-2 sentences: what this ad is doing strategically and what DreamMe should learn/steal/counter.",
    },
    // ── OUR taxonomy, so their ads and ours share one vocabulary ──
    visual_format: {
      type: "string",
      enum: [...VISUAL_FORMATS],
      // Same string our own tagger uses — see VISUAL_FORMAT_ENUM_DESCRIPTION.
      description: `The creative's visual format in OUR controlled taxonomy. ${VISUAL_FORMAT_ENUM_DESCRIPTION}`,
    },
    messaging_theme: {
      type: "string",
      description:
        "The messaging theme in Title Case, 1-4 words. REUSE an existing registry label when the angle matches — only mint a new label for a genuinely different angle.",
    },
    theme_description: {
      type: "string",
      description: "One sentence defining the theme (only matters when minting a new label; keep it stable otherwise).",
    },
  },
  required: ["format", "angle", "hook", "offer", "why_notable", "visual_format", "messaging_theme", "theme_description"],
};

interface AdAnalysis {
  format: string;
  angle: string;
  hook: string;
  offer: string;
  why_notable: string;
  visual_format: string;
  messaging_theme: string;
  theme_description: string;
}

function validateAnalysis(v: unknown): AdAnalysis {
  const o = v as Record<string, unknown>;
  const vf = (VISUAL_FORMATS as readonly string[]).includes(String(o.visual_format))
    ? String(o.visual_format)
    : "other"; // competitor creatives are messier than ours — never throw on enum drift
  return {
    format: String(o.format ?? "").slice(0, 60),
    angle: String(o.angle ?? "").slice(0, 60),
    hook: String(o.hook ?? "").slice(0, 200),
    offer: String(o.offer ?? "").slice(0, 120),
    why_notable: String(o.why_notable ?? "").slice(0, 500),
    visual_format: vf,
    messaging_theme: String(o.messaging_theme ?? "").slice(0, 60),
    theme_description: String(o.theme_description ?? "").slice(0, 200),
  };
}

export interface ThemeRegistryEntry {
  label: string;
  description: string;
}

/**
 * The shared messaging-theme registry: OUR live themes (authoritative seed,
 * from ad_creative_tags) plus any themes already minted on competitor ads —
 * so labels stay stable across scrapes instead of drifting per run.
 */
export async function loadThemeRegistry(): Promise<ThemeRegistryEntry[]> {
  const registry: ThemeRegistryEntry[] = [];
  const seen = new Set<string>();
  try {
    for (const t of themeRegistryOf(await readExistingTags())) {
      if (t.label && !seen.has(t.label)) {
        seen.add(t.label);
        registry.push({ label: t.label, description: t.description ?? "" });
      }
    }
  } catch {
    // our-tags table unreadable → start from competitor themes only
  }
  try {
    const rows = await selectAll<{ messaging_theme: string | null; theme_description: string | null }>(
      `competitor_ads?select=messaging_theme,theme_description&messaging_theme=not.is.null`,
    );
    for (const r of rows) {
      if (r.messaging_theme && !seen.has(r.messaging_theme)) {
        seen.add(r.messaging_theme);
        registry.push({ label: r.messaging_theme, description: r.theme_description ?? "" });
      }
    }
  } catch {
    // taxonomy columns may not exist yet (pre-0049) — registry is just our themes
  }
  return registry;
}

async function analyzeAd(ad: AdForAnalysis, registry: ThemeRegistryEntry[]): Promise<AdAnalysis> {
  const image = ad.coverUrl ? await fetchImageBase64(ad.coverUrl) : null;
  const content: Array<Record<string, unknown>> = [];
  if (image) {
    content.push({ type: "image", source: { type: "base64", media_type: image.mime, data: image.data } });
  }
  const registryText =
    registry.length > 0
      ? `Existing messaging_theme registry (REUSE one of these labels when the angle matches — do not invent near-duplicates):\n` +
        registry.map((t) => `- ${t.label}${t.description ? ` — ${t.description}` : ""}`).join("\n") +
        "\n\n"
      : "";
  content.push({
    type: "text",
    text:
      `Competitor Meta ad by ${ad.pageName ?? ad.pageId} (${ad.mediaType}${ad.mediaType === "video" ? " — image above is the preview frame" : ""}).\n` +
      `Running since: ${ad.startedAtISO?.slice(0, 10) ?? "?"} · Active: ${ad.isActive}\n` +
      `Title: ${ad.title ?? "(none)"}\n` +
      `CTA: ${ad.ctaText ?? "(none)"} (${ad.ctaType ?? "?"})\n` +
      `Body: ${(ad.body || "(none)").slice(0, 700)}\n` +
      (image ? "" : "\nNOTE: no creative image available — analyze from copy only.\n") +
      `\n${registryText}Analyze via emit_ad_analysis.`,
  });
  const { value } = await structuredCall<AdAnalysis>({
    model: HAIKU,
    system:
      "You analyze competitor Meta ads for DreamMe, a GLP-1 companion iOS app (shot logging, protein/fiber tracking, virtual pet). Be a sharp media buyer: name the mechanic, not the vibes. why_notable should say what DreamMe should learn or counter. visual_format and messaging_theme use DreamMe's own creative taxonomy so competitor ads can be compared against DreamMe's directly.",
    user: content,
    toolName: "emit_ad_analysis",
    toolDescription: "Emit the competitor-ad analysis.",
    schema: ANALYZE_SCHEMA,
    validate: validateAnalysis,
    maxTokens: 600,
  });
  return value;
}

export interface RetagResult {
  retagged: number;
  /** Untagged rows left after this run (capped at what was read). */
  remaining: number;
  errors: Array<{ ad_archive_id: string; error: string }>;
}

type StoredRow = {
  ad_archive_id: string;
  page_id: string | null;
  page_name: string | null;
  is_active: boolean | null;
  started_at: string | null;
  media_type: string | null;
  thumbnail_url: string | null;
  body: string | null;
  title: string | null;
  cta_text: string | null;
  cta_type: string | null;
};

export function rowToAd(r: StoredRow): AdForAnalysis {
  return {
    pageId: String(r.page_id ?? ""),
    pageName: r.page_name ?? null,
    isActive: r.is_active !== false,
    startedAtISO: r.started_at ?? null,
    mediaType: r.media_type ?? "unknown",
    coverUrl: r.thumbnail_url ?? null, // our bucket copy of the frame
    body: r.body ?? "",
    title: r.title ?? null,
    ctaText: r.cta_text ?? null,
    ctaType: r.cta_type ?? null,
  };
}

/** Tag the newest untagged competitor ads, up to `limit`, within the deadline. */
export async function retagCompetitorAds(limit = RETAG_MAX_PER_RUN): Promise<RetagResult> {
  const capped = Math.max(1, Math.min(RETAG_MAX_PER_RUN, limit));
  const startedAt = Date.now();
  const rows = await sbSelect<StoredRow>(
    `competitor_ads?select=ad_archive_id,page_id,page_name,is_active,started_at,media_type,thumbnail_url,body,title,cta_text,cta_type&visual_format=is.null&order=first_seen_at.desc&limit=${capped}`,
  );
  const registry = await loadThemeRegistry();
  const errors: RetagResult["errors"] = [];
  let retagged = 0;
  let skipped = 0;

  await pool(rows, RETAG_CONCURRENCY, async (r) => {
    if (Date.now() - startedAt > RETAG_DEADLINE_MS) {
      skipped++;
      return;
    }
    try {
      const analysis = await analyzeAd(rowToAd(r), registry);
      if (analysis.messaging_theme && !registry.some((t) => t.label === analysis.messaging_theme)) {
        registry.push({ label: analysis.messaging_theme, description: analysis.theme_description });
      }
      await sbWrite("PATCH", `competitor_ads?ad_archive_id=eq.${encodeURIComponent(r.ad_archive_id)}`, {
        format: analysis.format || null,
        angle: analysis.angle || null,
        hook: analysis.hook || null,
        offer: analysis.offer || null,
        why_notable: analysis.why_notable || null,
        visual_format: analysis.visual_format || null,
        messaging_theme: analysis.messaging_theme || null,
        theme_description: analysis.theme_description || null,
        analyzed_at: new Date().toISOString(),
      });
      retagged++;
    } catch (e) {
      errors.push({ ad_archive_id: r.ad_archive_id, error: e instanceof Error ? e.message : String(e) });
    }
  });

  return { retagged, remaining: rows.length - retagged, errors };
}
