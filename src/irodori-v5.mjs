import { resolveV5Cue, cues, isV5Event } from "./irodori-v5-cues.mjs";
// v5 speaks faster or slower by making the speech it generates shorter or
// longer than its predicted length; a line that no longer fits is cut off.
export const V5_SPEED = Object.freeze({ min: 0.8, max: 1.2 });
// A voice saved with a speed out of that range reads at the nearest end.
export const v5Speed = (speed) =>
  Math.min(V5_SPEED.max, Math.max(V5_SPEED.min, speed));
const lineStyle = /^（(?:演技|感情)[:：]([^（）]+)）/u;

export function withoutLineStyle(text) {
  return text.trim().replace(lineStyle, "").trim();
}

export function irodoriV5Delivery(text) {
  const trimmed = text.trim();
  const styleCaption = lineStyle.exec(trimmed)?.[1].trim() ?? "";
  const body = withoutLineStyle(trimmed);
  let input = "";
  let scope = "";
  let scopeStarted = false;
  let spoken = false;
  const literal = (value) => {
    if (scope && !scopeStarted && value) {
      input += `<${scope}>`;
      scopeStarted = true;
    }
    input += value.replace(/[［[＜<]/gu, "「").replace(/[］\]＞>]/gu, "」");
    if (value.trim()) spoken = true;
  };
  const close = () => {
    if (scopeStarted) input += `</${scope}>`;
    scopeStarted = false;
    scope = "";
  };

  for (const { raw, words } of tokens(body)) {
    if (!words) literal(raw);
    else
      for (const word of words) {
        close();
        if (word === "通常") continue;
        const tag = cues[word];
        if (tag.startsWith("[")) input += tag;
        else {
          scope = tag;
        }
      }
  }
  close();
  if (!spoken) throw new Error("読み上げる本文がありません");
  return { input: input.trim(), styleCaption };
}

// LLM assist: a Japanese cue left in the LLM's tagged line is read as the
// dictionary reads it, and the LLM's own tags stay. A range from a cue ends
// at the next cue or before the LLM's next tag; （通常） also ends the LLM's
// open ranges there. A group the dictionary cannot read stays as text.
export function withV5Cues(tagged) {
  let out = "";
  let scope = "";
  let scopeStarted = false;
  // The LLM's ranges opened since the last （通常）; a closing tag found with
  // none open belongs to a range （通常） already closed.
  const open = [];
  const close = () => {
    if (scopeStarted) out += `</${scope}>`;
    scopeStarted = false;
    scope = "";
  };
  for (const { raw, words } of tokens(withoutLineStyle(tagged))) {
    if (words) {
      for (const word of words) {
        close();
        if (word === "通常") {
          while (open.length) out += `</${open.pop()}>`;
          continue;
        }
        const tag = cues[word];
        if (tag.startsWith("[")) out += tag;
        else scope = tag;
      }
      continue;
    }
    for (const piece of raw.split(/(\[[^[\]]*\]|<\/?[a-z]+>)/u)) {
      if (!piece) continue;
      const range = /^<(\/?)([a-z]+)>$/u.exec(piece);
      if (piece.startsWith("[") || range) {
        close();
        if (!range) out += piece;
        else if (!range[1]) {
          open.push(range[2]);
          out += piece;
        } else if (open.length) out += `</${open.pop()}>`;
        continue;
      }
      if (scope && !scopeStarted) {
        out += `<${scope}>`;
        scopeStarted = true;
      }
      out += piece;
    }
  }
  close();
  return out.trim();
}

function* tokens(body) {
  // Consume a balanced group as a unit so a cue inside a literal group
  // cannot accidentally change the delivery.
  for (let at = 0; at < body.length;) {
    const start = body.indexOf("（", at);
    if (start < 0) {
      yield { raw: body.slice(at) };
      break;
    }
    if (start > at) yield { raw: body.slice(at, start) };
    let depth = 1;
    let end = start + 1;
    while (end < body.length && depth) {
      if (body[end] === "（") depth++;
      if (body[end] === "）") depth--;
      end++;
    }
    const group = body.slice(start, end);
    const parts =
      !depth && !group.slice(1, -1).includes("（")
        ? group.slice(1, -1).split("、").map(resolveV5Cue)
        : [];
    yield {
      raw: group,
      words: parts.length && parts.every(Boolean) ? parts.flat() : null,
    };
    at = end;
  }
}

// Split only spoken text at sentence ends. Keep original text for display
// and reconstruct the delivery in force at the start of each TTS request.
export function splitV5Utterance(source, threshold, maxParts) {
  const prefix = lineStyle.exec(source.trim())?.[0] ?? "";
  const body = withoutLineStyle(source);
  const parts = [];
  let length = 0,
    raw = "",
    carry = "",
    scope = "",
    tone = "";
  let ended = false,
    hasWords = false;
  const flush = () => {
    parts.push({
      text: prefix + carry + raw,
      display: ((parts.length ? "" : prefix) + raw).trim(),
    });
    // An instruction appearing here was not at the start of the original post.
    carry = "（通常）" + tone + scope;
    raw = "";
    hasWords = ended = false;
  };
  for (const token of tokens(body)) {
    const pieces = token.raw.startsWith("（")
      ? [token.raw]
      : (token.raw.match(/[^。！？!?\n]+|[。！？!?\n]+[」』）)…‥ \t　]*/gu) ??
        []);
    for (const piece of pieces) {
      const isEnd = /^[。！？!?\n]/u.test(piece);
      if (ended && !isEnd && parts.length < maxParts - 1) flush();
      raw += piece;
      if (token.words) {
        for (const word of token.words) {
          scope = "";
          const tag = cues[word];
          if (word === "通常") tone = "";
          else if (!tag.startsWith("[")) scope = `（${word}）`;
          else if (!isV5Event(tag)) tone = `（${word}）`;
        }
      } else {
        length += [...piece].length;
        if (piece.trim()) hasWords = true;
        if (hasWords && isEnd) ended = true;
      }
    }
  }
  if (!hasWords && parts.length) {
    parts.at(-1).text += raw;
    parts.at(-1).display += raw.trim();
  } else if (raw) flush();
  return length > threshold && parts.length > 1
    ? parts
    : [{ text: source, display: source.trim() }];
}
