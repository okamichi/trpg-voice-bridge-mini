// The voice designer's rules, apart from Discord: what a voice is made from
// and heard with, how the values of a form are read and checked, how a
// description is made from choices, and what the voice registered from a
// preview holds. Nothing here asks an LLM: the design works with the TTS
// alone.
import { randomUUID } from "node:crypto";
import { check, hash, sampleText, voiceSchema } from "./contracts.mjs";
import { V5_SPEED, withoutLineStyle } from "./irodori-v5.mjs";
import { hasReferenceVoice } from "./provider.mjs";
import {
  DRAMA_VOICE_CONFIRMATION,
  IRODORI_V5_VOICE_CONFIRMATION,
  NEW_VOICE_DEFAULTS,
  V5_SAMPLE_STYLE,
  newVoiceSeed,
} from "./voice-defaults.mjs";

export const DESIGNER = Object.freeze({
  // Designs open at once in one Mini.
  slots: 8,
  // A design ends this long after its owner's last accepted operation.
  ttlMs: 10 * 60000,
});

// What a design offers follows the model: "v5" for Irodori-TTS v5, "drama3"
// for Drama 3 and "v4" for Irodori-TTS v4 and v4.1. family is the model's,
// as voiceConstraints() gives it.
export function designKind(family) {
  if (family === "irodori-v5") return "v5";
  return family === "drama3" ? "drama3" : "v4";
}

// The labels of the description and of the way of speaking. v5 is told who
// speaks and how apart (voice_caption and instructions); v4 and Drama 3 are
// told both in the description.
export const CAPTION_LABELS = Object.freeze({
  v5: "声の説明（誰の声か：年齢・性別・声の質）",
  v4: "声の説明（誰の声か・どう話すか：年齢・性別・声の質・話し方）",
  drama3: "声の説明（誰の声か・どう話すか：年齢・性別・声の質・話し方）",
});
export const STYLE_LABEL = "話し方（どう話すか：明るく、囁いて など）";
export const CAPTION_EXAMPLE =
  "例：透明感のある少し高めの声。柔らかく、芯がある。";

// 選択肢から作る: a pitch, then a timbre, make the same sentence each time.
export const VOICE_PITCHES = Object.freeze([
  { id: "low", label: "低め", words: "低めの" },
  { id: "mid", label: "中くらい", words: "中くらいの高さの" },
  { id: "high", label: "高め", words: "高めの" },
]);
export const VOICE_TIMBRES = Object.freeze([
  { id: "clear", label: "透明感のある" },
  { id: "soft", label: "柔らかい" },
  { id: "husky", label: "ハスキーな" },
  { id: "strong", label: "力強い" },
]);
export function composeCaption(pitch, timbre) {
  const p = VOICE_PITCHES.find((x) => x.id === pitch);
  const t = VOICE_TIMBRES.find((x) => x.id === timbre);
  check(p && t, "声の高さと響きを選んでください");
  return `${t.label}${p.words}声。`;
}

// 別のセリフ shows how acting is written, until a line is typed.
export const ACTED_TRIAL_LINE =
  "門は閉まりました。（囁き）裏口へ。（通常）明朝またお越しください。";
// The line a voice is heard with until another is typed. A v4 voice made
// in the design starts from this one; a voice registered from the chat, and
// every v5 and Drama 3 voice, from the confirmation of voice-defaults.mjs.
export const V4_SAMPLE = "これからこの声でお話しします。";
export function defaultSample(kind) {
  if (kind === "v5") return IRODORI_V5_VOICE_CONFIRMATION;
  return kind === "drama3" ? DRAMA_VOICE_CONFIRMATION : V4_SAMPLE;
}

// The same limits as the description of /bridge voice and its form. A voice
// heard with a reference may be left without one.
export function checkCaption(text, { required = true } = {}) {
  const caption = String(text ?? "").trim();
  if (required) check(caption, "声の説明を入力してください");
  check(
    caption.length <= 1000 && !/[<>\u0000]/.test(caption),
    "声の説明が不正です（1000文字以内、< と > は使えません）",
  );
  return caption;
}
export function checkTrialLine(text) {
  const line = String(text ?? "").trim();
  check(sampleText(line, true), "試聴のセリフは1〜500文字です");
  return line;
}

// Numbers typed in a form: full-width digits and points are read too.
export function parseNumber(text) {
  const value = String(text ?? "")
    .normalize("NFKC")
    .trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  return Number(value);
}
// A CFG: blank (the TTS's default) or 0 to 10. 0 is a value, not blank.
export function parseCfg(text, label) {
  if (!String(text ?? "").trim()) return null;
  const value = parseNumber(text);
  check(
    value !== null && value >= 0 && value <= 10,
    `${label}は空欄または0〜10で指定してください`,
  );
  return value;
}
// The scales 詳細設定 offers, in its order. v5 has one for each thing it is
// told; v4 one each for the text, the description and the reference.
export const CFG_FIELDS = Object.freeze({
  v5: Object.freeze([
    ["cfgScaleVoice", "声の説明CFG"],
    ["cfgScaleText", "本文CFG"],
    ["cfgScaleSpeaker", "参照音声CFG"],
    ["cfgScaleStyle", "発言全体の演技CFG"],
    ["cfgScaleTag", "文中のタグCFG"],
  ]),
  v4: Object.freeze([
    ["cfgScaleText", "テキストCFG"],
    ["cfgScaleCaption", "説明CFG"],
    ["cfgScaleSpeaker", "参照音声CFG"],
  ]),
});
// The speeds a voice of each kind is read at. v5 cuts a line's end above
// 1.2; v4 takes what a voice holds.
export function speedRange(kind) {
  return kind === "v5" ? V5_SPEED : { min: 0.5, max: 2 };
}
const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

// The preview's voice ID: a voice heard only in the design, never saved.
const PREVIEW_ID = "voice-designer";

// One person's design: the voice as it is now, the preview made from it,
// the preview before that and a line tried with the preview. A preview holds
// what it was made from and its WAV: the voice registered is that WAV, with
// those settings, never generated again.
//
// from is where the design starts:
// - "fix": the character's voice as it is, its reference included.
// - "remake": v5 keeps the voice's settings and seed, less its reference.
// - "new": nothing of the voice the character has.
export class DesignDraft {
  constructor({ kind = "v5", current = null, from = "new" } = {}) {
    this.kind = kind;
    this.defaultSample = defaultSample(kind);
    const base =
      current && (from === "fix" || (from === "remake" && kind === "v5"))
        ? structuredClone(current)
        : {};
    const saved = base.sample;
    const voice = { ...NEW_VOICE_DEFAULTS, seed: newVoiceSeed(), ...base };
    delete voice.id;
    delete voice.sample;
    if (from !== "fix") voice.voiceId = "none";
    // One way of speaking is sent both when the reference is made and when
    // a line is read. A voice saved with two keeps the one lines were read
    // with, and a voice with neither is given the default.
    if (kind === "v5") {
      voice.style = voice.style ?? voice.sampleStyle ?? V5_SAMPLE_STYLE;
      delete voice.sampleStyle;
    }
    this.voice = voice;
    this.sample = from === "fix" && saved ? saved : this.defaultSample;
    // The words of the reference heard, kept when it is registered as it is.
    this.referenceSample =
      from === "fix" && hasReferenceVoice(voice.voiceId) ? saved : undefined;
    this.choices = { pitch: null, timbre: null };
    this.preview = null;
    this.previous = null;
    this.trial = null;
    this.failed = false;
    this.made = 0;
  }
  usesReference(voice = this.voice) {
    return hasReferenceVoice(voice.voiceId);
  }
  // 説明を決める: the description typed or made from choices.
  setCaption(text) {
    this.voice.caption = checkCaption(text);
  }
  choose(pitch, timbre) {
    this.setCaption(composeCaption(pitch, timbre));
    this.choices = { pitch, timbre };
  }
  // A voice made from its description with another seed: what 説明を決める
  // and 別の候補 make.
  fresh() {
    this.voice.seed = newVoiceSeed();
    this.voice.voiceId = "none";
    this.referenceSample = undefined;
  }
  reroll() {
    check(
      this.voice.caption.trim(),
      "声の説明がありません。［基本設定］で声の説明を入れてから押してください",
    );
    this.fresh();
  }
  // Settings changed in a form; a key left out keeps its value. Returns
  // whether anything changed, leaving everything as it was for a value out
  // of range.
  //
  // v5 is told the description only without a reference. A description
  // changed while a reference is heard is heard from the description, with
  // the same seed; the other fields keep the reference.
  setBasic(fields) {
    const v5 = this.kind === "v5";
    const voice = structuredClone(this.voice);
    let { sample, referenceSample } = this;
    if ("caption" in fields)
      voice.caption = checkCaption(fields.caption, { required: false });
    if ("style" in fields) {
      const style = String(fields.style ?? "").trim();
      check([...style].length <= 200, "話し方は200文字以内です");
      if (style) voice.style = style;
      else delete voice.style;
    }
    if ("sample" in fields) {
      sample = oneLine(fields.sample) || this.defaultSample;
      check(
        sampleText(sample, v5),
        v5
          ? "試聴するセリフは500文字以内です"
          : "試聴するセリフは500文字以内で、< と > は使えません",
      );
    }
    if ("speed" in fields) {
      const { min, max } = speedRange(this.kind);
      const rate = parseNumber(fields.speed);
      check(
        rate !== null && rate >= min && rate <= max,
        `話す速度は${min}〜${max}で指定してください${v5 ? "（速すぎるとセリフの最後が切れます）" : ""}`,
      );
      voice.speed = rate;
    }
    // The seed the game's lines are read with: "fixed", the voice's own,
    // or "random", a seed of its own for each line.
    if ("seedMode" in fields) {
      check(
        ["fixed", "random"].includes(fields.seedMode),
        "seedの設定が不正です",
      );
      if (fields.seedMode === "random") voice.seedRandom = true;
      else delete voice.seedRandom;
    }
    if (
      v5 &&
      voice.caption !== this.voice.caption &&
      this.usesReference(voice)
    ) {
      voice.voiceId = "none";
      referenceSample = undefined;
    }
    return this.change(voice, sample, referenceSample);
  }
  // 詳細設定: the CFG scales, and v4's emotion boost ("on" or "off").
  setAdvanced(fields) {
    const voice = structuredClone(this.voice);
    for (const [key, label] of CFG_FIELDS[this.kind] ?? [])
      if (key in fields) {
        const value = parseCfg(fields[key], label);
        if (value === null) delete voice[key];
        else voice[key] = value;
      }
    if ("emotionBoost" in fields) {
      // Off is no key at all, as a voice made without the boost has none.
      if (fields.emotionBoost === "on") voice.emotionBoost = true;
      else delete voice.emotionBoost;
    }
    return this.change(voice, this.sample, this.referenceSample);
  }
  change(voice, sample, referenceSample) {
    voiceSchema({ ...voice, id: PREVIEW_ID, name: voice.name ?? "試聴" });
    // The seed of the game's lines changes nothing heard here, where every
    // line is read with the voice's seed: changed alone, it is kept and the
    // preview is not made again.
    const heard = (v) => ({ ...v, seedRandom: undefined });
    if (
      hash({ voice: heard(voice), sample }) ===
      hash({ voice: heard(this.voice), sample: this.sample })
    ) {
      this.voice = voice;
      return false;
    }
    this.voice = voice;
    this.sample = sample;
    this.referenceSample = referenceSample;
    return true;
  }
  // キャラの声から選択: another character's voice, its settings, reference
  // and words. The name stays this voice's own.
  useVoice(profile) {
    const voice = structuredClone(profile);
    const saved = voice.sample;
    delete voice.id;
    delete voice.sample;
    if (this.voice.name === undefined) delete voice.name;
    else voice.name = this.voice.name;
    if (this.kind === "v5") {
      if (voice.style === undefined && voice.sampleStyle !== undefined)
        voice.style = voice.sampleStyle;
      delete voice.sampleStyle;
      // v5 hears the reference with its own words.
      this.sample = saved ?? this.defaultSample;
    }
    this.voice = voice;
    this.referenceSample = this.usesReference() ? saved : undefined;
  }
  // 参照音声から選択: a saved reference, whose words are not known.
  useReference(voiceId) {
    this.voice.voiceId = voiceId;
    this.referenceSample = undefined;
  }
  // What a preview needs: a reference or a description.
  ready() {
    check(
      this.usesReference() || this.voice.caption.trim(),
      "声の説明を入力してください",
    );
  }
  // The line the next preview reads. A reference is heard without a
  // delivery for the whole line, which would hide the voice's own.
  line() {
    if (this.kind === "v5" && this.usesReference())
      return (
        withoutLineStyle(this.sample) || withoutLineStyle(this.defaultSample)
      );
    return this.sample;
  }
  previewVoice(voice = this.voice) {
    return {
      ...structuredClone(voice),
      id: PREVIEW_ID,
      name: voice.name ?? "試聴",
    };
  }
  // A preview made from the voice as it is now. The one before stays, for
  // 前の候補.
  adopt(wav, line) {
    this.previous = this.preview;
    this.preview = {
      id: randomUUID(),
      number: ++this.made,
      voice: structuredClone(this.voice),
      sample: this.sample,
      referenceSample: this.referenceSample,
      line,
      wav,
    };
    this.trial = null;
    this.failed = false;
  }
  // 前の候補: the preview before, with what it was made from; pressed again,
  // the one after. After a preview failed, the one shown, as it was made.
  canGoBack() {
    return !!this.previous || (this.failed && !!this.preview);
  }
  back() {
    check(this.canGoBack(), "前の候補はありません");
    if (!this.failed)
      [this.preview, this.previous] = [this.previous, this.preview];
    const p = this.preview;
    this.voice = this.seedChoice(structuredClone(p.voice));
    this.sample = p.sample;
    this.referenceSample = p.referenceSample;
    this.trial = null;
    this.failed = false;
  }
  // The seed of the game's lines is the one chosen last: no preview is made
  // with it, and going back to one keeps it.
  seedChoice(voice) {
    if (this.voice.seedRandom) voice.seedRandom = true;
    else delete voice.seedRandom;
    return voice;
  }
  // The voice registered: the preview shown, what it was made from and its
  // words. A voice heard with a reference keeps it, with the reference's
  // words where they are known.
  registration() {
    const p = this.preview;
    check(p?.wav && !this.failed, "声ができてから押してください");
    const voice = this.seedChoice(structuredClone(p.voice));
    voice.sample = this.usesReference(voice)
      ? (p.referenceSample ?? p.line)
      : p.line;
    voiceSchema({ ...voice, id: PREVIEW_ID, name: voice.name ?? "試聴" });
    return voice;
  }
}
