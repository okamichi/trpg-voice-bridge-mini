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
export function voiceConfirmation(family) {
  return family === "drama3" ? DRAMA_VOICE_CONFIRMATION : VOICE_CONFIRMATION;
}
