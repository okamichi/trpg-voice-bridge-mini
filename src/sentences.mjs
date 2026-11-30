import { DELIVERY_EMOJI, SQUARE_CUE, parseDelivery } from "../delivery.mjs";

export const MAX_PARTS = 10;
export const DEFAULT_SENTENCE_SPLIT_THRESHOLD_CHARS = 150;
const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

// Drama 3's cues, which are not spoken.
const DRAMA_TAG = /\[[^\[\]\r\n]*\]/g;

// The text a line speaks, as the model of family is given it, without the
// cues. family is the model's, as voiceConstraints() gives it.
function spokenText(source, family) {
  const { input } = parseDelivery(source, { family });
  return family === "drama3" ? input.replace(DRAMA_TAG, "") : input;
}

// Count visible body characters; acting cues and whole emoji sequences do not
// consume the threshold. Ordinary parentheses, punctuation and spaces count.
export function utteranceBodyLength(source, family) {
  let length = 0;
  for (const { segment } of graphemes.segment(spokenText(source, family)))
    if (!EMOJI.test(segment)) length++;
  return length;
}

export function splitLongUtterance(
  source,
  thresholdChars = DEFAULT_SENTENCE_SPLIT_THRESHOLD_CHARS,
  family,
) {
  if (utteranceBodyLength(source, family) <= thresholdChars)
    return [{ text: source, display: source.trim() }];
  return splitUtterance(source, MAX_PARTS, family);
}
const END = new Set(["。", "！", "？", "!", "?", "\n"]);
// Closing marks and repeated ends stay with the sentence they close.
const TRAILING = new Set([
  ...END,
  "」",
  "』",
  "）",
  ")",
  "】",
  "…",
  "‥",
  "〜",
  "ー",
  " ",
  "　",
  "\t",
  "\r",
]);
// Irodori's free cue, in square or round brackets of either width.
const FREE_CUE = new RegExp(
  `${SQUARE_CUE.source}|[（(]\\s*(感情|演技)[:：]([^（）()\\r\\n]*)[）)]`,
  "g",
);
const OPEN = new Set(["（", "(", "[", "［"]),
  CLOSE = new Set(["）", ")", "]", "］"]);

function speakable(text, family) {
  try {
    return /[\p{L}\p{N}]/u.test(spokenText(text, family));
  } catch {
    return false;
  }
}

/**
 * Splits one chat message into sentences that can be synthesized and played one
 * after another. Irodori's free-form acting cues apply to the whole message, so
 * they are carried into every part; word and emoji cues, and Drama 3's every
 * cue, stay where they were written. family is the model's, as
 * voiceConstraints() gives it. Returns [{ text, display }], where `text` is
 * what goes to the TTS and `display` is the sentence as it was written.
 */
export function splitUtterance(source, maxParts = MAX_PARTS, family) {
  const sentences = [];
  let current = "",
    depth = 0;
  const chars = [...source];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    current += c;
    if (OPEN.has(c)) depth++;
    else if (CLOSE.has(c) && depth > 0) depth--;
    if (depth === 0 && END.has(c)) {
      while (i + 1 < chars.length && TRAILING.has(chars[i + 1]))
        current += chars[++i];
      sentences.push(current);
      current = "";
    }
  }
  if (current) sentences.push(current);

  const drama = family === "drama3";
  const free = [];
  if (!drama)
    for (const m of source.matchAll(FREE_CUE)) {
      const value = (m[2] ?? m[4]).trim();
      if (!Object.hasOwn(DELIVERY_EMOJI, value)) free.push(m[0]);
    }
  const strip = (s) =>
    drama
      ? s
      : s.replace(FREE_CUE, (tag, k1, v1, k2, v2) =>
          Object.hasOwn(DELIVERY_EMOJI, (v1 ?? v2).trim()) ? tag : "",
        );

  // A part with nothing to speak (only a cue, an emoji or punctuation) joins the next one.
  const parts = [];
  let carry = "";
  for (const s of sentences) {
    const display = carry + s;
    if (!speakable(strip(display), family)) {
      carry = display;
      continue;
    }
    parts.push(display);
    carry = "";
  }
  if (carry) {
    if (parts.length) parts[parts.length - 1] += carry;
    else parts.push(carry);
  }
  while (parts.length > maxParts) {
    const last = parts.pop();
    parts[parts.length - 1] += last;
  }

  if (parts.length <= 1) return [{ text: source, display: source.trim() }];
  return parts.map((p) => ({
    text: free.join("") + strip(p).trim(),
    display: p.trim(),
  }));
}
