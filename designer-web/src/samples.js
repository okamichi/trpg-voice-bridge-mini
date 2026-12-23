// The examples under サンプルを使う（設定例）: what each puts into the form. A sample
// without a seed leaves the seed empty, so that every press makes new voices.
export const SAMPLES = [
  {
    characterName: "メリッサ",
    caption:
      "若く透明感のある女性の声。優しく清楚な中高音で、芯の強さを感じる。",
    line: "大丈夫です。女神のご加護がありますから。さあ、一緒に行きましょう！",
    sampleStyle:
      "前半は穏やかに安心させるように話し、後半は明るく前向きに誘うように話す。",
    style: "穏やかで優しく、清楚に話す自然な会話調。芯の強さを感じさせる。",
    seed: 12347,
  },
  {
    characterName: "元気な少女",
    caption:
      "10代後半の元気な少女の声。明るく高めで、はきはきと弾むように話す。",
    line: "やったあ！ねえねえ、次はどこへ冒険に行くの？",
    sampleStyle:
      "前半は飛び上がるように喜び、後半はわくわくしながら身を乗り出して尋ねる。",
    style:
      "明るく元気に、弾むような調子で話す自然な会話調。好奇心いっぱいで、感情を素直に出す。",
    seed: 3730449679,
  },
  {
    characterName: "ベテラン戦士",
    caption:
      "渋い低音の年配の男性の声。少しかすれていて、落ち着いた重みがある。",
    line: "慌てるな。敵の動きをよく見て、俺の合図で飛び出せ。",
    sampleStyle:
      "前半は低く落ち着いた声で制し、後半は声を抑えたまま力強く指示する。",
    style:
      "低く落ち着いて、短く言い切るように話す。ぶっきらぼうだが、仲間への気づかいがにじむ。",
    seed: 4224726635,
  },
  {
    characterName: "謎めいた魔女",
    caption:
      "艶のある低めの大人の女性の声。余裕があり、ゆっくりとささやくように話す。",
    line: "あら、こんな森の奥までよく来たわね。何がお望みかしら？",
    sampleStyle:
      "前半は少し驚いたように、後半は微笑みながら、相手を試すようにゆっくりと尋ねる。",
    style:
      "ゆっくりと、余裕のある艶っぽい調子で話す。どこか秘密めいて、相手をからかうような含みがある。",
    seed: 3690109827,
  },
];

// The form's text fields for a sample, every one of them given.
export const sampleFields = (s) => ({
  characterName: s.characterName,
  voiceName: s.characterName,
  caption: s.caption,
  line: s.line,
  sampleStyle: s.sampleStyle ?? "",
  style: s.style ?? "",
  seed: s.seed ? String(s.seed) : "",
});

// Whether using a sample would lose something the user wrote: not when the
// form is as it first opens (empty but for the line), nor when it still
// holds a sample unchanged.
export function hasOwnInput(form, defaultLine) {
  const same = (want) =>
    Object.entries(want).every(([k, v]) => form[k].trim() === v);
  const empty = sampleFields({ characterName: "", caption: "", line: "" });
  return ![
    empty,
    { ...empty, line: defaultLine },
    ...SAMPLES.map(sampleFields),
  ].some(same);
}
