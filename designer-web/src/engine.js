// The speech engine: irodori-wasm's worker (vendor/irodori-wasm), started
// as irodori-wasm's own page starts it, with one request at a time. Stopping
// ends the worker, and the model with it; the next request opens it again.
import { MODEL } from "./model.js";

const VENDOR = new URL("../vendor/irodori-wasm/", import.meta.url).href;

// The smallest WebAssembly modules that use SIMD128 and Relaxed SIMD: the
// runtime needs both, and Safari has no Relaxed SIMD.
const wasm = (body) =>
  new Uint8Array([
    0,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    1,
    5,
    1,
    0x60,
    0,
    1,
    0x7b,
    3,
    2,
    1,
    0,
    0x0a,
    body.length + 2,
    1,
    body.length,
    ...body,
  ]);
const V128_ZERO = [0xfd, 0x0c, ...new Array(16).fill(0)];
const SIMD = wasm([0, ...V128_ZERO, 0x0b]);
const RELAXED = wasm([0, ...V128_ZERO, 0xfd, 0x81, 0x02, 0x0b]);

// What keeps this browser from running the engine, in words for the page;
// an empty list when nothing does.
export function engineBlockers() {
  const out = [];
  if (!WebAssembly?.validate?.(SIMD) || !WebAssembly.validate(RELAXED))
    out.push(
      "このブラウザは WebAssembly の Relaxed SIMD に対応していません。PC の Chrome・Edge・Firefox の最新版を使ってください（Safari とスマートフォンは対象外です）",
    );
  if (
    !globalThis.crossOriginIsolated ||
    typeof SharedArrayBuffer !== "function"
  )
    out.push(
      "このページはクロスオリジン分離（COOP/COEP）されていないため、マルチスレッドで動けません。ページを再読み込みしても直らないときは、COOP/COEP を付けて配信してください",
    );
  return out;
}

export const defaultThreads = () =>
  Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 1));

export class Engine {
  #worker = null;
  #waiters = [];
  #queue = Promise.resolve();
  #reference = null; // the key of the reference the engine holds
  #opened = null; // { file, threads } of the open model
  info = null;
  logs = [];
  onProgress = null;

  get loaded() {
    return this.info !== null;
  }

  async #start() {
    const [runtime, worker] = await Promise.all(
      ["wasm/irodori_web.js", "worker.js"].map(async (f) => {
        const res = await fetch(VENDOR + f);
        if (!res.ok)
          throw new Error(`${f} を読み込めませんでした（${res.status}）`);
        return res.text();
      }),
    );
    const code = `const BASE_URL = ${JSON.stringify(VENDOR)};\n${runtime}\n;\n${worker}`;
    const url = URL.createObjectURL(
      new Blob([code], { type: "text/javascript" }),
    );
    this.#worker = new Worker(url, { name: "irodori-tts" });
    this.#worker.onmessage = ({ data }) => this.#receive(data);
    this.#worker.onerror = (e) => {
      e.preventDefault();
      this.#lose(
        new Error(`音声合成が止まりました（${e.message || "不明なエラー"}）`),
      );
    };
  }

  #receive(m) {
    if (m.type === "log") {
      this.logs.push(m.message);
      if (this.logs.length > 200) this.logs.shift();
      return;
    }
    if (m.type === "progress") return this.onProgress?.(m);
    const i = this.#waiters.findIndex((w) => w.types.includes(m.type));
    if (i < 0) return;
    const [w] = this.#waiters.splice(i, 1);
    if (m.type === "error") w.reject(new Error(m.message));
    else w.resolve(m);
  }

  #send(msg, types, transfer = []) {
    return new Promise((resolve, reject) => {
      this.#waiters.push({ types: [...types, "error"], resolve, reject });
      this.#worker.postMessage(msg, transfer);
    });
  }

  #lose(error) {
    this.#worker?.terminate();
    this.#worker = null;
    this.info = null;
    this.#reference = null;
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const w of waiters) w.reject(error);
  }

  // One request at a time: the worker answers by kind, not by request.
  #run(fn) {
    const job = this.#queue.then(fn);
    this.#queue = job.catch(() => {});
    return job;
  }

  load(file, threads) {
    return this.#run(async () => {
      if (!this.#worker) await this.#start();
      const r = await this.#send(
        {
          type: "init",
          sourceMode: "local",
          localModelFile: file,
          precision: MODEL.precision,
          threads,
          useWebGpu: false,
          codecDecoder: "original",
        },
        ["ready"],
      );
      if (!r.hasCaption || r.isMeanflow || r.isPdd) {
        this.#lose(new Error("wrong model"));
        throw new Error("このモデルは v5-Small（RF）ではありません");
      }
      this.#opened = { file, threads };
      this.#reference = null;
      this.info = r;
      return r;
    });
  }

  // Opens the model again after stop(), with what it was opened with.
  async ensureLoaded() {
    if (this.loaded) return this.info;
    if (!this.#opened) throw new Error("モデルが読み込まれていません");
    return this.load(this.#opened.file, this.#opened.threads);
  }

  get threads() {
    return this.#opened?.threads ?? 0;
  }

  // reference: { key, wav } to speak in a reference's voice, or null to make
  // the voice from the caption.
  synthesize({ text, caption = "", style = "", seed, reference = null }) {
    return this.#run(async () => {
      if (!this.loaded) throw new Error("モデルが読み込まれていません");
      if (reference && this.#reference !== reference.key) {
        const v = await this.#send(
          {
            type: "make_voice",
            wavBytes: reference.wav.slice(),
            fileName: "reference.wav",
            normalizeLufs: true,
          },
          ["voice_created"],
        );
        await this.#send({ type: "load_voice", voiceBytes: v.voiceBytes }, [
          "voice_loaded",
        ]);
        this.#reference = reference.key;
      } else if (!reference && this.#reference !== null) {
        await this.#send({ type: "load_voice", voiceBytes: null }, [
          "voice_loaded",
        ]);
        this.#reference = null;
      }
      const started = performance.now();
      const r = await this.#send(
        {
          type: "synthesize",
          text,
          style,
          voiceCaption: reference ? "" : caption,
          seed,
          steps: 0,
          threads: this.#opened.threads,
        },
        ["result"],
      );
      return {
        pcm: r.pcm,
        sampleRate: r.sampleRate,
        took: (performance.now() - started) / 1000,
        stats: r.stats,
      };
    });
  }

  // Ends what the engine is doing at once; the model must be opened again.
  stop() {
    this.#lose(Object.assign(new Error("止めました"), { stopped: true }));
    this.#queue = Promise.resolve();
  }
}
