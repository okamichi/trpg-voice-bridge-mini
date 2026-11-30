import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PARTS,
  splitLongUtterance,
  splitUtterance,
  utteranceBodyLength,
} from "./sentences.mjs";

test("a free cue in full-width square brackets goes with every part, as a half-width one does", () => {
  for (const cue of ["［演技：小声で］", "[演技:小声で]"])
    assert.deepEqual(
      splitUtterance(`${cue}一つ目の文です。二つ目の文です。`).map(
        (p) => p.text,
      ),
      [`${cue}一つ目の文です。`, `${cue}二つ目の文です。`],
      cue,
    );
  // A sentence end inside a cue does not split the line.
  assert.deepEqual(
    splitUtterance("［演技：怒って。強く］やめて。もういい。").map(
      (p) => p.display,
    ),
    ["［演技：怒って。強く］やめて。", "もういい。"],
  );
});

test("Irodori's free cue in half-width or mixed round brackets goes with every part, and no part ends inside such brackets", () => {
  for (const cue of ["(演技:小声で)", "（演技：小声で)"])
    assert.deepEqual(
      splitUtterance(`${cue}一つ目の文です。二つ目の文です。`).map(
        (p) => p.text,
      ),
      [`${cue}一つ目の文です。`, `${cue}二つ目の文です。`],
      cue,
    );
  assert.deepEqual(
    splitUtterance("(えっ！本当？)と言った。もういい。").map((p) => p.display),
    ["(えっ！本当？)と言った。", "もういい。"],
  );
});

test("for Drama 3 every cue stays where it was written, and a part of cues alone joins the next", () => {
  assert.deepEqual(
    splitUtterance(
      "（演技：小声で）一つ目の文です。二つ目の文です。",
      MAX_PARTS,
      "drama3",
    ).map((p) => p.text),
    ["（演技：小声で）一つ目の文です。", "二つ目の文です。"],
  );
  // Irodori speaks （小さく笑って）, so for it the bracket is a part of its own.
  const text = "一つ目の文です。（小さく笑って）。二つ目の文です。";
  assert.deepEqual(
    splitUtterance(text, MAX_PARTS, "drama3").map((p) => p.display),
    ["一つ目の文です。", "（小さく笑って）。二つ目の文です。"],
  );
  assert.deepEqual(
    splitUtterance(text).map((p) => p.display),
    ["一つ目の文です。", "（小さく笑って）。", "二つ目の文です。"],
  );
});

test("for Drama 3 the length of a line leaves its cues out", () => {
  const text = "（小さく笑って）はい😆[ため息]";
  assert.equal(utteranceBodyLength(text, "drama3"), 2);
  assert.equal(
    utteranceBodyLength(text),
    [..."（小さく笑って）はい[ため息]"].length,
  );
  const long = `（${"とても".repeat(10)}）はい。いいえ。`;
  assert.equal(splitLongUtterance(long, 10, "drama3").length, 1);
  assert.equal(splitLongUtterance(long, 10).length, 2);
});
