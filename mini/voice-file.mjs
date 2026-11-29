import { execFile } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseDelivery } from "../delivery.mjs";
import { HttpError } from "../src/contracts.mjs";
import { speechModel } from "../src/tts-api.mjs";
import { modelFamily } from "../src/voice-constraints.mjs";

const run = promisify(execFile);
// speech voice reads only the codec's encoder from the model, on the CPU.
const VOICE_TIMEOUT_MS = 120000;

// An error before anything reached speech.cpp: the reference saved for it may
// be undone (ReferenceVoices).
const refused = (status, message) =>
  Object.assign(new HttpError(status, message), { notRegistered: true });

// Wraps the fetch that reaches speech.cpp. Drama 3 takes a voice file, made
// from a recording and the words it says, where Irodori takes the WAV alone;
// Bridge keeps the WAV and its words (uploadVoice sends them as "transcript"),
// and each registration of a voice for Drama 3, a new one or one restored
// after a start, makes its voice file here with speech voice. speech names the
// CPU build of speech.cpp as [program, ...args], model the GGUF it serves, and
// tmpDir where the files are made; nothing is kept there.
export function shapeVoiceUpload(
  fetchImpl,
  { speech, model, tmpDir, timeout = VOICE_TIMEOUT_MS },
) {
  // The model is the one speech.cpp was started with and does not change
  // while it runs; a failed lookup is tried again at the next registration.
  const families = new Map();
  const family = (origin, signal) => {
    if (!families.has(origin)) {
      const found = speechModel({ baseUrl: origin }, fetchImpl, signal).then(
        modelFamily,
      );
      families.set(origin, found);
      found.catch(() => families.delete(origin));
    }
    return families.get(origin);
  };
  return async (input, init) => {
    const url = new URL(String(input));
    if (
      init?.method !== "POST" ||
      !(init.body instanceof FormData) ||
      url.pathname !== "/speech/voices"
    )
      return fetchImpl(input, init);
    const transcript = init.body.get("transcript");
    const form = new FormData();
    for (const [key, value] of init.body)
      if (key !== "transcript") form.append(key, value);
    if ((await family(url.origin, init.signal)) !== "drama3")
      return fetchImpl(input, { ...init, body: form });

    if (typeof transcript !== "string" || !transcript.trim())
      throw refused(
        409,
        "この参照音声には読み上げ文がありません。Drama 3では、/bridge voiceに声の説明を付けて声をつくり直してください",
      );
    // The words as the recording says them: shorthand cues become the tags
    // the line was spoken with, and a free direction, never spoken, goes.
    let words;
    try {
      words = parseDelivery(transcript, { family: "drama3" }).input;
    } catch (error) {
      throw refused(409, `参照音声の読み上げ文が不正です: ${error.message}`);
    }
    const file = form.get("file");
    mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
    const work = mkdtempSync(join(tmpDir, "voice-"));
    try {
      const wav = join(work, "reference.wav"),
        voice = join(work, "voice.gguf");
      writeFileSync(wav, Buffer.from(await file.arrayBuffer()), {
        mode: 0o600,
      });
      const [program, ...args] = speech;
      try {
        await run(
          program,
          [...args, "voice", model, wav, "--transcript", words, voice],
          {
            timeout,
            windowsHide: true,
            maxBuffer: 1024 * 1024,
            signal: init.signal,
          },
        );
      } catch (error) {
        init.signal?.throwIfAborted();
        // speech's last line names what failed as "speech: code (option)";
        // the rest of its output holds paths, which stay out of messages.
        const named = /speech: ([\w-]+)(?: \(([\w-]+)\))?/.exec(
          String(error.stderr ?? ""),
        );
        throw refused(
          502,
          error.killed
            ? "Drama 3の声のファイルを時間内に作れませんでした"
            : `Drama 3の声のファイルを作れませんでした${named ? `（${named[1]}${named[2] ? `: ${named[2]}` : ""}）` : ""}`,
        );
      }
      form.set(
        "file",
        new Blob([readFileSync(voice)], { type: "application/octet-stream" }),
        `${form.get("name") ?? "voice"}.gguf`,
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    return fetchImpl(input, { ...init, body: form });
  };
}
