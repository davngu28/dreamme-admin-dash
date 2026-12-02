"use client";

/**
 * Support Inbox — thread detail: message history, the two AI reply drafts
 * (editable, confirm-gated send), free-form compose, close/snooze/re-triage,
 * plus the user/actions rail (UserSidebar).
 */
import * as React from "react";
import { Button, Chip, useCopy, useToast } from "../ui";
import { ConfirmDialog } from "../ConfirmDialog";
import { hueFromName, InitialsAvatar } from "../porcelain";
import { useIsMobile } from "@/lib/useIsMobile";
import { bugDetailsReply, canAskForBugDetails, isBugReport } from "@/lib/support/bug-report";
import {
  inFeatureRequestFolder,
  isFeatureRequest,
  needsAttention,
  type SupportDraftRow,
  type SupportMessageRow,
  type SupportThreadRow,
  type ThreadDetailPayload,
} from "@/lib/support/types";
import {
  claimThreadOfferCode,
  fetchThreadDetail,
  patchThread,
  releaseThreadOfferCode,
  retriage,
  sendReply,
  timeAgo,
} from "./api";
import {
  addPearlPackToReply,
  askedForDiscount,
  isExpiredCode,
  iphoneSignal,
  offerCodeReply,
  PEARL_CODES_CREDIT_PEARLS,
  PEARL_PACK,
  PEARL_PACK_PEARLS,
  YEARLY_SPECIAL,
  YEARLY_SPECIAL_PRICE,
  type OfferCodeRow,
  type OfferName,
} from "@/lib/support/offer-codes";
import {
  describeRedemption,
  type OfferRedemption,
  type RedemptionCopy,
} from "@/lib/support/offer-redemptions";
import { messageText, splitQuotedText } from "@/lib/support/email-text";
import { UserSidebar } from "./UserSidebar";

export function ThreadDetail({
  threadId,
  summaryRow,
  onChanged,
}: {
  threadId: string;
  /** row from the list (renders instantly while detail loads) */
  summaryRow: SupportThreadRow | null;
  onChanged: () => void;
}) {
  const isMobile = useIsMobile();
  const toast = useToast();
  const [detail, setDetail] = React.useState<ThreadDetailPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [draftEdits, setDraftEdits] = React.useState<Record<string, string>>({});
  const [compose, setCompose] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [confirmSend, setConfirmSend] = React.useState<{
    body: string;
    draftId?: string;
    /** minted when the dialog opens; dedupes retries server-side */
    key: string;
  } | null>(null);
  // Synchronous in-flight latch. React state updates on the NEXT render, so
  // two clicks in the same tick both pass a state-based check — a ref is
  // set immediately (this is how the double-send got through).
  const sendingRef = React.useRef(false);
  const composeRef = React.useRef<HTMLTextAreaElement>(null);

  const load = React.useCallback(async () => {
    try {
      setError(null);
      const d = await fetchThreadDetail(threadId);
      setDetail(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [threadId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const thread = detail?.thread ?? summaryRow;
  if (!thread) {
    return error ? (
      <div style={{ color: "var(--accent)", fontSize: 13 }}>{error}</div>
    ) : (
      <div style={{ color: "var(--ink-3)", fontSize: 13 }}>Loading…</div>
    );
  }

  const latestGen = detail?.drafts.reduce((m, d) => Math.max(m, d.generation), 0) ?? 0;
  const activeDrafts = (detail?.drafts ?? []).filter(
    (d) => d.generation === latestGen && d.status !== "discarded",
  );
  const replyTo = thread.counterpart_email;

  const doSend = async (body: string, draftId?: string, key?: string) => {
    if (sendingRef.current) return; // double click / Enter, same tick
    sendingRef.current = true;
    setBusy(true);
    try {
      await sendReply(threadId, { body, draftId, idempotencyKey: key });
      toast(`Sent to ${replyTo}`);
      setCompose("");
      await load();
      onChanged();
    } catch (e) {
      toast(`Send failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      sendingRef.current = false;
      setBusy(false);
      setConfirmSend(null);
    }
  };

  const doPatch = async (
    patch: Parameters<typeof patchThread>[1],
    msg: string,
  ) => {
    setBusy(true);
    try {
      await patchThread(threadId, patch);
      toast(msg);
      await load();
      onChanged();
    } catch (e) {
      toast(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const doRetriage = async () => {
    setBusy(true);
    try {
      await retriage(threadId);
      toast("Re-triaged");
      await load();
      onChanged();
    } catch (e) {
      toast(`Re-triage failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** Drop a reply into the compose box and bring it into view. */
  const fillCompose = (text: string) => {
    setCompose(text);
    requestAnimationFrame(() => {
      composeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      composeRef.current?.focus();
    });
  };

  const snooze = (days: number) => {
    const until = new Date(Date.now() + days * 86400_000).toISOString();
    doPatch({ snoozed_until: until }, `Snoozed ${days}d`);
  };

  return (
    <div
      style={{
        display: "flex",
        gap: 20,
        alignItems: "flex-start",
        flexDirection: isMobile ? "column" : "row",
      }}
    >
      <div
        style={{
          flex: 1,
          minWidth: 0,
          width: isMobile ? "100%" : undefined,
          background: "var(--surface)",
          border: "1px solid var(--line)",
          borderRadius: 18,
          boxShadow: "var(--shadow-card)",
          overflow: "hidden",
        }}
      >
        {/* Header row */}
        <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--line)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <InitialsAvatar
              name={thread.counterpart_name || thread.counterpart_email || "?"}
              hue={
                thread.counterpart_name || thread.counterpart_email
                  ? hueFromName(
                      thread.counterpart_name || thread.counterpart_email || "?",
                    )
                  : null
              }
              size={36}
            />
            <span
              style={{
                font: "650 20px var(--font-ui)",
                letterSpacing: "-0.01em",
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {thread.subject || "(no subject)"}
            </span>
            <Chip>{thread.status.replace("_", " ")}</Chip>
            {thread.urgency === "high" && <Chip tone="danger">urgent</Chip>}
            {needsAttention(thread) && <Chip tone="danger">needs attention!</Chip>}
            {isBugReport(thread, detail?.messages) && <Chip tone="danger">bug</Chip>}
            {isFeatureRequest(thread) && <Chip tone="accent">feature request</Chip>}
          </div>
          <div
            style={{
              font: "400 13px var(--font-ui)",
              color: "var(--ink-3)",
              marginTop: 4,
            }}
          >
            {thread.counterpart_name || ""}
            {thread.counterpart_email && (
              <>
                {thread.counterpart_name ? " · " : ""}
                <a
                  href={`mailto:${thread.counterpart_email}`}
                  style={{
                    color: "var(--link)",
                    textDecoration: "none",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {thread.counterpart_email}
                </a>
              </>
            )}
          </div>
          {thread.triage?.summary && (
            <div
              style={{
                font: "400 13.5px/1.55 var(--font-ui)",
                color: "var(--ink-2)",
                marginTop: 8,
              }}
            >
              {thread.triage.summary}
            </div>
          )}
          {thread.triage?.error && (
            <div
              style={{
                fontSize: 12.5,
                color: "var(--danger-text)",
                marginTop: 6,
              }}
            >
              Triage error: {thread.triage.error}
            </div>
          )}

          {/* Action row: one primary, everything else ghost */}
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
              marginTop: 12,
            }}
          >
            {thread.status !== "closed" ? (
              <Button
                size="sm"
                variant="primary"
                onClick={() => doPatch({ status: "closed" }, "Closed")}
                disabled={busy}
              >
                Close
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={() => doPatch({ status: "new" }, "Reopened")}
                disabled={busy}
              >
                Reopen
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={doRetriage} disabled={busy}>
              Re-triage
            </Button>
            <Button size="sm" variant="ghost" onClick={() => snooze(1)} disabled={busy}>
              Snooze 1d
            </Button>
            <Button size="sm" variant="ghost" onClick={() => snooze(3)} disabled={busy}>
              3d
            </Button>
            <Button size="sm" variant="ghost" onClick={() => snooze(7)} disabled={busy}>
              7d
            </Button>
            {/* Ignored threads never enter the folder, so no button there.
                Back to inbox only undoes a manual move: a thread the 24h
                rule foldered would stay put after clearing the stamp. */}
            {thread.status !== "ignored" &&
              (!inFeatureRequestFolder(thread) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    doPatch(
                      { feature_request_moved_at: new Date().toISOString() },
                      "Moved to Feature requests",
                    )
                  }
                  disabled={busy}
                >
                  Move to Feature requests
                </Button>
              ) : (
                thread.feature_request_moved_at &&
                !inFeatureRequestFolder({ ...thread, feature_request_moved_at: null }) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      doPatch({ feature_request_moved_at: null }, "Moved back to the inbox")
                    }
                    disabled={busy}
                  >
                    Back to inbox
                  </Button>
                )
              ))}
          </div>
        </div>

        {/* Messages — iMessage-style transcript */}
        <div
          style={{
            padding: "18px 22px",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {buildTranscript(detail?.messages ?? []).map((item) =>
            item.kind === "separator" ? (
              <TimeSeparator key={item.key} at={item.at} />
            ) : (
              <MessageBubble
                key={item.message.id}
                message={item.message}
                firstInGroup={item.firstInGroup}
                lastInGroup={item.lastInGroup}
              />
            ),
          )}
          {!detail && !error && (
            <div style={{ color: "var(--ink-3)", fontSize: 13 }}>Loading messages…</div>
          )}
        </div>

        <div style={{ padding: "0 22px 20px" }}>

        {/* App Store codes: Yearly Special for discount asks, Pearl Pack thank-yous */}
        {detail && replyTo && (
          <OfferCodeCard
            thread={thread}
            messages={detail.messages}
            draftBodies={activeDrafts.map((d) => d.body)}
            assigned={detail.offerCodes ?? []}
            redemptions={detail.offerRedemptions ?? null}
            discountAsked={askedForDiscount(thread, detail.messages)}
            feedbackLike={
              thread.category === "feedback" ||
              thread.source === "feedback" ||
              isFeatureRequest(thread)
            }
            onInsert={fillCompose}
            onAddToReply={(edit) => {
              const first = activeDrafts.find((d) => d.status !== "sent");
              const base = compose.trim()
                ? compose
                : first
                  ? (draftEdits[first.id] ?? first.body)
                  : "";
              fillCompose(edit(base));
            }}
            onChanged={load}
          />
        )}

        {/* Saved reply for bug reports: fills the compose box, a person sends it */}
        {detail && replyTo && canAskForBugDetails(thread) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 20,
            }}
          >
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                fillCompose(
                  bugDetailsReply(
                    thread,
                    detail.messages,
                    activeDrafts.map((d) => d.body),
                    detail.feedbackMeta?.platform,
                  ),
                )
              }
              title="Drops a reply into the compose box asking which screen, what they tapped, their phone and OS version, and a screen recording. Nothing is sent until you press Send."
            >
              Insert bug details request
            </Button>
            <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
              Asks for the screen, the last tap, phone and OS version, and a recording.
            </span>
          </div>
        )}

        {/* Drafts */}
        {activeDrafts.length > 0 && replyTo && (
          <div style={{ marginBottom: 20 }}>
            <SectionLabel>AI drafts, pick one, edit, send</SectionLabel>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
                gap: 12,
              }}
            >
              {activeDrafts.map((d) => (
                <DraftCard
                  key={d.id}
                  draft={d}
                  value={draftEdits[d.id] ?? d.body}
                  onChange={(v) => setDraftEdits((s) => ({ ...s, [d.id]: v }))}
                  onSend={() =>
                    setConfirmSend({
                      body: draftEdits[d.id] ?? d.body,
                      draftId: d.id,
                      key: crypto.randomUUID(),
                    })
                  }
                  disabled={busy || d.status === "sent"}
                />
              ))}
            </div>
          </div>
        )}

        {/* Free-form compose */}
        {replyTo ? (
          <div>
            <SectionLabel>Or write your own</SectionLabel>
            <textarea
              ref={composeRef}
              value={compose}
              onChange={(e) => setCompose(e.target.value)}
              placeholder={`Reply to ${replyTo}…`}
              rows={compose.length > 400 ? 12 : 5}
              style={textareaStyle(isMobile)}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
              <Button
                variant="primary"
                size="sm"
                disabled={busy || !compose.trim()}
                onClick={() =>
                  setConfirmSend({ body: compose, key: crypto.randomUUID() })
                }
              >
                Send reply
              </Button>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
            No reply email on this {thread.source === "feedback" ? "feedback" : "thread"} —
            the user submitted without an address.
          </div>
        )}
        </div>
      </div>

      {/* User + actions rail */}
      <div
        style={{
          width: isMobile ? "100%" : 300,
          minWidth: isMobile ? undefined : 300,
        }}
      >
        <UserSidebar
          thread={thread}
          actions={detail?.actions ?? []}
          rcProjectId={detail?.revenueCatProjectId ?? null}
          feedbackMeta={detail?.feedbackMeta ?? null}
          onInsertTemplate={fillCompose}
          onActionDone={async () => {
            await load();
            onChanged();
          }}
        />
      </div>

      {confirmSend && (
        <ConfirmDialog
          title="Send this reply?"
          message={
            <div>
              <div style={{ marginBottom: 8 }}>
                To: <strong>{replyTo}</strong>
              </div>
              <div
                style={{
                  whiteSpace: "pre-wrap",
                  maxHeight: 220,
                  overflowY: "auto",
                  padding: 10,
                  background: "var(--surface-2)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
              >
                {confirmSend.body}
              </div>
            </div>
          }
          confirmLabel="Send"
          busy={busy}
          busyLabel="Sending…"
          onConfirm={() =>
            doSend(confirmSend.body, confirmSend.draftId, confirmSend.key)
          }
          onCancel={() => setConfirmSend(null)}
        />
      )}
    </div>
  );
}

/**
 * Mobile textareas must be ≥16px or iOS Safari zooms the whole page on
 * focus; desktop keeps the denser 13px.
 */
function textareaStyle(isMobile: boolean): React.CSSProperties {
  return {
    width: "100%",
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid var(--line-2)",
    background: "var(--surface)",
    color: "var(--ink)",
    fontSize: isMobile ? 16 : 13,
    lineHeight: 1.5,
    fontFamily: "inherit",
    resize: "vertical",
  };
}

type OfferRowSpec = {
  offer: OfferName;
  title: string;
  /** what the button does, before a code is assigned */
  blurb: string;
  claimLabel: string;
  againLabel: string;
  primary: boolean;
  /** extra warning under the blurb */
  warning?: string;
  /** turn the claimed code into the compose text */
  apply: (code: OfferCodeRow) => void;
};

/**
 * One-time App Store codes for this thread. Rows:
 *  - Yearly Special, when the customer asked for a discount: writes the
 *    whole code reply into the compose box.
 *  - Pearl Pack, on any iPhone thread: adds a thank-you with the code to
 *    the reply being written (or the first AI draft), above the sign-off.
 * One click claims the next free code of that offer; a repeat click reuses
 * it. Sending stays the usual confirm-gated Send. Codes do nothing for Play
 * or web customers, so their rows are off when we know they aren't on iPhone.
 */
function OfferCodeCard({
  thread,
  messages,
  draftBodies,
  assigned,
  redemptions,
  discountAsked,
  feedbackLike,
  onInsert,
  onAddToReply,
  onChanged,
}: {
  thread: SupportThreadRow;
  messages: SupportMessageRow[];
  /** the AI drafts, which may know a first name the thread doesn't */
  draftBodies: string[];
  assigned: OfferCodeRow[];
  /** redemption status by code; null when the lookup failed */
  redemptions: Record<string, OfferRedemption> | null;
  discountAsked: boolean;
  feedbackLike: boolean;
  onInsert: (text: string) => void;
  /** gets the current reply text (compose, else the first draft) */
  onAddToReply: (edit: (base: string) => string) => void;
  onChanged: () => Promise<void> | void;
}) {
  const signal = iphoneSignal(thread, messages);
  // An expired code no longer counts as assigned: the next click claims a
  // fresh one (the SQL function skips expired codes too).
  const has = (o: OfferName) =>
    assigned.find((c) => c.offer_name === o && !isExpiredCode(c)) ?? null;
  const expired = (o: OfferName) =>
    assigned.find((c) => c.offer_name === o && isExpiredCode(c)) ?? null;
  const rows: OfferRowSpec[] = [];
  if (discountAsked || has(YEARLY_SPECIAL) || expired(YEARLY_SPECIAL)) {
    rows.push({
      offer: YEARLY_SPECIAL,
      title: "Asked for a discount",
      blurb: `Writes a reply with a one-time code for the Yearly Special (${YEARLY_SPECIAL_PRICE}/yr).`,
      claimLabel: "Insert Yearly Special code",
      againLabel: "Insert code reply again",
      primary: true,
      apply: (code) => onInsert(offerCodeReply(thread, code, messages, draftBodies)),
    });
  }
  if (signal.ios !== "no" || has(PEARL_PACK)) {
    rows.push({
      offer: PEARL_PACK,
      title: "Thank them with pearls",
      blurb: `Adds a free ${PEARL_PACK_PEARLS}-pearl pack code to your reply, above the sign-off.`,
      claimLabel: "Add Pearl Pack",
      againLabel: "Add Pearl Pack again",
      primary: feedbackLike && !discountAsked,
      warning: PEARL_CODES_CREDIT_PEARLS
        ? undefined
        : "The app doesn't add pearls from redeemed codes yet, so hold off sending these until that's fixed.",
      apply: (code) =>
        onAddToReply((base) => addPearlPackToReply(base, thread, code, messages)),
    });
  }
  if (rows.length === 0) return null;

  return (
    <div
      style={{
        border: "1px solid var(--line)",
        background: "var(--surface-2)",
        borderRadius: 14,
        padding: "12px 14px",
        marginBottom: 18,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ font: "650 13px var(--font-ui)", color: "var(--ink)" }}>App Store codes</span>
        <Chip tone={signal.ios === "yes" ? "success" : signal.ios === "no" ? "danger" : "warning"}>
          {signal.ios === "yes" ? "iPhone" : signal.ios === "no" ? "not iPhone" : "device unknown"}
        </Chip>
        <span style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)" }}>{signal.reason}</span>
      </div>
      {rows.map((r, i) => (
        <OfferCodeRowView
          key={r.offer}
          spec={r}
          first={i === 0}
          thread={thread}
          assigned={has(r.offer)}
          redemption={
            // Only Yearly Special redemptions are visible in RevenueCat.
            r.offer === YEARLY_SPECIAL && has(r.offer) && redemptions
              ? describeRedemption(redemptions[has(r.offer)!.code], has(r.offer)!.used_at)
              : null
          }
          expiredCode={expired(r.offer)}
          blocked={signal.ios === "no" && !has(r.offer)}
          unknownDevice={signal.ios === "unknown"}
          blockedReason={signal.reason}
          onChanged={onChanged}
        />
      ))}
    </div>
  );
}

function OfferCodeRowView({
  spec,
  first,
  thread,
  assigned,
  redemption,
  expiredCode,
  blocked,
  unknownDevice,
  blockedReason,
  onChanged,
}: {
  spec: OfferRowSpec;
  first: boolean;
  thread: SupportThreadRow;
  assigned: OfferCodeRow | null;
  /** whether the assigned code was redeemed; null when we can't tell */
  redemption: RedemptionCopy | null;
  /** a code this thread got from a batch that has since expired */
  expiredCode: OfferCodeRow | null;
  blocked: boolean;
  unknownDevice: boolean;
  blockedReason: string;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const { copied, copy } = useCopy();
  const [busy, setBusy] = React.useState(false);
  const [confirmRelease, setConfirmRelease] = React.useState(false);
  const claimingRef = React.useRef(false);

  const claim = async () => {
    if (claimingRef.current) return;
    claimingRef.current = true;
    setBusy(true);
    try {
      const { code, created } = await claimThreadOfferCode(thread.id, spec.offer);
      spec.apply(code);
      toast(
        created
          ? `${spec.offer} code ${code.code} reserved for this thread`
          : `Using this thread's ${spec.offer} code ${code.code}`,
      );
      await onChanged();
    } catch (e) {
      toast(`Couldn't get a code: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      claimingRef.current = false;
      setBusy(false);
    }
  };

  const release = async () => {
    setBusy(true);
    try {
      const { released } = await releaseThreadOfferCode(thread.id, spec.offer);
      toast(`${released} is back in the pool`);
      await onChanged();
    } catch (e) {
      toast(`Release failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
      setConfirmRelease(false);
    }
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        paddingTop: first ? 0 : 10,
        borderTop: first ? "none" : "1px solid var(--line)",
      }}
    >
      <span style={{ font: "650 12.5px var(--font-ui)", color: "var(--ink)" }}>
        {assigned ? `${spec.offer} code assigned` : spec.title}
      </span>
      <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-2)" }}>
        {assigned ? (
          <>
            <span
              style={{
                font: "600 12.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                color: "var(--ink)",
              }}
            >
              {assigned.code}
            </span>{" "}
            (#{assigned.position}) was reserved {timeAgo(assigned.used_at)}. Re-inserting
            reuses it, so the same person never burns two codes.
          </>
        ) : blocked ? (
          <>App Store codes only redeem on iPhone, so a code won&apos;t help this {blockedReason}.</>
        ) : (
          <>
            {spec.blurb}
            {unknownDevice && " Check they're on iPhone before you send it."}
          </>
        )}
      </div>
      {assigned && redemption && (
        <div style={{ font: "400 12px/1.5 var(--font-ui)", color: "var(--ink-2)" }}>
          <strong
            style={{
              fontWeight: 650,
              color: redemption.tone === "neutral" ? "var(--ink)" : `var(--${redemption.tone}-text)`,
            }}
          >
            {redemption.headline}
          </strong>{" "}
          {redemption.detail}
        </div>
      )}
      {expiredCode && !assigned && (
        <div style={{ font: "500 12px/1.45 var(--font-ui)", color: "var(--danger-text)" }}>
          The code this thread got earlier ({expiredCode.code}) is from a batch that expired on{" "}
          {expiredCode.expires_on}, so it won&apos;t redeem. The button sends a fresh one.
        </div>
      )}
      {spec.warning && (
        <div style={{ font: "500 12px/1.45 var(--font-ui)", color: "var(--danger-text)" }}>
          {spec.warning}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button
          size="sm"
          variant={spec.primary ? "primary" : "secondary"}
          onClick={claim}
          disabled={busy || blocked}
        >
          {busy ? "Getting a code…" : assigned ? spec.againLabel : spec.claimLabel}
        </Button>
        {assigned && (
          <>
            <Button size="sm" variant="ghost" onClick={() => copy(assigned.redeem_url)}>
              {copied ? "Copied" : "Copy link"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmRelease(true)} disabled={busy}>
              Release code
            </Button>
          </>
        )}
      </div>
      {confirmRelease && assigned && (
        <ConfirmDialog
          title="Put this code back in the pool?"
          message={`Only do this if ${assigned.code} was never sent. If the customer already has it, the next person would get a code that no longer works.`}
          confirmLabel="Release"
          busy={busy}
          busyLabel="Releasing…"
          onConfirm={release}
          onCancel={() => setConfirmRelease(false)}
        />
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        font: "650 11.5px var(--font-ui)",
        color: "var(--ink-3)",
        marginBottom: 8,
      }}
    >
      {children}
    </div>
  );
}

function DraftCard({
  draft,
  value,
  onChange,
  onSend,
  disabled,
}: {
  draft: SupportDraftRow;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled: boolean;
}) {
  const isMobile = useIsMobile();
  return (
    <div
      style={{
        border: "1px solid var(--line)",
        borderRadius: 12,
        padding: 12,
        background: "var(--surface)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Chip tone={draft.variant === 1 ? "ink" : "neutral"}>
          Draft {draft.variant === 1 ? "A" : "B"}
        </Chip>
        {draft.status === "sent" && <Chip tone="success">sent</Chip>}
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={9}
        style={{ ...textareaStyle(isMobile), fontSize: isMobile ? 16 : 12.5 }}
      />
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Button variant="primary" size="sm" onClick={onSend} disabled={disabled}>
          Send this reply
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// iMessage-style transcript: consecutive same-side messages cluster into
// groups (tight gaps, one tail), and a centered timestamp separates runs
// more than an hour apart — no per-bubble labels.

const GROUP_GAP_MS = 10 * 60_000;
const SEPARATOR_GAP_MS = 60 * 60_000;

type TranscriptItem =
  | { kind: "separator"; key: string; at: string }
  | {
      kind: "message";
      message: SupportMessageRow;
      firstInGroup: boolean;
      lastInGroup: boolean;
    };

function buildTranscript(messages: SupportMessageRow[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const gapBefore = prev
      ? new Date(m.sent_at).getTime() - new Date(prev.sent_at).getTime()
      : Infinity;
    const gapAfter = next
      ? new Date(next.sent_at).getTime() - new Date(m.sent_at).getTime()
      : Infinity;
    const separated = gapBefore > SEPARATOR_GAP_MS;
    if (separated) {
      items.push({ kind: "separator", key: `sep-${m.id}`, at: m.sent_at });
    }
    items.push({
      kind: "message",
      message: m,
      firstInGroup:
        separated || !prev || prev.direction !== m.direction || gapBefore > GROUP_GAP_MS,
      lastInGroup:
        !next || next.direction !== m.direction || gapAfter > GROUP_GAP_MS,
    });
  }
  return items;
}

function TimeSeparator({ at }: { at: string }) {
  const d = new Date(at);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const label = `${
    sameDay
      ? "Today"
      : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
  } ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  return (
    <div
      style={{
        textAlign: "center",
        font: "650 11px var(--font-ui)",
        color: "var(--ink-4)",
        margin: "14px 0 10px",
      }}
    >
      {label}
    </div>
  );
}

/**
 * Body text with the quoted reply chain ("On … wrote:" + "> …") collapsed
 * behind a Gmail-style ⋯ toggle. `inverted` restyles for the filled
 * outgoing bubble (white text on accent).
 */
function MessageBody({
  body,
  inverted,
}: {
  body: string | null;
  inverted: boolean;
}) {
  const [showQuoted, setShowQuoted] = React.useState(false);
  const { main, quoted } = React.useMemo(() => splitQuotedText(body), [body]);
  // --on-accent flips white→deep-brown in dark mode, keeping AA on the
  // filled bubble in both themes.
  const dim = inverted
    ? "color-mix(in oklab, var(--on-accent) 78%, transparent)"
    : "var(--ink-3)";
  return (
    <div>
      <div
        style={{
          font: "400 13.5px/1.5 var(--font-ui)",
          color: inverted ? "var(--on-accent)" : "var(--ink)",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {main || "(no text)"}
      </div>
      {quoted && (
        <div style={{ marginTop: 8 }}>
          <button
            onClick={() => setShowQuoted((v) => !v)}
            title={showQuoted ? "Hide quoted text" : "Show quoted text"}
            style={{
              border: "none",
              background: inverted
                ? "color-mix(in oklab, var(--on-accent) 22%, transparent)"
                : "var(--line)",
              color: dim,
              borderRadius: 999,
              padding: "2px 10px",
              font: "650 11px var(--font-ui)",
              letterSpacing: "0.08em",
              cursor: "pointer",
              lineHeight: "14px",
            }}
          >
            •••
          </button>
          {showQuoted && (
            <div
              style={{
                marginTop: 8,
                paddingLeft: 10,
                borderLeft: `2px solid ${inverted ? "color-mix(in oklab, var(--on-accent) 40%, transparent)" : "var(--line-2)"}`,
                font: "400 12.5px/1.5 var(--font-ui)",
                color: dim,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              {quoted}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MessageBubble({
  message,
  firstInGroup,
  lastInGroup,
}: {
  message: SupportMessageRow;
  firstInGroup: boolean;
  lastInGroup: boolean;
}) {
  const inbound = message.direction === "inbound";
  const images = (message.attachments ?? []).filter((a) => a.url);
  const files = (message.attachments ?? []).filter((a) => !a.url && a.filename);

  // iMessage geometry: 18px corners, with the near-side corners tightened
  // inside a group; the tight bottom-near corner reads as the tail.
  const R = 18;
  const r = 5;
  const borderRadius = inbound
    ? `${firstInGroup ? R : r}px ${R}px ${R}px ${r}px`
    : `${R}px ${firstInGroup ? R : r}px ${r}px ${R}px`;

  return (
    <div
      style={{
        display: "flex",
        justifyContent: inbound ? "flex-start" : "flex-end",
        marginTop: firstInGroup ? 10 : 2,
        marginBottom: lastInGroup ? 2 : 0,
      }}
      title={new Date(message.sent_at).toLocaleString()}
    >
      <div
        style={{
          background: inbound ? "var(--surface-2)" : "var(--accent)",
          borderRadius,
          padding: "9px 13px",
          maxWidth: "72%",
          display: "flex",
          flexDirection: "column",
          gap: 6,
          boxShadow: inbound ? "none" : "0 1px 2px rgba(0,0,0,0.08)",
        }}
      >
        <MessageBody
          body={messageText(message.body_text, message.body_html)}
          inverted={!inbound}
        />
        {images.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {images.map((img, i) => (
              <a key={i} href={img.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.url}
                  alt={`attachment ${i + 1}`}
                  style={{
                    width: 110,
                    height: 110,
                    objectFit: "cover",
                    borderRadius: 10,
                    border: "1px solid var(--line)",
                  }}
                />
              </a>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div
            style={{
              fontSize: 11,
              color: inbound
                ? "var(--ink-4)"
                : "color-mix(in oklab, var(--on-accent) 78%, transparent)",
            }}
          >
            📎 {files.map((f) => f.filename).join(", ")}
          </div>
        )}
      </div>
    </div>
  );
}
