// The one model Bridge Mini carries: Irodori-TTS-v4.1-Small, Q4_K.
// speech.cpp's catalog pins the same repository revision for this choice.
export const MINI_MODEL = Object.freeze({
  choice: "irodori-tts:q4_k",
  file: "Irodori-TTS-859M-v4.1-Q4_K.gguf",
  bytes: 859871072,
  sha256: "a1c174f4552817e84dd6a2a020bc3d0589fd7f30d0c3db53ad04a1e69fb5dbfd",
  repository: "sakasegawa/Irodori-TTS-v4.1-Small-GGUF",
  revision: "66fe2cde1973fd44e7202fbe36df722103958188",
});

// Every line is generated in this many steps, whatever a voice has saved,
// unless --steps says otherwise. Twelve was chosen by listening against
// twenty on the same lines: no worse to the ear or to a recognizer, and
// faster.
export const MINI_STEPS = 12;

// Relative to the directory that contains data-v5 and models.
export const V5_Q8_MODEL =
  "models/sakasegawa--Irodori-TTS-v5-Small-GGUF/b7e32a22df96c0de6c720b8f1fefcb44e4f4f2660e8e55d1ca310e703ac6cda7/Irodori-TTS-1.3B-v5-Q8_0.gguf";
