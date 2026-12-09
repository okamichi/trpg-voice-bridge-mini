import { speechModel } from "./tts-api.mjs";

// The model families Bridge tells apart, by the GGUF architecture speech.cpp
// reports: Irodori-TTS takes the voice description and the direction as
// instructions, Drama 3 reads them from the text itself.
const FAMILIES = ["irodori-tts", "drama3"];

// The family of a model speech.cpp serves, or null for one it does not report.
export function modelFamily(model) {
  const architecture = model?.speech?.architecture;
  return FAMILIES.includes(architecture) ? architecture : null;
}

// The pinned speech.cpp exposes GGUF architecture and inference options, even
// when the file has been renamed. Never infer MeanFlow from its filename alone.
export function voiceConstraints(model) {
  const speech = model?.speech;
  const options = speech?.options;
  const family = modelFamily(model);
  const meanFlow =
    family === "irodori-tts" &&
    speech.task === "synthesis" &&
    Array.isArray(options) &&
    options.some((o) => o.name === "steps" && o.default === 4) &&
    !options.some((o) => o.name.startsWith("cfg_"));
  return {
    status: "ready",
    fixedSteps: meanFlow ? 4 : null,
    cfg: !meanFlow && family !== "drama3",
    family,
  };
}

export async function currentVoiceConstraints(provider, fetchImpl = fetch) {
  if (provider.irodoriV5)
    return {
      status: "ready",
      fixedSteps: null,
      cfg: true,
      family: "irodori-v5",
    };
  if (provider.type !== "speech") return voiceConstraints();
  return voiceConstraints(await speechModel(provider, fetchImpl));
}
