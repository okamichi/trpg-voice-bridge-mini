// Source: Aratako/Irodori-TTS docs/tags.csv. See packaging/licenses/Irodori-TTS-tags-LICENSE.
// Compile Japanese directions only for combinations present in the catalog.
// Components have separate forms before a noun and before an action.
import tiers from "./irodori-v5-tags.json" with { type: "json" };

import labels from "./irodori-v5-ja.json" with { type: "json" };
import { createTagMatcher } from "./irodori-v5-tag-match.mjs";

const modifiers = {
  abrupt: "突然の 突然",
  airy: "空気を含んだ ふわっと",
  amused: "面白がった 面白がって",
  analytical: "分析的な 分析的に",
  anxious: "不安げな 不安げに",
  authoritative: "威厳のある 威厳を込めて",
  breathless: "息を切らした 息を切らして",
  breathy: "息混じりの 息混じりに",
  brief: "短い 短く",
  brisk: "きびきびした きびきびと",
  calm: "落ち着いた 落ち着いて",
  choked: "喉の詰まった 喉を詰まらせて",
  cold: "冷たい 冷たく",
  composed: "冷静な 冷静に",
  contemplative: "考え込んだ 考え込みながら",
  conversational: "会話調の 会話調で",
  deep: "深い 深く",
  deliberate: "慎重な 慎重に",
  detached: "淡々とした 淡々と",
  dramatic: "芝居がかった 芝居がかって",
  earnest: "真剣な 真剣に",
  emotional: "感情のこもった 感情を込めて",
  excited: "興奮した 興奮して",
  exhausted: "疲れ切った 疲れ切って",
  expressive: "表情豊かな 表情豊かに",
  faint: "かすかな かすかに",
  formal: "改まった 改まって",
  gentle: "優しい 優しく",
  grave: "厳かな 厳かに",
  heavy: "重い 重々しく",
  "high-pitched": "甲高い 甲高い声で",
  hushed: "声をひそめた 声をひそめて",
  light: "軽い 軽く",
  long: "長い 長く",
  loud: "大きな 大きく",
  low: "低い 低い声で",
  measured: "一語ずつ区切った 一語ずつ区切って",
  nasal: "鼻にかかった 鼻にかけて",
  nervous: "緊張した 緊張して",
  neutral: "中立的な 中立的に",
  ominous: "不吉な 不吉な調子で",
  panicked: "慌てた 慌てて",
  quick: "素早い 素早く",
  quiet: "静かな 静かに",
  ragged: "荒い 荒く",
  relieved: "安堵の ほっとして",
  serious: "まじめな まじめに",
  shaky: "震えた 震えながら",
  sharp: "鋭い 鋭く",
  sleepy: "眠そうな 眠そうに",
  soft: "小さな 小さく",
  startled: "びくっとした びくっとして",
  stifled: "押し殺した 押し殺すように",
  strained: "苦しげな 苦しげに",
  tense: "張り詰めた 張り詰めた調子で",
  trembling: "震える 震え声で",
  warm: "温かい 温かく",
  weary: "疲れた 疲れた調子で",
};
const sounds = {
  breath: "息",
  chuckle: "含み笑い 笑う 笑って",
  cough: "咳 咳をする",
  hum: "鼻歌 鼻歌を歌う",
  groan: "うめき声 うめく",
  inhalation: "吸い込み",
  panting: "息切れ",
  shout: "叫び声 叫ぶ",
  sobbing: "むせび泣き",
  scream: "悲鳴 悲鳴を上げる",
  pause: "間 一拍置く",
  cry: "泣き声",
  exhalation: "呼気",
  exhale: "吐息 息を吐く 息を吐いて",
  gasp: "息をのむ音 息をのむ 息をのんで",
  giggle: "くすくす笑い くすくす笑う",
  grunt: "うなり声",
  inhale: "吸気 息を吸う 息を吸って",
  laugh: "笑い声 声を出して笑う",
  sigh: "ため息 ため息をつく ため息をついて",
  sob: "すすり泣き すすり泣く",
  whimper: "弱々しい泣き声",
};
const delivery = {
  tone: "口調",
  voice: "声",
  delivery: "話し方",
  narration: "語り 語る 語って",
  reading: "朗読 朗読する",
  recitation: "詠唱 唱える",
  whisper: "囁き声 囁く",
};
const directions = {
  accusatory: "責めるように 非難がましく",
  admiring: "感心して 感嘆して",
  agitated: "動揺して",
  apologetic: "申し訳なさそうに",
  arrogant: "傲慢に 偉そうに",
  assertive: "きっぱりと",
  baffled: "面食らって",
  bitter: "苦々しく",
  boastful: "自慢げに",
  bored: "退屈そうに",
  cautious: "用心深く 慎重に 慎重な口調で",
  commanding: "命令口調で",
  conspiratorial: "密談するように",
  contemptuous: "軽蔑して",
  curious: "興味津々で",
  cynical: "冷笑的に",
  dazed: "呆然と",
  deadpan: "真顔で 無表情に",
  defiant: "反抗的に",
  desperate: "必死に",
  determined: "決意を込めて",
  dignified: "威厳をもって",
  disappointed: "がっかりして",
  disgusted: "うんざりした声で",
  doubtful: "疑わしげに",
  eerie: "不気味に",
  encouraging: "励ますように",
  envious: "羨ましそうに",
  formal: "かしこまって",
  frantic: "取り乱して",
  frustrated: "もどかしそうに",
  grateful: "感謝を込めて",
  haughty: "高慢に",
  hopeful: "期待を込めて",
  impatient: "じれったそうに",
  incredulous: "信じられない様子で",
  indignant: "憤慨して",
  timid: "気圧されて",
  irritated: "いらいらして",
  melancholic: "物憂げに",
  menacing: "威嚇するように",
  mischievous: "いたずらっぽく",
  mocking: "からかうように",
  monotone: "一本調子で",
  mysterious: "謎めいた口調で",
  nostalgic: "懐かしそうに",
  ominous: "不穏な調子で 不吉な口調で 禍々しく まがまがしく",
  panicked: "パニックになって",
  persuasive: "説得するように",
  proud: "誇らしげに",
  questioning: "問いかけるように",
  regretful: "後悔しながら",
  resigned: "諦めたように",
  sarcastic: "皮肉っぽく 皮肉を込めて 嘲るように",
  scolding: "叱りつけるように",
  solemn: "厳粛に 厳かに おごそかに",
  suspicious: "怪しんで",
  triumphant: "勝ち誇って",
};
export const catalogCues = new Map();
export const catalogEvents = new Set();

function register(tag, words, event) {
  const value = `[${tag}]`;
  for (const word of words)
    if (!catalogCues.has(word)) catalogCues.set(word, value);
  if (event) catalogEvents.add(value);
}

// The key preserves the sound/action and all requested qualities. Sorting
// only modifiers permits Japanese word order without interchanging events.
const qualityWords = new Map();
const headWords = new Map();
function indexWords(index, concept, words) {
  for (const word of words.split(" ")) index.set(word, concept);
}
for (const [concept, words] of Object.entries(modifiers))
  indexWords(qualityWords, concept, words);
for (const [concept, words] of Object.entries({ ...sounds, ...delivery }))
  indexWords(headWords, concept, words);
for (const [concept, words] of Object.entries({
  breathy: "息まじり 息まじりに 息混じりで 息まじりで 息を混ぜて 息を交えて",
  quiet: "しずかに 静かめに",
  soft: "ちいさく 小さめに そっと",
  faint: "微かな 微かに かすかに",
  nervous: "緊張気味に 緊張しながら",
  weary: "くたびれた調子で",
  quick: "すばやく",
  brief: "短めに",
  trembling: "震えるように 声を震わせて",
  relieved: "ほっとしたように",
}))
  indexWords(qualityWords, concept, words);
for (const [concept, words] of Object.entries({
  sigh: "溜息 溜め息 溜息をつく 溜息をついて 溜め息をついて ため息をつきながら",
  gasp: "息を呑む 息を吞む 息を呑んで はっと息をのむ",
  chuckle: "小さく笑う くすっと笑う くすっと笑って",
  narration: "ナレーション なれーしょん 語りかける",
  laugh: "笑いながら 声を出して笑って",
}))
  indexWords(headWords, concept, words);
const tierTags = [...tiers["1"], ...tiers["2"]];
for (const tag of tierTags) {
  const tokens = tag.split(" ");
  const head = tokens.pop();
  const event = Object.hasOwn(sounds, head);
  if (Object.hasOwn(directions, tag))
    register(tag, directions[tag].split(" "), event);
  const endings = event ? sounds[head] : delivery[head];
  if (!endings || !tokens.every((token) => Object.hasOwn(modifiers, token)))
    continue;
  const descriptions = tokens.map((token) => modifiers[token].split(" "));
  const phrases = endings.split(" ").map((ending, index) => {
    const prefix = descriptions
      .map(([adjective, adverb], i) =>
        index === 0 && i === descriptions.length - 1 ? adjective : adverb,
      )
      .join("");
    return prefix + ending;
  });
  register(tag, phrases, event);
}

// Include a usable Japanese direction for every entry, even when its English
// wording describes a sequence, a transition, or another non-compositional idiom.
const soundHeads = new Set(
  Object.keys(sounds).concat(
    "breathing breaths gasps groans grunts hums intake moan moans murmurs scoff shriek sighs smack sniffs sobs squeak squeal whimpers yelp vowel vowels vocalization vocalizations".split(
      " ",
    ),
  ),
);
for (const [tag, jp] of Object.entries(labels)) {
  const last = tag
    .split(/ (?:of|with|into) /, 1)[0]
    .split(" ")
    .at(-1);
  register(
    tag,
    [jp],
    soundHeads.has(last) && !tag.startsWith("speaking through "),
  );
}

export const lookupV5Description = createTagMatcher(
  qualityWords,
  headWords,
  Object.entries(directions).flatMap(([tag, words]) =>
    words.split(" ").map((word) => [word, tag]),
  ),
);
