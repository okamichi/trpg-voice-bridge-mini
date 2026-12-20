import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { synthesize, mockWav } from "./provider.mjs";
const voice = {
  id: "melissa",
  provider: "irodori-local",
  name: "メリッサ",
  voiceId: "voice-20261013-2253",
  caption: "明るい声",
  speed: 1,
  seed: "1",
  steps: 20,
};
const provider = {
  type: "irodori",
  baseUrl: "http://tts.invalid",
  model: "irodori-tts",
};

test("missing reference voice reports the configured ID and does not substitute another voice", async () => {
  const calls = [];
  await assert.rejects(
    synthesize("こんにちは", voice, provider, {
      fetchImpl: async (_url, request) => {
        calls.push(JSON.parse(request.body));
        return Response.json(
          {
            error: {
              message:
                'Irodori-TTS-v4-Large has no voice named "voice-20261013-2253"; its voices are none',
              param: "voice",
              code: "unsupported_value",
            },
          },
          { status: 400 },
        );
      },
    }),
    /参照音声「voice-20261013-2253」が現在のTTSサーバーに登録されていません/,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].voice, voice.voiceId);
});
test("structured TTS errors include a bounded single-line explanation; invalid bodies retain status", async () => {
  for (const [body, expected] of [
    [
      JSON.stringify({
        error: { message: "invalid\ncaption", param: "caption" },
      }),
      /TTS HTTP 400: invalid caption/,
    ],
    ["<html>proxy failure</html>", /^TTS HTTP 400$/],
    ["x".repeat(9000), /^TTS HTTP 400$/],
  ]) {
    await assert.rejects(
      synthesize("こんにちは", voice, provider, {
        fetchImpl: async () => new Response(body, { status: 400 }),
      }),
      { message: expected },
    );
  }
});
test("successful WAV responses remain unchanged", async () => {
  const wav = mockWav();
  assert.deepEqual(
    await synthesize("こんにちは", voice, provider, {
      fetchImpl: async () => new Response(wav),
    }),
    wav,
  );
});

test("text and caption cannot inject TTS JSON fields and voice paths are rejected", async () => {
  const injected = `"seed":"__SEED__","speed":100,"voice":"../../secret" $(echo injected)`;
  let calls = 0;
  const fetchImpl = async (url, request) => {
    calls++;
    assert.equal(url, "http://tts.invalid/v1/audio/speech");
    const body = JSON.parse(request.body);
    assert.equal(body.input, injected);
    assert.equal(body.irodori.caption, injected);
    assert.equal(body.irodori.seed, 1);
    assert.equal(body.speed, voice.speed);
    assert.equal(body.voice, voice.voiceId);
    return new Response(mockWav());
  };
  await synthesize(injected, { ...voice, caption: injected }, provider, {
    fetchImpl,
  });
  for (const voiceId of ["../../secret", "%2e%2e%2fsecret", "x;echo injected"])
    await assert.rejects(
      synthesize("test", { ...voice, voiceId }, provider, { fetchImpl }),
      /参照voiceが不正/,
    );
  assert.equal(calls, 1);
});

test("the voice description and the line's direction are joined with a slash", async () => {
  const { payload } = await import("./provider.mjs");
  const model = {
    id: "m",
    speech: {
      voices: [{ name: "none" }, { name: "r" }],
      options: [{ name: "instructions" }, { name: "steps", default: 40 }],
    },
  };
  const voice = (caption, voiceId = "r") => ({
    id: "v",
    name: "v",
    provider: "irodori-local",
    voiceId,
    caption,
    seed: "1",
    speed: 1,
    steps: 12,
  });
  const sent = (text, caption, mode = "append", voiceId) =>
    JSON.parse(
      payload(text, voice(caption, voiceId), { type: "speech" }, mode, model),
    ).instructions;
  assert.equal(
    sent(
      "（演技：震える声で、怯えながら）誰か……いるの？",
      "活発な若い男の低い声",
    ),
    "活発な若い男の低い声/演技: 震える声で、怯えながら",
  );
  assert.equal(
    sent("（演技:小声で）待って。", "落ち着いた初老の男性の声。"),
    "落ち着いた初老の男性の声/演技: 小声で",
  );
  assert.equal(
    sent("（演技:小声で）待って。", "落ち着いた声", "prepend"),
    "演技: 小声で/落ち着いた声",
  );
  assert.equal(
    sent("（演技:小声で）待って。", "落ち着いた声", "replace"),
    "演技: 小声で",
  );
  // Without a direction the saved description is sent unchanged.
  assert.equal(sent("（怒り）ふざけるな！", "活発な声。"), "活発な声。");
  assert.equal(sent("こんにちは。", ""), "");
});

test("the emotion boost goes only with a reference voice, to a model that takes it", async () => {
  const { payload, EMOTION_BOOST } = await import("./provider.mjs");
  const { voiceSchema } = await import("./contracts.mjs");
  const options = [
    { name: "instructions" },
    { name: "steps", default: 40 },
    { name: "cfg_scale_speaker" },
    { name: "speaker_kv_scale" },
    { name: "speaker_kv_min_t" },
  ];
  const model = (names = options) => ({
    id: "m",
    speech: { voices: [{ name: "none" }, { name: "r" }], options: names },
  });
  const voice = (fields = {}) => ({
    id: "v",
    name: "v",
    provider: "irodori-local",
    voiceId: "r",
    caption: "明るく元気な若い女性の声",
    seed: "1",
    speed: 1,
    steps: 12,
    ...fields,
  });
  const sent = (v, m = model()) =>
    JSON.parse(
      payload("（演技:怯えながら）誰？", v, { type: "speech" }, "replace", m),
    );
  assert.deepEqual(EMOTION_BOOST, {
    speaker_kv_scale: 0.4,
    speaker_kv_min_t: 0.7,
  });
  const boosted = sent(voice({ emotionBoost: true }));
  assert.equal(boosted.speaker_kv_scale, 0.4);
  assert.equal(boosted.speaker_kv_min_t, 0.7);
  // Off, which is no key at all, sends neither.
  for (const body of [
    sent(voice()),
    sent(voice({ emotionBoost: true, voiceId: "none" })),
    // A MeanFlow model takes neither setting.
    sent(
      voice({ emotionBoost: true }),
      model([{ name: "instructions" }, { name: "steps", default: 4 }]),
    ),
  ]) {
    assert.ok(!("speaker_kv_scale" in body));
    assert.ok(!("speaker_kv_min_t" in body));
  }
  voiceSchema(voice({ emotionBoost: true }));
  for (const value of [false, "on", 1])
    assert.throws(() => voiceSchema(voice({ emotionBoost: value })), {
      message: /感情ブースト/,
    });
});

test("a voice asks for a seed of its own for each line with seedRandom true, or holds no such key", async () => {
  const { voiceSchema } = await import("./contracts.mjs");
  const voice = {
    id: "v",
    name: "v",
    provider: "irodori-local",
    voiceId: "r",
    caption: "明るい声",
    seed: "1",
    speed: 1,
    steps: 12,
  };
  voiceSchema(voice);
  voiceSchema({ ...voice, seedRandom: true });
  for (const value of [false, "true", 1])
    assert.throws(() => voiceSchema({ ...voice, seedRandom: value }), {
      message: /seedの設定が不正です/,
    });
});

// Drama 3 as speech.cpp serves it: its options, no speed, steps or
// instructions among them.
const drama = (voices = ["none", "r"]) => ({
  id: "Drama-35B-A3B-Japanese-v3-Q4_K",
  speech: {
    architecture: "drama3",
    task: "synthesis",
    voices: voices.map((name) => ({ name })),
    options: [
      "voice",
      "language",
      "seed",
      "max_seconds",
      "top_k",
      "top_p",
      "temperature",
      "experts_on_cpu",
    ].map((name) => ({ name })),
  },
});
const dramaVoice = (caption, voiceId = "r", fields = {}) => ({
  id: "v",
  name: "v",
  provider: "irodori-local",
  voiceId,
  caption,
  seed: "42",
  speed: 1.2,
  steps: 12,
  cfgScaleText: 3,
  cfgScaleSpeaker: 4,
  emotionBoost: true,
  ...fields,
});

test("Drama 3 gets the description at the head of the text only without a reference, and none of Irodori's options", async () => {
  const { payload } = await import("./provider.mjs");
  const sent = (text, caption, voiceId = "r", mode = "replace") =>
    JSON.parse(
      payload(
        text,
        dramaVoice(caption, voiceId),
        { type: "speech" },
        mode,
        drama(),
      ),
    );
  // A reference gives the voice: the description is not sent.
  assert.deepEqual(sent("こんにちは。", "落ち着いた大人の男性の声"), {
    model: "Drama-35B-A3B-Japanese-v3-Q4_K",
    input: "こんにちは。",
    voice: "r",
    response_format: "pcm",
    seed: 42,
  });
  // A voice being designed has none, and goes with its description.
  assert.deepEqual(sent("こんにちは。", "落ち着いた大人の男性の声", "none"), {
    model: "Drama-35B-A3B-Japanese-v3-Q4_K",
    input: "[落ち着いた大人の男性の声] こんにちは。",
    voice: "none",
    response_format: "pcm",
    seed: 42,
  });
  // 「演技:」 means nothing to Drama 3: the bracket is a tag where it stands,
  // with a reference or without, in every caption mode.
  assert.equal(
    sent("（演技：悲しそうに）私、今ひとりなの...。", "明るい声").input,
    "[演技：悲しそうに]私、今ひとりなの...。",
  );
  for (const mode of ["replace", "prepend", "append"])
    assert.equal(
      sent("（演技:小声で）待って。", "落ち着いた声", "none", mode).input,
      "[落ち着いた声] [演技:小声で]待って。",
      mode,
    );
  // Shorthand, a bracket with Japanese and an emoji become tags where they stand.
  assert.equal(
    sent(
      "あははっ（笑い）、それ本当に？(ため息)まぁいいけど。（小さく笑って）😆",
      "",
    ).input,
    "あははっ[笑い]、それ本当に？[ため息]まぁいいけど。[小さく笑って][喜びを込めて]",
  );
  // A bracket in the description cannot close the cue early.
  assert.equal(
    sent("はい。", "低い声[老人]［嗄れ声］ ", "none").input,
    "[低い声（老人）（嗄れ声）] はい。",
  );
  // A full-width bracket is read as the half-width one Drama 3 learned.
  assert.equal(
    sent("［感情：悲しみ］さようなら。［ため息］", "").input,
    "[感情：悲しみ]さようなら。[ため息]",
  );
  assert.equal(sent("はい。", "  ", "none").input, "はい。");
});

test("Drama 3 keeps the description at the head of each half of a text split for length", async () => {
  const { synthesize } = await import("./provider.mjs");
  const inputs = [];
  const text = "一つ目の文です。二つ目の文です。";
  const wav = await synthesize(
    text,
    dramaVoice("穏やかな声", "none"),
    { type: "speech", baseUrl: "http://tts.invalid" },
    {
      model: drama(),
      deliveryCaptionMode: "replace",
      fetchImpl: async (_url, request) => {
        const body = JSON.parse(request.body);
        inputs.push(body.input);
        if (body.input === `[穏やかな声] ${text}`)
          return Response.json(
            { error: { param: "input", code: "unsupported_value" } },
            { status: 400 },
          );
        return new Response(Buffer.alloc(4800), {
          headers: { "X-Sample-Rate": "24000" },
        });
      },
    },
  );
  assert.deepEqual(inputs, [
    `[穏やかな声] ${text}`,
    "[穏やかな声] 一つ目の文です。",
    "[穏やかな声] 二つ目の文です。",
  ]);
  assert.equal(wav.length, 44 + 9600);
});

test("v5 sends inline acting, a separate style, a request-local reference and the voice's seed", async () => {
  const v5 = { ...provider, irodoriV5: true };
  const requests = [];
  const fetchImpl = async (_url, request) => {
    requests.push(request.body);
    return new Response(mockWav());
  };
  const script =
    "（演技：ゆったり）鍵（怒りの神殿で入手）は[1d20+5]。[Hard]（囁き）裏口へ。（通常）（ため息）（息まじりに小さく笑う）また明日。";
  const originalVoice = { ...voice, seed: "9223372036854775807" };
  await synthesize(script, originalVoice, v5, {
    fetchImpl,
    referencePath: "/tmp/mini-v5-test/voice.wav",
  });
  await synthesize(script, { ...originalVoice, voiceId: "none" }, v5, {
    fetchImpl,
  });
  // A voice with a reference that chose a seed of its own for each line asks
  // for none; one without reads with its seed whatever it holds.
  const random = { ...originalVoice, seedRandom: true };
  await synthesize(script, random, v5, {
    fetchImpl,
    referencePath: "/tmp/mini-v5-test/voice.wav",
  });
  await synthesize(script, { ...random, voiceId: "none" }, v5, { fetchImpl });
  // The designer reads with the voice's seed whatever the game's choice.
  await synthesize(script, random, v5, {
    fetchImpl,
    referencePath: "/tmp/mini-v5-test/voice.wav",
    fixedSeed: true,
  });
  assert.match(requests[0], /"seed":9223372036854775807[,}]/);
  assert.match(requests[1], /"seed":9223372036854775807[,}]/);
  assert.doesNotMatch(requests[2], /"seed":/);
  assert.match(requests[3], /"seed":9223372036854775807[,}]/);
  assert.match(requests[4], /"seed":9223372036854775807[,}]/);
  const [reference, design] = requests.map((body) => JSON.parse(body));
  assert.equal(
    reference.input,
    "鍵（怒りの神殿で入手）は「1d20+5」。「Hard」<whisper>裏口へ。</whisper>[sigh][soft breathy chuckle]また明日。",
  );
  assert.equal(reference.irodori.style_caption, "ゆったり");
  assert.equal(reference.irodori.num_steps, 40);
  assert.equal(reference.irodori.ref_wav, "/tmp/mini-v5-test/voice.wav");
  assert.equal(reference.irodori.voice_caption, undefined);
  assert.equal(reference.irodori.caption, undefined);
  assert.equal(design.irodori.voice_caption, voice.caption);
  assert.equal(design.irodori.style_caption, "ゆったり");
});

test("v5 speaks a line without a delivery of its own in the voice's usual style", async () => {
  const v5 = { ...provider, irodoriV5: true };
  const requests = [];
  const fetchImpl = async (_url, request) => {
    requests.push(JSON.parse(request.body));
    return new Response(mockWav());
  };
  const usual = { ...voice, style: "明るく元気な話し方。", cfgScaleStyle: 6 };
  await synthesize("おはよう！", usual, v5, { fetchImpl });
  await synthesize("（かなしい）おはよう！", usual, v5, { fetchImpl });
  await synthesize("（演技：小声でおずおずと）（笑）おはよう。", usual, v5, {
    fetchImpl,
  });
  await synthesize("（演技：小声でおずおずと）おはよう。", usual, v5, {
    fetchImpl,
  });
  await synthesize("おはよう。", voice, v5, { fetchImpl });
  assert.equal(requests[0].input, "おはよう！");
  assert.equal(requests[0].irodori.style_caption, "明るく元気な話し方。");
  assert.equal(requests[0].irodori.cfg_scale_style, 6);
  assert.equal(requests[1].input, "[sad, tearful]おはよう！");
  assert.equal(requests[1].irodori.style_caption, usual.style);
  assert.equal(requests[1].irodori.cfg_scale_style, 6);
  assert.equal(requests[2].input, "[soft breathy chuckle]おはよう。");
  assert.equal(requests[2].irodori.style_caption, "小声でおずおずと");
  assert.equal(requests[3].irodori.style_caption, "小声でおずおずと");
  assert.equal(requests[4].irodori.style_caption, undefined);
});

test("v5 reads a voice saved with a speed out of its range at the nearest end", async () => {
  const v5 = { ...provider, irodoriV5: true };
  const requests = [];
  const fetchImpl = async (_url, request) => {
    requests.push(JSON.parse(request.body));
    return new Response(mockWav());
  };
  for (const speed of [2, 0.5, 1.1])
    await synthesize("おはよう。", { ...voice, speed }, v5, { fetchImpl });
  assert.deepEqual(
    requests.map((r) => r.speed),
    [1.2, 0.8, 1.1],
  );
});

// The options speech.cpp 0.19.0 lists for Irodori-TTS v5-Small, and those it
// lists for DeNA's PDD distillations, which take neither the steps nor the
// guidance's settings.
const V5_OPTIONS = [
  "voice",
  "language",
  "seed",
  "speed",
  "seconds",
  "duration_scale",
  "steps",
  "instructions",
  "cfg_scale_text",
  "cfg_scale_speaker",
  "cfg_guidance_mode",
  "cfg_min_t",
  "cfg_max_t",
  "keep_tail",
  "cfg_scale_instructions",
  "voice_caption",
  "cfg_scale_voice_caption",
  "cfg_scale_tag",
  "original_text",
];
const PDD_OPTIONS = [
  "voice",
  "language",
  "seed",
  "speed",
  "seconds",
  "duration_scale",
  "instructions",
  "keep_tail",
  "voice_caption",
  "original_text",
  "codec_decoder",
];
// A speech.cpp that serves a model with these options, and records the
// bodies of its synthesis requests.
function nativeV5(options) {
  const bodies = [];
  let listed = 0;
  const fetchImpl = async (url, request) => {
    if (String(url).endsWith("/v1/models")) {
      listed++;
      return Response.json({
        data: [
          {
            id: "irodori-tts-v5",
            speech: {
              task: "synthesis",
              voices: [{ name: "none" }, { name: voice.voiceId }],
              options: options.map((name) =>
                name === "codec_decoder"
                  ? { name, choices: ["original", "w768-48k", "w384-48k"] }
                  : { name },
              ),
            },
          },
        ],
      });
    }
    bodies.push(JSON.parse(request.body));
    return new Response(mockWav());
  };
  return { bodies, fetchImpl, listed: () => listed };
}

test("native v5 keeps the Japanese cue, style, and reference in their own speech.cpp fields", async () => {
  const native = {
    type: "speech",
    irodoriV5: true,
    baseUrl: "http://tts.invalid",
    steps: 40,
  };
  const { bodies, fetchImpl } = nativeV5(V5_OPTIONS);
  const settings = {
    ...voice,
    v5Steps: 32,
    cfgScaleVoice: 3,
    cfgScaleStyle: 4,
    cfgScaleTag: 5,
    cfgScaleSpeaker: 2,
  };
  const line = "（演技：内緒話）（笑いをこらえて）本当に？";
  await synthesize(line, { ...settings, voiceId: "none" }, native, {
    fetchImpl,
  });
  await synthesize(line, settings, native, { fetchImpl });
  await synthesize(line, { ...settings, seedRandom: true }, native, {
    fetchImpl,
  });
  // The designer reads with the voice's seed whatever the game's choice.
  await synthesize(line, { ...settings, seedRandom: true }, native, {
    fetchImpl,
    fixedSeed: true,
  });
  const common = {
    input: "[stifled laugh]本当に？",
    instructions: "内緒話",
    speed: 1,
    // A voice's own steps are no longer read: the launch's are.
    steps: 40,
    response_format: "wav",
    cfg_scale_tag: 5,
    cfg_scale_instructions: 4,
  };
  assert.deepEqual(bodies, [
    {
      ...common,
      voice: "none",
      seed: 1,
      voice_caption: voice.caption,
      cfg_scale_voice_caption: 3,
    },
    { ...common, voice: voice.voiceId, seed: 1, cfg_scale_speaker: 2 },
    { ...common, voice: voice.voiceId, cfg_scale_speaker: 2 },
    { ...common, voice: voice.voiceId, seed: 1, cfg_scale_speaker: 2 },
  ]);
});

test("native v5 gives a candidate heard as a reference the words it will be registered with", async () => {
  const native = {
    type: "speech",
    irodoriV5: true,
    baseUrl: "http://tts.invalid",
    steps: 40,
  };
  const dir = mkdtempSync(join(tmpdir(), "mini-candidate-"));
  const referencePath = join(dir, "candidate.wav");
  writeFileSync(referencePath, mockWav());
  const uploads = [];
  const bodies = [];
  const fetchImpl = async (url, request) => {
    if (String(url).endsWith("/v1/models"))
      return Response.json({
        data: [
          {
            id: "irodori-tts-v5",
            speech: {
              task: "synthesis",
              voices: [{ name: "none" }, ...uploads],
              options: V5_OPTIONS.map((name) => ({ name })),
            },
          },
        ],
      });
    if (String(url).endsWith("/speech/voices")) {
      uploads.push({
        name: request.body.get("name"),
        transcript: request.body.get("transcript"),
      });
      return Response.json({});
    }
    bodies.push(JSON.parse(request.body));
    return new Response(mockWav());
  };
  const words = "やあ、来てくれたんだね！";
  try {
    for (const referenceTranscript of [words, words, undefined])
      await synthesize("こんにちは。", { ...voice, voiceId: "none" }, native, {
        fetchImpl,
        referencePath,
        referenceTranscript,
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The same recording with other words is another voice on the server.
  assert.deepEqual(
    uploads.map((u) => u.transcript),
    [words, null],
  );
  assert.match(uploads[0].name, /^trial-[0-9a-f]{24}$/);
  assert.notEqual(uploads[0].name, uploads[1].name);
  assert.deepEqual(
    bodies.map((b) => [b.voice, b.seed, b.voice_caption]),
    [
      [uploads[0].name, 1, undefined],
      [uploads[0].name, 1, undefined],
      [uploads[1].name, 1, undefined],
    ],
  );
});

test("native v5 sends PDD neither the steps nor the guidance's scales a voice has saved, and asks for the faster decoder", async () => {
  const native = {
    type: "speech",
    irodoriV5: true,
    baseUrl: "http://tts.invalid",
    steps: 40,
  };
  const { bodies, fetchImpl, listed } = nativeV5(PDD_OPTIONS);
  const settings = {
    ...voice,
    v5Steps: 32,
    cfgScaleText: 2,
    cfgScaleVoice: 3,
    cfgScaleStyle: 4,
    cfgScaleTag: 5,
    cfgScaleSpeaker: 2,
  };
  const line = "（演技：内緒話）（笑いをこらえて）本当に？";
  await synthesize(line, { ...settings, voiceId: "none" }, native, {
    fetchImpl,
  });
  await synthesize(line, settings, native, { fetchImpl });
  // Each request reads the model's options, as the v4 path does.
  assert.equal(listed(), 2);
  const common = {
    input: "[stifled laugh]本当に？",
    instructions: "内緒話",
    speed: 1,
    response_format: "wav",
    codec_decoder: "w768-48k",
  };
  assert.deepEqual(bodies, [
    { ...common, voice: "none", seed: 1, voice_caption: voice.caption },
    { ...common, voice: voice.voiceId, seed: 1 },
  ]);
});

test("v5 with LLM assist sends the LLM's tagged line and keeps the style", async () => {
  const v5 = {
    ...provider,
    irodoriV5: true,
    assistLlm: { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 },
  };
  const tts = [];
  const fetchImpl = async (_url, request) => {
    tts.push(JSON.parse(request.body));
    return new Response(mockWav());
  };
  const asked = [];
  const reply = (content) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  const post = "（演技：最後だけ声が震える）平気だよ。……ほんとに。";
  await synthesize(post, voice, v5, {
    fetchImpl,
    assistFetch: async (url) => {
      asked.push(url);
      return reply("[calm]平気だよ。[trembling voice]……ほんとに。");
    },
  });
  // An answer that changes the words falls back to the dictionary.
  await synthesize(post, voice, v5, {
    fetchImpl,
    assistFetch: async () => reply("[calm]平気だってば。"),
  });
  // Without an endpoint the LLM is never asked.
  await synthesize(
    post,
    voice,
    { ...v5, assistLlm: undefined },
    {
      fetchImpl,
      assistFetch: async () => assert.fail("asked the LLM"),
    },
  );
  assert.deepEqual(asked, ["http://127.0.0.1:1234/v1/chat/completions"]);
  assert.equal(tts[0].input, "[calm]平気だよ。[trembling voice]……ほんとに。");
  assert.equal(tts[0].irodori.style_caption, "最後だけ声が震える");
  assert.equal(tts[1].input, "平気だよ。……ほんとに。");
  assert.equal(tts[1].irodori.style_caption, "最後だけ声が震える");
  assert.equal(tts[2].input, "平気だよ。……ほんとに。");
});
