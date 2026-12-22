// The models the page can make voices with: Irodori-TTS v5 in Q8_0 that make
// a voice from a description, listed from the most accurate. Each is pinned
// to the revision, size and SHA-256 irodori-cpu's catalog gives it
// (tools/models.cpp). v5-Small comes from the repository and revision Bridge
// Mini takes its own v5-Small from (mini/model.mjs), which Mini reads in
// Q4_K.
//
// decoders: the codec decoders the page offers with the model. The PDD files
// also hold w384-48k, which loses accuracy, so the page leaves it out.
export const MODELS = Object.freeze(
  [
    {
      id: "v5-small",
      name: "Irodori-TTS v5-Small",
      label: "v5-Small",
      note: "精度が最も高い。Mini が読み上げに使うのと同じ v5-Small。40 ステップで、いちばん時間がかかる",
      repository: "sakasegawa/Irodori-TTS-v5-Small-GGUF",
      revision: "2ee8d8a2446038ea34ef09d55f5c0ad51251af33",
      file: "Irodori-TTS-1.3B-v5-Q8_0.gguf",
      bytes: 1658369632,
      sha256:
        "b7e32a22df96c0de6c720b8f1fefcb44e4f4f2660e8e55d1ca310e703ac6cda7",
      pdd: false,
      steps: 40,
      decoders: ["original"],
    },
    {
      id: "v5-small-pdd4",
      name: "Irodori-TTS v5-Small-PDD-4step",
      label: "v5-Small-PDD-4step",
      note: "v5-Small を 4 ステップに蒸留したもの。速い",
      repository: "sakasegawa/Irodori-TTS-v5-Small-PDD-4step-GGUF",
      revision: "555e378bc9b97d75ea17888bfc2c03dcd256d479",
      file: "Irodori-TTS-1.3B-PDD-4step-v5-Q8_0.gguf",
      bytes: 1759757216,
      sha256:
        "33b87bec3b9bcc7d777b7ecdaebd2b987584883098e119949f9aaf40cb3ad25d",
      pdd: true,
      steps: 4,
      decoders: ["original", "w768-48k"],
    },
    {
      id: "v5-small-pdd2",
      name: "Irodori-TTS v5-Small-PDD-2step",
      label: "v5-Small-PDD-2step",
      note: "v5-Small を 2 ステップに蒸留したもの。最も速いが、長い文で言葉が崩れやすい",
      repository: "sakasegawa/Irodori-TTS-v5-Small-PDD-2step-GGUF",
      revision: "e74afc94f947742e59ffbbcd85f5ce6c851b72a5",
      file: "Irodori-TTS-1.3B-PDD-2step-v5-Q8_0.gguf",
      bytes: 1759669920,
      sha256:
        "de80a83609274d9808ea59ddcafdf5ec6208b5e7c73aa273493a7b4250f59976",
      pdd: true,
      steps: 2,
      decoders: ["original", "w768-48k"],
    },
  ].map((m) => Object.freeze({ ...m, decoders: Object.freeze(m.decoders) })),
);

export const DEFAULT_MODEL = MODELS[0];

// What the page multiplies with, whichever the model.
export const PRECISION = "int8";

export const DECODER_LABELS = Object.freeze({
  original: "元の decoder",
  "w768-48k": "w768-48k（小さく速い decoder。元とほぼ同じ音）",
});

export const modelById = (id) => MODELS.find((m) => m.id === id) ?? null;

// The model a file of this many bytes can be; its SHA-256 still has to match.
export const modelForSize = (bytes) =>
  MODELS.find((m) => m.bytes === bytes) ?? null;

// The decoder the model speaks with when `wanted` is asked for: the model's
// own when it does not offer that one.
export const decoderFor = (model, wanted) =>
  model.decoders.includes(wanted) ? wanted : "original";

export const modelUrl = (m) =>
  `https://huggingface.co/${m.repository}/resolve/${m.revision}/${m.file}`;

// The synthesis code the page carries (designer-web/vendor/irodori-wasm).
export const ENGINE = Object.freeze({
  name: "irodori-wasm",
  source: "https://github.com/ifritJP/irodori-wasm",
  commit: "b85dbebca6796f0e2a1b1806a21004fb70dbc230",
  runtime: "irodori-cpu 0.2.0 (37305ce)",
});
