import test from "node:test";
import assert from "node:assert/strict";
import {
  STYLE_LIMIT,
  requestSpeakingStyle,
  requestVoiceProposal,
} from "./voice-designer-ai.mjs";
import { LlmBusyError, LlmGate } from "./llm-gate.mjs";
import {
  IRODORI_V5_VOICE_CONFIRMATION,
  V5_SAMPLE_STYLE,
} from "./voice-defaults.mjs";

const endpoint = "http://127.0.0.1:1234/v1";
const input = { endpoint, mode: "adjust", request: "少し高くして" };
const fields = {
  action: "update",
  caption: "柔らかい中高音の声。",
  style: null,
  speed: null,
  trialText: null,
  explanation: "高めにします。",
};
function answer(content, finish_reason = "stop") {
  return Response.json({ choices: [{ finish_reason, message: { content } }] });
}
test("voice proposals constrain output and disable every LoRA only for that request", async () => {
  const requests = [];
  const proposal = await requestVoiceProposal(input, {
    fetchImpl: async (url, init) => {
      requests.push([url.pathname, init]);
      return url.pathname === "/lora-adapters"
        ? Response.json([
            { id: 2, scale: 1 },
            { id: 7, scale: 0.5 },
          ])
        : answer(JSON.stringify(fields));
    },
  });
  assert.equal(proposal.caption, fields.caption);
  const [[adapterPath, adapters], [chatPath, request]] = requests;
  assert.equal(adapterPath, "/lora-adapters");
  assert.equal(adapters.method, undefined);
  assert.equal(chatPath, "/v1/chat/completions");
  const body = JSON.parse(request.body);
  assert.deepEqual(body.lora, [
    { id: 2, scale: 0 },
    { id: 7, scale: 0 },
  ]);
  assert.equal(body.max_tokens, 600);
  assert.equal(body.response_format.schema.properties.caption.maxLength, 1000);
  assert.equal(request.redirect, "error");
});
test("overlong fields, truncated completions, and oversized streams are rejected", async () => {
  for (const [response, pattern] of [
    [
      answer(JSON.stringify({ ...fields, caption: "声".repeat(1001) })),
      /使えない文章/,
    ],
    [answer(JSON.stringify(fields), "length"), /途中で終了/],
    [new Response("x".repeat(65537)), /応答が長すぎ/],
  ]) {
    await assert.rejects(
      requestVoiceProposal(input, {
        fetchImpl: async (url) =>
          url.pathname === "/lora-adapters" ? Response.json([]) : response,
      }),
      pattern,
    );
  }
});

test("a cue in half-width brackets becomes the full-width cue v5 reads as acting", async () => {
  const proposal = await requestVoiceProposal(
    {
      ...input,
      request: "怒ったところを聞きたい",
      current: { sample: "行こう。" },
    },
    {
      fetchImpl: async (url) =>
        url.pathname === "/lora-adapters"
          ? Response.json([])
          : answer(
              JSON.stringify({
                ...fields,
                caption: null,
                trialText: "(怒り)行こう。",
              }),
            ),
    },
  );
  assert.equal(proposal.trialText, "（怒り）行こう。");
});

test("a proposal waits for live lines within its time, then says the LLM was busy", async () => {
  const gate = new LlmGate();
  let release;
  const line = gate.urgent(() => new Promise((done) => (release = done)));
  let asked = false;
  await assert.rejects(
    requestVoiceProposal(input, {
      gate,
      timeoutMs: 30,
      fetchImpl: async () => {
        asked = true;
        return answer(JSON.stringify(fields));
      },
    }),
    LlmBusyError,
  );
  assert.equal(asked, false);
  release();
  await line;
});

// A llama-server that answers the style request with this content.
const styleServer = (content, requests = [], finish = "stop") => ({
  fetchImpl: async (url, init) => {
    requests.push([url.pathname, init]);
    return url.pathname === "/lora-adapters"
      ? Response.json([{ id: 3, scale: 1 }])
      : answer(content, finish);
  },
});

test("a way of speaking is asked for the description and the line, at temperature 0, without the acting LoRA", async () => {
  const requests = [];
  const caption = "高めの若い女性の声。明るく澄んだ響き。";
  const style = await requestSpeakingStyle(
    { endpoint, caption },
    styleServer(
      JSON.stringify({ style: " 高めの若い女性の声で、明るく弾むように。 " }),
      requests,
    ),
  );
  assert.equal(style, "高めの若い女性の声で、明るく弾むように。");
  const [, [chatPath, request]] = requests;
  assert.equal(chatPath, "/v1/chat/completions");
  const body = JSON.parse(request.body);
  assert.equal(body.temperature, 0);
  assert.deepEqual(body.lora, [{ id: 3, scale: 0 }]);
  assert.deepEqual(Object.keys(body.response_format.schema.properties), [
    "style",
  ]);
  assert.deepEqual(JSON.parse(body.messages[1].content), {
    caption,
    line: IRODORI_V5_VOICE_CONFIRMATION,
  });
  // The default is the example, and age, sex and pitch are asked for.
  assert.ok(body.messages[0].content.includes(V5_SAMPLE_STYLE));
  assert.match(body.messages[0].content, /年齢・性別・声の高さ/);
  assert.equal(request.redirect, "error");
  // A llama-server of another machine is asked as well, at its /v1 alone:
  // /lora-adapters is read at the root of the server.
  const hosts = [];
  const elsewhere = styleServer(JSON.stringify({ style: "明るく。" }));
  await requestSpeakingStyle(
    { endpoint: "http://192.168.0.2:1234/v1", caption },
    {
      fetchImpl: (url, init) => {
        hosts.push(url.host);
        return elsewhere.fetchImpl(url, init);
      },
    },
  );
  assert.deepEqual(hosts, ["192.168.0.2:1234", "192.168.0.2:1234"]);
  await assert.rejects(
    requestSpeakingStyle(
      { endpoint: "http://192.168.0.2:1234/api/v1", caption },
      elsewhere,
    ),
    /llama-server の \/v1/,
  );
});

test("an answer that is not a way of speaking is refused, for the default to be used", async () => {
  for (const [content, finish, pattern] of [
    ["{", "stop", /JSON/],
    [JSON.stringify({ style: "明るく。" }), "length", /途中で終了/],
    [JSON.stringify({ style: "  " }), "stop", /書きませんでした/],
    [
      JSON.stringify({ style: "あ".repeat(STYLE_LIMIT + 1) }),
      "stop",
      /長すぎます/,
    ],
    [JSON.stringify({ style: "明るく。\n弾むように。" }), "stop", /文字/],
    [JSON.stringify({ style: "<cheerful>明るく。" }), "stop", /文字/],
    [JSON.stringify({ style: "「やあ」と明るく。" }), "stop", /台詞/],
    [
      JSON.stringify({ style: "今日はどこへ行こうかと明るく。" }),
      "stop",
      /台詞/,
    ],
  ])
    await assert.rejects(
      requestSpeakingStyle(
        { endpoint, caption: "低い声。" },
        styleServer(content, [], finish),
      ),
      pattern,
      content,
    );
  assert.equal(
    await requestSpeakingStyle(
      { endpoint, caption: "低い声。" },
      styleServer(JSON.stringify({ style: "あ".repeat(STYLE_LIMIT) })),
    ),
    "あ".repeat(STYLE_LIMIT),
  );
});

test("a way of speaking gives up at its time, waiting for live lines included", async () => {
  await assert.rejects(
    requestSpeakingStyle(
      { endpoint, caption: "低い声。" },
      {
        timeoutMs: 30,
        fetchImpl: (url, init) =>
          new Promise((resolve, reject) =>
            init.signal.addEventListener("abort", () =>
              reject(init.signal.reason),
            ),
          ),
      },
    ),
    { name: "TimeoutError" },
  );
  const gate = new LlmGate();
  let release;
  const line = gate.urgent(() => new Promise((done) => (release = done)));
  await assert.rejects(
    requestSpeakingStyle(
      { endpoint, caption: "低い声。" },
      { gate, timeoutMs: 30, ...styleServer(JSON.stringify({ style: "x" })) },
    ),
    LlmBusyError,
  );
  release();
  await line;
});
