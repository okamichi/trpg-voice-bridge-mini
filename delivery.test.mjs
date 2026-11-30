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

test("Irodori reads half-width and mixed round brackets as it reads full-width ones", () => {
  assert.deepEqual(
    parseDelivery(
      "(怒り)もう！(演技:強い怒りをこめて)（囁き)聞いて。(感情：わくわく）",
    ),
    {
      input: "😠もう！👂聞いて。",
      caption: "演技: 強い怒りをこめて/感情: わくわく",
    },
  );
  // Other brackets are spoken, as full-width ones are.
  assert.equal(
    parseDelivery("Robe of Eyes (Rare)が欲しい(本当に)。").input,
    "Robe of Eyes (Rare)が欲しい(本当に)。",
  );
  for (const text of [
    "(演技:怒り",
    "(演技:)本文",
    "(通常)",
    `(演技:${"あ".repeat(101)})本文`,
  ])
    assert.throws(() => parseDelivery(text), undefined, text);
});

test("for Drama 3, shorthand and any bracket with Japanese become tags in place; nothing goes to the caption", async () => {
  const { DELIVERY_DRAMA_TAGS, DELIVERY_EMOJI } =
    await import("./delivery.mjs");
  assert.deepEqual(
    Object.keys(DELIVERY_DRAMA_TAGS),
    Object.keys(DELIVERY_EMOJI),
  );
  const drama = (text) => parseDelivery(text, { family: "drama3" });
  assert.equal(parseDelivery("（笑い）ふふ。").input, "🤭ふふ。");
  assert.deepEqual(
    drama("（笑い）ふふ。(怒り)やめて！（震える声で)（本当に？）"),
    {
      input: "[笑い]ふふ。[怒りを込めて]やめて！[震える声で][本当に？]",
      caption: "",
    },
  );
  // 「演技:」 and 「感情:」 mean nothing to Drama 3: such a round bracket is a
  // tag of its words, a square one goes as it is written.
  assert.deepEqual(drama("（演技：震えて）(感情:わくわく)[感情:怒り]ね。"), {
    input: "[演技：震えて][感情:わくわく][感情:怒り]ね。",
    caption: "",
  });
  // A bracket without Japanese is spoken, as Irodori speaks it; square
  // brackets inside a tag are dropped.
  assert.equal(
    drama("ヴェラキア（Verakia）、Robe of Eyes (Rare)、(1d20+5)(^^)（ー）（）")
      .input,
    "ヴェラキア（Verakia）、Robe of Eyes (Rare)、(1d20+5)(^^)（ー）（）",
  );
  assert.equal(drama("（小声[で]）ね。").input, "[小声で]ね。");
  assert.equal(
    drama(`（${"あ".repeat(100)}）はい。`).input,
    `[${"あ".repeat(100)}]はい。`,
  );
  assert.equal(
    drama(`（${"あ".repeat(101)}）はい。`).input,
    `（${"あ".repeat(101)}）はい。`,
  );
  assert.equal(
    drama("（囁き）（小声）（ささやき）ね。").input,
    "[囁き][囁き][囁き]ね。",
  );
  assert.equal(drama("（通常）はい。").input, "はい。");
  assert.equal(drama("（緊張）（自信）ね。").input, "[慌てて][得意げに]ね。");
  // None of Irodori's errors: an unclosed, empty or long direction is text.
  for (const text of [
    "（演技：怒り",
    "（演技：）本文",
    `（演技：${"あ".repeat(101)}）本文`,
    `${"（演技：あ）".repeat(40)}本文`,
  ])
    assert.doesNotThrow(() => drama(text), text);
  assert.throws(() => drama("（通常）"), {
    message: "読み上げる本文がありません",
  });
  assert.equal(
    parseDelivery("（笑い）", { family: "irodori-tts" }).input,
    "🤭",
  );
});

test("for Drama 3, Irodori's emoji become tags, the shorthand's emoji its words' tags", async () => {
  const { DELIVERY_DRAMA_TAGS, DELIVERY_EMOJI, DRAMA_EMOJI_TAGS } =
    await import("./delivery.mjs");
  const drama = (text) => parseDelivery(text, { family: "drama3" }).input;
  for (const [word, emoji] of Object.entries(DELIVERY_EMOJI))
    if (emoji)
      assert.equal(DRAMA_EMOJI_TAGS[emoji], DELIVERY_DRAMA_TAGS[word], word);
  assert.equal(Object.keys(DRAMA_EMOJI_TAGS).length, 47);
  for (const [emoji, tag] of Object.entries(DRAMA_EMOJI_TAGS))
    assert.equal(drama(`あ${emoji}い`), `あ${tag}い`, emoji);
  // 😮‍💨 is one emoji, not 😮 and 💨. A variation selector or a skin tone,
  // typed or not, goes with its emoji.
  assert.equal(drama("はぁ😮‍💨。えっ😮"), "はぁ[ため息]。えっ[息をのむ]");
  assert.equal(
    drama("待って⏸それで🙏🏻"),
    "待って[少し間を置いて]それで[懇願するように]",
  );
  // Irodori's emoji that its notes do not describe, and any other emoji, go
  // as they are.
  assert.equal(
    drama("はい⏱️🍭🎛️🎭🐱👏📄📣🤢😀🎉"),
    "はい⏱️🍭🎛️🎭🐱👏📄📣🤢😀🎉",
  );
  assert.equal(parseDelivery("はい😆").input, "はい😆");
});

test("full-width square brackets are cues as half-width ones are for Irodori; for Drama 3 they go as half-width", () => {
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
    { input: "[感情:怒り]やめて！[笑い]ふふ。[ため息]", caption: "" },
  );
  for (const text of ["［感情：怒り", "［演技：］本文"])
    assert.throws(() => parseDelivery(text), undefined, text);
});
