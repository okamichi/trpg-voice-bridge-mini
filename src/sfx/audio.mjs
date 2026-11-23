import { inspectWav } from "../provider.mjs";

// sa3-server normalizes each sound close to full scale, which is far louder
// than speech. The sound is scaled by `gain` and written as 16-bit PCM at its
// own rate and channels; the playback paths resample as they already do.
export function scaleWav(wav, gain) {
  const info = inspectWav(wav);
  let fmt;
  const chunks = [];
  for (let offset = 12; offset + 8 <= wav.length;) {
    const tag = wav.toString("ascii", offset, offset + 4),
      n = wav.readUInt32LE(offset + 4),
      start = offset + 8;
    if (tag === "fmt ")
      fmt = {
        format: wav.readUInt16LE(start),
        bits: wav.readUInt16LE(start + 14),
      };
    if (tag === "data") chunks.push(wav.subarray(start, start + n));
    offset = start + n + (n % 2);
  }
  const data = Buffer.concat(chunks),
    width = fmt.bits / 8,
    count = data.length / width,
    out = Buffer.alloc(44 + count * 2);
  for (let i = 0; i < count; i++) {
    const at = i * width;
    const value =
      fmt.format === 3
        ? data.readFloatLE(at)
        : data.readIntLE(at, width) / 2 ** (fmt.bits - 1);
    const scaled = (Number.isFinite(value) ? value : 0) * gain;
    out.writeInt16LE(
      Math.max(-32768, Math.min(32767, Math.round(scaled * 32768))),
      44 + i * 2,
    );
  }
  const { channels, sampleRateHz: rate } = info;
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + count * 2, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * channels * 2, 28);
  out.writeUInt16LE(channels * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(count * 2, 40);
  return out;
}
