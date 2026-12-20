// The one model Bridge Mini carries: Irodori-TTS-v5-Small, Q4_K.
// speech.cpp's catalog pins the same repository revision for this choice.
export const MINI_MODEL = Object.freeze({
  choice: "irodori-tts-v5:q4_k",
  file: "Irodori-TTS-1.3B-v5-Q4_K.gguf",
  bytes: 1114537056,
  sha256: "aa211fe4f6da4f21fedf19099e4b468c06401aedf633d9c382dc88933c45e0f3",
  repository: "sakasegawa/Irodori-TTS-v5-Small-GGUF",
  revision: "2ee8d8a2446038ea34ef09d55f5c0ad51251af33",
});

// Every v5 line is generated in this many steps, whatever a voice has
// saved, unless --steps says otherwise: the model's own default, kept after
// listening against 24 and 16.
export const V5_STEPS = 40;

// Every line of an Irodori v4 model is generated in this many steps,
// whatever a voice has saved, unless --steps says otherwise. Twelve was
// chosen by listening against twenty on the same lines: no worse to the ear
// or to a recognizer, and faster.
export const V4_STEPS = 12;
