import test from "node:test";
import assert from "node:assert/strict";
import { splitUtterance } from "./sentences.mjs";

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
