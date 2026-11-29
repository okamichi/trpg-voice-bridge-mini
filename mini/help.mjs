import { DELIVERY_EMOJI } from "../delivery.mjs";

export const README_URL =
  "https://github.com/okamichi/trpg-voice-bridge-mini#readme";

// The emotion words, with the ones that share an emoji shown together:
// 喜び😆 … 囁き・ささやき・小声👂 … 間⏸️. Made from DELIVERY_EMOJI, so a
// word added there appears here too.
export function emotionWords() {
  const byEmoji = new Map();
  for (const [word, emoji] of Object.entries(DELIVERY_EMOJI))
    if (emoji) byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), word]);
  return [...byEmoji]
    .map(([emoji, words]) => `${words.join("・")}${emoji}`)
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

const TEXTS = {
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
    "- 基本設定：声の名前・説明・話す速度・試聴のセリフ",
    "- 詳細設定：seed（数字を変えると別の声）、CFG、感情ブースト",
    "- 気に入ったら「この声に決定」を押します。画面は10分で使えなくなります。",
    "",
    "**覚えておくこと**",
    "- 声はキャラの名前ごとに付きます。同じ名前なら、部屋やVTTが変わっても同じ声です。",
    "- 声のないキャラの発言は読み上げません。",
  ],
  emotion: [
    "## 感情や演技を付ける",
    "セリフの中に、絵文字か、全角の丸カッコで指示を書きます。丸カッコの指示は読み上げません。",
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
};

export function helpText(topic = "start") {
  return [...(TEXTS[topic] ?? TEXTS.start), footer].join("\n");
}
