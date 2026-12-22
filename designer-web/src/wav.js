// The reference WAV a .tvoice carries: mono 16-bit PCM with the standard
// 44-byte header, the one shape Mini's import takes.
export const MAX_REFERENCE_SECONDS = 60;

export function pcmToWav(pcm, rate) {
  const n = pcm.length,
    out = new Uint8Array(44 + n * 2),
    v = new DataView(out.buffer);
  const tag = (o, s) => {
    for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return out;
}

export const wavSeconds = (wav) => {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  return v.getUint32(40, true) / v.getUint32(28, true);
};
