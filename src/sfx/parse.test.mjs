import test from "node:test";
import assert from "node:assert/strict";
import { parseSfx } from "./parse.mjs";

test("accepts the English and Japanese labels in half and full width", () => {
  assert.deepEqual(parseSfx("(SFX:5)powerful roar of dragon"), {
    prompt: "powerful roar of dragon",
    durationSeconds: 5,
    japanese: false,
  });
  assert.equal(parseSfx("(sfx)thunder").durationSeconds, 5);
  assert.deepEqual(parseSfx("（ＳＦＸ：３）door creak"), {
    prompt: "door creak",
    durationSeconds: 3,
    japanese: false,
  });
  assert.equal(parseSfx("(効果音:8)heavy rain").durationSeconds, 8);
  assert.equal(parseSfx("（効果音）rain").durationSeconds, 5);
  assert.equal(parseSfx("  (SFX : 15 ) wind").durationSeconds, 15);
  const ja = parseSfx("（効果音：5）ドラゴンの咆哮");
  assert.equal(ja.prompt, "ドラゴンの咆哮");
  assert.equal(ja.japanese, true);
});

test("full-width letters in the description become half-width", () => {
  assert.equal(parseSfx("(SFX:2)ｄｏｏｒ　ｋｎｏｃｋ").prompt, "door knock");
});

test("line breaks and control characters become single spaces", () => {
  assert.equal(
    parseSfx("(SFX:2)heavy\n\tthunder\u0007 and rain").prompt,
    "heavy thunder and rain",
  );
});

test("a malformed command is still a command, and is refused", () => {
  for (const text of [
    "(SFX:0)roar",
    "(SFX:16)roar",
    "(SFX:999)roar",
    "(SFX:2.5)roar",
    "(SFX:abc)roar",
    "(SFX:-1)roar",
    "(SFX:5)",
    "(SFX:5)   ",
    "（効果音：0）ドラゴンの咆哮",
    `(SFX:5)${"a".repeat(201)}`,
  ])
    assert.ok(parseSfx(text)?.error, text);
  assert.equal(parseSfx(`(SFX:5)${"a".repeat(200)}`).prompt.length, 200);
});

test("anything not at the start of the line is ordinary speech", () => {
  for (const text of [
    "ここで(SFX:5)roar",
    "（怒り）ふざけるな",
    "（ブリッジ声登録）低い声",
    "(SFX roar",
    "SFX:5 roar",
    "(SFXX:5)roar",
    "（効果音を鳴らす）",
  ])
    assert.equal(parseSfx(text), null, text);
});
