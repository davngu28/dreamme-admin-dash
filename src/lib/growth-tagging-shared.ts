/**
 * Client-safe pieces of the creative-tag taxonomy (no node imports —
 * the tagger itself lives in growth-tagging.ts, server-only).
 */

export const VISUAL_FORMATS = [
  "ugc_talking_head",
  "screen_recording",
  "greenscreen",
  "post_it",
  "letter_text",
  "montage",
  "testimonial",
  "comment_response",
  "static_illustration",
  "static_photo",
  "meme",
  "other",
] as const;

export type VisualFormat = (typeof VISUAL_FORMATS)[number];

/**
 * The vocabulary, spelled out for the models that populate it.
 *
 * This lives here rather than next to either schema because BOTH taggers write
 * into the same `visual_format` column — ours in growth-tagging.ts and the
 * competitor pass in competitor-ads.ts — and the whole point of a shared
 * taxonomy is that "their ads and ours" are comparable. When each side carried
 * its own wording, the two were classifying against subtly different
 * definitions, which is invisible in the data and quietly wrong in any
 * side-by-side. One string, one vocabulary.
 *
 * Per-value definitions (rather than a bare enum) measurably improve accuracy:
 * a 2026-08-01 bake-off on the sibling viral-post classifier moved hook_text
 * F1 0.81 -> 0.89 on Haiku and stopped it inventing out-of-enum values.
 */
export const VISUAL_FORMAT_ENUM_DESCRIPTION =
  "The dominant visual execution. " +
  "ugc_talking_head = creator talking to camera ('yapper'); " +
  "screen_recording = phone/app capture; " +
  "greenscreen = subject keyed over a screenshot or backdrop; " +
  "post_it = handwritten note on paper/post-it; " +
  "letter_text = text-dominant static (letter, notes-app, comic-sans scribble); " +
  "montage = fast-cut b-roll mix; " +
  "testimonial = a person recounting their own result, to camera or in text; " +
  "comment_response = replying to an on-screen comment; " +
  "static_illustration = drawn/cartoon static; " +
  "static_photo = photographic static; " +
  "meme = meme/image-macro format. " +
  "Pick the closest match; only use 'other' as a last resort.";

export const VISUAL_FORMAT_LABELS: Record<VisualFormat, string> = {
  ugc_talking_head: "UGC Talking Head",
  screen_recording: "Screen Recording",
  greenscreen: "Greenscreen",
  post_it: "Post-It",
  letter_text: "Letter / Text",
  montage: "Montage",
  testimonial: "Testimonial",
  comment_response: "Comment Response",
  static_illustration: "Static Illustration",
  static_photo: "Static Photo",
  meme: "Meme",
  other: "Other",
};
