import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mockWav } from "../src/provider.mjs";
import { uploadVoice } from "../src/tts-api.mjs";
import { shapeVoiceUpload } from "./voice-file.mjs";

const fixture = fileURLToPath(
  new URL("../packaging/fixtures/voice-speech.cjs", import.meta.url),
);
const provider = { type: "speech", baseUrl: "http://127.0.0.1:18088" };
const model = (architecture) => ({
  id: "m",
  speech: {
    architecture,
    task: "synthesis",
    voices: [{ name: "none" }],
    options: [],
  },
});

function setup(t, { architecture = "drama3", mode = "ok", timeout } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "voice-file-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, "speech.log"),
    tmpDir = join(dir, "data", "tmp"),
    sent = [],
    lookups = [];
  const inner = async (url, init = {}) => {
    if (String(url).endsWith("/v1/models")) {
      lookups.push(url);
      return Response.json({ data: [model(architecture)] });
    }
    if (typeof init.body === "string") {
      sent.push({ url, body: init.body });
      return new Response("pcm");
    }
    sent.push({
      url,
      fields: Object.fromEntries(
        [...init.body].filter(([key]) => key !== "file"),
      ),
      fileName: init.body.get("file").name,
      file: Buffer.from(await init.body.get("file").arrayBuffer()),
    });
    return Response.json({ held: {} });
  };
  const fetchImpl = shapeVoiceUpload(inner, {
    speech: [process.execPath, fixture, log, mode],
    model: "/models/Drama-3.gguf",
    tmpDir,
    ...(timeout ? { timeout } : {}),
  });
  const runs = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  const upload = (transcript, wav = mockWav()) =>
    uploadVoice(provider, "chat-1", wav, fetchImpl, undefined, transcript);
  return { fetchImpl, sent, lookups, runs, upload, tmpDir };
}

test("for Drama 3 a WAV and its words become a voice file before they reach speech.cpp", async (t) => {
  const f = setup(t);
  const wav = mockWav();
  await f.upload("（笑い）こんにちは。（小声で）(Verakia)😭", wav);
  const [args] = f.runs();
  assert.equal(args[0], "voice");
  assert.equal(args[1], "/models/Drama-3.gguf");
  assert.ok(args[2].startsWith(f.tmpDir));
  assert.equal(args[3], "--transcript");
  // The words as Drama 3 was given them: the shorthand, a bracket of
  // Japanese and an emoji as tags, a bracket of letters as it is.
  assert.equal(args[4], "[笑い]こんにちは。[小声で](Verakia)[悲しげに]");
  assert.ok(args[5].startsWith(f.tmpDir));
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].url, `${provider.baseUrl}/speech/voices`);
  assert.deepEqual(f.sent[0].fields, { name: "chat-1" });
  assert.equal(f.sent[0].fileName, "chat-1.gguf");
  assert.deepEqual(JSON.parse(f.sent[0].file.subarray(4).toString()), {
    model: "/models/Drama-3.gguf",
    transcript: "[笑い]こんにちは。[小声で](Verakia)[悲しげに]",
    bytes: wav.length,
  });
  // Nothing is kept, and the model is looked up once.
  assert.deepEqual(readdirSync(f.tmpDir), []);
  await f.upload("また会いましょう。");
  assert.equal(f.runs().length, 2);
  assert.equal(f.lookups.length, 1);
});

test("for Irodori the WAV goes as it is, without the words", async (t) => {
  const f = setup(t, { architecture: "irodori-tts" });
  const wav = mockWav();
  await f.upload("こんにちは。", wav);
  await f.upload(undefined, wav);
  assert.deepEqual(f.runs(), []);
  assert.deepEqual(
    f.sent.map((s) => [s.fields, s.fileName]),
    [
      [{ name: "chat-1" }, "chat-1.wav"],
      [{ name: "chat-1" }, "chat-1.wav"],
    ],
  );
  assert.deepEqual(f.sent[0].file, wav);
});

test("a Drama 3 voice without words, or one speech cannot make, reaches no server and may be undone", async (t) => {
  const f = setup(t);
  await assert.rejects(f.upload(undefined), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.notRegistered, true);
    assert.match(error.message, /読み上げ文がありません/);
    return true;
  });
  assert.deepEqual(f.runs(), []);
  const failing = setup(t, { mode: "fail" });
  await assert.rejects(failing.upload("こんにちは。"), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.notRegistered, true);
    // speech's code is kept, and its paths are not.
    assert.equal(
      error.message,
      "Drama 3の声のファイルを作れませんでした（invalid_argument: path）",
    );
    return true;
  });
  assert.deepEqual(readdirSync(failing.tmpDir), []);
  const hanging = setup(t, { mode: "hang", timeout: 300 });
  await assert.rejects(hanging.upload("こんにちは。"), /時間内に作れません/);
  assert.equal(f.sent.length + failing.sent.length + hanging.sent.length, 0);
});

test("other requests pass through untouched", async (t) => {
  const f = setup(t);
  const response = await f.fetchImpl(`${provider.baseUrl}/v1/models`);
  assert.equal((await response.json()).data[0].speech.architecture, "drama3");
  const speech = await f.fetchImpl(`${provider.baseUrl}/v1/audio/speech`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(await speech.text(), "pcm");
  assert.deepEqual(f.sent, [
    { url: `${provider.baseUrl}/v1/audio/speech`, body: "{}" },
  ]);
  assert.deepEqual(f.runs(), []);
});
