// How many candidates one press of 候補を作る makes. They are made one after
// another; the first always, each further one only if, judged by how long
// the last one took, it would end within the budget counted from the press.
export const DEFAULT_CANDIDATES = 2;
export const MAX_CANDIDATES = 3;
export const TIME_BUDGET_SECONDS = 60;

// made: the seconds each candidate of this press took, in order.
export function planNext({
  made,
  wanted,
  elapsed,
  budget = TIME_BUDGET_SECONDS,
}) {
  if (made.length >= wanted) return false;
  if (made.length === 0) return true;
  return elapsed + made[made.length - 1] <= budget;
}

// Seeds as irodori-wasm takes them: unsigned 32-bit, and never 0 so that a
// seed is always written down as a number Mini reads (src/contracts.mjs).
export const SEED_MAX = 0xffffffff;

export function randomSeed() {
  const [x] = crypto.getRandomValues(new Uint32Array(1));
  return x === 0 ? 1 : x;
}

export const nextSeed = (seed, i) => ((seed - 1 + i) % SEED_MAX) + 1;

export function parseSeed(text) {
  const s = String(text).trim();
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= SEED_MAX ? n : null;
}
