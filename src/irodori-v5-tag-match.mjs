// A complete tag or an ordered sequence of sounds keeps its own entry.
// For a description of ONE head, only the modifying qualities may trade places.
import labels from "./irodori-v5-ja.json" with { type: "json" };
import tiers from "./irodori-v5-tags.json" with { type: "json" };

export const normalizeCue = (text) =>
  text
    .normalize("NFKC")
    .trim()
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const relations = new Set(
  "and yet with in for into at through of by to".split(" "),
);
// An adverb and its adjective describe the same quality. Only modifiers
// receive this normalization; the main action and the order of events matter.
const adverbs = new Map(
  Object.entries({
    gently: "gentle",
    quietly: "quiet",
    breathily: "breathy",
    softly: "soft",
    sharply: "sharp",
    slowly: "slow",
    sleepily: "sleepy",
    shyly: "shy",
    sadly: "sad",
    excitedly: "excited",
    calmly: "calm",
    weakly: "weak",
    reluctantly: "reluctant",
    playfully: "playful",
    eagerly: "eager",
    fondly: "fond",
    brightly: "bright",
    deeply: "deep",
    slightly: "slight",
    mildly: "mild",
    faintly: "faint",
    lightly: "light",
    warmly: "warm",
    sternly: "stern",
    hesitantly: "hesitant",
    wryly: "wry",
  }),
);
const meaningKey = (head, modifiers) =>
  [head, ...modifiers.map((m) => adverbs.get(m) ?? m).toSorted()].join("|");

function variants(label) {
  const words = [label];
  if (label.endsWith("ように"))
    words.push(label.slice(0, -1) + "な", label.slice(0, -1) + "な声で");
  if (label.endsWith("気味に")) words.push(label.slice(0, -1));
  if (label.endsWith("そうに") || label.endsWith("げに")) {
    words.push(
      label.slice(0, -1),
      label.slice(0, -1) + "な",
      label.slice(0, -1) + "な声で",
    );
  }
  if (label.endsWith("的に")) words.push(label.slice(0, -1) + "な");
  return words;
}

// Object + predicate and attributive predicate + object share the same
// relation. The concept alternatives are resolved against the actual catalog.
const effort = /^(?:必死に|ぐっと|なんとか|懸命に)/u;
const speechEnding = /(?:話しながら|話す|話して|喋る|しゃべる)$/u;
const suppressions = new Set();
for (const [stems, endings] of [
  [
    ["こらえ", "堪え", "抑え", "おさえ", "押さえ"],
    ["る", "て", "た", "つつ", "ながら"],
  ],
  [
    ["我慢", "がまん", "抑制"],
    ["する", "して", "した", "しつつ", "しながら"],
  ],
  [
    ["かみ殺", "噛み殺", "押し殺"],
    ["す", "して", "した", "しつつ", "しながら"],
  ],
])
  for (const stem of stems)
    for (const end of endings) suppressions.add(stem + end);

function suppressedTag(text, heads) {
  const speech = speechEnding.exec(text);
  const body = (speech ? text.slice(0, speech.index) : text).replace(
    effort,
    "",
  );
  // In 息をのむのをこらえる the final を links the object to the predicate.
  const at = body.lastIndexOf("を");
  let head;
  if (at > 0 && suppressions.has(body.slice(at + 1).replace(effort, ""))) {
    head = heads.get(body.slice(0, at).replace(/(?:の|こと)$/u, ""));
  } else {
    // Relative clause: the predicate precedes its noun in こらえた笑い声.
    const relative = /^(.{1,8}?た)(.+)$/u.exec(body);
    if (relative && suppressions.has(relative[1]))
      head = heads.get(relative[2]);
  }
  if (!head) return;
  const noun = head === "laugh" ? "laughter" : head;
  const candidates = speech
    ? [`speaking through suppressed ${noun}`]
    : [`stifled ${head}`, `restrained ${head}`, `suppressed ${noun}`];
  return candidates.find((tag) => Object.hasOwn(labels, tag));
}

// Move a quality outside its verb phrase without discarding its object:
// 息を静かに吸う → 静かに + 息を吸う. Only a known complete verb phrase is accepted.
function objectDescription(text, heads, qualities, index) {
  const at = text.indexOf("を");
  if (at < 1) return;
  const object = text.slice(0, at + 1);
  const rest = text.slice(at + 1);
  for (let i = 1; i < rest.length; i++) {
    const quality = qualities.get(rest.slice(0, i));
    if (!quality) continue;
    const head = heads.get(object + rest.slice(i));
    if (!head) continue;
    const tag = index.get(meaningKey(head, [quality]));
    if (tag) return tag;
  }
}

export function createTagMatcher(qualityWords, headWords, cueAliases) {
  const heads = new Map();
  const qualities = new Map();
  const index = new Map();
  const put = (map, label, concept) => {
    for (const word of variants(normalizeCue(label))) {
      if (!map.has(word)) map.set(word, concept);
    }
  };
  for (const [jp, concept] of qualityWords) put(qualities, jp, concept);
  for (const [jp, concept] of headWords) put(heads, jp, concept);
  for (const [tag, jp] of Object.entries(labels)) {
    if (tag.includes(" ")) continue;
    put(heads, jp, tag);
    put(qualities, jp, tag);
  }
  for (const [jp, tag] of cueAliases) {
    if (!Object.hasOwn(labels, tag) || tag.includes(" ")) continue;
    put(qualities, jp, tag);
    put(heads, jp, tag);
  }
  // Nouns and nominalized verbs identify an action independently of how it
  // is performed (こらえる, 静かに, 震えながら, etc.).
  for (const [head, words] of Object.entries({
    laugh: "笑い 笑う 笑い声 わらい わらう",
    giggle: "くすくす笑う くすくす笑い",
    gasp: "息をのむ 息を呑む 息をのむ音",
    anger: "怒り 怒る 腹立ち 腹を立てる いかり おこる",
    cry: "泣く 泣き声",
    yawn: "あくび あくびする あくびをする",
  }))
    for (const word of words.split(" ")) heads.set(word, head);
  for (const tier of ["1", "2"]) {
    for (const tag of tiers[tier]) {
      const terms = tag.split(" ");
      if (terms.length < 2 || terms.some((t) => relations.has(t))) continue;
      const head = terms.pop();
      const key = meaningKey(head, terms);
      if (!index.has(key)) index.set(key, tag);
    }
  }
  // Reviewed senses from Japanese WordNet: each family shares its concept
  // in every catalog combination where this adjective or action occurs.
  for (const [concept, words] of Object.entries({
    quiet: "静やかに 静粛に 密やかに ひそやかに",
    cheerful: "明朗に 晴れ晴れと 快活に 朗らかに",
    calm: "泰然と 平静に 落ち着いて",
    cautious: "用心深く 慎重に",
    sad: "物悲しく 哀しげに 悲しげに",
    haughty: "高飛車に 横柄に 不遜に",
    stern: "厳格に 手厳しく",
    trembling: "打ち震えて ぶるぶると わなわなと",
  }))
    for (const word of words.split(" ")) put(qualities, word, concept);
  for (const [concept, words] of Object.entries({
    inhale: "息を吸う 息を吸い込む 息を吸い込んで",
    exhale: "息を吐く 息を吐いて 息を吐き出す",
    sigh: "溜息をついて ため息をついて 溜め息をつく",
  }))
    for (const word of words.split(" ")) put(heads, word, concept);
  const lengths = [
    ...new Set(Array.from(qualities.keys(), (s) => s.length)),
  ].sort((a, b) => b - a);
  return (text) => {
    const controlled =
      suppressedTag(text, heads) ??
      objectDescription(text, heads, qualities, index);
    if (controlled) return labels[controlled];
    const mods = [];
    let at = 0;
    while (at < text.length) {
      const head = heads.get(text.slice(at));
      if (head && mods.length) {
        const tag = index.get(meaningKey(head, mods));
        if (tag) return labels[tag];
      }
      const n = lengths.find(
        (n) => n <= text.length - at && qualities.has(text.slice(at, at + n)),
      );
      if (!n) return null;
      mods.push(qualities.get(text.slice(at, at + n)));
      at += n;
    }
    return null;
  };
}
