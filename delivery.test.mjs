import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDelivery } from "./delivery.mjs";

test("word cues become v4-Large emoji in place; native emoji stay", () => {
  assert.deepEqual(parseDelivery("[感情:怒り]やめて！[演技:囁き]聞いて。😭"), {
    input: "😠やめて！👂聞いて。😭",
    caption: "",
  });
  assert.equal(
    parseDelivery(
      "[感情:怒り]やめてください。これ以上は許しません。[演技:囁き]誰かが来ました。",
    ).input,
    "😠やめてください。これ以上は許しません。👂誰かが来ました。",
  );
});
test("free cues go to the caption; ordinary parentheses and unknown tags stay spoken", () => {
  assert.deepEqual(
    parseDelivery("[演技:ためらいながら]（本当に？）[注釈:例]こんにちは。"),
    {
      input: "（本当に？）[注釈:例]こんにちは。",
      caption: "演技: ためらいながら",
    },
  );
});
test("round-bracket shorthand and free cues convert; ordinary parentheses stay", () => {
  const { input, caption } = parseDelivery(
    "（怒り）もう！怒ってるんだから！（演技：強い怒りをこめて）（本当に？）（囁き）聞いて。[感情:喜び]ありがとう。",
  );
  assert.equal(
    input,
    "😠もう！怒ってるんだから！（本当に？）👂聞いて。😆ありがとう。",
  );
  assert.equal(caption, "演技: 強い怒りをこめて");
  assert.equal(
    parseDelivery("（感情:悲しみ）さようなら。").input,
    "😭さようなら。",
  );
});
test("incomplete cues, empty bodies and oversized cues are rejected", () => {
  for (const text of [
    "[感情:怒り",
    "[演技:]本文",
    "[感情:通常]",
    `[演技:${"あ".repeat(101)}]本文`,
    "（演技：怒り",
    "（演技：）本文",
    "（通常）",
    `（演技：${"あ".repeat(101)}）本文`,
  ])
    assert.throws(() => parseDelivery(text), undefined, text);
});

test("several free cues are joined with a slash, keeping their labels and dropping final stops", () => {
  assert.equal(
    parseDelivery("（演技:震える声で。）（感情：悲しみをこらえて）もういい。")
      .caption,
    "演技: 震える声で/感情: 悲しみをこらえて",
  );
});

test("for Drama 3, shorthand becomes its tag in place; free cues still go to the caption", async () => {
  const { DELIVERY_DRAMA_TAGS, DELIVERY_EMOJI } =
    await import("./delivery.mjs");
  assert.deepEqual(
    Object.keys(DELIVERY_DRAMA_TAGS),
    Object.keys(DELIVERY_EMOJI),
  );
  assert.equal(parseDelivery("（笑い）ふふ。").input, "🤭ふふ。");
  assert.deepEqual(
    parseDelivery(
      "（笑い）ふふ。[感情:怒り]やめて！（演技：震える声で）（本当に？）",
      {
        family: "drama3",
      },
    ),
    {
      input: "[笑い]ふふ。[怒りを込めて]やめて！[本当に？]",
      caption: "震える声で",
    },
  );
  // Any other parenthesis is a cue where it stands, its brackets dropped;
  // Irodori speaks it. Free cues join with "、", without labels.
  assert.deepEqual(
    parseDelivery("（元気そうに）こんにちは！（小声[で]）ね。（）", {
      family: "drama3",
    }),
    { input: "[元気そうに]こんにちは！[小声で]ね。（）", caption: "" },
  );
  assert.equal(
    parseDelivery("（元気そうに）こんにちは！").input,
    "（元気そうに）こんにちは！",
  );
  assert.equal(
    parseDelivery(`（${"あ".repeat(101)}）はい。`, { family: "drama3" }).input,
    `（${"あ".repeat(101)}）はい。`,
  );
  assert.equal(
    parseDelivery("（演技：震えて）（感情：わくわく）ね。", {
      family: "drama3",
    }).caption,
    "震えて、わくわく",
  );
  assert.equal(
    parseDelivery("（囁き）（小声）（ささやき）ね。", { family: "drama3" })
      .input,
    "[囁き][囁き][囁き]ね。",
  );
  assert.equal(
    parseDelivery("（通常）はい。", { family: "drama3" }).input,
    "はい。",
  );
  assert.equal(
    parseDelivery("（笑い）", { family: "irodori-tts" }).input,
    "🤭",
  );
});

test("full-width square brackets are cues as half-width ones are; for Drama 3 they go as half-width", () => {
  assert.deepEqual(
    parseDelivery("［感情：怒り］やめて！［演技：震える声で］"),
    {
      input: "😠やめて！",
      caption: "演技: 震える声で",
    },
  );
  // Irodori is given other full-width brackets as they are written.
  assert.equal(parseDelivery("［笑い］ふふ。").input, "［笑い］ふふ。");
  assert.deepEqual(
    parseDelivery("［感情:怒り］やめて！［笑い］ふふ。[ため息]", {
      family: "drama3",
    }),
    { input: "[怒りを込めて]やめて！[笑い]ふふ。[ため息]", caption: "" },
  );
  for (const text of ["［感情：怒り", "［演技：］本文"])
    assert.throws(() => parseDelivery(text), undefined, text);
});
