/**
 * Inbox view of the Creator Pipeline tab: which creators are waiting on a
 * reply, and how fresh the list is. Pure helpers, shared by the component, the
 * API route and tests. Database calls are in creator-inbox-db.ts.
 */
export const INBOX_SOURCES = ["sideshift", "trybe", "kora"] as const;
export type InboxSource = (typeof INBOX_SOURCES)[number];

export interface InboxThread {
  source: InboxSource;
  thread_id: string;
  name: string;
  last_at: string;
  last_from: "creator" | "us";
  last_text: string | null;
  url: string | null;
  /** last_at of the message Dan cleared. A newer message reopens the chat. */
  done_at: string | null;
}

export interface InboxCheck {
  source: InboxSource;
  last_try_at: string;
  last_ok_at: string | null;
  error: string | null;
}

export const INBOX_STALE_HOURS = 3;

/** The creator spoke last and nobody has cleared that message. The platforms' own unread counts stay up after a reply, so they aren't used. */
export function isWaiting(t: Pick<InboxThread, "last_from" | "last_at" | "done_at">): boolean {
  return t.last_from === "creator" && (!t.done_at || Date.parse(t.last_at) > Date.parse(t.done_at));
}

export const waitingCount = (threads: InboxThread[]) => threads.filter(isWaiting).length;

/** One sentence per platform whose messages may be missing from the list. */
export function inboxWarnings(checks: InboxCheck[], now: number, label: (s: string) => string, when: (iso: string) => string): string[] {
  const out: string[] = [];
  for (const s of INBOX_SOURCES) {
    const c = checks.find((x) => x.source === s);
    if (!c?.last_ok_at) out.push(`${label(s)} hasn't been checked yet, so its messages aren't here.${c?.error ? ` ${c.error}` : ""}`);
    else if (c.error) out.push(`${label(s)} couldn't be read on the last check. Its messages are from ${when(c.last_ok_at)}. ${c.error}`);
    else if (now - Date.parse(c.last_ok_at) > INBOX_STALE_HOURS * 3_600_000) out.push(`${label(s)} was last checked ${when(c.last_ok_at)}. Newer messages aren't here yet.`);
  }
  return out;
}
