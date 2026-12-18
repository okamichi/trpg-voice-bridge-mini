// Which GGUF a start serves, from --model or TRPG_VOICE_BRIDGE_MINI_MODEL,
// and what kind of model it is. A value is either a synthesis model of
// speech.cpp's catalog, NAME[:TYPE] as `speech pull` takes it, or the path of
// a GGUF file.
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { exposed } from "../src/runtime/settings.mjs";
import { MINI_MODEL } from "./model.mjs";

export const MODEL_ENV = "TRPG_VOICE_BRIDGE_MINI_MODEL";

const NAME = /^([a-z0-9][a-z0-9._-]*)(?::([a-z0-9_]+))?$/i;
const run = promisify(execFile);

// speech.cpp's command line, with SPEECH_MODEL_DIR set to modelDir: the folder
// `speech pull` fetches into, as the documents tell. Gives the output.
export function speechCommand(program, modelDir) {
  return async (args) =>
    (
      await run(program, args, {
        env: { ...process.env, SPEECH_MODEL_DIR: modelDir },
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 60000,
        windowsHide: true,
      })
    ).stdout;
}

// { name, type } for a model of the catalog, type undefined for its default,
// or { path } for a file. A path names a folder or ends in .gguf.
export function modelChoice(value, label) {
  if (/[\\/]/.test(value) || /\.gguf$/i.test(value)) return { path: value };
  const match = NAME.exec(value);
  if (!match)
    throw exposed(
      `${label} には、モデルの名前（例 irodori-tts-v5-pdd4:q4_k）か、GGUFのファイルの場所を指定してください`,
    );
  return { name: match[1].toLowerCase(), type: match[2]?.toLowerCase() };
}

// The command that fetches the model named, as the documents give it.
export function pullCommand(named, program, modelDir, platform) {
  return platform === "win32"
    ? `set SPEECH_MODEL_DIR=${modelDir}\n"${program}" pull ${named}`
    : `SPEECH_MODEL_DIR="${modelDir}" "${program}" pull ${named}`;
}

// The GGUF to serve, as { path, hint }: hint says what to check when the file
// is not there. bundled is the model Mini carries, in the same shape. speech
// runs speech.cpp's command line (speechCommand), and program and modelDir go
// into the command a missing model is fetched with.
export async function resolveModel({
  value,
  label,
  bundled,
  speech,
  program,
  modelDir,
  platform = process.platform,
}) {
  if (value === undefined) return bundled;
  const choice = modelChoice(value, label);
  if (choice.path)
    return {
      path: resolve(choice.path),
      hint: `${label} のGGUFの場所を確認してください。`,
    };
  if (choice.type && `${choice.name}:${choice.type}` === MINI_MODEL.choice)
    return bundled;
  let catalog;
  try {
    catalog = JSON.parse(await speech(["models", "--json"]));
  } catch {
    throw exposed("speech.cppのモデルの一覧を読めませんでした");
  }
  const model = catalog?.models?.find(
    (entry) => entry.name === choice.name && entry.task === "synthesis",
  );
  if (!model)
    throw exposed(
      `${label} のモデル「${choice.name}」は、speech.cppの音声合成のモデルにありません`,
    );
  const type = choice.type ?? model.type;
  const named = `${model.name}:${type}`;
  if (named === MINI_MODEL.choice) return bundled;
  const file = model.files?.find((entry) => entry.type === type);
  if (!file)
    throw exposed(
      `「${model.name}」の種類は、${(model.files ?? []).map((entry) => entry.type).join("、")} から指定してください`,
    );
  const fetch = pullCommand(named, program, modelDir, platform);
  if (!file.fetched)
    throw exposed(
      `音声モデル「${named}」は、まだダウンロードされていません。次のコマンドで取得してから起動してください。\n${fetch}`,
    );
  return {
    path: file.path,
    hint: `次のコマンドで取得し直してください。\n${fetch}`,
  };
}

// What the GGUF at path says of itself, read by speech.cpp from its metadata
// without loading the weights.
export async function modelInfo(speech, path) {
  try {
    return JSON.parse(await speech(["info", path, "--json"]));
  } catch {
    throw exposed(
      `音声モデルを読めませんでした（${path}）。speech.cppで使えるGGUFか確認してください`,
    );
  }
}

// "v5" for a model that makes a voice from a description: Irodori-TTS
// v5-Small, the model Mini carries, and its PDD distillations. "drama3" for
// Drama 3. "v4" for the rest, which Mini drives as it drives Irodori v4. A v5
// model without the description, such as v5-Small-MF, cannot make Mini's
// voices and is refused.
export function modelKind(info) {
  if (info?.architecture === "drama3") return "drama3";
  if (info?.architecture === "irodori-tts") {
    const options = Array.isArray(info.options) ? info.options : [];
    if (options.some((option) => option.name === "voice_caption")) return "v5";
    if (/^v5/i.test(info.version ?? ""))
      throw exposed(
        "選択したモデルはIrodori-TTS v5の声の説明に対応していないため、使えません（v5-Small-MFなど）",
      );
  }
  return "v4";
}
