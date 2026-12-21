import { cueExamples } from "../src/irodori-v5-cues.mjs";
import { DELIVERY_DRAMA_TAGS, DELIVERY_EMOJI } from "../delivery.mjs";

export const README_URL =
  "https://github.com/okamichi/trpg-voice-bridge-mini#readme";

// The emotion words, with the ones that share a cue shown together:
// 喜び😆 … 囁き・ささやき・小声👂 … 間⏸️, or for Drama 3 the tag each
// becomes: 喜び→`[喜びを込めて]` … Made from the tables delivery.mjs reads,
// so a word added there appears here too. family is the model's, as
// voiceConstraints() gives it.
export function emotionWords(family) {
  if (family === "irodori-v5") return cueExamples.join("・");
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
// a speed nor the CFG or the boost: what it is told to differs. tuning says
// whether a v5 model takes the step count and the CFG, as v5Tuning() gives it.
const texts = (drama, v5, tuning = { steps: true, cfg: true }) => ({
  start: [
    "## TRPG Voice Bridge Mini の使い方",
    "1. Discordで、ボイスチャンネルに入ります。",
    "2. テキストチャンネルで `/bridge join` を実行します。Botが同じボイスチャンネルに入り、読み上げを始めます。通知は、このテキストチャンネルに出ます。",
    "3. ChromeでVTTを開き、Collectorで「このタブを接続」を押します。初めてのときは、2のテキストチャンネルに出る「承認」を押します。",
    "4. キャラの声を作ります（`/bridge help topic:声`）。声のあるキャラがVTTのチャットで発言すると、その声で読み上げます。",
    "5. 終わったら `/bridge leave` を実行します。",
    "",
    "**コマンド**",
    "- `/bridge join`：読み上げを始めます",
    "- `/bridge leave`：読み上げを止めて退出します",
    "- `/bridge voice`：キャラの声を作ります。説明を省くと、今の声を修正するか、新しく作るかを選べます",
    ...(v5
      ? [
          "- `/bridge import`：ブラウザの声づくりで作った声（`.tvoice`）を登録します。`/bridge join` を実行した人が使います",
          "- プレイヤーは、このテキストチャンネルで Mini の Bot をメンションし、`.tvoice` を1件添付して送ると、声を届けられます。`/bridge join` を実行した人が「確認する」で聴いてから登録します",
        ]
      : []),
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
    "- `（ブリッジ声登録）`：説明を省くと、`/bridge join` を実行したテキストチャンネルに「新しく声を作る」ボタンが出ます。声があるキャラなら「声を修正」も出ます。押した人だけに見える画面で作ります。やめるときは「キャンセル」。",
    "- `（ブリッジ声削除）`：そのキャラの声を外します。",
    "",
    "Discordからも作れます。",
    `- \`/bridge voice\`：キャラ名と声の説明を入れて作ります。まだ発言していないキャラの声も作れます。説明を省くと、上と同じボタンが出ます（声がなければ、${v5 ? "説明を決める画面" : "説明の入力欄"}が開きます）。`,
    "- `/bridge list`：一覧から選んで、声を修正したり新しく作ったりできます。",
    "",
    "**声づくりの画面**",
    "押した人だけに見えます。最後の操作から10分で終わります。",
    ...(v5
      ? [
          "- 新しく声を作る：声の説明を入力するか、声の高さと響きを選んで決めると、すぐ1案を作ります。LLMが使えるときは「LLM補助」でキャラを説明して決めることもできます。",
          "- 声を修正：今の声（参照音声）のまま始めます。",
          "- 声の説明には誰の声か（年齢・性別・声の質）、話し方にはどう話すか（明るく、囁いて など）を書きます。話し方は、声を作るときにも、チャットの読み上げにも使います。投稿の先頭に演技の指定があれば、その投稿だけそちらを使います。",
          `- ［別の候補］で声を変え、［前の候補］で1つ前に戻せます。［基本設定］で声の説明・話し方・試聴するセリフ・話す速度（0.8〜1.2）${tuning.cfg ? "、［詳細設定］でCFG" : ""}を変えると、すぐ作り直します。${untuned(tuning)}`,
          "- ゲームのセリフは、声を作ったときのseedで読みます。［基本設定］の「ゲームのセリフを読むseed」で「毎回ランダム」を選ぶと、セリフごとに違うseedで読みます（声の質が変わることがあります）。この画面の試聴と［別のセリフ］は、いつも候補のseedで読みます。",
          "- ［別のセリフ］で、同じ声のまま演技を付けたセリフを試せます。［参照音声から選択］［キャラの声から選択］で、作ってある声も使えます。［LLM修正補助］（LLMが使えるとき）は、希望を書くとLLMが設定を変えます。",
          "- 気に入ったら［決定］で登録します。",
        ]
      : [
          "- 新しく声を作る：声の説明（誰の声か・どう話すか）を入れて作ります。声を修正：今の声のまま始めます。",
          "- ［別の候補］で声を変え、［前の候補］で1つ前に戻せます。",
          drama
            ? "- 基本設定：声の説明・試聴するセリフ"
            : "- 基本設定：声の説明・話す速度・試聴するセリフ",
          ...(drama ? [] : ["- 詳細設定：CFG、感情ブースト"]),
          "- ［キャラの声から選択］［参照音声から選択］で、作ってある声も使えます。",
          "- 気に入ったら［決定］で登録します。",
          ...(drama
            ? [
                "- 決定したときの試聴のセリフは、その声の読み上げ文として覚えます。セリフのとおりに話している候補で決めてください。",
                "- 説明から作る声は、決定したときの試聴の話し方で、どのセリフも話します。抑揚のあるセリフで試聴してください。落ち着いたセリフで決めると、棒読みに聞こえやすくなります。",
              ]
            : []),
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

// What a v5 model leaves out, said once, or "" when it takes both.
function untuned({ steps, cfg }) {
  const out = [
    ...(steps ? [] : ["生成ステップ数"]),
    ...(cfg ? [] : ["効き具合（CFG）"]),
  ];
  return out.length ? `${out.join("と")}は、このモデルでは使いません。` : "";
}

// family is the model's, as voiceConstraints() gives it, and tuning what a v5
// model takes, as v5Tuning() gives it.
export function helpText(topic = "start", { family, tuning } = {}) {
  const all = texts(family === "drama3", family === "irodori-v5", tuning);
  if (family === "irodori-v5") {
    all.emotion = [
      "## 感情や演技を付ける",
      "門は閉まりました。`（囁き）裏口へどうぞ。（通常）`明朝またお越しください。",
      "「囁き」から「通常」までの部分を囁きます。「早口」「ゆっくり」も同じように使えます。",
      "`（演技：平静を装い、語尾だけ震わせる）` のような自由文は、発言全体の話し方を指定します。",
      "`待って。（ため息）私が行きます。` のように、笑い・ため息・間は入れたい場所に書きます。",
      "`（泣きながら）` `（息まじりに小さく笑う）` `（呪文を唱える）` も演技として使えます。",
      "指示は全角の丸カッコで書きます。先頭の演技指定を省くと、声の話し方を使います。囁きは次の指示で終わります。`（間、囁き）` のように続けて指定できます。角括弧・山括弧は引用として、絵文字や未知の丸カッコは本文として扱います。",
      "言い換えや活用も使えます。`（囁いて）` と `（少し声をひそめながら）` は同じ囁きです。`（疲れてため息）` は、ため息のあと疲れた調子になります。否定形は本文に残ります。",
      "`（笑いをこらえて）本当に？` は `[stifled laugh]本当に？` としてTTSに送ります。",
      emotionWords(family),
    ];
  }
  return [...(all[topic] ?? all.start), footer].join("\n");
}
