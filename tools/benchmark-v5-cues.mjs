// Run with: node tools/benchmark-v5-cues.mjs
// Exercise the same splitting and per-request conversion as chat synthesis.
import { performance } from "node:perf_hooks";

const started = performance.now();
const { splitV5Utterance, irodoriV5Delivery } =
  await import("../src/irodori-v5.mjs");
const startup = performance.now() - started;
const short =
  "（演技：平静に）（少し声をひそめながら）来て。（疲れてため息）今？（ウレシそうな声で）そう！";
const dense = "（疲れてため息）あ。（間、囁き）い。";
function padToLimit(text) {
  return text.repeat(Math.floor(500 / text.length)).padEnd(500, "あ");
}
const cases = {
  複数の指示: short,
  語順と言い換えを解析する500文字: padToLimit(
    "（必死にこらえた笑い声）本当？（息を密やかに吸い込んで）来た。（怒るのをぐっと堪えて）待て。",
  ),
  英語タグへの言い換えが続く500文字: padToLimit(
    "（息まじりに静かにため息をつく）あ。（笑いをこらえながら）い。（鋭く息を呑んで）う。",
  ),
  指示が密集した500文字: padToLimit(dense),
  短い指示が連続する500文字: padToLimit("（間）"),
  未知の長い指示を含む500文字: "（" + "疲れて".repeat(165) + "謎）台詞",
};
const run = (text) => {
  for (const part of splitV5Utterance(text, 100, 10))
    irodoriV5Delivery(part.text);
};
console.log(`変換器の読み込みと辞書準備 ${startup.toFixed(3)} ms`);
for (const [name, text] of Object.entries(cases)) {
  const samples = [];
  for (let i = 0; i < 10000; i++) {
    const start = performance.now();
    run(text);
    samples.push(performance.now() - start);
  }
  const first = samples[0];
  samples.sort((a, b) => a - b);
  const peak = samples.at(-1);
  console.log(
    `${name}（${[...text].length}文字） 初回 ${first.toFixed(3)} / p95 ${samples[9499].toFixed(3)} / 最大 ${peak.toFixed(3)} ms`,
  );
  if (peak > 100) process.exitCode = 1;
}
