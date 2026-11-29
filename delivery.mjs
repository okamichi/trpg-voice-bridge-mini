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
// it stands in the text. Chosen from Drama-3-Japanese's TAG_LIST; 緊張 and 自信
// are not in it and are written as the list writes its other cues.
export const DELIVERY_DRAMA_TAGS = Object.freeze({
  通常: "",
  喜び: "[喜びを込めて]",
  怒り: "[怒りを込めて]",
  悲しみ: "[悲しげに]",
  驚き: "[驚いて]",
  心配: "[心配そうに]",
  緊張: "[緊張して]",
  安堵: "[安堵して]",
  自信: "[自信たっぷりに]",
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

// A cue in square brackets, written in half-width or full-width ones: a
// Japanese input method gives ［］ as readily as [].
export const SQUARE_CUE = /[\[［](感情|演技)[:：]([^\[\]［］\r\n]*)[\]］]/;

// family is the model's, as voiceConstraints() gives it: Drama 3 gets its
// tags in place of the emoji, any other （…） and a full-width ［…］ as the
// […] it reads as a cue, and its caption without labels, joined with "、".
// Both tables hold the same shorthand.
export function parseDelivery(text, { family } = {}) {
  const drama = family === "drama3";
  const cues = drama ? DELIVERY_DRAMA_TAGS : DELIVERY_EMOJI;
  const instructions = [];
  let input = text
    .replace(
      new RegExp(`${SQUARE_CUE.source}|（([^（）\\r\\n]*)）`, "g"),
      (tag, squareKind, squareRaw, roundRaw) => {
        let kind = squareKind;
        let raw = squareRaw;
        if (roundRaw !== undefined) {
          const explicit = /^(感情|演技)[:：](.*)$/.exec(roundRaw.trim());
          if (explicit) {
            [, kind, raw] = explicit;
          } else {
            raw = roundRaw.trim();
            // Only known shorthand is special; ordinary parenthetical dialogue
            // stays spoken. Drama 3 reads any cue in square brackets where it
            // stands, so for it every other parenthesis becomes one.
            if (!Object.hasOwn(cues, raw)) {
              const cue = raw.replace(/[\[\]［］]/g, "").trim();
              return drama && cue && [...cue].length <= 100 ? `[${cue}]` : tag;
            }
            kind = "感情";
          }
        }
        const value = raw.trim();
        if (!value || [...value].length > 100)
          throw new Error("感情・演技指示は1～100文字で指定してください");
        if (Object.hasOwn(cues, value)) return cues[value];
        // Arbitrary descriptions affect the whole utterance's caption. They do not
        // split speech or replace the character's base identity / seed. Drama 3
        // reads the caption as a cue, which goes without the label.
        const words = value.replace(/[。．.\s]+$/u, "");
        instructions.push(drama ? words : `${kind}: ${words}`);
        return "";
      },
    )
    .trim();
  if (/(?:\[|［|（)\s*(?:感情|演技)[:：]/.test(input))
    throw new Error("感情・演技指示の閉じカッコを確認してください");
  // Drama 3 learned its cues in half-width brackets; speech.cpp passes the
  // text to it as it is.
  if (drama) input = input.replace(/［([^［］\r\n]*)］/g, "[$1]");
  if (!input) throw new Error("読み上げる本文がありません");
  // Joined with "/", as the voice description and the direction are.
  const caption = instructions.filter(Boolean).join(drama ? "、" : "/");
  if ([...caption].length > 200)
    throw new Error("発言の演技指示は合計200文字以下にしてください");
  return { input, caption };
}
