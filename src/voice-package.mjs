// Voice Package v1: a voice made outside Mini, as a ZIP of voice.json and
// reference.wav. The browser designer saves it as .tvoice; the Muse
// designer's .tvbvoice is the same format. Mini takes it from /bridge import
// and from a file posted with a mention of its bot (mini/voice-import.mjs).
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import yauzl from "yauzl";
import { check, sampleText, str, voiceSchema } from "./contracts.mjs";
import { inspectWav } from "./provider.mjs";
import { NEW_VOICE_DEFAULTS } from "./voice-defaults.mjs";

export const JSON_LIMIT = 65536,
  PACKAGE_LIMIT = 10 * 1024 * 1024;
export const PACKAGE_EXTENSIONS = /\.(tvoice|tvbvoice)$/i;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function unpack(bytes) {
  check(bytes.length <= PACKAGE_LIMIT, "パッケージは10 MiB以下です");
  let zip;
  try {
    zip = await yauzl.fromBufferPromise(bytes, { strictFileNames: true });
    check(zip.entryCount === 2, "ファイル数が不正です");
    const files = new Map();
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName,
        type = (entry.externalFileAttributes >>> 16) & 0xf000;
      const limit =
        name === "voice.json"
          ? JSON_LIMIT
          : name === "reference.wav"
            ? PACKAGE_LIMIT
            : 0;
      check(
        limit &&
          !files.has(name) &&
          (!type || type === 0x8000) &&
          !entry.isEncrypted() &&
          entry.uncompressedSize <= limit,
        "ZIPの内容が不正です",
      );
      const chunks = [];
      let size = 0;
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        size += chunk.length;
        check(size <= limit, "展開サイズ超過");
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      check(
        size === entry.uncompressedSize && crc32(data) === entry.crc32,
        "ZIPが破損しています",
      );
      files.set(name, data);
    }
    return [files.get("voice.json"), files.get("reference.wav")];
  } catch {
    check(false, "voice.json と reference.wav だけを含む .tvoice が必要です");
  } finally {
    zip?.close();
  }
}

function fields(value, keys) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => keys.includes(k)),
    "未対応の声データです",
  );
}

export function parseVoicePackage(json, wav) {
  check(
    json.length <= JSON_LIMIT && wav.length <= PACKAGE_LIMIT,
    "添付サイズ超過です",
  );
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch {
    check(false, "UTF-8のJSONを指定してください");
  }
  fields(data, [
    "format",
    "version",
    "packageId",
    "characterName",
    "modelFamily",
    "voice",
    "reference",
    "generator",
  ]);
  check(
    data.format === "trpg-voice-bridge-voice" &&
      data.version === 1 &&
      data.modelFamily === "irodori-v5",
    "Irodori v5 の Voice Package v1 が必要です",
  );
  check(
    str(data.packageId, 36) &&
      /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(data.packageId),
    "packageId が不正です",
  );
  const { voice, reference } = data;
  fields(reference, ["file", "sha256", "transcript"]);
  check(
    reference.file === "reference.wav" && sampleText(reference.transcript),
    "参照音声のファイル名または発話内容が不正です",
  );
  check(reference.sha256 === sha(wav), "JSONと参照WAVが一致しません");
  const info = inspectWav(wav);
  check(
    info.durationMs <= 60000 &&
      info.channels === 1 &&
      wav.toString("latin1", 12, 16) === "fmt " &&
      wav.readUInt32LE(16) === 16 &&
      wav.readUInt16LE(20) === 1 &&
      wav.readUInt16LE(34) === 16 &&
      wav.toString("latin1", 36, 40) === "data" &&
      wav.readUInt32LE(40) === wav.length - 44,
    "60秒以下のモノラル16bit PCM WAVを指定してください",
  );
  fields(voice, [
    "name",
    "caption",
    "seed",
    "speed",
    "steps",
    "v5Steps",
    "style",
    "sampleStyle",
    "sample",
    "cfgScaleText",
    "cfgScaleVoice",
    "cfgScaleStyle",
    "cfgScaleTag",
    "cfgScaleSpeaker",
    "emotionBoost",
  ]);
  check(
    [data.characterName, voice.name].every(
      (n) => str(n) && n.trim() && !/[<>\x00-\x1f\x7f]/.test(n),
    ),
    "キャラ名または声の名前が不正です",
  );
  const base = {
    ...NEW_VOICE_DEFAULTS,
    sample: reference.transcript,
    ...voice,
  };
  voiceSchema({ ...base, id: "preview" });
  check(base.speed >= 0.8 && base.speed <= 1.2, "速度は0.8～1.2倍です");
  return {
    base,
    wav,
    transcript: reference.transcript,
    name: data.characterName,
    packageId: data.packageId.toLowerCase(),
    digest: sha(json),
    sha256: reference.sha256,
  };
}
