// The model the page makes voices with, pinned to a revision, a size and a
// SHA-256: Irodori-TTS v5-Small (RF) in Q8_0, from the repository and
// revision Bridge Mini takes its own v5-Small from (mini/model.mjs).
export const MODEL = Object.freeze({
  name: "Irodori-TTS v5-Small",
  repository: "sakasegawa/Irodori-TTS-v5-Small-GGUF",
  revision: "2ee8d8a2446038ea34ef09d55f5c0ad51251af33",
  file: "Irodori-TTS-1.3B-v5-Q8_0.gguf",
  bytes: 1658369632,
  sha256: "b7e32a22df96c0de6c720b8f1fefcb44e4f4f2660e8e55d1ca310e703ac6cda7",
  precision: "int8",
  steps: 40,
});

export const modelUrl = (m = MODEL) =>
  `https://huggingface.co/${m.repository}/resolve/${m.revision}/${m.file}`;

// The synthesis code the page carries (designer-web/vendor/irodori-wasm).
export const ENGINE = Object.freeze({
  name: "irodori-wasm",
  source: "https://github.com/ifritJP/irodori-wasm",
  commit: "b85dbebca6796f0e2a1b1806a21004fb70dbc230",
  runtime: "irodori-cpu 0.2.0 (37305ce)",
});
