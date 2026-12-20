import { randomBytes } from "node:crypto";

export const NEW_VOICE_DEFAULTS = Object.freeze({
  provider: "irodori-local",
  voiceId: "none",
  caption: "",
  seed: "1",
  speed: 1,
  steps: 20,
});
// A new voice gets its own seed, so two voices made from the same description
// differ. speech.cpp takes seeds up to 2^53 - 1; staying within that keeps the
// saved seed the one speech.cpp actually uses.
export function newVoiceSeed() {
  const range = (1n << 53n) - 1n;
  return String((randomBytes(8).readBigUInt64BE() % range) + 1n);
}
export const VOICE_CONFIRMATION = "こんにちは。これからこの声でお話しします。";
// Drama 3 speaks every line as its reference was spoken, and a voice made from
// a description has for its reference the line it was first heard with: the
// calm confirmation made voices that read every line flatly. This one has the
// exclamations of a greeting.
export const DRAMA_VOICE_CONFIRMATION =
  "はじめまして！これからこの声でお話しします。よろしくお願いします！";
// The line a voice of the model's family, as voiceConstraints() gives it, is
// first heard with.
export const IRODORI_V5_VOICE_CONFIRMATION =
  "やあ、来てくれたんだね！ それで、今日はどこへ行こうか？";

// The way of speaking a new v5 voice is given: its reference is made with it
// and its lines are read with it. A reference read flatly reads every line
// flatly.
export const V5_SAMPLE_STYLE = "自然な会話調。呼びかけと質問に抑揚をつける。";

// A line of the v5 design's messages. A description that left the sex out
// gave a voice of another; naming it in the way of speaking as well made it
// hold.
export const VOICE_DESIGN_TIP =
  "TIPS: 声の説明や話し方に、具体的な年齢・性別・声の高さも入れるとよいでしょう";

export function voiceConfirmation(family) {
  if (family === "irodori-v5") return IRODORI_V5_VOICE_CONFIRMATION;
  return family === "drama3" ? DRAMA_VOICE_CONFIRMATION : VOICE_CONFIRMATION;
}
// A v5 voice made again from a description keeps its seed and its settings
// for reading. It is heard without its reference and from the line a voice is
// first heard with, as the line it was saved with may be what made it flat.
export function remakeVoice(voice) {
  const settings = structuredClone(voice);
  delete settings.sample;
  return { ...settings, voiceId: "none" };
}
