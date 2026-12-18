// LLM assist for Irodori-TTS v5: a local LLM (llama.cpp server with the
// bridge LoRA) reads a Japanese post with its free-form acting directions
// and returns the spoken line with Irodori's English tags in place.
// Anything that fails here falls back to the dictionary conversion.
import tiers from "./irodori-v5-tags.json" with { type: "json" };
import { withV5Cues } from "./irodori-v5.mjs";
import { cues } from "./irodori-v5-cues.mjs";
import { llmGate } from "./llm-gate.mjs";

export const ASSIST_SYSTEM =
  "日本語の発言から演技を読み取り、セリフだけを Irodori-TTS v5 の英語タグ付きで返す。";
export const ASSIST_TIMEOUT_MS = 1500;
const RANGES = [
  "soft",
  "whisper",
  "slow",
  "fast",
  "forceful",
  "emphasis",
  "stress",
];
const PAREN = /（[^（）]*）/gu;
const SPACE = /\s+/gu;

// The text the LLM sees: brackets become 「」 as in the dictionary path, so
// that [ ] < > in its answer can only be tags. （通常） stays: the LoRA was
// trained to end ranges there, both the user's and the one a long post
// carries into its later parts.
export function assistInput(text) {
  return text
    .replace(/[［[＜<]/gu, "「")
    .replace(/[］\]＞>]/gu, "」")
    .trim();
}

// How long the answer may be. A right answer is about as many tokens as the
// input has characters (all 8,201 training, validation and evaluation answers
// are within characters + 10), so a looping answer is cut early and the
// dictionary reads the line instead.
export function assistMaxTokens(input) {
  return Math.min(512, [...input].length + 24);
}

// The words the LLM may put in a tag: Tier 1・2 and every word the
// dictionary sends, so that the LLM can say whatever the dictionary says.
export function assistTagWords() {
  const words = new Set([...tiers["1"], ...tiers["2"]]);
  for (const tag of Object.values(cues))
    if (tag.startsWith("["))
      for (const word of tag.slice(1, -1).split(",")) words.add(word.trim());
  return words;
}

let grammar;
// GBNF that admits only those tag words (as a prefix tree, so the
// sampler does not test thousands of alternatives) and closed range tags.
export function assistGrammar() {
  if (grammar) return grammar;
  const words = [...assistTagWords()].sort();
  const trie = new Map();
  for (const word of words) {
    let node = trie;
    for (const ch of word) {
      if (!node.has(ch)) node.set(ch, new Map());
      node = node.get(ch);
    }
    node.set("", new Map());
  }
  const lit = (s) => JSON.stringify(s);
  const compress = (node) => {
    const out = [];
    for (const [ch, child] of node) {
      if (ch === "") continue;
      let label = ch,
        next = child;
      while (next.size === 1 && !next.has("")) {
        const [[c, n]] = next;
        label += c;
        next = n;
      }
      out.push([label, next]);
    }
    return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  };
  const rules = [];
  let count = 0;
  const emit = (node, name) => {
    const alts = compress(node).map(([label, child]) => {
      if (!compress(child).length) return lit(label);
      const sub = `w${++count}`;
      emit(child, sub);
      return `${lit(label)} ${sub}${child.has("") ? "?" : ""}`;
    });
    rules.push(`${name} ::= ${alts.join(" | ")}`);
  };
  emit(trie, "word");
  grammar = [
    "root ::= item*",
    `item ::= text | tag | ${RANGES.map((r) => `r-${r}`).join(" | ")}`,
    String.raw`text ::= [^\[\]<>]`,
    'tag ::= "[" word ( ", " word )* "]"',
    ...RANGES.map((r) => `r-${r} ::= "<${r}>" item* "</${r}>"`),
    ...rules.reverse(),
  ].join("\n");
  return grammar;
}

// The words of a tagged line, or the reason its tags are not well formed.
function spokenWords(tagged) {
  const tags = [...tagged.matchAll(/\[([^[\]]*)\]/gu)].map((m) => m[1]);
  if (tags.some((t) => !/^[a-z][a-z0-9 ,'-]*$/u.test(t.trim())))
    return { problem: "tag" };
  let rest = tagged.replace(/\[[^[\]]*\]/gu, "");
  const stack = [];
  for (const [, close, name] of rest.matchAll(/<(\/?)([^<>]*)>/gu)) {
    if (!RANGES.includes(name)) return { problem: "range" };
    if (!close) stack.push(name);
    else if (stack.pop() !== name) return { problem: "range" };
  }
  if (stack.length) return { problem: "range" };
  rest = rest.replace(/<[^<>]*>/gu, "");
  if (/[[\]<>]/u.test(rest)) return { problem: "bracket" };
  if (!rest.replace(SPACE, "")) return { problem: "empty" };
  return { rest };
}

// Accept the answer only if its tags are well formed and the words without
// the tags come from the post itself: the whole post, its quoted lines, or
// the post without its instruction parentheses.
export function checkTagged(answer, input) {
  const { problem, rest } = spokenWords(answer);
  if (problem) return problem;
  const spoken = rest.replace(SPACE, "");
  const source = input.replace(SPACE, "");
  const quoted = [...input.matchAll(/[『「]([^『』「」]*)[』」]/gu)]
    .map((m) => m[1])
    .join("")
    .replace(SPACE, "");
  const keep = new Set(rest.match(PAREN) ?? []);
  const bare = input
    .replace(PAREN, (group) => (keep.has(group) ? group : ""))
    .replace(SPACE, "");
  if (source.includes(spoken) || spoken === quoted || spoken === bare)
    return null;
  return "text";
}

const failures = new Map();
function report(reason) {
  const n = (failures.get(reason) ?? 0) + 1;
  failures.set(reason, n);
  if (n === 1 || n % 20 === 0)
    console.warn(
      `LLM assist を使わず従来の変換で読みました（${reason}、${n}回目）`,
    );
}

// Returns the tagged line for v5's input, or null to use the dictionary. A
// live line goes before the slower requests to the same server (llm-gate.mjs).
export async function assistV5Input(text, assist, options = {}) {
  const input = assistInput(text);
  if (!input) return null;
  const gate = options.gate ?? llmGate(assist.endpoint);
  return gate.urgent(() => tagged(input, assist, options));
}

async function tagged(
  input,
  { endpoint, timeoutMs = ASSIST_TIMEOUT_MS },
  { fetchImpl = fetch, signal },
) {
  try {
    const response = await fetchImpl(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: ASSIST_SYSTEM },
          { role: "user", content: input },
        ],
        temperature: 0,
        top_k: 1,
        max_tokens: assistMaxTokens(input),
        grammar: assistGrammar(),
        chat_template_kwargs: { enable_thinking: false },
        stream: false,
      }),
      signal: AbortSignal.any([
        AbortSignal.timeout(timeoutMs),
        ...(signal ? [signal] : []),
      ]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      report(`HTTP ${response.status}`);
      return null;
    }
    const data = await response.json();
    // An answer cut at max_tokens may still look like the start of the line.
    if (data?.choices?.[0]?.finish_reason === "length") {
      report("出力が長さの上限で切れた");
      return null;
    }
    const answer = String(data?.choices?.[0]?.message?.content ?? "").trim();
    const problem = checkTagged(answer, input);
    if (problem) {
      report(`応答の検査で不合格: ${problem}`);
      return null;
    }
    // A Japanese cue the LLM left is read by the dictionary, so that no cue
    // is spoken aloud.
    const line = withV5Cues(answer);
    const after = spokenWords(line).problem;
    if (after) {
      report(`辞書で読んだあとの検査で不合格: ${after}`);
      return null;
    }
    return line;
  } catch (error) {
    if (signal?.aborted) throw error;
    report(error?.name === "TimeoutError" ? "時間切れ" : "接続できない");
    return null;
  }
}
