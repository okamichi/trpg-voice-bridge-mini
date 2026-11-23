import { inspectWav, readLimited } from "../provider.mjs";

// The base64 WAV of a 15-second stereo clip is about 3.5MB; this leaves room.
const RESPONSE_LIMIT = 48 * 1024 * 1024;
const IN_PROGRESS = new Set([
  "queued",
  "generating",
  "encoding",
  "decoding",
  "finalizing",
]);

const fail = (message, status) =>
  Object.assign(new Error(message), status ? { status } : {});

// The address given at launch: http(s), no credentials, query or fragment.
export function sfxBaseUrl(value) {
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    return null;
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  return url.href.replace(/\/+$/, "");
}

// SfxProvider for sa3-server (sa3.cpp), started separately by the user.
//   POST /generate -> { success, session_id, seed }
//   GET  /poll_status/<id>?consume=1 -> { status, progress, audio_data, error }
// consume=1 removes a job only once it has completed, so every poll uses it.
export class Sa3SfxProvider {
  constructor({
    baseUrl,
    fetchImpl = fetch,
    pollMs = 150,
    keepModels = true,
    sleep = (ms, signal) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(signal.reason);
          },
          { once: true },
        );
      }),
  }) {
    Object.assign(this, { baseUrl, fetchImpl, pollMs, keepModels, sleep });
  }
  async json(path, init = {}) {
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    } catch (error) {
      if (init.signal?.aborted) throw init.signal.reason;
      throw fail("効果音サーバーに接続できません", 503);
    }
    let body;
    try {
      body = JSON.parse(
        (await readLimited(response, RESPONSE_LIMIT)).toString(),
      );
    } catch (error) {
      if (init.signal?.aborted) throw init.signal.reason;
      throw fail("効果音サーバーの応答が不正です", 502);
    }
    return { response, body };
  }
  async health(signal = AbortSignal.timeout(5000)) {
    try {
      const { response, body } = await this.json("/health", { signal });
      return {
        available: response.ok && body?.status === "ok",
        loaded: body?.loaded === true,
        loading: body?.loading === true,
        model: typeof body?.model === "string" ? body.model : "",
        encoding: typeof body?.encoding === "string" ? body.encoding : "",
        error: typeof body?.error === "string" ? body.error : null,
      };
    } catch {
      return { available: false, loaded: false };
    }
  }
  // Initializes the pipeline; not a guarantee that every weight stays resident.
  async load(signal = AbortSignal.timeout(180000)) {
    const { response, body } = await this.json("/load", {
      method: "POST",
      signal,
    });
    if (!response.ok || body?.success !== true)
      throw fail(
        `効果音モデルを読み込めませんでした${typeof body?.error === "string" ? `：${body.error}` : ""}`,
        502,
      );
    return { loadSeconds: Number(body.load_seconds) || 0 };
  }
  async unload(signal = AbortSignal.timeout(30000)) {
    const { response, body } = await this.json("/unload", {
      method: "POST",
      signal,
    });
    if (!response.ok || body?.success !== true)
      throw fail("効果音モデルを解放できませんでした", response.status);
  }
  async generate({ prompt, durationSeconds, steps = 8, seed }, signal) {
    const { response, body } = await this.json("/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt,
        duration: durationSeconds,
        steps,
        seed: Number.isInteger(seed) ? seed : -1,
        keep_models: this.keepModels,
      }),
      signal,
    });
    if (response.status === 409)
      throw fail("効果音サーバーが別の処理中です。少し待ってください", 409);
    if (
      !response.ok ||
      body?.success !== true ||
      typeof body.session_id !== "string" ||
      !body.session_id
    )
      throw fail(
        `効果音の生成を始められませんでした${typeof body?.error === "string" ? `：${body.error.slice(0, 200)}` : ""}`,
        502,
      );
    const poll = `/poll_status/${encodeURIComponent(body.session_id)}?consume=1`;
    for (;;) {
      signal?.throwIfAborted();
      const { response: r, body: status } = await this.json(poll, { signal });
      if (r.status === 404)
        throw fail("効果音サーバーが生成結果を失いました", 502);
      if (status?.status === "completed") {
        if (typeof status.audio_data !== "string" || !status.audio_data)
          throw fail("効果音サーバーが音声を返しませんでした", 502);
        const wav = Buffer.from(status.audio_data, "base64");
        const info = inspectWav(wav);
        return {
          wav,
          seed: Number.isInteger(status.meta?.seed)
            ? status.meta.seed
            : body.seed,
          durationSeconds: info.durationMs / 1000,
        };
      }
      if (status?.status === "failed" || !r.ok)
        throw fail(
          `効果音を生成できませんでした${typeof status?.error === "string" && status.error ? `：${status.error.slice(0, 200)}` : ""}`,
          502,
        );
      if (!IN_PROGRESS.has(status?.status))
        throw fail("効果音サーバーの応答が不正です", 502);
      await this.sleep(this.pollMs, signal);
    }
  }
  async close() {}
}
