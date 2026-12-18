import test from "node:test";
import assert from "node:assert/strict";
import { requestVoiceProposal } from "./voice-designer-ai.mjs";
import { LlmBusyError, LlmGate } from "./llm-gate.mjs";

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
