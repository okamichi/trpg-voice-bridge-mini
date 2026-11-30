import { DELIVERY_DRAMA_TAGS, DELIVERY_EMOJI } from "../delivery.mjs";

export const README_URL =
  "https://github.com/okamichi/trpg-voice-bridge-mini#readme";

// The emotion words, with the ones that share a cue shown together:
// 喜び😆 … 囁き・ささやき・小声👂 … 間⏸️, or for Drama 3 the tag each
// becomes: 喜び→`[喜びを込めて]` … Made from the tables delivery.mjs reads,
// so a word added there appears here too. family is the model's, as
// voiceConstraints() gives it.
export function emotionWords(family) {
  const drama = family === "drama3";
  const byCue = new Map();
  for (const [word, cue] of Object.entries(
    drama ? DELIVERY_DRAMA_TAGS : DELIVERY_EMOJI,
  ))
    if (cue) byCue.set(cue, [...(byCue.get(cue) ?? []), word]);
  return [...byCue]
    .map(([cue, words]) => `${words.join("・")}${drama ? `→\`${cue}\`` : cue}`)
    .join(" ");
}

// /bridge help topic:<name>. Each text stays within Discord's 2000
// characters; the test checks it.
export const HELP_TOPICS = [
  { name: "声", value: "voice" },
  { name: "感情", value: "emotion" },
  { name: "困ったとき", value: "trouble" },
];

const footer = `\n詳しい説明：<${README_URL}>`;

// Drama 3 reads a cue in square brackets where it stands, and takes neither
// a speed nor the CFG or the boost: what it is told to differs.
const texts = (drama) => ({
  start: [
    "## TRPG Voice Bridge Mini の使い方",
    "1. Discordで、ボイスチャンネルに入ります。",
    "2. テキストチャンネルで `/bridge join` を実行します。Botが同じボイスチャンネルに入り、読み上げを始めます。通知と声づくりの画面は、このテキストチャンネルに出ます。",
    "3. ChromeでVTTを開き、Collectorで「このタブを接続」を押します。初めてのときは、2のテキストチャンネルに出る「承認」を押します。",
    "4. キャラの声を作ります（`/bridge help topic:声`）。声のあるキャラがVTTのチャットで発言すると、その声で読み上げます。",
    "5. 終わったら `/bridge leave` を実行します。",
    "",
    "**コマンド**",
    "- `/bridge join`：読み上げを始めます",
    "- `/bridge leave`：読み上げを止めて退出します",
    "- `/bridge voice`：キャラの声を作ります。説明を省くと、今の声を直します",
    "- `/bridge list`：登録したキャラと声の一覧です。名前で絞り込めます",
    "- `/bridge help`：この説明です",
    "",
    "**ほかの説明**",
    "- `/bridge help topic:声`：声の作り方・直し方・外し方",
    "- `/bridge help topic:感情`：セリフに感情や演技を付ける書き方",
    "- `/bridge help topic:困ったとき`：うまく読み上げられないとき",
  ],
  voice: [
    "## キャラの声を作る",
    "VTTのチャットに、そのキャラとして書きます。",
    "- `（ブリッジ声登録）落ち着いた、やさしい女性の声。`：説明から声を作って、すぐに付けます。",
    "- `（ブリッジ声登録）`：説明を省くと、`/bridge join` を実行したテキストチャンネルに「声を作る」ボタンが出ます。試聴しながら作れます。",
    "- 声があるキャラで `（ブリッジ声登録）` だけを送ると、「今の声を直す」と「新しく作る」のボタンが出ます。やめるときは「キャンセル」。",
    "- `（ブリッジ声削除）`：そのキャラの声を外します。",
    "",
    "Discordからも作れます。",
    "- `/bridge voice`：キャラ名と声の説明を入れて作ります。まだ発言していないキャラの声も作れます。説明を省くと、今の声を直します。",
    "- `/bridge list`：一覧から選んで、声を直せます。",
    "",
    "**声づくりの画面**",
    ...(drama
      ? [
          "- 基本設定：声の名前・説明・試聴のセリフ",
          "- 詳細設定：seed（数字を変えると別の声）",
          "- 気に入ったら「この声に決定」を押します。画面は10分で使えなくなります。",
          "- 決定したときの試聴のセリフは、その声の読み上げ文として覚えます。セリフのとおりに話している候補で決めてください。",
          "- 説明から作る声は、決定したときの試聴の話し方で、どのセリフも話します。抑揚のあるセリフで試聴してください。落ち着いたセリフで決めると、棒読みに聞こえやすくなります。",
        ]
      : [
          "- 基本設定：声の名前・説明・話す速度・試聴のセリフ",
          "- 詳細設定：seed（数字を変えると別の声）、CFG、感情ブースト",
          "- 気に入ったら「この声に決定」を押します。画面は10分で使えなくなります。",
        ]),
    "",
    "**覚えておくこと**",
    "- 声はキャラの名前ごとに付きます。同じ名前なら、部屋やVTTが変わっても同じ声です。",
    "- 声のないキャラの発言は読み上げません。",
  ],
  emotion: drama
    ? [
        "## 感情や演技を付ける",
        "セリフの中に、丸カッコか角カッコで指示を書きます。丸カッコは全角でも半角でもかまいません。指示は読み上げません。",
        "```",
        "（怒り）ふざけるな！（間）……もういい。",
        "あははっ[笑い]、それ本当に言ってるの？",
        "（震える声で）誰か……いるの？（小さく笑って）なんてね。",
        "```",
        "**使える言葉と、置き換わるDrama 3の指示**",
        emotionWords("drama3"),
        "",
        "- ひらがな・カタカナ・漢字が入った丸カッコは、どんな言葉でもDrama 3の指示になり、書いた位置から効きます。上の言葉は、Drama 3の書き方に置き換えます。",
        "- `[笑い]` `[ため息]` のように、Drama 3の書き方で直接書くこともできます。角カッコは全角（`［笑い］`）でもかまいません。",
        "- Irodoriで指示になる絵文字も、Drama 3の指示に置き換えます（例：くすくす笑いの絵文字は `[笑い]`）。",
        "- 読ませたい言葉は、丸カッコに入れないでください。英字・数字・記号だけの丸カッコ（例：`（Verakia）` `(1d20+5)`）は、そのまま読み上げます。",
      ]
    : [
        "## 感情や演技を付ける",
        "セリフの中に、絵文字か丸カッコで指示を書きます。丸カッコは全角でも半角でもかまいません。丸カッコの指示は読み上げません。",
        "```",
        "（怒り）ふざけるな！（間）……もういい。",
        "😲えっ、本当に？",
        "（演技:震える声で、怯えながら）誰か……いるの？",
        "```",
        "**使える言葉と絵文字**",
        emotionWords(),
        "",
        "- `（演技:〜）` `（感情:〜）` と書くと、自由な文章で指示できます。発言全体に効きます。",
        "- 言葉や絵文字の指示は、書いた文にだけ効きます。長い発言で文ごとに変えられます。",
        "- 上の言葉でも「演技:」「感情:」付きでもない丸カッコ（例：`（小さく笑う）` `（Verakia）`）は、そのまま読み上げます。",
      ],
  trouble: [
    "## うまくいかないとき",
    "- **「先にボイスチャンネルに入ってから実行してください」**：自分がボイスチャンネルに入ってから `/bridge join` を実行します。",
    "- **「内蔵TTSの準備中です」**：起動した画面に「準備ができました」と出るまで待ちます。",
    "- **「通常のテキストチャンネルで実行してください」**：スレッドなどではなく、Botがメッセージを送れるテキストチャンネルで実行します。",
    "- **「承認できるのは /bridge join を実行した人だけです」**：`/bridge join` を実行した人が「承認」を押します。",
    "- **発言が読み上げられない**：そのキャラに声があるか、`/bridge list` で確かめます。",
    "- **長い発言**：100文字を超えると、文の終わりで分けて読みます。分け目に少し間が入ります。500文字を超える発言は読まず、`/bridge join` を実行したテキストチャンネルに知らせます。",
    "- **読み上げが止まった**：生成に時間がかかりすぎると、しばらく読み上げを止めます。止めたときと回復したときは、`/bridge join` を実行したテキストチャンネルに知らせます。",
    "- **`/bridge` のコマンドが出ない・古いまま**：Discordを再起動します（Botを変えたあとなど）。",
  ],
});

// family is the model's, as voiceConstraints() gives it.
export function helpText(topic = "start", { family } = {}) {
  const all = texts(family === "drama3");
  return [...(all[topic] ?? all.start), footer].join("\n");
}
