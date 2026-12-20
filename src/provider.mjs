import { irodoriV5Delivery, v5Speed } from "./irodori-v5.mjs";
import { assistV5Input } from "./llm-assist.mjs";
import { parseDelivery } from "../delivery.mjs";
import { check, voiceSchema, DELIVERY_CAPTION_MODES } from "./contracts.mjs";
import { voiceConstraints } from "./voice-constraints.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { speechModel, uploadVoice } from "./tts-api.mjs";
export const AUDIO_LIMIT = 25 * 1024 * 1024;
// A voice with Mini's 感情ブースト scales its reference's keys and values by
// this much over the first part of the flow, so a line's direction shows more
// against the reference. Chosen by listening: a clear direction, the voice kept.
export const EMOTION_BOOST = Object.freeze({
  speaker_kv_scale: 0.4,
  speaker_kv_min_t: 0.7,
});
export async function readLimited(response, limit) {
  if (!response.body || Number(response.headers.get("content-length")) > limit)
    throw new Error("応答が大きすぎます");
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new Error("応答が大きすぎます");
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } catch (error) {
    await reader.cancel();
    throw error;
  }
}
export function inspectWav(b) {
  check(
    b.length >= 44 &&
      b.length <= AUDIO_LIMIT &&
      b.toString("ascii", 0, 4) === "RIFF" &&
      b.toString("ascii", 8, 12) === "WAVE" &&
      b.readUInt32LE(4) + 8 === b.length,
    "不正なWAV",
    502,
  );
  let fmt,
    data = 0,
    offset = 12;
  while (offset + 8 <= b.length) {
    const tag = b.toString("ascii", offset, offset + 4),
      n = b.readUInt32LE(offset + 4),
      start = offset + 8;
    check(start + n <= b.length, "WAVが破損しています", 502);
    if (tag === "fmt ") {
      check(n >= 16, "WAV fmtが不正です", 502);
      fmt = {
        format: b.readUInt16LE(start),
        channels: b.readUInt16LE(start + 2),
        sampleRateHz: b.readUInt32LE(start + 4),
        rate: b.readUInt32LE(start + 8),
        align: b.readUInt16LE(start + 12),
        bits: b.readUInt16LE(start + 14),
      };
    }
    if (tag === "data") data += n;
    offset = start + n + (n % 2);
  }
  check(
    fmt &&
      [1, 3].includes(fmt.format) &&
      [1, 2].includes(fmt.channels) &&
      [16, 24, 32].includes(fmt.bits) &&
      fmt.sampleRateHz >= 8000 &&
      fmt.sampleRateHz <= 96000 &&
      fmt.align === (fmt.channels * fmt.bits) / 8 &&
      fmt.rate === fmt.sampleRateHz * fmt.align &&
      data > 0 &&
      data % fmt.align === 0 &&
      offset === b.length,
    "非対応のWAV形式",
    502,
  );
  const durationMs = (data / fmt.rate) * 1000;
  check(durationMs <= 120000, "音声は120秒以下です", 502);
  return {
    durationMs,
    sampleRateHz: fmt.sampleRateHz,
    channels: fmt.channels,
    mediaType: "audio/wav",
  };
}
// Whether a voice ID names a reference recording, rather than leaving the
// voice to the model.
export function hasReferenceVoice(voiceId) {
  return !["none", "no_ref", "no-ref", "null", "text-only"].includes(
    String(voiceId).toLowerCase(),
  );
}
// The line's text and the description it is spoken with. family is the
// model's, as voiceConstraints() gives it.
function direct(text, v, deliveryCaptionMode, family) {
  voiceSchema(v);
  check(
    DELIVERY_CAPTION_MODES.includes(deliveryCaptionMode),
    "感情・演技の指定方法が不正です",
  );
  const delivery = parseDelivery(text, { family });
  const hasReference = hasReferenceVoice(v.voiceId);
  // Drama 3 reads its directions in the text. A reference gives it the voice
  // and the way of speaking; the description, its model card's caption, is
  // for a voice without one, as it is being designed.
  if (family === "drama3")
    return {
      input: delivery.input,
      caption: hasReference ? "" : v.caption,
      hasReference,
    };
  // The voice description and the line's direction are joined with "/",
  // which listening chose over sentences and labels.
  const instruction = delivery.caption;
  // Without a direction the saved description goes as it is, so a voice keeps
  // sounding as it did when it was made.
  const caption = !instruction
    ? v.caption
    : deliveryCaptionMode === "replace" && hasReference
      ? instruction
      : (deliveryCaptionMode === "prepend"
          ? [instruction, v.caption]
          : [v.caption, instruction]
        )
          .map((part) => part.trim().replace(/[。．.\s]+$/u, ""))
          .filter(Boolean)
          .join("/");
  check(caption.length <= 1000, "演技指示込みのcaptionは1000文字までです");
  return { input: delivery.input, caption, hasReference };
}

// Drama 3 takes no instructions: it reads the description as a cue in square
// brackets at the head of the text, which speech.cpp gives the first
// speaker's tag. A square bracket inside the description, half-width or
// full-width, would end the cue early or start another: it becomes a round one.
function dramaCue(caption) {
  const cue = caption
    .trim()
    .replace(/[\[［]/g, "（")
    .replace(/[\]］]/g, "）");
  return cue ? `[${cue}] ` : "";
}

// speech.cpp's request as { body, lead }: lead goes before every input made of
// body.input, the whole text or a part of it, so a split never loses it.
function speechRequest(text, v, deliveryCaptionMode, model) {
  const constraints = voiceConstraints(model);
  const drama = constraints.family === "drama3";
  const { input, caption, hasReference } = direct(
    text,
    v,
    deliveryCaptionMode,
    constraints.family,
  );
  const voiceId = hasReference ? v.voiceId : "none";
  const takes = (name) => model?.speech.options?.some((o) => o.name === name);
  check(
    model?.speech.voices.some((voice) => voice.name === voiceId),
    `参照音声「${v.voiceId}」が現在のTTSにありません`,
    409,
  );
  check(
    !caption || drama || takes("instructions"),
    "このモデルは声の説明・演技指示に対応していません。対応するGGUFを選んでください",
    409,
  );
  // speech.cpp refuses an option its model does not take: Drama 3 takes
  // neither the speed nor the steps.
  const body = {
    model: model.id,
    input,
    voice: voiceId,
    response_format: "pcm",
    ...(takes("speed") ? { speed: v.speed } : {}),
    ...(takes("steps") ? { steps: constraints.fixedSteps ?? v.steps } : {}),
    seed: Number(BigInt(v.seed) % (1n << 53n)),
    ...(takes("instructions") ? { instructions: caption } : {}),
  };
  for (const [key, name, active] of [
    ["cfgScaleText", "cfg_scale_text", true],
    ["cfgScaleCaption", "cfg_scale_instructions", Boolean(caption.trim())],
    ["cfgScaleSpeaker", "cfg_scale_speaker", hasReference],
  ])
    if (constraints.cfg && active && takes(name) && v[key] != null)
      body[name] = v[key];
  // The boost scales the reference: none goes without it, which speech.cpp
  // refuses it for, and so does a model that takes neither setting, such as
  // a MeanFlow model.
  if (
    v.emotionBoost &&
    hasReference &&
    Object.keys(EMOTION_BOOST).every((name) => takes(name))
  )
    Object.assign(body, EMOTION_BOOST);
  return { body, lead: drama ? dramaCue(caption) : "" };
}

// The decoder Mini asks of a v5 model that offers DeNA's distilled ones, as
// the PDD distillations do: it sounds as the codec's own does (speech.cpp's
// page for Irodori-TTS) and made Mini's lines about 1.4 times as fast.
export const V5_CODEC_DECODER = "w768-48k";

function irodoriV5Payload(
  text,
  voice,
  provider,
  { referencePath, fixedSeed, assisted, model } = {},
) {
  voiceSchema(voice);
  const delivery = irodoriV5Delivery(text);
  // The LLM's tagged line replaces only the input; the style stays as before.
  const input = assisted ?? delivery.input;
  // A voice saved before its two ways of speaking became one reads with the
  // one it was made with when it has no other.
  const styleCaption =
    delivery.styleCaption || (voice.style ?? voice.sampleStyle);
  const hasReference =
    Boolean(referencePath) || hasReferenceVoice(voice.voiceId);
  // A line is read with the voice's seed, a reference or none: a seed of its
  // own for each line made some lines of a voice another voice. A voice with
  // a reference can still ask for that, but for the designer, whose lines
  // are all read with the candidate's seed.
  const randomSeed = hasReference && !fixedSeed && voice.seedRandom === true;
  if (provider.type === "speech") {
    // speech.cpp refuses an option its model does not take: DeNA's PDD
    // distillations of v5 take neither the steps nor the guidance's scales,
    // whatever --steps says.
    const tuned = (name, value) =>
      model?.speech.options?.some((o) => o.name === name) ? value : undefined;
    const decoders = model?.speech.options?.find(
      (o) => o.name === "codec_decoder",
    )?.choices;
    return JSON.stringify({
      input,
      voice: hasReference ? voice.voiceId : "none",
      response_format: "wav",
      // Every voice is read in the steps of the launch: a voice's own saved
      // steps are no longer read.
      steps: tuned("steps", provider.steps ?? 40),
      speed: v5Speed(voice.speed),
      seed: randomSeed ? undefined : Number(BigInt(voice.seed) % (1n << 53n)),
      voice_caption: (!hasReference && voice.caption.trim()) || undefined,
      instructions: styleCaption || undefined,
      cfg_scale_text: tuned("cfg_scale_text", voice.cfgScaleText ?? undefined),
      cfg_scale_speaker: hasReference
        ? tuned("cfg_scale_speaker", voice.cfgScaleSpeaker ?? undefined)
        : undefined,
      cfg_scale_voice_caption:
        !hasReference && voice.caption.trim()
          ? tuned("cfg_scale_voice_caption", voice.cfgScaleVoice ?? undefined)
          : undefined,
      cfg_scale_instructions: styleCaption
        ? tuned("cfg_scale_instructions", voice.cfgScaleStyle ?? undefined)
        : undefined,
      cfg_scale_tag: tuned("cfg_scale_tag", voice.cfgScaleTag ?? undefined),
      codec_decoder: decoders?.includes(V5_CODEC_DECODER)
        ? V5_CODEC_DECODER
        : undefined,
    });
  }
  return JSON.stringify({
    model: provider.model,
    input,
    voice: hasReference ? voice.voiceId : "none",
    response_format: "wav",
    speed: v5Speed(voice.speed),
    irodori: {
      seed: randomSeed ? undefined : "__SEED__",
      num_steps: provider.steps ?? 40,
      cfg_scale_text: voice.cfgScaleText ?? undefined,
      cfg_scale_speaker: hasReference
        ? (voice.cfgScaleSpeaker ?? undefined)
        : undefined,
      cfg_scale_voice:
        !hasReference && voice.caption.trim()
          ? (voice.cfgScaleVoice ?? undefined)
          : undefined,
      cfg_scale_style: styleCaption
        ? (voice.cfgScaleStyle ?? undefined)
        : undefined,
      cfg_scale_tag: voice.cfgScaleTag ?? undefined,
      ...(referencePath ? { ref_wav: referencePath } : {}),
      ...(!hasReference && voice.caption.trim()
        ? { voice_caption: voice.caption }
        : {}),
      ...(styleCaption ? { style_caption: styleCaption } : {}),
    },
  }).replace('"seed":"__SEED__"', `"seed":${BigInt(voice.seed)}`);
}

export function payload(text, v, p, deliveryCaptionMode = "append", model) {
  if (p.irodoriV5) return irodoriV5Payload(text, v, p, { model });
  if (p.type === "speech") {
    const { body, lead } = speechRequest(text, v, deliveryCaptionMode, model);
    return JSON.stringify({ ...body, input: lead + body.input });
  }
  const { input, caption } = direct(text, v, deliveryCaptionMode);
  const irodori = {
    caption,
    seed: "__SEED__",
    num_steps: v.steps,
    max_seconds: 120,
    chunking_enabled: false,
  };
  for (const [k, a] of [
    ["cfgScaleText", "cfg_scale_text"],
    ["cfgScaleCaption", "cfg_scale_caption"],
    ["cfgScaleSpeaker", "cfg_scale_speaker"],
  ])
    if (v[k] !== undefined && v[k] !== null) irodori[a] = v[k];
  return JSON.stringify({
    model: p.model,
    input,
    voice: v.voiceId,
    response_format: "wav",
    speed: v.speed,
    irodori,
  }).replace('"seed":"__SEED__"', `"seed":${BigInt(v.seed)}`);
}
export function mockWav(seconds = 0.12) {
  const count = Math.round(24000 * seconds),
    b = Buffer.alloc(44 + count * 2);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24);
  b.writeUInt32LE(48000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(count * 2, 40);
  for (let n = 0; n < count; n++)
    b.writeInt16LE(
      Math.round(
        Math.sin((n / 24000) * 440 * Math.PI * 2) *
          1500 *
          Math.min(1, n / 120, (count - n) / 120),
      ),
      44 + n * 2,
    );
  return b;
}
export async function synthesize(
  text,
  voice,
  provider,
  {
    fetchImpl = fetch,
    timeoutMs = 120000,
    signal,
    deliveryCaptionMode = "append",
    model,
    referencePath,
    fixedSeed,
    referenceTranscript,
    assistFetch = fetch,
  } = {},
) {
  if (provider.type === "mock") return mockWav();
  signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(signal ? [signal] : []),
  ]);
  if (provider.type === "speech" && provider.irodoriV5 && referencePath) {
    // A candidate has no saved voice ID until the user accepts it. It is
    // given the words it says, as it will be when it is registered, for a
    // line read with it to sound as it will in the game.
    const wav = await readFile(referencePath);
    const id =
      "trial-" +
      createHash("sha256")
        .update(wav)
        .update(`\0${referenceTranscript ?? ""}`)
        .digest("hex")
        .slice(0, 24);
    model ??= await speechModel(provider, fetchImpl, signal);
    if (!model.speech.voices.some((entry) => entry.name === id))
      await uploadVoice(
        provider,
        id,
        wav,
        fetchImpl,
        signal,
        referenceTranscript,
      );
    voice = { ...voice, voiceId: id };
  }
  // A v5 request to speech.cpp carries only the options its model lists.
  if (provider.type === "speech" && provider.irodoriV5)
    model ??= await speechModel(provider, fetchImpl, signal);
  if (provider.type === "speech" && !provider.irodoriV5) {
    model ??= await speechModel(provider, fetchImpl, signal);
    return synthesizeSpeech(text, voice, provider, {
      fetchImpl,
      signal,
      deliveryCaptionMode,
      model,
    });
  }
  let assisted;
  if (provider.irodoriV5 && provider.assistLlm?.endpoint) {
    // A post with nothing to read fails here, before asking the LLM.
    irodoriV5Delivery(text);
    // The LLM is a separate server: never the bundled speech.cpp's fetch.
    assisted =
      (await assistV5Input(text, provider.assistLlm, {
        fetchImpl: assistFetch,
        signal,
      })) ?? undefined;
  }
  const response = await fetchImpl(`${provider.baseUrl}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: provider.irodoriV5
      ? irodoriV5Payload(text, voice, provider, {
          referencePath,
          fixedSeed,
          assisted,
          model,
        })
      : payload(text, voice, provider, deliveryCaptionMode),
    signal: AbortSignal.any([
      AbortSignal.timeout(timeoutMs),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!response.ok) {
    let detail;
    try {
      detail = JSON.parse((await readLimited(response, 8192)).toString("utf8"));
    } catch {
      // An HTML proxy error or an oversized body must not hide the HTTP status.
    } finally {
      await response.body?.cancel().catch(() => {});
    }
    const problem = detail?.error;
    if (
      response.status === 400 &&
      problem?.param === "voice" &&
      ["unsupported_value", "voice_not_found"].includes(problem.code) &&
      typeof problem.message === "string" &&
      /no voice named|voice.*not found|unknown voice/i.test(problem.message)
    )
      throw new Error(
        `TTS HTTP 400: 参照音声「${voice.voiceId}」が現在のTTSサーバーに登録されていません。音声フォルダの指定と登録済み音声を確認してください`,
      );
    const message =
      typeof problem?.message === "string"
        ? problem.message.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300)
        : "";
    throw new Error(
      `TTS HTTP ${response.status}${message ? `: ${message}` : ""}`,
    );
  }
  return readLimited(response, AUDIO_LIMIT);
}

// Native speech.cpp streams mono s16le. Bound the stream before constructing
// the WAV; cancellation also stops work on the server when 120 seconds is met.
async function synthesizeSpeech(text, voice, provider, options) {
  const { fetchImpl, signal, deliveryCaptionMode, model } = options;
  const { body: base, lead } = speechRequest(
    text,
    voice,
    deliveryCaptionMode,
    model,
  );
  let rate,
    bytes = 0,
    attempts = 0;
  const chunks = [];
  const generate = async (input) => {
    signal.throwIfAborted();
    check(++attempts <= 64, "長文の分割上限です。文章を短くしてください", 502);
    const response = await fetchImpl(`${provider.baseUrl}/v1/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...base, input: lead + input }),
      signal,
    });
    if (!response.ok) {
      let problem;
      try {
        problem = JSON.parse(
          (await readLimited(response, 8192)).toString("utf8"),
        ).error;
      } catch {
        /* Keep the HTTP status if a proxy did not return JSON. */
      } finally {
        await response.body?.cancel().catch(() => {});
      }
      if (
        response.status === 400 &&
        problem?.param === "input" &&
        problem?.code === "unsupported_value"
      ) {
        const points = [...input];
        check(
          points.length > 1,
          "入力が長すぎます。文章を短くしてください",
          502,
        );
        const middle = Math.floor(points.length / 2);
        await generate(points.slice(0, middle).join(""));
        if (bytes < rate * 2 * 120)
          await generate(points.slice(middle).join(""));
        return;
      }
      if (
        problem?.param === "instructions" &&
        /tokens long|at most/.test(problem.message ?? "")
      )
        throw Error(
          "声の説明・演技指示がモデルの上限を超えています。captionや発言内の演技指示を短くしてください",
        );
      const message =
        typeof problem?.message === "string"
          ? problem.message.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300)
          : "";
      throw Error(
        `TTS HTTP ${response.status}${message ? `: ${message}` : ""}`,
      );
    }
    const sampleRate = Number(response.headers.get("X-Sample-Rate"));
    const reader = response.body?.getReader();
    try {
      check(
        Number.isInteger(sampleRate) &&
          sampleRate >= 8000 &&
          sampleRate <= 96000 &&
          (!rate || sampleRate === rate),
        "TTSのサンプルレートが不正です",
        502,
      );
      rate = sampleRate;
      check(reader, "TTSの音声が空です", 502);
      const limit = Math.min(rate * 2 * 120, AUDIO_LIMIT - 44);
      let received = 0;
      while (bytes < limit) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        const chunk = Buffer.from(value.subarray(0, limit - bytes));
        chunks.push(chunk);
        bytes += chunk.length;
      }
      check(
        bytes === limit || (received > 0 && received % 2 === 0),
        "TTSのPCM音声が不正です",
        502,
      );
    } catch (error) {
      // A mid-stream failure may be a long clause, a network interruption or
      // a stopped server. Never publish the partial PCM or guess the cause.
      signal.throwIfAborted();
      if (error.status) throw error;
      throw new Error(
        "TTSからの音声受信が途中で中断されました。文章を短くするか、TTSの状態と接続を確認して再試行してください",
        { cause: error },
      );
    } finally {
      await reader?.cancel().catch(() => {});
    }
  };
  await generate(base.input);
  const wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  Buffer.concat(chunks, bytes).copy(wav, 44);
  inspectWav(wav);
  return wav;
}
