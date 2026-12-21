// The .tvoice file: a ZIP of voice.json and reference.wav, in the Voice
// Package v1 that Mini's /bridge import and the mention import read. The
// checks here are Mini's own (src/voice-package.mjs and voiceSchema), so a
// file the page saves is one Mini takes.
import { sha256Hex } from "./sha256.js";
import { storeZip } from "./zip.js";
import { MAX_REFERENCE_SECONDS, wavSeconds } from "./wav.js";

export const FORMAT = "trpg-voice-bridge-voice";
export const VERSION = 1;
export const MODEL_FAMILY = "irodori-v5";
export const JSON_LIMIT = 65536;
export const PACKAGE_LIMIT = 10 * 1024 * 1024;
export const NAME_MAX = 200;
export const CAPTION_MAX = 1000;
export const LINE_MAX = 500;
export const STYLE_MAX = 200;

const len = (s) => [...s].length;
const nameOk = (s) =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  s.length <= NAME_MAX &&
  !/[<>\x00-\x1f\x7f]/.test(s);
// Mini reads the reference's words with the rules of a line without a way of
// speaking: no < or > and no control characters, newlines included.
const lineOk = (s) =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  len(s) <= LINE_MAX &&
  !/[<>\x00-\x1f\x7f]/.test(s);
const styleOk = (s) =>
  s === "" ||
  (typeof s === "string" && s.trim().length > 0 && len(s) <= STYLE_MAX);

// Messages for what Mini would refuse, keyed by the form's field.
export function checkVoiceInput({
  characterName,
  voiceName,
  caption,
  line,
  sampleStyle = "",
  style = "",
}) {
  const errors = {};
  if (!nameOk(characterName))
    errors.characterName = `キャラ名は${NAME_MAX}文字以内で入力してください（< > と改行は使えません）`;
  if (!nameOk(voiceName))
    errors.voiceName = `声の名前は${NAME_MAX}文字以内で入力してください（< > と改行は使えません）`;
  if (typeof caption !== "string" || !caption.trim())
    errors.caption = "声の説明を入力してください";
  else if (caption.length > CAPTION_MAX)
    errors.caption = `声の説明は${CAPTION_MAX}文字以内です`;
  if (!lineOk(line))
    errors.line = `試聴する台詞は${LINE_MAX}文字以内の1行で入力してください（< > は使えません）`;
  if (!styleOk(sampleStyle))
    errors.sampleStyle = `試聴時の話し方は${STYLE_MAX}文字以内です`;
  if (!styleOk(style)) errors.style = `普段の話し方は${STYLE_MAX}文字以内です`;
  return errors;
}

export function randomUuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// candidate: { seed, caption, line, sampleStyle, wav }; the voice's settings
// are the ones the candidate was made with, so the file says how its
// reference was made. Speed, steps and CFG are left to Mini's defaults.
export function buildVoiceJson({
  packageId,
  characterName,
  voiceName,
  style = "",
  candidate,
  generator,
}) {
  const voice = {
    name: voiceName.trim(),
    caption: candidate.caption,
    seed: String(candidate.seed),
    sample: candidate.line,
  };
  if (candidate.sampleStyle) voice.sampleStyle = candidate.sampleStyle;
  if (style) voice.style = style;
  return {
    format: FORMAT,
    version: VERSION,
    packageId,
    characterName: characterName.trim(),
    modelFamily: MODEL_FAMILY,
    voice,
    reference: {
      file: "reference.wav",
      sha256: sha256Hex(candidate.wav),
      transcript: candidate.line,
    },
    generator,
  };
}

export function buildTvoice(input, date = new Date()) {
  const errors = checkVoiceInput({
    characterName: input.characterName,
    voiceName: input.voiceName,
    caption: input.candidate.caption,
    line: input.candidate.line,
    sampleStyle: input.candidate.sampleStyle,
    style: input.style,
  });
  const messages = Object.values(errors);
  if (wavSeconds(input.candidate.wav) > MAX_REFERENCE_SECONDS)
    messages.push(`参照音声は${MAX_REFERENCE_SECONDS}秒以下です`);
  if (messages.length) throw new Error(messages.join("\n"));
  const json = buildVoiceJson({
    packageId: input.packageId ?? randomUuid(),
    ...input,
  });
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json, null, 2));
  if (jsonBytes.length > JSON_LIMIT)
    throw new Error("voice.json が大きすぎます");
  const bytes = storeZip(
    [
      { name: "voice.json", data: jsonBytes },
      { name: "reference.wav", data: input.candidate.wav },
    ],
    date,
  );
  if (bytes.length > PACKAGE_LIMIT)
    throw new Error("ファイルが10 MiBを超えます。短い台詞で作り直してください");
  return { bytes, json, fileName: tvoiceFileName(json.characterName) };
}

// A file name from the character's name, without the characters Windows and
// macOS keep for themselves.
export function tvoiceFileName(characterName) {
  const base = characterName
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80);
  return `${base || "voice"}.tvoice`;
}
