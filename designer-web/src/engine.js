// The speech engine: irodori-wasm's worker (vendor/irodori-wasm), started
// as irodori-wasm's own page starts it, with one request at a time. Stopping
// ends the worker, and the model with it; the next request opens it again.
// Opening a model starts a new worker, so that one model at a time takes the
// worker's memory.
import { PRECISION, decoderFor } from "./model.js";

const VENDOR = new URL("../vendor/irodori-wasm/", import.meta.url).href;

// The smallest WebAssembly modules that use SIMD128 and Relaxed SIMD: the
// runtime needs both, and older browsers may lack Relaxed SIMD.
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

// Why the page is not cross-origin isolated, by what coi.js says.
const ISOLATION = {
  pending: "準備しています…（ページを自動で 1 回再読み込みします）",
  insecure: "このページは HTTPS で開いてください。HTTP では音声を作れません",
  failed:
    "音声を作る準備ができませんでした。ページを再読み込みしてください。直らないときは、ブラウザの設定で、このサイトの Cookie とサイトデータを許可してください",
};

// What keeps this browser from running the engine, in words for the page;
// an empty list when nothing does.
export function engineBlockers() {
  const out = [];
  if (!WebAssembly?.validate?.(SIMD) || !WebAssembly.validate(RELAXED))
    out.push(
      "このブラウザは WebAssembly の Relaxed SIMD に対応していません。Chrome・Edge・Firefox・Safari の最新版を使ってください（スマートフォンでは、機種によって動かないことがあります）",
    );
  if (
    !globalThis.crossOriginIsolated ||
    typeof SharedArrayBuffer !== "function"
  )
    out.push(ISOLATION[globalThis.coi] ?? ISOLATION.failed);
  return out;
}

export const defaultThreads = () =>
  Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 1));

export class Engine {
  #worker = null;
  #waiters = [];
  #queue = Promise.resolve();
  #reference = null; // the key of the reference the engine holds
  #opened = null; // { file, model, threads } of the open model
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

  // model: the entry of src/model.js the file was checked against.
  load(file, model, threads) {
    return this.#run(async () => {
      if (this.#worker) this.#lose(new Error("別のモデルを読み込みます"));
      this.#opened = null;
      await this.#start();
      const r = await this.#send(
        {
          type: "init",
          sourceMode: "local",
          localModelFile: file,
          precision: PRECISION,
          threads,
          useWebGpu: false,
          codecDecoder: "original",
        },
        ["ready"],
      );
      if (
        !r.hasCaption ||
        r.isMeanflow ||
        r.isPdd !== model.pdd ||
        r.defaultSteps !== model.steps
      ) {
        this.#lose(new Error("wrong model"));
        throw new Error(`このファイルは ${model.label} ではありません`);
      }
      this.#opened = { file, model, threads };
      this.#reference = null;
      this.info = r;
      return r;
    });
  }

  // Opens the model again after stop(), with what it was opened with.
  async ensureLoaded() {
    if (this.loaded) return this.info;
    if (!this.#opened) throw new Error("モデルが読み込まれていません");
    const { file, model, threads } = this.#opened;
    return this.load(file, model, threads);
  }

  get threads() {
    return this.#opened?.threads ?? 0;
  }

  // The model that is open, or that 止める closed and the next request opens.
  get model() {
    return this.#opened?.model ?? null;
  }

  // reference: { key, wav } to speak in a reference's voice, or null to make
  // the voice from the caption. decoder: the codec decoder asked for; a model
  // that does not offer it speaks with its own.
  synthesize({
    text,
    caption = "",
    style = "",
    seed,
    reference = null,
    decoder = "original",
  }) {
    return this.#run(async () => {
      if (!this.loaded) throw new Error("モデルが読み込まれていません");
      const model = this.#opened.model;
      const codecDecoder = decoderFor(model, decoder);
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
          codecDecoder,
        },
        ["result"],
      );
      return {
        pcm: r.pcm,
        sampleRate: r.sampleRate,
        took: (performance.now() - started) / 1000,
        stats: r.stats,
        model,
        decoder: r.stats?.codec_decoder ?? codecDecoder,
      };
    });
  }

  // Ends what the engine is doing at once; the model must be opened again.
  stop() {
    this.#lose(Object.assign(new Error("止めました"), { stopped: true }));
    this.#queue = Promise.resolve();
  }
}
