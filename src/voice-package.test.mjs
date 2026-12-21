import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mockWav } from "./provider.mjs";
import { parseVoicePackage, unpack } from "./voice-package.mjs";
import { receive, receiveFiles } from "../mini/voice-import.mjs";
import { buildTvoice } from "../designer-web/src/tvoice.js";
import { pcmToWav } from "../designer-web/src/wav.js";
import { storeZip } from "../designer-web/src/zip.js";

const sha = (b) => createHash("sha256").update(b).digest("hex");

test("package validation rejects foreign IDs, malformed WAV and mismatched bytes", () => {
  const wav = mockWav();
  const data = {
    format: "trpg-voice-bridge-voice",
    version: 1,
    modelFamily: "irodori-v5",
    packageId: randomUUID(),
    characterName: "メリッサ",
    voice: { name: "テスト" },
    reference: {
      file: "reference.wav",
      transcript: "こんにちは",
      sha256: sha(wav),
    },
  };
  const parse = (changes = {}) =>
    parseVoicePackage(
      Buffer.from(JSON.stringify({ ...data, ...changes })),
      wav,
    );
  assert.equal(parse().base.voiceId, "none");
  for (const changes of [
    { version: 2 },
    { modelFamily: "drama3" },
    { packageId: "x" },
    { voice: { name: "X", voiceId: "local" } },
    { voice: { name: "X", speed: 2 } },
    { reference: { ...data.reference, transcript: "<tag>" } },
  ])
    assert.throws(() => parse(changes));
  wav[0] = 0;
  assert.throws(() => parse(), /一致/);
  data.reference.sha256 = sha(wav);
  assert.throws(() => parse(), /WAV/);
});

test("attachments use Discord CDN only and never follow redirects", async () => {
  let url = "https://other.invalid/attachments/1/2/file",
    calls = 0;
  const options = {
    getAttachment: (key) =>
      key === "file" ? { size: 50, url, name: "voice.tvoice" } : null,
  };
  const fetchImpl = async (_, opts) => {
    calls++;
    assert.equal(opts.redirect, "error");
    return new Response(null, { status: 302 });
  };
  await assert.rejects(receive(options, fetchImpl), /Discord/);
  assert.equal(calls, 0);
  url = "https://cdn.discordapp.com/attachments/1/2/file";
  await assert.rejects(receive(options, fetchImpl), /取得/);
  assert.equal(calls, 1);
  // A file that is not a .tvoice is not fetched at all.
  await assert.rejects(
    receiveFiles({ size: 50, url, name: "voice.zip" }, null, fetchImpl),
    /\.tvoice/,
  );
  assert.equal(calls, 1);
});

test("only the two expected ZIP members pass, with CRC checked", async () => {
  // Python zipfile, DEFLATE, empty JSON and a five-byte test payload.
  const bytes = Buffer.from(
    "UEsDBBQAAAAIAGdtjl1Dv6ajBAAAAAIAAAAKAAAAdm9pY2UuanNvbquuBQBQSwMEFAAAAAgAZ22OXZU2fRgHAAAABQAAAA0AAAByZWZlcmVuY2Uud2F2SyxNycwHAFBLAQIUAxQAAAAIAGdtjl1Dv6ajBAAAAAIAAAAKAAAAAAAAAAAAAACAAQAAAAB2b2ljZS5qc29uUEsBAhQDFAAAAAgAZ22OXZU2fRgHAAAABQAAAA0AAAAAAAAAAAAAAIABLAAAAHJlZmVyZW5jZS53YXZQSwUGAAAAAAIAAgBzAAAAXgAAAAAA",
    "base64",
  );
  assert.deepEqual(await unpack(bytes), [
    Buffer.from("{}"),
    Buffer.from("audio"),
  ]);
  const changed = Buffer.from(bytes);
  changed.write("../bad.txt", changed.lastIndexOf("voice.json"));
  await assert.rejects(unpack(changed));
  bytes[bytes.indexOf(Buffer.from([80, 75, 1, 2])) + 16] ^= 1;
  await assert.rejects(unpack(bytes));
});

// The browser designer's own code makes the file, as the page saves it.
function browserTvoice(over = {}) {
  const pcm = new Float32Array(48000);
  for (let n = 0; n < pcm.length; n++)
    pcm[n] = 0.2 * Math.sin((n / 48000) * 220 * Math.PI * 2);
  return buildTvoice({
    characterName: "宿屋の主人",
    voiceName: "主人の声",
    style: "ぶっきらぼうに、短く",
    candidate: {
      seed: 1222082386,
      caption: "落ち着いた低い声の年配の男性。",
      line: "よく来たな。まずは座ってくれ。",
      sampleStyle: "小声で",
      wav: pcmToWav(pcm, 48000),
    },
    generator: { app: "test" },
    ...over,
  });
}

test("a .tvoice the browser designer saves is the package Mini reads", async () => {
  const { bytes, json } = browserTvoice();
  const [voiceJson, wav] = await unpack(Buffer.from(bytes));
  const pkg = parseVoicePackage(voiceJson, wav);
  assert.equal(pkg.name, "宿屋の主人");
  assert.equal(pkg.packageId, json.packageId);
  assert.equal(pkg.transcript, "よく来たな。まずは座ってくれ。");
  assert.equal(pkg.sha256, sha(wav));
  assert.deepEqual(
    {
      name: pkg.base.name,
      caption: pkg.base.caption,
      seed: pkg.base.seed,
      sample: pkg.base.sample,
      sampleStyle: pkg.base.sampleStyle,
      style: pkg.base.style,
      speed: pkg.base.speed,
      voiceId: pkg.base.voiceId,
    },
    {
      name: "主人の声",
      caption: "落ち着いた低い声の年配の男性。",
      seed: "1222082386",
      sample: "よく来たな。まずは座ってくれ。",
      sampleStyle: "小声で",
      style: "ぶっきらぼうに、短く",
      speed: 1,
      voiceId: "none",
    },
  );
});

test("a .tvoice changed after it was saved is refused", async () => {
  const { bytes } = browserTvoice();
  const files = await unpack(Buffer.from(bytes));
  // The WAV no longer matches the SHA-256 voice.json holds.
  const wav = Buffer.from(files[1]);
  wav[wav.length - 1] ^= 1;
  assert.throws(() => parseVoicePackage(files[0], wav), /一致/);
  // A third member, or a broken ZIP.
  await assert.rejects(
    unpack(
      Buffer.from(
        storeZip([
          { name: "voice.json", data: files[0] },
          { name: "reference.wav", data: files[1] },
          { name: "extra.txt", data: Buffer.from("x") },
        ]),
      ),
    ),
    /\.tvoice/,
  );
  await assert.rejects(unpack(Buffer.from(bytes).subarray(0, 100)));
  // Too large to be one.
  await assert.rejects(unpack(Buffer.alloc(10 * 1024 * 1024 + 1)), /10 MiB/);
  // A package for another model.
  const json = JSON.parse(files[0]);
  json.modelFamily = "irodori-v4";
  assert.throws(
    () => parseVoicePackage(Buffer.from(JSON.stringify(json)), files[1]),
    /v5/,
  );
});
