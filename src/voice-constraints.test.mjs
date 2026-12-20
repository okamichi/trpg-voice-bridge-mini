import test from "node:test";
import assert from "node:assert/strict";
import {
  voiceConstraints,
  currentVoiceConstraints,
  v5Tuning,
} from "./voice-constraints.mjs";
import { payload } from "./provider.mjs";
const model = {
  id: "renamed-model",
  speech: {
    architecture: "irodori-tts",
    task: "synthesis",
    voices: [{ name: "none" }],
    options: [{ name: "steps", default: 4 }, { name: "instructions" }],
  },
};
const voice = {
  id: "voice",
  name: "声",
  provider: "irodori-local",
  voiceId: "none",
  caption: "穏やか",
  seed: "1",
  speed: 1,
  steps: 20,
  cfgScaleText: 3,
  cfgScaleCaption: 3,
  cfgScaleSpeaker: 5,
};
test("MF uses metadata, forces four steps and omits all CFG without modifying stored voice", () => {
  assert.equal(voiceConstraints(model).fixedSteps, 4);
  const body = JSON.parse(
    payload("こんにちは", voice, { type: "speech" }, "append", model),
  );
  assert.equal(body.steps, 4);
  assert.equal(
    Object.keys(body).some((k) => k.startsWith("cfg_")),
    false,
  );
  assert.equal(voice.steps, 20);
  assert.equal(voice.cfgScaleText, 3);
});
test("missing metadata, other architectures and RF are not MF", () => {
  for (const speech of [
    undefined,
    { ...model.speech, architecture: "qwen3-tts" },
    { ...model.speech, options: [{ name: "steps", default: 40 }] },
    {
      ...model.speech,
      options: [...model.speech.options, { name: "cfg_scale_text" }],
    },
  ]) {
    assert.equal(voiceConstraints({ speech }).fixedSteps, null);
  }
});
test("constraints use the currently served model and propagate unavailable TTS", async () => {
  assert.equal(
    (
      await currentVoiceConstraints(
        { type: "speech", baseUrl: "http://tts" },
        async () => Response.json({ data: [model] }),
      )
    ).fixedSteps,
    4,
  );
  await assert.rejects(
    currentVoiceConstraints(
      { type: "speech", baseUrl: "http://tts" },
      async () => Response.json({}, { status: 503 }),
    ),
  );
  assert.equal(
    (await currentVoiceConstraints({ type: "mock" })).fixedSteps,
    null,
  );
});
test("the family comes from the architecture; Drama 3 has neither fixed steps nor CFG", () => {
  assert.equal(voiceConstraints(model).family, "irodori-tts");
  assert.equal(voiceConstraints().family, null);
  assert.equal(
    voiceConstraints({ speech: { ...model.speech, architecture: "qwen3-tts" } })
      .family,
    null,
  );
  assert.deepEqual(
    voiceConstraints({
      speech: {
        architecture: "drama3",
        task: "synthesis",
        voices: [{ name: "none" }],
        options: [{ name: "voice" }, { name: "seed" }],
      },
    }),
    { status: "ready", fixedSteps: null, cfg: false, family: "drama3" },
  );
});

test("a v5 model offers the step count and the CFG it lists: PDD lists neither", async () => {
  const listing = (...names) => ({
    speech: { options: names.map((name) => ({ name })) },
  });
  assert.deepEqual(
    v5Tuning(listing("steps", "voice_caption", "cfg_scale_text")),
    { steps: true, cfg: true },
  );
  assert.deepEqual(v5Tuning(listing("voice_caption", "codec_decoder")), {
    steps: false,
    cfg: false,
  });
  // Irodori-TTS-Server's v5 lists nothing and takes both.
  assert.deepEqual(v5Tuning(), { steps: true, cfg: true });
  const pdd = {
    id: "irodori-tts-v5-pdd4",
    speech: {
      task: "synthesis",
      voices: [{ name: "none" }],
      options: [{ name: "voice_caption" }],
    },
  };
  const native = await currentVoiceConstraints(
    { type: "speech", baseUrl: "http://tts", irodoriV5: true },
    async () => Response.json({ data: [pdd] }),
  );
  assert.deepEqual(native, {
    status: "ready",
    fixedSteps: null,
    family: "irodori-v5",
    steps: false,
    cfg: false,
  });
  const external = await currentVoiceConstraints(
    { type: "irodori", irodoriV5: true },
    async () => {
      throw Error("an external v5 is not asked");
    },
  );
  assert.equal(external.steps, true);
  assert.equal(external.cfg, true);
});
