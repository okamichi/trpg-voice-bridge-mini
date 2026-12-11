import test from "node:test";
import labels from "./irodori-v5-ja.json" with { type: "json" };
import { cues } from "./irodori-v5-cues.mjs";
import catalog from "./irodori-v5-tags.json" with { type: "json" };
import assert from "node:assert/strict";
import {
  irodoriV5Delivery,
  splitV5Utterance,
  withV5Cues,
  withoutLineStyle,
} from "./irodori-v5.mjs";

test("v5 only accepts a leading global instruction and exact Japanese cues", () => {
  const script =
    "（演技:小声）\n（緊張）裏口へ。（間、囁き）ここ。（不明）（ため息）待って。";
  assert.deepEqual(irodoriV5Delivery(script), {
    styleCaption: "小声",
    input:
      "[nervous]裏口へ。[pause]<whisper>ここ。（不明）</whisper>[sigh]待って。",
  });
  assert.equal(withoutLineStyle(script), script.split("\n")[1]);
  assert.equal(
    irodoriV5Delivery("（感情：悲しみ）（演技：小声）あ").input,
    "（演技：小声）あ",
  );
  assert.equal(
    irodoriV5Delivery("（小声で）あ（早口）い（通常）う").input,
    "<whisper>あ</whisper><fast>い</fast>う",
  );
  assert.throws(() => irodoriV5Delivery("（ため息）"), /本文/);
});
test("v5 preserves literal text, including unknown, nested and malformed groups", () => {
  assert.deepEqual(
    irodoriV5Delivery(
      "（囁き）（奥（間））（間、謎）[angry]［1d20+5］<slow>(怒り)😲（未完",
    ),
    {
      styleCaption: "",
      input:
        "<whisper>（奥（間））（間、謎）「angry」「1d20+5」「slow」(怒り)😲（未完</whisper>",
    },
  );
});

test("long v5 lines carry the global style and active delivery across requests", () => {
  const script =
    "（演技：優雅に）（緊張）（囁き）" + "あ".repeat(98) + "。次。（間）待て。";
  const parts = splitV5Utterance(script, 100, 10);
  assert.equal(parts.length, 3);
  assert.equal(parts.map((p) => p.display).join(""), script);
  assert.deepEqual(
    parts.map((p) => irodoriV5Delivery(p.text)),
    [
      {
        styleCaption: "優雅に",
        input: "[nervous]<whisper>" + "あ".repeat(98) + "。</whisper>",
      },
      { styleCaption: "優雅に", input: "[nervous]<whisper>次。</whisper>" },
      { styleCaption: "優雅に", input: "[nervous][pause]待て。" },
    ],
  );
});

test("reviewed synonyms resolve by whole cue and preserve negation and names", () => {
  assert.equal(
    irodoriV5Delivery(
      "（陽気に）やあ。（溜め息）（声をひそめて）あそこ。（囁かないで）（囁きの森）",
    ).input,
    "[cheerful]やあ。[sigh]<whisper>あそこ。（囁かないで）（囁きの森）</whisper>",
  );
});

test("v5 recognizes conjugation, kana, softened directions and complete compounds", () => {
  for (const word of [
    "囁く",
    "囁いて",
    "ささやきながら",
    "ササヤイテ",
    "ちょっと声を潜めて",
    "少し声をひそめながら",
  ]) {
    assert.equal(
      irodoriV5Delivery(`（${word}）来て。`).input,
      "<whisper>来て。</whisper>",
      word,
    );
  }
  for (const [word, tags] of [
    ["うれしそうな声で", "[cheerful]"],
    ["眠そうにあくびをしながら", "[yawn][sleepy]"],
    ["疲れてため息", "[sigh][weary]"],
    ["息混じりに小さく笑って", "[soft breathy chuckle]"],
  ])
    assert.equal(
      irodoriV5Delivery(`（${word}）来て。`).input,
      tags + "来て。",
      word,
    );
  for (const word of [
    "悲しくない",
    "楽しくない",
    "囁きの森",
    "悲しそうな宝箱",
    "おこってない",
    "通常の地図",
  ]) {
    assert.equal(irodoriV5Delivery(`（${word}）`).input, `（${word}）`, word);
  }
});

test("catalog tags match whole Japanese expressions by meaning across word order and inflection", () => {
  for (const [cue, tag] of [
    ["息まじりに静かにため息をつく", "[quiet breathy sigh]"],
    ["静かに息混じりで溜息をついて", "[quiet breathy sigh]"],
    ["少し鋭く息を呑んで", "[sharp gasp]"],
    ["笑いをこらえて", "[stifled laugh]"],
    ["笑いを堪えて", "[stifled laugh]"],
    ["笑うのを我慢して", "[stifled laugh]"],
    ["笑いを我慢して", "[stifled laugh]"],
    ["わらうのをがまんしながら", "[stifled laugh]"],
    ["笑いをこらえながら", "[stifled laugh]"],
    ["笑いをこらえながら話す", "[speaking through suppressed laughter]"],
    ["禍々しく", "[ominous]"],
  ])
    assert.equal(
      irodoriV5Delivery(`待て。（${cue}）来たぞ。`).input,
      `待て。${tag}来たぞ。`,
    );
  for (const cue of [
    "静かに息混じりで溜息をつかない",
    "ため息の谷で",
    "怒りの神殿",
  ]) {
    const line = `（${cue}）待て。`;
    assert.equal(irodoriV5Delivery(line).input, line);
  }
  const parts = splitV5Utterance(
    "（静かに息混じりで溜息をついて）待て。来たぞ。",
    1,
    10,
  );
  assert.deepEqual(
    parts.map((part) => irodoriV5Delivery(part.text).input),
    ["[quiet breathy sigh]待て。", "来たぞ。"],
  );
});

test("Japanese cues emit catalog entries or an individually retained legacy tag", () => {
  assert.equal(catalog["1"].length, 916);
  assert.equal(catalog["2"].length, 3249);
  const available = new Set([...catalog["1"], ...catalog["2"]]);
  assert.equal(available.size, 4165);
  const existingExceptions = new Set([
    "chant-like recitation",
    "cough",
    "yawn",
    "long sigh",
    "wry chuckle",
  ]);
  for (const word of Object.keys(cues)) {
    const { input } = irodoriV5Delivery(`（${word}）はい。`);
    for (const match of input.matchAll(/\[([^\]]+)\]/g)) {
      for (const tag of match[1].split(", "))
        assert.ok(
          available.has(tag) || existingExceptions.has(tag),
          `${word}: ${tag}`,
        );
    }
  }
});

test("every official Tier 1 and Tier 2 tag is reachable through its Japanese chat direction", () => {
  const tags = [...catalog["1"], ...catalog["2"]];
  assert.deepEqual(Object.keys(labels).sort(), tags.toSorted());
  for (const tag of tags) {
    const word = labels[tag];
    assert.match(
      word,
      /^[^（）\[\]<>、\r\n]*[ぁ-んァ-ヶ一-龠][^（）\[\]<>、\r\n]*$/u,
    );
    assert.deepEqual(
      irodoriV5Delivery(`待って。（${word}）来たよ。`),
      { input: `待って。[${tag}]来たよ。`, styleCaption: "" },
      tag,
    );
  }
});

test("unlisted Japanese paraphrases retain the action, modifier and object roles", () => {
  const cases = [
    ["必死にこらえた笑い声", "[stifled laugh]"],
    ["笑うことをぐっと噛み殺して", "[stifled laugh]"],
    ["くすくす笑うのを我慢しながら", "[stifled giggle]"],
    ["怒るのをぐっと堪えて", "[restrained anger]"],
    ["息を呑むのをこらえながら", "[stifled gasp]"],
    ["息を密やかに吸い込んで", "[quiet inhale]"],
    ["ため息を小さくついて", "[soft sigh]"],
    ["泣きながら笑う", "[crying][laughing]"],
    ["笑いながら泣く", "[laughing][crying]"],
  ];
  const canonical = new Set(Object.values(labels));
  for (const [cue, expected] of cases) {
    assert.ok(!canonical.has(cue) && !Object.hasOwn(cues, cue), cue);
    assert.equal(
      irodoriV5Delivery(`（${cue}）ええ。`).input,
      expected + "ええ。",
      cue,
    );
  }
  for (const literal of [
    "怒りを我慢しないで",
    "笑い声を聞いて我慢して",
    "息をのむのをこらえた門番",
    "笑うのを我慢して帰った",
    "あくびをこらえながら",
  ]) {
    const line = `（${literal}）続けて。`;
    assert.equal(irodoriV5Delivery(line).input, line);
  }
});

test("a cue left in the LLM's tagged line is read as the dictionary reads it", () => {
  // Without the LLM's tags, the result is the dictionary's own.
  for (const line of [
    "（演技:小声）\n（緊張）裏口へ。（間、囁き）ここ。（不明）（ため息）待って。",
    "門は閉まりました。（囁き）裏口へ。（通常）明日また。",
    "鍵（怒りの神殿で入手）は、（驚き）この扉に使える。",
  ])
    assert.equal(withV5Cues(line), irodoriV5Delivery(line).input);
  assert.equal(
    withV5Cues("[calm]平気だよ。（ため息）もう寝る。"),
    "[calm]平気だよ。[sigh]もう寝る。",
  );
  // A range from a cue ends before the LLM's next tag.
  assert.equal(
    withV5Cues("やっと着いた。（囁き）誰もいないね。[surprised]待って。"),
    "やっと着いた。<whisper>誰もいないね。</whisper>[surprised]待って。",
  );
  assert.equal(
    withV5Cues("<slow>[sad]ずっと（早口）待ってた</slow>のに。"),
    "<slow>[sad]ずっと<fast>待ってた</fast></slow>のに。",
  );
  // （通常） also ends the LLM's open ranges there.
  assert.equal(
    withV5Cues("<whisper>裏口へ。（通常）明日また。</whisper>"),
    "<whisper>裏口へ。</whisper>明日また。",
  );
  assert.equal(
    withV5Cues(
      "<slow><whisper>あ（通常）い<fast>う</fast>え</whisper>お</slow>",
    ),
    "<slow><whisper>あ</whisper></slow>い<fast>う</fast>えお",
  );
  // A group the dictionary cannot read stays, and so do the LLM's tags.
  assert.equal(
    withV5Cues(
      "[nervous]鍵（怒りの神殿で入手）は<emphasis>これ</emphasis>だ。",
    ),
    "[nervous]鍵（怒りの神殿で入手）は<emphasis>これ</emphasis>だ。",
  );
  // The line's own style goes to style_caption, never into the speech.
  assert.equal(
    withV5Cues("（演技：疲れた様子で）[weary]やっと着いた。"),
    "[weary]やっと着いた。",
  );
});
