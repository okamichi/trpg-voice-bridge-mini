import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SPEECH_PATCHES,
  applySpeechPatches,
  speechPatchRecord,
} from "./speech-patches.mjs";

const patch = {
  name: "example",
  file: "src/a.cpp",
  before: "    old();\n",
  after: "    if (x) {\n        old();\n    }\n",
};
function tree(text) {
  const dir = mkdtempSync(join(tmpdir(), "speech-patch-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.cpp"), text);
  return dir;
}

test("a patch replaces its text where it occurs once", () => {
  const dir = tree("void f() {\n    old();\n}\n");
  applySpeechPatches(dir, [patch]);
  assert.equal(
    readFileSync(join(dir, "src/a.cpp"), "utf8"),
    "void f() {\n    if (x) {\n        old();\n    }\n}\n",
  );
});

test("a patch whose text is missing or repeated stops the build", () => {
  for (const text of ["void f() {}\n", "    old();\n    old();\n"]) {
    const dir = tree(text);
    assert.throws(
      () => applySpeechPatches(dir, [patch]),
      /speech\.cpp patch example expects its text once in src\/a\.cpp/,
    );
    assert.equal(readFileSync(join(dir, "src/a.cpp"), "utf8"), text);
  }
});

test("the record names each patch and changes with its text", () => {
  const [record] = speechPatchRecord([patch]);
  assert.equal(record.name, "example");
  assert.match(record.sha256, /^[0-9a-f]{64}$/);
  assert.notEqual(
    speechPatchRecord([{ ...patch, after: "    old2();\n" }])[0].sha256,
    record.sha256,
  );
  assert.deepEqual(
    speechPatchRecord().map((p) => p.name),
    SPEECH_PATCHES.map((p) => p.name),
  );
});
