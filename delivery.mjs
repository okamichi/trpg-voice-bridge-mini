// These aliases use the v4-Large checkpoint's EMOJI_ANNOTATIONS.md.
// Keep native emoji in the input: they are model conditioning, not spoken labels.
export const DELIVERY_EMOJI = Object.freeze({
  通常: "",
  喜び: "😆",
  怒り: "😠",
  悲しみ: "😭",
  驚き: "😲",
  心配: "😟",
  緊張: "😰",
  安堵: "😌",
  自信: "😎",
  照れ: "🫣",
  囁き: "👂",
  ささやき: "👂",
  小声: "👂",
  優しく: "🫶",
  笑い: "🤭",
  ため息: "😮‍💨",
  早口: "⏩",
  ゆっくり: "🐢",
  叫び: "😱",
  眠そう: "😪",
  懇願: "🙏",
  ナレーション: "📖",
  間: "⏸️",
});

// The same shorthand for Drama 3, which reads a cue in square brackets where
// it stands in the text. Every tag is one of Drama-3-Japanese's TAG_LIST.md.
export const DELIVERY_DRAMA_TAGS = Object.freeze({
  通常: "",
  喜び: "[喜びを込めて]",
  怒り: "[怒りを込めて]",
  悲しみ: "[悲しげに]",
  驚き: "[驚いて]",
  心配: "[心配そうに]",
  緊張: "[慌てて]",
  安堵: "[安堵して]",
  自信: "[得意げに]",
  照れ: "[照れながら]",
  囁き: "[囁き]",
  ささやき: "[囁き]",
  小声: "[囁き]",
  優しく: "[優しく]",
  笑い: "[笑い]",
  ため息: "[ため息]",
  早口: "[早口で]",
  ゆっくり: "[ゆっくりと]",
  叫び: "[叫び]",
  眠そう: "[眠そうに]",
  懇願: "[懇願するように]",
  ナレーション: "[ナレーション]",
  間: "[少し間を置いて]",
});

// Irodori's emoji as Drama 3's tags, every one from Drama-3-Japanese's
// TAG_LIST.md and none from its NSFW tags. An emoji the shorthand uses gets
// that word's tag, so （笑い） and 🤭 are one cue; any other the tag nearest
// its meaning in Irodori's EMOJI_ANNOTATIONS.md, which a few have no closer
// tag for: 🥤 swallowing, 🎵 humming and 👃 sniffing. 🥺 and 🥹 are read as
// tears, and 💦, which that file does not describe, as hurry. Irodori's other
// emoji, and any emoji not its own, go as they are.
export const DRAMA_EMOJI_TAGS = Object.freeze({
  "👂": "[囁き]",
  "😮‍💨": "[ため息]",
  "⏸️": "[少し間を置いて]",
  "🤭": "[笑い]",
  "🥵": "[うめき声]",
  "📢": "[エコー]",
  "😏": "[からかうように]",
  "🥺": "[泣きそうに]",
  "🌬️": "[息切れ]",
  "😮": "[息をのむ]",
  "👅": "[水音]",
  "💋": "[リップノイズ]",
  "🫶": "[優しく]",
  "😭": "[悲しげに]",
  "😱": "[叫び]",
  "😪": "[眠そうに]",
  "😴": "[寝言]",
  "⏩": "[早口で]",
  "📞": "[電話越しに]",
  "🐢": "[ゆっくりと]",
  "🥤": "[唾液の音]",
  "🤧": "[咳き込みながら]",
  "😒": "[舌打ち]",
  "😰": "[慌てて]",
  "😆": "[喜びを込めて]",
  "💥": "[勢いよく]",
  "😠": "[怒りを込めて]",
  "😲": "[驚いて]",
  "🥱": "[あくび]",
  "😖": "[苦しげに]",
  "😟": "[心配そうに]",
  "🫣": "[照れながら]",
  "🙄": "[呆れたように]",
  "😊": "[楽しげに]",
  "😎": "[得意げに]",
  "👌": "[相槌]",
  "🙏": "[懇願するように]",
  "🥴": "[酔っ払って]",
  "🎵": "[歌うように]",
  "🤐": "[口を塞がれて]",
  "😌": "[安堵して]",
  "🤔": "[疑問の声]",
  "💪": "[力を込めて]",
  "👃": "[鼻をすする音]",
  "📖": "[ナレーション]",
  "💦": "[焦って]",
  "🥹": "[泣きそうに]",
});

// A cue in square brackets, written in half-width or full-width ones: a
// Japanese input method gives ［］ as readily as [].
export const SQUARE_CUE = /[\[［](感情|演技)[:：]([^\[\]［］\r\n]*)[\]］]/;

// A cue in round brackets, written in full-width or half-width ones, the two
// of a pair alike or not: an input method switches between them unasked.
export const ROUND_CUE = /[（(]([^（）()\r\n]*)[）)]/;

// family is the model's, as voiceConstraints() gives it. Both tables hold
// the same shorthand.
export function parseDelivery(text, { family } = {}) {
  return family === "drama3" ? dramaDelivery(text) : irodoriDelivery(text);
}

// Irodori reads emoji in the text and takes its directions as instructions:
// shorthand becomes an emoji where it stands, and （演技:…） or （感情:…）, in
// either bracket, goes to the caption with its label. Any other bracket is
// spoken.
function irodoriDelivery(text) {
  const instructions = [];
  const input = text
    .replace(
      new RegExp(`${SQUARE_CUE.source}|${ROUND_CUE.source}`, "g"),
      (tag, squareKind, squareRaw, roundRaw) => {
        let kind = squareKind;
        let raw = squareRaw;
        if (roundRaw !== undefined) {
          const explicit = /^(感情|演技)[:：](.*)$/.exec(roundRaw.trim());
          if (explicit) {
            [, kind, raw] = explicit;
          } else {
            raw = roundRaw.trim();
            // Only known shorthand is special; ordinary parenthetical dialogue stays spoken.
            if (!Object.hasOwn(DELIVERY_EMOJI, raw)) return tag;
          }
        }
        const value = raw.trim();
        if (!value || [...value].length > 100)
          throw new Error("感情・演技指示は1～100文字で指定してください");
        if (Object.hasOwn(DELIVERY_EMOJI, value)) return DELIVERY_EMOJI[value];
        // Arbitrary descriptions affect the whole utterance's caption. They do not
        // split speech or replace the character's base identity / seed.
        instructions.push(`${kind}: ${value.replace(/[。．.\s]+$/u, "")}`);
        return "";
      },
    )
    .trim();
  if (/(?:\[|［|（|\()\s*(?:感情|演技)[:：]/.test(input))
    throw new Error("感情・演技指示の閉じカッコを確認してください");
  if (!input) throw new Error("読み上げる本文がありません");
  // Joined with "/", as the voice description and the direction are.
  const caption = instructions.join("/");
  if ([...caption].length > 200)
    throw new Error("発言の演技指示は合計200文字以下にしてください");
  return { input, caption };
}

// Letters a Japanese cue is written in. ー and ・ are of no script, so a
// bracket of them alone holds none.
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

// An emoji with its variation selector or skin tone dropped, which a keyboard
// adds or leaves out.
const emojiKey = (emoji) => emoji.replace(/[️\u{1F3FB}-\u{1F3FF}]/gu, "");
const DRAMA_EMOJI = new Map(
  Object.entries(DRAMA_EMOJI_TAGS).map(([emoji, tag]) => [
    emojiKey(emoji),
    tag,
  ]),
);
// The longest first, so that 😮‍💨 is not taken for 😮.
const DRAMA_EMOJI_PATTERN = new RegExp(
  `(?:${[...DRAMA_EMOJI.keys()].sort((a, b) => b.length - a.length).join("|")})\\uFE0F?[\\u{1F3FB}-\\u{1F3FF}]?`,
  "gu",
);

// Drama 3 reads its directions from the text alone, a cue in half-width
// square brackets where it stands. Shorthand in round brackets becomes its
// tag, any other round bracket with Japanese in it a tag of its words, and
// Irodori's emoji their tags; a full-width ［…］ goes as […]. A round bracket
// without Japanese, such as （Verakia） or (1d20+5), is spoken. 「演技:」 and
// 「感情:」 mean nothing to it, so nothing goes to the caption.
function dramaDelivery(text) {
  const input = text
    .replace(new RegExp(ROUND_CUE.source, "g"), (tag, raw) => {
      const words = raw.trim();
      if (Object.hasOwn(DELIVERY_DRAMA_TAGS, words))
        return DELIVERY_DRAMA_TAGS[words];
      const cue = words.replace(/[\[\]［］]/g, "").trim();
      return JAPANESE.test(cue) && [...cue].length <= 100 ? `[${cue}]` : tag;
    })
    .replace(DRAMA_EMOJI_PATTERN, (emoji) => DRAMA_EMOJI.get(emojiKey(emoji)))
    // Drama 3 learned its cues in half-width brackets; speech.cpp passes the
    // text to it as it is.
    .replace(/［([^［］\r\n]*)］/g, "[$1]")
    .trim();
  if (!input) throw new Error("読み上げる本文がありません");
  return { input, caption: "" };
}
