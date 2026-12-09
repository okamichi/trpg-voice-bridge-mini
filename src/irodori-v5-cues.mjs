import { normalizeCue as normalize } from "./irodori-v5-tag-match.mjs";
import {
  catalogCues,
  catalogEvents,
  lookupV5Description,
} from "./irodori-v5-tag-dictionary.mjs";
// Japanese WordNet 1.1 suggestions were reviewed by sense (e.g. whisper
// 00915830-v, sigh 07129602-n, cheerful 00362467-a, gentle 01455412-a).
// Include common inflections explicitly so names and negative directions
// containing the same stem remain literal. See tools/v5-wordnet-candidates.py
// and packaging/licenses/Japanese-WordNet-LICENSE.
const aliases = {
  "[cheerful]":
    "喜び うきうき うきうきと 朗らか 朗らかに 快活に 陽気 陽気に 明るく 晴れやかに 嬉しそうに",
  "[angry]": "怒り 怒って おこって 怒りながら 腹を立てて",
  "[sad, tearful]":
    "悲しみ かなしい 悲しそうに かなしそうに しょんぼり しょんぼりと",
  "[surprised]": "驚き 驚いて おどろいて びっくりして",
  "[worried]": "心配 心配そうに 不安そうに",
  "[nervous]": "緊張 緊張して ナーバス ナーヴァス",
  "[relieved]": "安堵 ほっとして ほっとしたように 安心して",
  "[confident]": "自信 自信満々に 自信を込めて",
  "[shy, embarrassed]": "照れ 照れながら 恥ずかしそうに",
  "[gentle]": "優しく 優しい やさしく 穏やかに 物柔らかに 温和に",
  "[hesitant]": "おどおど おずおず おずおずと ためらいがちに",
  "[soft breathy chuckle]": "笑 笑い 息まじりに小さく笑う",
  "[sigh]": "ため息 溜息 溜め息 嘆息 ため息をつく ため息をついて",
  "[shouting]": "叫び 叫んで 叫ぶ",
  "[sleepy]": "眠い 眠そう 眠そうに",
  "[pleading]": "懇願 懇願して 頼み込むように",
  "[calm narration]": "ナレーション",
  "[crying]": "泣きながら",
  "[chant-like recitation]": "呪文を唱える",
  "[pause]": "間 一拍置いて 間を置いて",
  "[weary]": "疲れて くたびれて",
  "[frightened]": "怯えて びくびく",
  "[trembling]": "震えて 震え声で",
  "[excited]": "わくわく 興奮して",
  "[confused]": "戸惑って 困惑して",
  "[laughing]": "笑って",
  "[gasp]": "息をのむ 息を呑む",
  "[yawn]": "あくび 欠伸",
  "[throat clearing]": "咳払い せきばらい",
  "[cough]": "咳き込んで",
  "[soft chuckle]": "小さく笑う くすくす くすっと くすくすと",
  "[breathy chuckle]": "息まじりに笑う",
  "[long sigh]": "深いため息",
  "[wry chuckle]": "苦笑い 苦笑",
  whisper:
    "囁き ささやき 小声 小声で 囁く 囁いて ささやいて 声をひそめて 耳打ちするように ひそひそと",
  fast: "早口 早口で まくしたてるように",
  slow: "ゆっくり ゆっくりと ゆったりと",
};
export const cueExamples = Object.values(aliases).map(
  (words) => words.split(" ")[0],
);
export const cues = Object.freeze(
  Object.fromEntries([
    ...catalogCues,
    ...Object.entries(aliases).flatMap(([tag, words]) =>
      words.split(" ").map((word) => [word, tag]),
    ),
  ]),
);

const events = new Set([
  ...catalogEvents,
  "[pause]",
  "[sigh]",
  "[long sigh]",
  "[soft breathy chuckle]",
  "[soft chuckle]",
  "[breathy chuckle]",
  "[wry chuckle]",
  "[gasp]",
  "[yawn]",
  "[throat clearing]",
  "[cough]",
]);
export const isV5Event = (tag) => events.has(tag);
const forms = new Map();
function add(cue, variants) {
  for (const variant of variants) forms.set(normalize(variant), cue);
}
for (const word of Object.keys(cues)) add(word, [word]);
add("通常", ["通常"]);

// The common affirmative forms are compiled once. Register the dictionary
// form, connecting stem and te-form together to handle godan, ichidan and
// irregular verbs without guessing how a new word conjugates.
const verbs = [
  [
    "囁き",
    "囁く 囁き 囁いて",
    "ささやく ささやき ささやいて",
    "声をひそめる 声をひそめ 声をひそめて",
    "声を潜める 声を潜め 声を潜めて",
  ],
  ["喜び", "喜ぶ 喜び 喜んで", "よろこぶ よろこび よろこんで"],
  [
    "怒り",
    "怒る 怒り 怒って",
    "おこる おこり おこって",
    "腹を立てる 腹を立て 腹を立てて",
  ],
  ["悲しみ", "悲しむ 悲しみ 悲しんで", "かなしむ かなしみ かなしんで"],
  [
    "驚き",
    "驚く 驚き 驚いて",
    "おどろく おどろき おどろいて",
    "びっくりする びっくりし びっくりして",
  ],
  ["笑って", "笑う 笑い 笑って", "わらう わらい わらって"],
  [
    "小さく笑う",
    "小さく笑う 小さく笑い 小さく笑って",
    "くすっと笑う くすっと笑い くすっと笑って",
  ],
  [
    "息まじりに小さく笑う",
    "息まじりに小さく笑う 息まじりに小さく笑い 息まじりに小さく笑って",
    "息混じりに小さく笑う 息混じりに小さく笑い 息混じりに小さく笑って",
  ],
  [
    "ため息",
    "ため息をつく ため息をつき ため息をついて",
    "溜息をつく 溜息をつき 溜息をついて",
    "溜め息をつく 溜め息をつき 溜め息をついて",
  ],
  ["深いため息", "深いため息をつく 深いため息をつき 深いため息をついて"],
  ["泣きながら", "泣く 泣き 泣いて", "なく なき ないて"],
  ["叫び", "叫ぶ 叫び 叫んで", "怒鳴る 怒鳴り 怒鳴って"],
  ["照れ", "照れる 照れ 照れて", "てれる てれ てれて"],
  ["疲れて", "疲れる 疲れ 疲れて", "つかれる つかれ つかれて"],
  ["怯えて", "怯える 怯え 怯えて", "おびえる おびえ おびえて"],
  ["震えて", "震える 震え 震えて", "ふるえる ふるえ ふるえて"],
  ["息をのむ", "息をのむ 息をのみ 息をのんで", "息を呑む 息を呑み 息を呑んで"],
  ["戸惑って", "戸惑う 戸惑い 戸惑って"],
  ["あくび", "あくびをする あくびをし あくびをして"],
  ["咳き込んで", "咳き込む 咳き込み 咳き込んで"],
  ["おずおず", "ためらう ためらい ためらって"],
  ["早口", "まくしたてる まくしたて まくしたてて"],
  ["間", "間を置く 間を置き 間を置いて"],
];
for (const [cue, ...entries] of verbs) {
  for (const entry of entries) {
    const [plain, stem, te] = entry.split(" ");
    const past = te.slice(0, -1) + (te.endsWith("で") ? "だ" : "た");
    add(cue, [
      plain,
      te,
      past,
      stem + "ながら",
      stem + "つつ",
      plain + "ように",
      past + "ように",
      past + "感じで",
      past + "声で",
      plain + "声で",
      te + "いる",
      te + "いて",
      te + "いるように",
      te + "る",
      te + "る感じで",
    ]);
  }
}
for (const [cue, stems] of [
  ["喜び", "嬉し うれし 楽し たのし 明る あかる"],
  ["悲しみ", "悲し かなし 寂し さびし"],
  ["眠そう", "眠 ねむ"],
  ["照れ", "恥ずかし はずかし"],
  ["優しく", "優し やさし"],
]) {
  for (const stem of stems.split(" "))
    add(
      cue,
      [
        "い",
        "く",
        "くて",
        "げに",
        "そう",
        "そうに",
        "そうな声で",
        "そうな感じで",
        "そうな口調で",
        "い声で",
        "い感じで",
      ].map((tail) => stem + tail),
    );
}
for (const [cue, bases] of [
  ["喜び", "朗らか 陽気 快活 元気 晴れやか"],
  ["優しく", "穏やか 温和 物柔らか"],
  ["心配", "心配 不安"],
  ["緊張", "緊張"],
  ["安堵", "安心 安堵"],
  ["戸惑って", "困惑"],
  ["わくわく", "興奮"],
  ["懇願", "懇願"],
]) {
  for (const base of bases.split(" "))
    add(
      cue,
      ["", "に", "な声で", "な口調で", "そうに", "そうな声で"].map(
        (tail) => base + tail,
      ),
    );
}
for (const base of [
  "緊張",
  "安心",
  "安堵",
  "困惑",
  "興奮",
  "懇願",
  "心配",
  "嘆息",
  "咳払い",
]) {
  const cue = forms.get(normalize(base));
  add(
    cue,
    ["する", "して", "しながら", "したように", "した声で", "気味に"].map(
      (tail) => base + tail,
    ),
  );
}
add("囁き", ["ひそひそ", "ひそひそ声で", "小さな声で", "耳元でささやいて"]);
add("通常", ["いつもの声で", "普通に"]);
const maxLength = Math.max(...Array.from(forms.keys(), (key) => key.length));
const softener =
  /^(?:ほんの少し|ちょっとだけ|ちょっと|少しだけ|少し|すこし|やや)/u;

// Exact matches win. For a compound, every character must belong to a known
// expression. Find a complete segmentation, preferring the longest match at
// each offset. No similarity scan over the vocabulary or TTS tag inventory.
export function resolveV5Cue(raw) {
  const normalized = normalize(raw);
  const direct = forms.get(normalized);
  if (direct) return [direct];
  const word = normalized.replace(softener, "");
  if (!word) return null;
  const simple = forms.get(word);
  if (simple) return [simple];
  const description = lookupV5Description(word);
  if (description) return [description];
  const next = new Map([[word.length, null]]);
  for (let start = word.length - 1; start >= 0; start--) {
    for (
      let end = Math.min(word.length, start + maxLength);
      end > start;
      end--
    ) {
      if (!next.has(end)) continue;
      const cue = forms.get(word.slice(start, end));
      if (cue) {
        next.set(start, { cue, end });
        break;
      }
    }
  }
  if (!next.has(0)) return null;
  const result = [];
  for (let at = 0; at < word.length;) {
    const { cue, end } = next.get(at);
    result.push(cue);
    at = end;
  }
  // Within a single compound, an event happens once, then the continuing
  // tone and scope describe the dialogue. Explicit comma-separated cues
  // retain the order the user specified.
  const rank = (cue) =>
    isV5Event(cues[cue]) ? 0 : cues[cue]?.startsWith("[") ? 1 : 2;
  return result.sort((a, b) => rank(a) - rank(b));
}
