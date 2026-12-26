import test from "node:test";
import assert from "node:assert/strict";
import {
  TOKEN_GUIDE,
  assistOption,
  designerOption,
  readyGuide,
  runMini,
} from "./run.mjs";
import { inviteGuide, inviteUrl } from "./discord.mjs";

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

test("the invitation guide carries the bot's own URL and the Public Bot steps", () => {
  const guide = inviteGuide("123456789012345678");
  assert.ok(guide.includes(inviteUrl("123456789012345678")));
  assert.match(guide, /アプリケーションが非公開/);
  assert.match(guide, /Public Bot/);
  assert.match(guide, /Install Link/);
});

test("the last lines of a start say how to connect the Collector", () => {
  const guide = readyGuide(8091);
  assert.match(guide, /^### 準備完了 ###\n準備ができました/);
  assert.match(guide, /\/bridge join/);
  assert.match(guide, /「このタブを接続」/);
  assert.ok(guide.includes("http://127.0.0.1:8091"));
});

test("a start without a token says how to make the bot", () => {
  assert.match(TOKEN_GUIDE, /discord\.com\/developers\/applications/);
  assert.match(TOKEN_GUIDE, /New Application/);
  assert.match(TOKEN_GUIDE, /Reset Token/);
});
