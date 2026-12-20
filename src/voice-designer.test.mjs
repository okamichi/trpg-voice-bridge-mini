import test from "node:test";
import assert from "node:assert/strict";
import {
  CAPTION_LABELS,
  DesignDraft,
  STYLE_LABEL,
  V4_SAMPLE,
  VOICE_PITCHES,
  VOICE_TIMBRES,
  checkCaption,
  composeCaption,
  designKind,
} from "./voice-designer.mjs";
import {
  DRAMA_VOICE_CONFIRMATION,
  IRODORI_V5_VOICE_CONFIRMATION,
  V5_SAMPLE_STYLE,
} from "./voice-defaults.mjs";

// A v5 voice saved with a reference, both ways of speaking and a line.
const saved = () => ({
  id: "old",
  name: "メリッサの声",
  provider: "irodori-local",
  voiceId: "chat-old",
  caption: "低い声。",
  seed: "7",
  speed: 1.1,
  steps: 20,
  v5Steps: 30,
  style: "淡々とした話し方。",
  sampleStyle: "前の話し方。",
  cfgScaleText: 0,
  cfgScaleCaption: 2,
  sample: "（演技：囁くように）前のセリフ。",
});

test("the same choices make the same description; every pair makes its own", () => {
  const all = new Set();
  for (const p of VOICE_PITCHES)
    for (const t of VOICE_TIMBRES) {
      const caption = composeCaption(p.id, t.id);
      assert.equal(caption, composeCaption(p.id, t.id));
      assert.match(caption, /声。$/);
      all.add(caption);
    }
  assert.equal(all.size, VOICE_PITCHES.length * VOICE_TIMBRES.length);
  assert.equal(composeCaption("high", "clear"), "透明感のある高めの声。");
  assert.throws(() => composeCaption("high", "loud"), /選んでください/);
});

test("a typed description is checked as /bridge voice checks it and used as written", () => {
  const typed = "透明感のある少し高めの声。柔らかく、芯がある。";
  assert.equal(checkCaption(`  ${typed}\n`), typed);
  assert.throws(() => checkCaption("   "), /入力してください/);
  assert.equal(checkCaption("  ", { required: false }), "");
  assert.throws(() => checkCaption("声<b>"), /不正/);
  assert.throws(() => checkCaption("あ".repeat(1001)), /1000文字/);
  assert.equal(checkCaption("あ".repeat(1000)).length, 1000);
  const draft = new DesignDraft();
  draft.setCaption(typed);
  assert.equal(draft.previewVoice().caption, typed);
});

test("each model has its kind of design, and its labels fit Discord's 45 characters", () => {
  assert.equal(designKind("irodori-v5"), "v5");
  assert.equal(designKind("drama3"), "drama3");
  assert.equal(designKind("irodori-tts"), "v4");
  assert.equal(designKind(null), "v4");
  for (const label of [...Object.values(CAPTION_LABELS), STYLE_LABEL])
    assert.ok([...label].length <= 45, label);
  // v5 is told who speaks and how apart; v4 and Drama 3 in the description.
  assert.match(CAPTION_LABELS.v5, /誰の声か：/);
  assert.match(CAPTION_LABELS.v4, /どう話すか/);
  assert.match(STYLE_LABEL, /どう話すか/);
});

test("a new voice has its own seed and the model's line; v5 also the default way of speaking", () => {
  const a = new DesignDraft({ kind: "v5" });
  const b = new DesignDraft({ kind: "v5" });
  assert.notEqual(a.voice.seed, b.voice.seed);
  assert.equal(a.voice.voiceId, "none");
  assert.equal(a.voice.style, V5_SAMPLE_STYLE);
  assert.equal(a.sample, IRODORI_V5_VOICE_CONFIRMATION);
  assert.equal(a.line(), IRODORI_V5_VOICE_CONFIRMATION);
  const v4 = new DesignDraft({ kind: "v4", current: saved(), from: "new" });
  assert.equal(v4.voice.style, undefined, "v4 is told no way of speaking");
  assert.equal(v4.voice.caption, "", "a new v4 voice keeps nothing");
  assert.equal(v4.sample, V4_SAMPLE);
  assert.equal(
    new DesignDraft({ kind: "drama3" }).sample,
    DRAMA_VOICE_CONFIRMATION,
  );
  // Without a description or a reference there is nothing to hear.
  assert.throws(() => a.ready(), /声の説明を入力してください/);
});

test("v5 made again keeps the voice's settings and seed, less its reference and line", () => {
  const draft = new DesignDraft({
    kind: "v5",
    current: saved(),
    from: "remake",
  });
  assert.equal(draft.voice.seed, "7");
  assert.equal(draft.voice.voiceId, "none");
  assert.equal(draft.voice.caption, "低い声。");
  assert.equal(draft.voice.v5Steps, 30);
  assert.equal(draft.voice.cfgScaleCaption, 2);
  // Of the two ways of speaking, the one lines were read with is kept.
  assert.equal(draft.voice.style, "淡々とした話し方。");
  assert.equal(draft.voice.sampleStyle, undefined);
  assert.equal(draft.sample, IRODORI_V5_VOICE_CONFIRMATION);
  // A voice with only the way it was made with reads with that one.
  const old = saved();
  delete old.style;
  assert.equal(
    new DesignDraft({ kind: "v5", current: old, from: "remake" }).voice.style,
    "前の話し方。",
  );
  // 説明を決める makes it with another seed.
  draft.setCaption("高い声。");
  draft.fresh();
  assert.notEqual(draft.voice.seed, "7");
});

test("a voice fixed starts from its reference and line; v5 hears the line without its delivery", () => {
  const draft = new DesignDraft({ kind: "v5", current: saved(), from: "fix" });
  assert.equal(draft.voice.voiceId, "chat-old");
  assert.equal(draft.sample, "（演技：囁くように）前のセリフ。");
  assert.equal(draft.line(), "前のセリフ。");
  assert.equal(draft.referenceSample, "（演技：囁くように）前のセリフ。");
  assert.doesNotThrow(() => draft.ready());
  const v4 = new DesignDraft({ kind: "v4", current: saved(), from: "fix" });
  assert.equal(v4.line(), "（演技：囁くように）前のセリフ。");
});

test("settings: blank and 0 differ, and a value out of range changes nothing", () => {
  const draft = new DesignDraft({
    kind: "v5",
    current: saved(),
    from: "remake",
  });
  const before = structuredClone(draft.voice);
  for (const [fields, message] of [
    [{ speed: "1.5" }, /話す速度は0.8〜1.2/],
    [{ speed: "" }, /話す速度/],
    [{ seedMode: "always" }, /seedの設定/],
    [{ style: "あ".repeat(201) }, /200文字/],
    [{ caption: "声<b>" }, /不正/],
    [{ sample: "あ".repeat(501) }, /500文字/],
  ])
    assert.throws(() => draft.setBasic(fields), message);
  assert.throws(() => draft.setAdvanced({ cfgScaleText: "11" }), /本文CFG/);
  assert.deepEqual(draft.voice, before);
  assert.equal(
    draft.setBasic({ speed: "1.1", style: "淡々とした話し方。" }),
    false,
  );
  assert.equal(
    draft.setAdvanced({
      cfgScaleVoice: "",
      cfgScaleText: "",
      cfgScaleSpeaker: "0",
      cfgScaleStyle: "２．５",
      cfgScaleTag: "10",
    }),
    true,
  );
  assert.equal(draft.voice.cfgScaleText, undefined);
  assert.equal(draft.voice.cfgScaleSpeaker, 0);
  assert.equal(draft.voice.cfgScaleStyle, 2.5);
  assert.equal(draft.voice.cfgScaleTag, 10);
  // A cleared way of speaking sends none; a cleared line is the default.
  draft.setBasic({ style: "", sample: " " });
  assert.equal(draft.voice.style, undefined);
  assert.equal(draft.sample, IRODORI_V5_VOICE_CONFIRMATION);
  // The seed of the game's lines is kept, but changes nothing heard here:
  // alone, it makes nothing again.
  assert.equal(draft.setBasic({ seedMode: "random" }), false);
  assert.equal(draft.voice.seedRandom, true);
  assert.equal(draft.setBasic({ seedMode: "random", speed: "1" }), true);
  assert.equal(draft.voice.seedRandom, true);
  assert.equal(draft.setBasic({ seedMode: "fixed" }), false);
  assert.equal(draft.voice.seedRandom, undefined);
  // The steps a voice saved are no longer set here.
  assert.equal(draft.setBasic({ v5Steps: "20" }), false);
  assert.equal(draft.voice.v5Steps, 30);
  // v4 reads from 0.5 to 2, and switches the emotion boost.
  const v4 = new DesignDraft({ kind: "v4" });
  v4.setBasic({ speed: "1.8" });
  assert.equal(v4.voice.speed, 1.8);
  assert.throws(() => v4.setBasic({ speed: "2.5" }), /0.5〜2/);
  assert.throws(() => v4.setBasic({ sample: "<b>" }), /< と >/);
  v4.setAdvanced({ cfgScaleCaption: "3", emotionBoost: "on" });
  assert.equal(v4.voice.cfgScaleCaption, 3);
  assert.equal(v4.voice.emotionBoost, true);
  v4.setAdvanced({ emotionBoost: "off" });
  assert.equal("emotionBoost" in v4.voice, false);
});

test("v5 hears a changed description without the reference and with the same seed; other fields keep it", () => {
  const draft = new DesignDraft({ kind: "v5", current: saved(), from: "fix" });
  assert.equal(draft.setBasic({ speed: "1", sample: "別の台詞。" }), true);
  assert.equal(draft.voice.voiceId, "chat-old");
  assert.equal(draft.referenceSample, "（演技：囁くように）前のセリフ。");
  draft.setBasic({ caption: "高い声。" });
  assert.equal(draft.voice.voiceId, "none");
  assert.equal(draft.voice.seed, "7");
  assert.equal(draft.referenceSample, undefined);
  assert.equal(draft.line(), "別の台詞。");
  // v4 keeps its reference whatever the description says.
  const v4 = new DesignDraft({ kind: "v4", current: saved(), from: "fix" });
  v4.setBasic({ caption: "高い声。" });
  assert.equal(v4.voice.voiceId, "chat-old");
});

test("another candidate drops the reference and the seed; the one before comes back with its settings", () => {
  const draft = new DesignDraft({ kind: "v5", current: saved(), from: "fix" });
  assert.equal(draft.canGoBack(), false);
  draft.adopt(Buffer.from("1"), draft.line());
  draft.reroll();
  assert.equal(draft.voice.voiceId, "none");
  assert.notEqual(draft.voice.seed, "7");
  const second = draft.voice.seed;
  draft.adopt(Buffer.from("2"), draft.line());
  assert.equal(draft.preview.number, 2);
  draft.back();
  assert.equal(draft.preview.number, 1);
  assert.equal(draft.voice.voiceId, "chat-old");
  assert.equal(draft.voice.seed, "7");
  // Pressed again, the one after. The seed of the game's lines, heard in
  // neither, stays as it was chosen last.
  draft.setBasic({ seedMode: "random" });
  draft.back();
  assert.equal(draft.preview.number, 2);
  assert.equal(draft.voice.seed, second);
  assert.equal(draft.voice.seedRandom, true);
  // After a preview failed, the one shown comes back as it was made.
  draft.setBasic({ speed: "1.2" });
  draft.failed = true;
  draft.back();
  assert.equal(draft.preview.number, 2);
  assert.equal(draft.voice.speed, 1.1);
  assert.equal(draft.failed, false);
  // Without a description there is no other candidate.
  const bare = new DesignDraft({
    kind: "v4",
    current: { ...saved(), caption: "" },
    from: "fix",
  });
  assert.throws(() => bare.reroll(), /声の説明がありません/);
});

test("a voice picked is heard with its settings, reference and words; the name stays", () => {
  const draft = new DesignDraft({
    kind: "v5",
    current: saved(),
    from: "remake",
  });
  const other = {
    ...saved(),
    id: "other",
    name: "ほかの声",
    voiceId: "chat-other",
    style: undefined,
    sampleStyle: "明るく。",
    sample: "ほかのセリフ。",
    seed: "99",
  };
  delete other.style;
  draft.useVoice(other);
  assert.equal(draft.voice.voiceId, "chat-other");
  assert.equal(draft.voice.seed, "99");
  assert.equal(draft.voice.style, "明るく。");
  assert.equal(draft.voice.name, "メリッサの声");
  assert.equal(draft.sample, "ほかのセリフ。");
  assert.equal(draft.referenceSample, "ほかのセリフ。");
  draft.useReference("saved-voice");
  assert.equal(draft.voice.voiceId, "saved-voice");
  assert.equal(draft.referenceSample, undefined);
  // v4 keeps its own line.
  const v4 = new DesignDraft({ kind: "v4" });
  v4.setCaption("低い声。");
  v4.useVoice(other);
  assert.equal(v4.sample, V4_SAMPLE);
  assert.equal(v4.voice.name, undefined);
});

test("the registration is the preview shown, with the words its recording or reference says", () => {
  const draft = new DesignDraft({ kind: "v5" });
  assert.throws(() => draft.registration(), /声ができてから/);
  draft.setCaption("低い声。");
  draft.setBasic({ sample: "（演技：明るく）ようこそ。" });
  draft.adopt(Buffer.from("1"), draft.line());
  let voice = draft.registration();
  assert.equal(voice.voiceId, "none");
  assert.equal(voice.sample, "（演技：明るく）ようこそ。");
  assert.equal(voice.style, V5_SAMPLE_STYLE);
  assert.equal(voice.sampleStyle, undefined);
  assert.equal(voice.id, undefined);
  // A voice fixed keeps its reference and the reference's words.
  const fixed = new DesignDraft({ kind: "v5", current: saved(), from: "fix" });
  fixed.setBasic({ sample: "試しの台詞。", speed: "0.9" });
  fixed.adopt(Buffer.from("1"), fixed.line());
  voice = fixed.registration();
  assert.equal(voice.voiceId, "chat-old");
  assert.equal(voice.speed, 0.9);
  assert.equal(voice.sample, "（演技：囁くように）前のセリフ。");
  assert.equal(voice.seedRandom, undefined);
  // The seed of the game's lines is the one chosen, after the preview too.
  assert.equal(fixed.setBasic({ seedMode: "random" }), false);
  assert.equal(fixed.registration().seedRandom, true);
  // A saved reference picked keeps the line it was heard with.
  fixed.useReference("saved-voice");
  fixed.adopt(Buffer.from("2"), fixed.line());
  assert.equal(fixed.registration().sample, "試しの台詞。");
  // A preview that failed is not registered.
  fixed.failed = true;
  assert.throws(() => fixed.registration(), /声ができてから/);
});
