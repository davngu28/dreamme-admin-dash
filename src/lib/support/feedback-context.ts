/**
 * Support Inbox — what the in-app feedback form sent along with the message:
 * where in the app it was opened (`source`), the platform, and a small
 * `context` object. The consumer app decides what goes in `context` (today
 * only review check-ins send one; device and version details are planned),
 * so nothing here assumes a fixed shape: known keys get a readable label and
 * a fixed order, anything else is shown as it arrived.
 *
 * Read live from the consumer `feedback` row when a thread is opened, never
 * copied onto the thread, so it needs no column and no migration. Pure, no
 * server-only imports — unit-tested.
 */

export interface FeedbackMeta {
  /** which entry point opened the form, e.g. "settings" or "review_checkin" */
  source: string | null;
  /** "ios" | "android" as the form reported it */
  platform: string | null;
  /** free-form details from the app; null when none were sent */
  context: Record<string, unknown> | null;
}

export interface FeedbackContextRow {
  label: string;
  value: string;
}

/** Keys the app is expected to send, in display order. */
const KNOWN_KEYS: [key: string, label: string][] = [
  ["code", "Support code"],
  ["v", "App version"],
  ["build", "Build"],
  ["update", "Update"],
  ["os", "OS"],
  ["device", "Device"],
  ["locale", "Locale"],
];

const MAX_VALUE_CHARS = 200;
const MAX_ROWS = 30;

/** "review_checkin" -> "Review checkin", "appVersion" -> "App version". */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** One line of plain text for any JSON value; null when there is nothing to show. */
function displayValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  let text: string;
  if (typeof v === "string") text = v.trim();
  else if (typeof v === "number" || typeof v === "boolean") text = String(v);
  else {
    try {
      text = JSON.stringify(v) ?? "";
    } catch {
      text = String(v);
    }
  }
  text = text.replace(/\s+/g, " ");
  if (!text) return null;
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS - 1)}…` : text;
}

/**
 * The feedback row's `context` as an object. PostgREST returns jsonb parsed,
 * but a row written as a JSON string (or anything that is not an object) must
 * not break the thread.
 */
export function parseFeedbackContext(raw: unknown): Record<string, unknown> | null {
  let v = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      return raw.trim() ? { context: raw } : null;
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return Object.keys(v).length ? (v as Record<string, unknown>) : null;
}

/**
 * Labelled rows for the thread's right rail: source and platform first, then
 * the known keys in a fixed order, then every other key alphabetically.
 */
export function feedbackContextRows(meta: FeedbackMeta | null | undefined): FeedbackContextRow[] {
  if (!meta) return [];
  const rows: FeedbackContextRow[] = [];
  const push = (label: string, v: unknown) => {
    const value = displayValue(v);
    if (value !== null) rows.push({ label, value });
  };
  push("Opened from", meta.source ? humanizeKey(meta.source) : null);
  push("Platform", meta.platform);
  const ctx = meta.context ?? {};
  const known = new Set(KNOWN_KEYS.map(([k]) => k));
  for (const [key, label] of KNOWN_KEYS) push(label, ctx[key]);
  for (const key of Object.keys(ctx).sort()) {
    if (!known.has(key)) push(humanizeKey(key), ctx[key]);
  }
  return rows.slice(0, MAX_ROWS);
}
