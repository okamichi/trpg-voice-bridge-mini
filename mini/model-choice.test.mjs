import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { MINI_MODEL } from "./model.mjs";
import {
  modelChoice,
  modelInfo,
  modelKind,
  pullCommand,
  resolveModel,
} from "./model-choice.mjs";

const bundled = { path: "/mini/runtime/models/v5.gguf", hint: "同梱" };
const file = (type, fetched) => ({
  type,
  fetched,
  path: `/mini/models/${type}.gguf`,
});
// What `speech models --json` says, cut to what Mini reads.
const catalog = {
  models: [
    {
      name: "irodori-tts-v5",
      task: "synthesis",
      type: "q8_0",
      files: [file("q8_0", true), file("q4_k", true), file("f16", false)],
    },
    {
      name: "irodori-tts-v5-pdd4",
      task: "synthesis",
      type: "q8_0",
      files: [file("q8_0", false), file("q4_k", true)],
    },
    { name: "qwen3-asr-0.6b", task: "recognition", type: "q8_0", files: [] },
  ],
};
// speech.cpp's command line, answering from the catalog above.
const speech = (asked = []) =>
  Object.assign(
    async (args) => {
      asked.push(args);
      if (args[0] === "models") return JSON.stringify(catalog);
      throw Error("unexpected");
    },
    { asked },
  );
const choose = (value, overrides = {}) =>
  resolveModel({
    value,
    label: "--model",
    bundled,
    speech: speech(),
    program: "/mini/runtime/speech/speech",
    modelDir: "/mini/models",
    platform: "darwin",
    ...overrides,
  });

test("a value is a model of the catalog or the path of a GGUF file", () => {
  assert.deepEqual(modelChoice("irodori-tts-v5-pdd4:Q4_K", "--model"), {
    name: "irodori-tts-v5-pdd4",
    type: "q4_k",
  });
  assert.deepEqual(modelChoice("irodori-tts", "--model"), {
    name: "irodori-tts",
    type: undefined,
  });
  for (const path of [
    "./Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf",
    "model.gguf",
    "models/x",
    "C:\\models\\x.gguf",
  ])
    assert.deepEqual(modelChoice(path, "--model"), { path });
  assert.throws(() => modelChoice("irodori tts", "--model"), /--model には/);
  assert.throws(() => modelChoice("a:b:c", "環境変数 X"), /環境変数 X には/);
});

test("without a value, and for the bundled model's name, the start serves the bundled file", async () => {
  assert.equal(await choose(undefined), bundled);
  const asked = [];
  assert.equal(
    await choose(MINI_MODEL.choice, { speech: speech(asked) }),
    bundled,
  );
  assert.deepEqual(asked, [], "no catalog is read for the bundled model");
});

test("a name gives the fetched file of the catalog, its default type when none is given", async () => {
  assert.equal((await choose("irodori-tts-v5")).path, "/mini/models/q8_0.gguf");
  assert.equal(
    (await choose("irodori-tts-v5-pdd4:q4_k")).path,
    "/mini/models/q4_k.gguf",
  );
});

test("a name that is not fetched says how to fetch it, in the system's own form", async () => {
  await assert.rejects(
    choose("irodori-tts-v5-pdd4"),
    (error) =>
      error.expose &&
      error.message.includes("まだダウンロードされていません") &&
      error.message.includes(
        'SPEECH_MODEL_DIR="/mini/models" "/mini/runtime/speech/speech" pull irodori-tts-v5-pdd4:q8_0',
      ),
  );
  assert.equal(
    pullCommand(
      "irodori-tts-v5-pdd2:q4_k",
      "C:\\Mini\\runtime\\speech\\speech.exe",
      "C:\\Mini\\models",
      "win32",
    ),
    'set SPEECH_MODEL_DIR=C:\\Mini\\models\n"C:\\Mini\\runtime\\speech\\speech.exe" pull irodori-tts-v5-pdd2:q4_k',
  );
});

test("a name outside the catalog's synthesis models, or a type it lacks, is refused", async () => {
  await assert.rejects(
    choose("irodori-tts-v9"),
    /音声合成のモデルにありません/,
  );
  await assert.rejects(
    choose("qwen3-asr-0.6b"),
    /音声合成のモデルにありません/,
  );
  await assert.rejects(
    choose("irodori-tts-v5:q2_k"),
    /q8_0、q4_k、f16 から指定してください/,
  );
  await assert.rejects(
    choose("irodori-tts-v5", { speech: async () => "not json" }),
    /モデルの一覧を読めませんでした/,
  );
});

test("a path is taken as it is, resolved, with a hint that names where it came from", async () => {
  assert.deepEqual(
    await choose("./a.gguf", {
      label: "環境変数 TRPG_VOICE_BRIDGE_MINI_MODEL",
    }),
    {
      path: resolve("./a.gguf"),
      hint: "環境変数 TRPG_VOICE_BRIDGE_MINI_MODEL のGGUFの場所を確認してください。",
    },
  );
});

test("the information comes from speech info, and a file it cannot read is refused", async () => {
  const asked = [];
  const info = await modelInfo(async (args) => {
    asked.push(args);
    return '{"architecture":"irodori-tts"}';
  }, "/m.gguf");
  assert.deepEqual(info, { architecture: "irodori-tts" });
  assert.deepEqual(asked, [["info", "/m.gguf", "--json"]]);
  await assert.rejects(
    modelInfo(async () => {
      throw Error("exit 1");
    }, "/m.gguf"),
    /音声モデルを読めませんでした（\/m.gguf）/,
  );
});

test("the kind follows the architecture and whether the model takes a voice description", () => {
  const irodori = (version, ...names) => ({
    architecture: "irodori-tts",
    version,
    options: names.map((name) => ({ name })),
  });
  // v5-Small, PDD 4-step and 2-step, as speech.cpp 0.19.0 reports them.
  assert.equal(modelKind(irodori("v5", "steps", "voice_caption")), "v5");
  assert.equal(
    modelKind(irodori("v5", "voice_caption", "codec_decoder")),
    "v5",
  );
  assert.equal(modelKind(irodori("v4.1", "steps", "instructions")), "v4");
  assert.equal(modelKind(irodori("v4", "steps")), "v4");
  assert.equal(modelKind({ architecture: "drama3", version: "v3" }), "drama3");
  assert.equal(modelKind({ architecture: "qwen3-tts" }), "v4");
  assert.throws(
    () => modelKind(irodori("v5", "steps", "instructions")),
    /声の説明に対応していない/,
  );
});
