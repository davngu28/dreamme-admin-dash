/**
 * Support Inbox: the humanizer pass. Every pair of reply drafts goes through
 * a second model call that edits out the signs of AI writing, following the
 * humanizer skill (based on Wikipedia's "Signs of AI writing"): find the
 * patterns, ask "what makes this obviously AI generated?", then write a final
 * version. Dan asked for this on 2026-12-02 because the drafts "feel so AI".
 *
 * The pass edits wording only. A rewritten draft that drops a link, an
 * amount, a date or a step number is thrown away and the original kept
 * (keepsFacts), so the edit can never change what Dan is telling someone.
 * Any failure keeps the originals.
 */
import { callClaude, firstJson } from "@/lib/anthropic";

/**
 * Phrases that read as an AI support bot. Lower case, matched anywhere.
 * Shown to the drafting prompt as "never write", and flagged per draft to the
 * humanizer pass. Dan's own line "Thanks so much for reaching out" is his
 * real voice, so "reaching out" is deliberately not here.
 */
export const AI_TELLS = [
  // sycophantic, servile (skill §22, §20)
  "absolutely right",
  "you're right to",
  "right to call that out",
  "great question",
  "great catch",
  "certainly",
  "hope this helps",
  "happy to help",
  "more than happy",
  "don't hesitate",
  "feel free to",
  // performed empathy and eagerness
  "i completely understand",
  "i totally understand",
  "i understand how frustrating",
  "i can only imagine",
  "i hear you",
  "rest assured",
  "i'd love to",
  "i would love to",
  "i want to make sure",
  // over-thanking for the report
  "for flagging",
  "for catching this",
  "for bringing this to",
  "really appreciate",
  "appreciate your patience",
  "appreciate you ",
  // support-desk and AI vocabulary (skill §7, §23, §27, §28, §33)
  "dig into",
  "dive into",
  "delve",
  "definitely something",
  "on our end",
  "get to the bottom of",
  "track down",
  "sneaking",
  "sounds like a",
  "any inconvenience",
  "seamless",
  "crucial",
  "additionally",
  "it's important to note",
  "here's the thing",
  "at its core",
];

/** The AI tells a draft uses, in list order. Pure — unit-tested. */
export function aiTells(text: string): string[] {
  const t = text.toLowerCase().replace(/[‘’]/g, "'");
  return AI_TELLS.filter((p) => t.includes(p));
}

/**
 * The humanizer skill, cut down to what shows up in a short support email.
 * Section numbers refer to the skill.
 */
export const HUMANIZER_GUIDE = `Signs of AI writing to remove (from Wikipedia's "Signs of AI writing"):
1. Sycophantic or servile tone: "You're absolutely right", "Great question", "Great catch", telling them they were right to raise it, praising them for writing in.
2. Chatbot artifacts: "I hope this helps", "Certainly!", "Happy to help", "Don't hesitate to reach out", "Feel free to", offers of more help that nobody asked for.
3. Performed empathy and eagerness: "I completely understand", "I can only imagine", "I hear you", "Rest assured", "I'd love to dig into this for you".
4. Echoing the problem back: a sentence that only restates what they told you ("45 and 43 are not the same number!") before getting to the point. Start with the answer or what was done.
5. Over-thanking: more than one thank-you, or thanking them for flagging, catching or bringing something up. One plain thank-you at most.
6. Speculative gap-filling: guessing at a cause ("this sounds like a calculation bug on our end"). Say what you'll check instead.
7. AI vocabulary and filler: delve, dig into, crucial, additionally, seamless, ensure, enhance, valuable, "it's important to note", "on our end", "get to the bottom of", "track down", "in order to", "at this point in time".
8. Generic upbeat conclusions: a closing line that only says something nice and vague ("We're here for you every step of the way!"). Keep at most one short, true warm line.
9. Rule of three and synonym cycling: lists of three adjectives or reasons, the same idea said twice in different words.
10. Negative parallelisms and tailing negations: "It's not just X, it's Y", "no stress, no hassle".
11. Staccato drama and manufactured punchlines: several clipped sentences in a row, a closer written to sound quotable.
12. Fake-candid openers: "Honestly?", "Here's the thing", "Ha,", "Oh,".
13. Even rhythm: every sentence the same length and shape. Real replies mix a short sentence with a longer one.
14. Formatting: no em or en dashes, no bold, no emoji (":)" is fine), straight quotes only.
Do NOT flatten what is human: a plain greeting, a specific detail, a contraction, "&", ":)", one honest warm line, a short sentence for emphasis.`;

/**
 * What a rewrite must keep: links, amounts and any number (dates, step
 * numbers, prices, days). Pure — unit-tested.
 */
export function factTokens(text: string): string[] {
  const urls = text.match(/https?:\/\/[^\s)>\]]+/g) ?? [];
  const rest = text.replace(/https?:\/\/[^\s)>\]]+/g, " ");
  const numbers = rest.match(/\$?\d+(?:[.,]\d+)*/g) ?? [];
  return [...urls.map((u) => u.replace(/[.,!?]+$/, "")), ...numbers];
}

/** True when every link and number in the original is still in the rewrite. */
export function keepsFacts(original: string, rewrite: string): boolean {
  const have = new Set(factTokens(rewrite));
  return factTokens(original).every((t) => have.has(t));
}

/**
 * Pick, per draft, the humanized version when it is usable and keeps the
 * facts, otherwise the original. Pure — unit-tested.
 */
export function pickDrafts(originals: string[], parsed: unknown, signoff: string): string[] {
  const out = (parsed as { drafts?: unknown } | null)?.drafts;
  const rewrites = Array.isArray(out) ? out : [];
  return originals.map((orig, i) => {
    const r = rewrites[i];
    if (typeof r !== "string" || !r.trim()) return orig;
    if (!r.toLowerCase().includes(signoff.toLowerCase()) && orig.toLowerCase().includes(signoff.toLowerCase())) return orig;
    if (!keepsFacts(orig, r)) return orig;
    // A rewrite that loses most of the reply has cut content, not tells.
    if (r.trim().length < orig.trim().length * 0.4) return orig;
    return r.trim();
  });
}

export async function humanizeDrafts(params: {
  model: string;
  drafts: string[];
  signoff: string;
  /** Dan's real sent replies to calibrate to (the skill's voice sample). */
  voiceSample: string;
  /** The customer's latest message, so the edit keeps answering it. */
  latestMessage: string;
}): Promise<string[]> {
  const drafts = params.drafts.filter((d) => d.trim());
  if (!drafts.length) return params.drafts;

  const system = `You are a writing editor. You remove signs of AI-generated writing from customer support replies so they read as if Dan, the co-founder of a small app company, typed them himself.

${HUMANIZER_GUIDE}

Voice calibration. Match these replies Dan actually sent (made-up names and facts, tone only):
${params.voiceSample}

Rules for the edit:
- Rewrite, don't delete: keep every fact, step, link, amount, date and promise, and whatever the reply asks the customer for. Change the wording, never what Dan is telling them or what he has done. Never add a claim that something is being fixed, added or worked on.
- Keep numbered steps as numbered steps, plain text.
- Keep the greeting ("Hi <name>!" or "Hi <name>,") and the sign-off line exactly: "${params.signoff}".
- Keep the line near the end telling them they can message Dan anytime and that he reads every email himself. Dan wants it in every reply; reword it if it sounds stiff, never drop it. If the draft ends with a question containing "one thing we could improve", that closing is Dan's exact wording: keep it word for word and add no other closing line.
- Keep it warm: at least one "!" or ":)" somewhere, never on an apology or bad news.
- No em dashes or en dashes anywhere.
- Keep the two drafts different from each other (one is usually shorter).
- If a draft is already clean, return it unchanged.

Process, for each draft: list what makes it obviously AI generated, then write the final version with those fixed. Output STRICTLY JSON:
{"audit": [[string, ...], [string, ...]], "drafts": [string, string]}`;

  const user = `THE CUSTOMER'S LATEST MESSAGE (for context only, do not quote it):
${params.latestMessage.slice(0, 3000) || "(none)"}

${drafts
  .map((d, i) => {
    const tells = aiTells(d);
    return `DRAFT ${i + 1}${tells.length ? ` (contains: ${tells.map((p) => `"${p.trim()}"`).join(", ")})` : ""}:\n${d}`;
  })
  .join("\n\n---\n\n")}

Humanize both drafts now.`;

  try {
    const raw = await callClaude({ model: params.model, system, content: [{ type: "text", text: user }], maxTokens: 2500 });
    return pickDrafts(drafts, firstJson(raw), params.signoff);
  } catch (e) {
    console.error("humanize drafts failed, keeping the originals:", e instanceof Error ? e.message : e);
    return drafts;
  }
}
