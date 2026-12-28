import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { crc32 as zlibCrc32, inflateRawSync } from "node:zlib";
import { Sha256, sha256Hex } from "./src/sha256.js";
import { crc32, storeZip } from "./src/zip.js";
import { pcmToWav, wavSeconds } from "./src/wav.js";
import { buildTvoice, checkVoiceInput, tvoiceFileName } from "./src/tvoice.js";
import { parseSeed, planNext } from "./src/candidates.js";
import { SAMPLES, hasOwnInput, sampleFields } from "./src/samples.js";
import {
  DEFAULT_MODEL,
  MODELS,
  decoderFor,
  modelById,
  modelForSize,
} from "./src/model.js";
import { LoadRecord } from "./src/load-record.js";
import { MINI_MODEL } from "../mini/model.mjs";

const nodeSha = (b) => createHash("sha256").update(b).digest("hex");

test("SHA-256 matches node:crypto for every padding length and in pieces", () => {
  for (let n = 0; n < 200; n++) {
    const b = randomBytes(n);
    assert.equal(sha256Hex(b), nodeSha(b), `length ${n}`);
  }
  const big = randomBytes(1 << 20);
  const h = new Sha256();
  for (let o = 0; o < big.length;) {
    const step = 1 + Math.floor(Math.random() * 70000);
    h.update(big.subarray(o, o + step));
    o += step;
  }
  assert.equal(h.hex(), nodeSha(big));
});

test("CRC-32 matches zlib", () => {
  for (const n of [0, 1, 7, 1000, 65537]) {
    const b = randomBytes(n);
    assert.equal(crc32(b), zlibCrc32(b));
  }
});

// Reads a stored ZIP back by its central directory, as a ZIP reader does.
function readZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  const count = v.getUint16(end + 10, true);
  let o = v.getUint32(end + 16, true);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(v.getUint32(o, true), 0x02014b50);
    const method = v.getUint16(o + 10, true),
      crc = v.getUint32(o + 16, true),
      size = v.getUint32(o + 20, true),
      nameLen = v.getUint16(o + 28, true),
      local = v.getUint32(o + 42, true);
    const name = Buffer.from(
      bytes.subarray(o + 46, o + 46 + nameLen),
    ).toString();
    const start = local + 30 + v.getUint16(local + 26, true);
    let data = Buffer.from(bytes.subarray(start, start + size));
    if (method === 8) data = inflateRawSync(data);
    assert.equal(zlibCrc32(data), crc);
    files.set(name, data);
    o += 46 + nameLen;
  }
  return files;
}

test("storeZip writes entries a reader finds with their CRC", () => {
  const a = randomBytes(1234),
    b = Buffer.from('{"x":1}');
  const files = readZip(
    storeZip([
      { name: "voice.json", data: b },
      { name: "reference.wav", data: a },
    ]),
  );
  assert.deepEqual([...files.keys()], ["voice.json", "reference.wav"]);
  assert.deepEqual(files.get("reference.wav"), a);
});

test("pcmToWav writes mono 16-bit PCM with a 44-byte header", () => {
  const pcm = new Float32Array([0, 0.5, -0.5, 1, -1, 2]);
  const wav = Buffer.from(pcmToWav(pcm, 48000));
  assert.equal(wav.length, 44 + 12);
  assert.equal(wav.toString("latin1", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(4) + 8, wav.length);
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 48000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((i) => wav.readInt16LE(44 + i * 2)),
    [0, 16384, -16383, 32767, -32767, 32767],
  );
  assert.equal(wavSeconds(pcmToWav(new Float32Array(96000), 48000)), 2);
});

const candidate = (over = {}) => ({
  seed: 123456789,
  caption: "落ち着いた低い声の年配の男性。",
  line: "よく来たな。まずは座ってくれ。",
  style: "",
  wav: pcmToWav(new Float32Array(48000).fill(0.1), 48000),
  ...over,
});

test("buildTvoice packs voice.json and the candidate's WAV", () => {
  const c = candidate({ style: "小声で" });
  const { bytes, json, fileName } = buildTvoice({
    characterName: " 宿屋の主人 ",
    voiceName: "主人の声",
    candidate: c,
    generator: { app: "test" },
  });
  assert.equal(fileName, "宿屋の主人.tvoice");
  const files = readZip(bytes);
  assert.deepEqual([...files.keys()], ["voice.json", "reference.wav"]);
  assert.deepEqual(files.get("reference.wav"), Buffer.from(c.wav));
  const read = JSON.parse(files.get("voice.json"));
  assert.deepEqual(read, json);
  assert.equal(read.format, "trpg-voice-bridge-voice");
  assert.equal(read.version, 1);
  assert.equal(read.modelFamily, "irodori-v5");
  assert.match(read.packageId, /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/);
  assert.equal(read.characterName, "宿屋の主人");
  assert.deepEqual(read.voice, {
    name: "主人の声",
    caption: c.caption,
    seed: "123456789",
    sample: c.line,
    style: "小声で",
  });
  assert.deepEqual(read.reference, {
    file: "reference.wav",
    sha256: nodeSha(c.wav),
    transcript: c.line,
  });
});

test("buildTvoice leaves out a way of speaking that was not given", () => {
  const { json } = buildTvoice({
    characterName: "A",
    voiceName: "A",
    candidate: candidate(),
    generator: {},
  });
  assert.equal("style" in json.voice, false);
  assert.equal("speed" in json.voice, false);
});

test("buildTvoice refuses what Mini would refuse", () => {
  const ok = { characterName: "A", voiceName: "A", generator: {} };
  assert.throws(() =>
    buildTvoice({ ...ok, candidate: candidate({ line: "a<b" }) }),
  );
  assert.throws(() =>
    buildTvoice({ ...ok, candidate: candidate({ line: "一行目\n二行目" }) }),
  );
  assert.throws(() =>
    buildTvoice({ ...ok, characterName: "<script>", candidate: candidate() }),
  );
  assert.throws(() =>
    buildTvoice({
      ...ok,
      candidate: candidate({
        wav: pcmToWav(new Float32Array(48000 * 61), 48000),
      }),
    }),
  );
  assert.deepEqual(
    Object.keys(
      checkVoiceInput({
        characterName: "",
        voiceName: "x".repeat(201),
        caption: "",
        line: "",
        style: "x".repeat(201),
      }),
    ).sort(),
    ["caption", "characterName", "line", "style", "voiceName"],
  );
});

test("tvoiceFileName drops the characters file systems keep", () => {
  assert.equal(tvoiceFileName('a/b:c*?"<>|'), "a_b_c______.tvoice");
  assert.equal(tvoiceFileName("..."), "voice.tvoice");
});

test("planNext starts another candidate only while the time allows", () => {
  const budget = 60;
  // the first is always made
  assert.equal(planNext({ made: [], wanted: 2, elapsed: 0, budget }), true);
  // 20 s spent, the last took 20: 40 more fits in 60
  assert.equal(planNext({ made: [20], wanted: 3, elapsed: 20, budget }), true);
  // 45 s spent, the last took 25: 70 would pass 60
  assert.equal(
    planNext({ made: [20, 25], wanted: 3, elapsed: 45, budget }),
    false,
  );
  // all wanted are made
  assert.equal(
    planNext({ made: [5, 5], wanted: 2, elapsed: 10, budget }),
    false,
  );
});

test("the models are listed from the most accurate, told apart by their size", () => {
  assert.deepEqual(
    MODELS.map((m) => m.id),
    ["v5-small", "v5-small-pdd4", "v5-small-pdd2"],
  );
  assert.equal(DEFAULT_MODEL.id, "v5-small");
  assert.equal(new Set(MODELS.map((m) => m.bytes)).size, MODELS.length);
  for (const m of MODELS) {
    assert.equal(modelForSize(m.bytes), m);
    assert.equal(modelById(m.id), m);
    assert.match(m.sha256, /^[0-9a-f]{64}$/);
    assert.match(m.revision, /^[0-9a-f]{40}$/);
    assert.equal(m.decoders[0], "original");
    assert.ok(!m.decoders.includes("w384-48k"));
    assert.equal(m.pdd, m.steps < 40);
  }
  assert.equal(modelForSize(1), null);
  assert.equal(modelById("v5-small-mf"), null);
  // v5-Small comes from the repository and revision Mini takes its own from.
  assert.equal(DEFAULT_MODEL.repository, MINI_MODEL.repository);
  assert.equal(DEFAULT_MODEL.revision, MINI_MODEL.revision);
});

test("decoderFor keeps to the decoders the model offers", () => {
  const [small, pdd4, pdd2] = MODELS;
  assert.equal(decoderFor(small, "w768-48k"), "original");
  assert.equal(decoderFor(pdd4, "w768-48k"), "w768-48k");
  assert.equal(decoderFor(pdd2, "w768-48k"), "w768-48k");
  assert.equal(decoderFor(pdd4, "w384-48k"), "original");
  assert.equal(decoderFor(pdd2, "original"), "original");
});

test("every sample fills the form with what Mini takes", () => {
  for (const s of SAMPLES) {
    const { seed, ...input } = sampleFields(s);
    assert.deepEqual(checkVoiceInput(input), {}, s.characterName);
    assert.equal(parseSeed(seed), s.seed ?? null);
  }
});

test("a sample asks before it replaces what the user wrote", () => {
  const line = "はじめまして。";
  const first = sampleFields({ characterName: "", caption: "", line });
  assert.equal(hasOwnInput(first, line), false);
  for (const s of SAMPLES)
    assert.equal(hasOwnInput(sampleFields(s), line), false);
  for (const k of Object.keys(first))
    assert.equal(hasOwnInput({ ...first, [k]: "7" }, line), true, k);
  assert.equal(
    hasOwnInput({ ...sampleFields(SAMPLES[0]), caption: "別の声" }, line),
    true,
  );
});

// Loads coi.js as a page would, in a tab whose sessionStorage is `tab`; `after`
// is how many ms after now the load begins.
async function loadCoi(
  tab,
  { register = async () => {}, after = 0, ...page } = {},
) {
  let reloads = 0;
  const self = {
    crossOriginIsolated: false,
    isSecureContext: true,
    dispatchEvent() {},
    ...page,
  };
  runInNewContext(readFileSync(new URL("./coi.js", import.meta.url), "utf8"), {
    self,
    Event,
    URL,
    performance: { timeOrigin: Date.now() + after },
    setTimeout: () => 0,
    clearTimeout() {},
    document: { baseURI: "https://example.com/x/" },
    location: { reload: () => reloads++ },
    navigator: { serviceWorker: { register, ready: Promise.resolve() } },
    sessionStorage: {
      getItem: (k) => tab.get(k) ?? null,
      setItem: (k, v) => tab.set(k, v),
      removeItem: (k) => tab.delete(k),
    },
  });
  await new Promise(setImmediate);
  return { state: self.coi, reloads };
}

test("coi.js reloads once for each load by the user, and never in a loop", async () => {
  const tab = new Map();
  assert.deepEqual(await loadCoi(tab), { state: "pending", reloads: 1 });
  const left = new Map(tab);
  // the reload did not help: it stops there, and the next load tries again
  assert.deepEqual(await loadCoi(tab), { state: "failed", reloads: 0 });
  assert.deepEqual(await loadCoi(tab), { state: "pending", reloads: 1 });
  assert.deepEqual(await loadCoi(tab, { crossOriginIsolated: true }), {
    state: "isolated",
    reloads: 0,
  });
  assert.equal(tab.size, 0);
  // a mark that came back later does not keep the page from reloading
  assert.deepEqual(await loadCoi(left, { after: 5000 }), {
    state: "pending",
    reloads: 1,
  });
});

test("coi.js does not reload where the service worker cannot help", async () => {
  const register = async () => {
    throw new Error("blocked");
  };
  assert.deepEqual(await loadCoi(new Map(), { register }), {
    state: "failed",
    reloads: 0,
  });
  assert.deepEqual(await loadCoi(new Map(), { isSecureContext: false }), {
    state: "insecure",
    reloads: 0,
  });
});

test("a model is known to open only after the page outlived it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const kept = new Map();
  const storage = () => ({
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
  });
  // A new record is what the page finds when it is opened again.
  const seen = (id) => new LoadRecord(storage).state(id);
  const page = new LoadRecord(storage);
  assert.equal(seen("a"), null);

  page.begin("a");
  assert.equal(seen("a"), "trying"); // ended while loading
  page.done("a");
  t.mock.timers.tick(9000);
  assert.equal(seen("a"), "trying"); // ended right after
  t.mock.timers.tick(1000);
  assert.equal(seen("a"), "ok");

  page.begin("a"); // speaking
  page.settle(); // leaving meanwhile proves nothing
  assert.equal(seen("a"), "trying");
  page.done("a");
  page.begin("a"); // again, before the wait was over
  t.mock.timers.tick(20000);
  assert.equal(seen("a"), "trying");
  page.done("a");
  page.settle(); // leaving after it is done
  assert.equal(seen("a"), "ok");

  page.begin("b");
  page.forget("b");
  assert.equal(seen("b"), null);
  assert.equal(seen("a"), "ok");
});

test("a load record that cannot be read or kept never says ok", () => {
  const denied = new LoadRecord(() => {
    throw new Error("denied");
  });
  denied.begin("a");
  denied.done("a");
  denied.settle();
  assert.equal(denied.state("a"), null);
  for (const bad of ["{", "null", "3", '{"a":1}'])
    assert.equal(
      new LoadRecord(() => ({ getItem: () => bad })).state("a"),
      null,
    );
});
