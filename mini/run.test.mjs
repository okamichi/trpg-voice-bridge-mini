import test from "node:test";
import assert from "node:assert/strict";
import { assistOption, designerOption, runMini } from "./run.mjs";

test("--assist-llm-endpoint is for v5 and takes a URL and a timeout", () => {
  assert.equal(assistOption(undefined, undefined, true), undefined);
  assert.deepEqual(assistOption("http://127.0.0.1:1234/v1/", undefined, true), {
    endpoint: "http://127.0.0.1:1234/v1",
    timeoutMs: 1500,
  });
  assert.deepEqual(assistOption("http://127.0.0.1:1234/v1", "800", true), {
    endpoint: "http://127.0.0.1:1234/v1",
    timeoutMs: 800,
  });
  assert.throws(
    () => assistOption("http://127.0.0.1:1234/v1", undefined, false),
    /Irodori-TTS v5/,
  );
  assert.throws(() => assistOption("127.0.0.1:1234", undefined, true), /URL/);
  assert.throws(
    () => assistOption("ftp://127.0.0.1/v1", undefined, true),
    /URL/,
  );
  assert.throws(
    () => assistOption("http://127.0.0.1:1234/v1", "50", true),
    /100～60000/,
  );
  assert.throws(
    () => assistOption("http://127.0.0.1:1234/v1", "1.5", true),
    /100～60000/,
  );
  assert.throws(() => assistOption(undefined, "1500", true), /一緒に/);
});

test("the LLM's proposals come with a llama-server's /v1, on this machine or another", () => {
  assert.equal(designerOption(undefined), undefined);
  const local = { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 };
  assert.deepEqual(designerOption(local), {
    endpoint: "http://127.0.0.1:1234/v1",
  });
  assert.deepEqual(
    designerOption({ ...local, endpoint: "http://localhost:8080/v1" }),
    { endpoint: "http://localhost:8080/v1" },
  );
  assert.deepEqual(
    designerOption({ ...local, endpoint: "http://192.168.1.5:1234/v1" }),
    { endpoint: "http://192.168.1.5:1234/v1" },
  );
  // Another endpoint tags lines alone: the proposals read /lora-adapters at
  // the root of the server.
  for (const endpoint of [
    "http://127.0.0.1:1234",
    "http://192.168.1.5:1234/api/v1",
    "http://user:pass@192.168.1.5:1234/v1",
    "http://192.168.1.5:1234/v1?key=1",
  ])
    assert.equal(designerOption({ ...local, endpoint }), undefined);
});

test("the old option names are unknown and the external server keeps its rules", async () => {
  for (const name of ["--irodori-v5", "--ai-voice-designer"])
    await assert.rejects(runMini({ args: [name] }), {
      code: "ERR_PARSE_ARGS_UNKNOWN_OPTION",
    });
  await assert.rejects(
    runMini({ args: ["--irodori-tts-server-v5", "--model", "irodori-tts"] }),
    /--irodori-tts-server-v5 は保存先 data と外部TTSを使います/,
  );
});
