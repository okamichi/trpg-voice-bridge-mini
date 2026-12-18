import test from "node:test";
import assert from "node:assert/strict";
import tiers from "./irodori-v5-tags.json" with { type: "json" };
import { cues } from "./irodori-v5-cues.mjs";
import {
  ASSIST_SYSTEM,
  assistGrammar,
  assistTagWords,
  assistInput,
  assistMaxTokens,
  assistV5Input,
  checkTagged,
} from "./llm-assist.mjs";
import { LlmGate } from "./llm-gate.mjs";

test("the LLM sees brackets as quotes and keeps （通常）", () => {
  assert.equal(
    assistInput("（演技：静かに）（通常）（緊張）[1d20+5]で<Hard>。"),
    "（演技：静かに）（通常）（緊張）「1d20+5」で「Hard」。",
  );
});

test("an answer may be as long as the input plus a margin", () => {
  assert.equal(assistMaxTokens("やっと着いた。"), 31);
  assert.equal(assistMaxTokens("𠮟る"), 26);
  assert.equal(assistMaxTokens("あ".repeat(600)), 512);
});

test("a tagged answer must be well formed and come from the post", () => {
  const post = "（演技：最後だけ声が震える）平気だよ。……ほんとに。";
  assert.equal(
    checkTagged("[calm]平気だよ。[trembling voice]……ほんとに。", post),
    null,
  );
  assert.equal(
    checkTagged(
      "[confident]こんなの平気。<whisper>……え、今の音なに？</whisper>",
      "最初は強がって、途中で怖くなる。『こんなの平気。……え、今の音なに？』",
    ),
    null,
  );
  assert.equal(
    checkTagged(
      "[nervous]裏口へ。[pause]<whisper>ここ。</whisper>",
      "（緊張）裏口へ。（間）（囁き）ここ。",
    ),
    null,
  );
  // A literal group in the post stays in the line.
  assert.equal(
    checkTagged(
      "鍵（銀）を使って、[surprised]開いた！",
      "鍵（銀）を使って、（驚き）開いた！",
    ),
    null,
  );
  assert.equal(checkTagged("[Calm]平気だよ。", post), "tag");
  assert.equal(checkTagged("[落ち着いて]平気だよ。", post), "tag");
  assert.equal(checkTagged("<whisper>平気だよ。", post), "range");
  assert.equal(checkTagged("<quiet>平気だよ。</quiet>", post), "range");
  assert.equal(checkTagged("[calm 平気だよ。", post), "bracket");
  assert.equal(checkTagged("[calm]", post), "empty");
  assert.equal(checkTagged("[calm]平気だってば。", post), "text");
  assert.equal(
    checkTagged("[calm]平気だよ。……ほんとに。本当だよ。", post),
    "text",
  );
});

test("the LLM may use Tier 1・2 and every tag word of the dictionary", () => {
  const words = assistTagWords();
  for (const word of [...tiers["1"], ...tiers["2"]]) assert.ok(words.has(word));
  for (const tag of Object.values(cues))
    if (tag.startsWith("["))
      for (const word of tag.slice(1, -1).split(","))
        assert.ok(words.has(word.trim()), word);
  for (const word of [
    "yawn",
    "cough",
    "long sigh",
    "wry chuckle",
    "chant-like recitation",
  ])
    assert.ok(words.has(word));
  assert.equal(words.size, 4170);
});

test("the grammar admits only the official tags and closed range tags", () => {
  const g = assistGrammar();
  assert.match(g, /^root ::= item\*$/mu);
  assert.match(g, /^tag ::= "\[" word \( ", " word \)\* "\]"$/mu);
  for (const r of [
    "soft",
    "whisper",
    "slow",
    "fast",
    "forceful",
    "emphasis",
    "stress",
  ])
    assert.match(
      g,
      new RegExp(`^r-${r} ::= "<${r}>" item\\* "</${r}>"$`, "mu"),
    );
  assert.equal(assistGrammar(), g);
});

const answer = (content, status = 200) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("the LLM gets the trained instruction, the grammar and greedy decoding", async () => {
  const sent = [];
  const fetchImpl = async (url, request) => {
    sent.push({ url, body: JSON.parse(request.body) });
    return answer(" [calm]平気だよ。[trembling voice]……ほんとに。 ");
  };
  const line = await assistV5Input(
    "（演技：最後だけ声が震える）平気だよ。……ほんとに。",
    { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 },
    { fetchImpl },
  );
  assert.equal(line, "[calm]平気だよ。[trembling voice]……ほんとに。");
  const [{ url, body }] = sent;
  assert.equal(url, "http://127.0.0.1:1234/v1/chat/completions");
  assert.deepEqual(body.messages, [
    { role: "system", content: ASSIST_SYSTEM },
    {
      role: "user",
      content: "（演技：最後だけ声が震える）平気だよ。……ほんとに。",
    },
  ]);
  assert.equal(body.temperature, 0);
  assert.equal(body.top_k, 1);
  assert.equal(body.max_tokens, assistMaxTokens(body.messages[1].content));
  assert.equal(body.grammar, assistGrammar());
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
});

test("a line stops a slower request to the same server and goes first", async () => {
  const gate = new LlmGate();
  let attempts = 0;
  const proposal = gate.slow((signal) => {
    attempts++;
    return attempts === 1
      ? new Promise((_, fail) =>
          signal.addEventListener("abort", () => fail(signal.reason)),
        )
      : "proposal";
  });
  await new Promise((done) => setImmediate(done));
  const line = await assistV5Input(
    "（演技：明るく）おはよう！",
    { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 },
    { fetchImpl: async () => answer("[cheerful]おはよう！"), gate },
  );
  assert.equal(line, "[cheerful]おはよう！");
  assert.equal(await proposal, "proposal");
  assert.equal(attempts, 2);
});

test("a slow, failing or unfaithful LLM leaves the line to the dictionary", async () => {
  const settings = { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 100 };
  const post = "（演技：明るく）おはよう！";
  const slow = (_url, { signal }) =>
    new Promise((_, fail) =>
      signal.addEventListener("abort", () => fail(signal.reason)),
    );
  assert.equal(await assistV5Input(post, settings, { fetchImpl: slow }), null);
  assert.equal(
    await assistV5Input(post, settings, {
      fetchImpl: async () => answer("", 500),
    }),
    null,
  );
  assert.equal(
    await assistV5Input(post, settings, {
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
    }),
    null,
  );
  assert.equal(
    await assistV5Input(post, settings, {
      fetchImpl: async () => answer("[cheerful]おはようございます！"),
    }),
    null,
  );
  // Cut at max_tokens: the start of the line alone must not be read.
  assert.equal(
    await assistV5Input("（演技：明るく）おはよう！今日も元気？", settings, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: "[cheerful]おはよう！" },
                finish_reason: "length",
              },
            ],
          }),
        ),
    }),
    null,
  );
});

test("a cancelled order is not turned into a fallback", async () => {
  const controller = new AbortController();
  const pending = assistV5Input(
    "おはよう",
    { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 5000 },
    {
      signal: controller.signal,
      fetchImpl: (_url, { signal }) =>
        new Promise((_, fail) =>
          signal.addEventListener("abort", () => fail(signal.reason)),
        ),
    },
  );
  controller.abort(new Error("cancelled"));
  await assert.rejects(pending, /cancelled/);
});

test("a Japanese cue the LLM leaves is turned into a tag by the dictionary", async () => {
  const settings = { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 };
  const answer = (content) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  assert.equal(
    await assistV5Input(
      "やっと着いた。（囁き）誰もいないね。（はっとして）待って。",
      settings,
      {
        fetchImpl: async () =>
          answer("やっと着いた。（囁き）誰もいないね。[startled]待って。"),
      },
    ),
    "やっと着いた。<whisper>誰もいないね。</whisper>[startled]待って。",
  );
  // A line left with nothing to speak falls back to the dictionary.
  assert.equal(
    await assistV5Input("（ため息）", settings, {
      fetchImpl: async () => answer("（ため息）"),
    }),
    null,
  );
});
