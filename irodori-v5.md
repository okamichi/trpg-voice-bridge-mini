# Irodori-TTS v5 を使う（試験的）

[Irodori-TTS-v5-Small](https://huggingface.co/Aratako/Irodori-TTS-v5-Small) は、Irodori-TTSの新しい版です。文の中に英語のタグ（`[calm]` や `<whisper>…</whisper>` など）を書いて演技を指示したり、声の説明と話し方を分けて指定したりできます。オプションとして、ローカルの LLM で、自由に書いた日本語の演技の指示を英語タグにすることもできます。マシンのメモリと GPU に余裕があるときに勧めます（[5](#5-オプション演技の指示を-llm-で英語タグにするllm-assist)）。

Mini 0.7.8までに入っているspeechでは、v5はダウンロードも読み込みもできません。

1. [ダウンロードする](#1-ダウンロードする)
2. [起動する](#2-起動する)
3. [声を作る](#3-声を作る)
4. [演技を付ける](#4-演技を付ける)
5. [オプション：演技の指示を LLM で英語タグにする（LLM assist）](#5-オプション演技の指示を-llm-で英語タグにするllm-assist)
6. [ライセンス](#6-ライセンス)

## 1. ダウンロードする

[Large版](models.md#2-large版をダウンロードする)と同じ方法です。Miniのフォルダで、次のように入力します。

**macOS**（ターミナルで、[Anime版](models.md#作る)と同じように `cd` してから）

```bash
SPEECH_MODEL_DIR="$PWD/models" ./runtime/speech/speech pull irodori-tts-v5
```

**Windows**（Miniのフォルダでコマンドプロンプトを開いて）

```bat
set SPEECH_MODEL_DIR=%CD%\models
runtime\speech\speech.exe pull irodori-tts-v5
```

ソースから起動している場合は、`./runtime/speech/speech` を `.packaging/speech-runtime/speech` に置き換えて実行してください。

- 最後に、保存した場所が表示されます。保存先は種類ごとに違い、`irodori-tts-v5`（Q8_0）なら `models/sakasegawa--Irodori-TTS-v5-Small-GGUF/b7e32a22…/Irodori-TTS-1.3B-v5-Q8_0.gguf` です。
- 大きさとSHA-256を確かめてから保存します。途中で止まったときは、もう一度同じように入力すると、続きからダウンロードします。

選べる種類は次のとおりです。

| 指定                  | 大きさ         |
| --------------------- | -------------- |
| `irodori-tts-v5:q4_k` | 1.11GB         |
| `irodori-tts-v5:q5_k` | 1.25GB         |
| `irodori-tts-v5:q6_k` | 1.39GB         |
| `irodori-tts-v5`      | 1.66GB（Q8_0） |
| `irodori-tts-v5:f16`  | 2.75GB         |

## 2. 起動する

ソースから使う場合は、リポジトリ直下で次を実行します。内蔵のspeech.cppが `models/` から上記のQ8_0を読み込み、Bridgeが `data-v5/` の声と設定を使います。BridgeとTTSが一緒に起動します。

```sh
npm start -- --irodori-v5-gguf
```

0.7.9 以降の配布版では、macOS は `./trpg-voice-bridge-mini --irodori-v5-gguf`、Windows は `trpg-voice-bridge-mini.exe --irodori-v5-gguf` です。ほかの量子化を試すには、環境変数 `TRPG_VOICE_BRIDGE_MINI_MODEL` に取得したGGUFのパスを指定し、同じオプションで起動します。

**例：このリポジトリで v5 の Q4_K を試す（macOS）**

1. リポジトリ直下で、初回だけ Q4_K を取得します。起動オプションによる自動ダウンロードはありません。

   ```sh
   SPEECH_MODEL_DIR="$PWD/models" ./.packaging/speech-runtime/speech pull irodori-tts-v5:q4_k
   ```

2. 下の引用符の中を、取得完了時に表示された Q4_K のファイルパスに置き換えて起動します。次回もこの起動コマンドで同じモデルを使えます。

   ```sh
   TRPG_VOICE_BRIDGE_MINI_MODEL="取得したGGUFのパス" npm start -- --irodori-v5-gguf
   ```

Q8_0 に戻すには、`npm start -- --irodori-v5-gguf` で起動します。どちらも `data-v5/` のキャラ設定と参照音声を使います。

### 外部サーバーを使う場合

同じマシンで Irodori-TTS-Server の v5 を起動し、Mini は次のように起動します。`--tts-port` は Irodori-TTS-Server のポートです（省略すると 8089）。

```sh
npm start -- --irodori-v5 --tts-port 8089
```

### データとステップ数

v5 モードはプロジェクト直下の `data-v5`（配布版では実行ファイルの隣）を使い、端末にその場所を表示します。キャラ設定、参照音声、Discord Bot の設定はここに入り、次回以降の v5 起動でも使えます。既存の `data` は読み込まず、`--data-dir` を指定すると起動を中止します。外部サーバー方式では、Mini で作った参照音声の場所をサーバーに渡すため、サーバーも同じファイルを読める必要があります。生成ステップ数の初期値は40で、`--steps` で指定できます。各キャラの基本設定で保存したステップ数が優先されます。

## 3. 声を作る

声作りフォームで指定した「声の説明」は参照音声を作るときに使います。チャットではその音声でキャラの声を指定し、話し方と文中のタグで演技を指示します。

v5 の声づくりの画面は2種類です。声があるキャラで `（ブリッジ声登録）` だけを送るか、説明なしで `/bridge voice` を実行すると、「声を作り直す」と「声はそのまま設定を変える」のボタンが出ます。

VTT のチャットから `（ブリッジ声登録）` だけを送ったときは、「聴き比べて作る」のボタンも出ます（声のないキャラでは「声を作る」の隣）。押した人だけに見える画面で、[`/bridge design`](#discord-で候補を聴き比べる) と同じように作れます。`/bridge voice` では出ません。

- **声を作る・作り直す**：「入力を編集」で声の説明・試聴の話し方・セリフを入力します。「詳細設定」でseedと声の説明CFGを指定できます。「別の候補を聴く」はseedを変えて新しい候補を生成します。「別のセリフで試す」は今の候補の声で別の文を読みます。「この声に決める」で元の候補を登録します。「保存済みの声から選ぶ」は参照音声を、「ほかのキャラの声を使う」は参照音声と読み上げ設定を引き継ぎます。
- **声の設定**：参照音声はそのままで、基本設定（名前・いつもの話し方・速度・ステップ数）と効き具合（本文・参照音声・発言全体の演技・文中のタグの CFG）を変えます。CFG は空欄ならサーバーの既定値です。試聴は、参照音声を作ったときのセリフから `（演技：…）` を外して読みます。「この設定で保存」を押しても参照音声は替わりません。速度は 0.8〜1.2 です。v5 は生成する音声の長さを縮めて速くするので、それより速くするとセリフの最後が切れます。範囲の外の速度で保存してある声は、近いほうの端（0.8 か 1.2）で読みます。

### Discord で候補を聴き比べる

`/bridge design character:メリッサ` を実行すると、本人だけに見える画面で声を作れます。`/bridge design` と、下の `--ai-voice-designer` は、0.7.11 の次の配布版から使えます。

- 声の説明は、「声の説明を入力」で書くか、「選択肢から作る」で声の高さと響きを選んで作ります。
- 候補は標準 2 案で、1 案だけ、最大 3 案も選べます。seed だけを変えて作ります。待ち時間を含めて約 60 秒を目安に、間に合わない見込みの追加候補は見送ります。
- 選んだ候補で、別のセリフや、喜び・怒り・悲しみ・囁きを試せます。「調整する」では、速さと話し方を今の声のまま変えて試聴します。声の高さ・響きを変えるか「同じ条件で別の声」を選ぶと、声を作り直します。
- 「読み上げ設定へ」で基本設定と詳細設定を決め、通常の台詞と演技タグ付きの台詞で試してから、「この声と設定を登録」で登録します。登録した結果も本人にだけ知らせます。
- 画面は、最後の操作から 10 分で終わります。
- 声づくりは 1 人 1 件までです。同じキャラを同時に 2 人で作ることはできません。Mini 全体では、声づくりのフォームと合わせて 8 件までです。

AI への相談を使う場合は、下の LLM assist の手順でローカルの llama-server を起動し、Mini に `--ai-voice-designer` も指定します。`--assist-llm-endpoint` を付けるので、LLM assist（[5](#5-オプション演技の指示を-llm-で英語タグにするllm-assist)）も同時に有効になります。配布版では、[配布版で使う場合](#配布版で使う場合)の手順に `--ai-voice-designer` を足して起動します。

```sh
npm start -- --irodori-v5-gguf --assist-llm-endpoint http://127.0.0.1:1234/v1 --ai-voice-designer
```

最初の画面の「AIにキャラを説明」では、AI の提案を確かめてから進みます。候補を選んだあとの「希望を伝える」に「声をもう少し高くして」などと書くと、AI がすぐに声を調整し、試聴できます。戻すときは「前に戻す」を押します。AI が答えられないときは「調整する」も表示します。

相談文は 1,000 文字まで。AI の応答は 600 トークン、30 秒、64 KiB で打ち切り、声の説明（1,000文字）、台詞（500文字）、話し方と試聴演技（各200文字）、提案の理由（180文字）も個別に検証します。提案を取得できないときも、それまでの説明や候補はそのまま残り、AI を使わないときと同じ操作で続けられます。

## 4. 演技を付ける

たとえば `（演技：平静を装って）門は閉まりました。（間、囁き）裏口へ。（通常）明日また。` と書くと、発言全体の演技を指定し、間を置いて「裏口へ。」を囁きます。先頭の演技指定を省くと、文中に指示がある場合もキャラの「普段の話し方」を使います。

指示は全角丸カッコで書きます。囁き・早口・ゆっくりは次の認識済みの指示か発言末尾まで続きます。辞書にない指示や入れ子の丸カッコ、絵文字、半角丸カッコは本文として扱います。`[1d20+5]` や `<whisper>` の括弧は「」に置き換えて読みます。たとえば「陽気に」「朗らかに」は同じタグに変換します。日本語WordNetで候補を調べ、演技として意味が合う言い換えを登録しています。「囁く」「ささやきながら」「少し声をひそめて」などの活用・表記の揺れにも対応します。「疲れてため息」のように、指示全体を既知の表現で解釈できる場合は組み合わせて変換します。例えば `（静かに息混じりで溜息をついて）まだいたの？` は `[quiet breathy sigh]まだいたの？` に、`（笑いをこらえて）本当に？` は `[stifled laugh]本当に？` に変換します。Tier 1・2の全4,165件に日本語の見出しがあります（[全タグの日本語辞書](src/irodori-v5-ja.json)）。「笑うのを我慢して」と「必死にこらえた笑い声」は同じタグを選びます。修飾語の順序は入れ替えられますが、「泣きながら笑う」と「笑いながら泣く」は演技の順序を区別します。否定形は対象外です。基本になる日本語の指示は `/bridge help topic:感情` で確認できます。

## 5. オプション：演技の指示を LLM で英語タグにする（LLM assist）

LLM assist は、使わなくてもよいオプションの機能です。使わなくても、演技の指示は[4](#4-演技を付ける)の辞書による変換で英語タグになります。

LLM assist を使うと、辞書にない言い回しで自由に書いた指示も、ローカルの LLM が読み取って英語タグにします。たとえば `雷が鳴った。（びくびく）ひゃっ！（強がって）べ、別に怖くないし！` は、辞書による変換では `（強がって）` が英語タグにならずに本文として残ります。LLM assist では `雷が鳴った。[frightened]ひゃっ！[defiant]べ、別に怖くないし！` になります。

LLM は Gemma 4 E2B（gemma-4-E2B-it）に、Mini 用に学習させた LoRA（`models/bridge-gemma4-e2b-it-lora-v1.gguf`）を重ねたものです。使うタグは、Tier 1・2 の4,165語に、辞書による変換が使う5語（`yawn` など）を足した4,170語と、範囲タグ7種に限ります。

### 使う前に：マシンの余裕

LLM のサーバーを、音声を作るプログラムとは別に、同じマシンで動かします。メモリと GPU に余裕があるときに使ってください。

- メモリ：LLM のサーバーだけで、元モデルが Q8_0 なら約5.5GB、Q4_K_M なら約3.5GB を使います。そのうち GPU 側は、Q8_0 で約2.7GB、Q4_K_M で約1.7GB です（M4 Max で測った値）。
- 速さ：M4 Max（64GB）では、1行の変換が中央値で約0.2秒、長いものでも約0.4秒でした。音声を作っている最中は、これより少し遅くなります。
- GPU のない PC（CPU だけで動かす場合）や、動作の重いマシンには勧めません。変換が `--assist-llm-timeout`（既定1500ミリ秒）までに終わらないと、その行は辞書による変換で読むので、読み上げが遅れるだけになります。

### 使い方（ソースから起動する場合）

1. llama.cpp の `llama-server` を用意します。Mac は `brew install llama.cpp`、Windows は [公式リリース](https://github.com/ggml-org/llama.cpp/releases) から GPU に合う版（NVIDIA は CUDA、それ以外は Vulkan）を、リポジトリ直下の `llama.cpp` フォルダに展開します。自分でビルドした llama.cpp を使うときは、[自前の llama.cpp や手元の元モデルを使う場合](#自前の-llamacpp-や手元の元モデルを使う場合)を見てください。
2. LLM サーバーを起動します。初回だけ、元モデルを Hugging Face からダウンロードします。1つ目の引数で元モデルを選べます。`q8`（既定）は Q8_0（約5GB）、`q4` は Q4_K_M（約3.1GB）で、メモリや VRAM の少ない環境向けです。ポートは2つ目の引数で変えられます（既定は1234）。

   ```sh
   ./start_llm_server.sh        # Windows は start_llm_server.bat
   ./start_llm_server.sh q4
   ```

3. Mini を、LLM サーバーの場所を付けて起動します。2つ目の引数でポートを変えたときは、`--assist-llm-endpoint` のポートも同じ番号にします。使う値は、起動スクリプトが表示します。

   ```sh
   npm start -- --irodori-v5-gguf --assist-llm-endpoint http://127.0.0.1:1234/v1
   ```

### 配布版で使う場合

配布版には、LoRA と起動スクリプトが入っていません。GitHub の[リポジトリ](https://github.com/okamichi/trpg-voice-bridge-mini)から取ってきて、Mini のフォルダ（実行ファイルの隣）に置きます。0.7.11 以降の配布版で使えます。

1. llama-server を用意します。Mac は `brew install llama.cpp`、Windows は GPU に合う公式リリースを、Mini のフォルダの `llama.cpp` に展開します。
2. リポジトリで配布版と同じ版のタグを選び、次の3つを同じ配置で Mini のフォルダに置きます。LoRA と Mini の処理は組になっているので、版をそろえてください。
   - `models/bridge-gemma4-e2b-it-lora-v1.gguf`（LoRA、42MB）
   - `models/bridge-gemma4-e2b-it-lora-LICENSE.txt`（LoRA のライセンス文）
   - `start_llm_server.sh`（Windows は `start_llm_server.bat`）

   Mac のターミナルでは、Mini のフォルダで次のように取ってこられます。`vX.Y.Z` は配布版の版に置き換えてください。

   ```sh
   TAG=vX.Y.Z
   URL=https://github.com/okamichi/trpg-voice-bridge-mini/raw/$TAG
   mkdir -p models
   curl -fL -o models/bridge-gemma4-e2b-it-lora-v1.gguf "$URL/models/bridge-gemma4-e2b-it-lora-v1.gguf"
   curl -fL -o models/bridge-gemma4-e2b-it-lora-LICENSE.txt "$URL/models/bridge-gemma4-e2b-it-lora-LICENSE.txt"
   curl -fL -o start_llm_server.sh "$URL/start_llm_server.sh"
   ```

3. LLM サーバーを起動します。Mac は `sh start_llm_server.sh`（ダウンロードしたスクリプトには実行の権限がないので、`sh` で起動します）、Windows は `start_llm_server.bat` です。引数はソースから起動する場合と同じです。
4. Mini を、LLM サーバーの場所を付けて起動します。Windows は `trpg-voice-bridge-mini.exe` に同じオプションを付けます。ポートを変えたときは、`--assist-llm-endpoint` のポートも同じ番号にします。

   ```sh
   ./trpg-voice-bridge-mini --irodori-v5-gguf --assist-llm-endpoint http://127.0.0.1:1234/v1
   ```

置き方は次のとおりです。v5 の音声モデルも同じ `models/` に入ります（[1](#1-ダウンロードする)）。

```
Mini のフォルダ/
├── trpg-voice-bridge-mini（Windows は trpg-voice-bridge-mini.exe）
├── start_llm_server.sh（Windows は start_llm_server.bat）
├── llama.cpp/            ← Windows、または Homebrew を使わない場合
└── models/
    ├── bridge-gemma4-e2b-it-lora-v1.gguf
    ├── bridge-gemma4-e2b-it-lora-LICENSE.txt
    └── （v5 の音声モデル）
```

### 自前の llama.cpp や手元の元モデルを使う場合

起動スクリプトは、次の環境変数で動きを変えられます。ソースからでも配布版でも同じです。

- `LLAMA_SERVER`：使う llama-server の場所。指定しないと、`llama.cpp` フォルダの中、次に PATH から探します。
- `LLAMA_CACHE`：元モデルをダウンロードして置く場所（llama.cpp の環境変数）。

```sh
LLAMA_SERVER=/path/to/llama-server LLAMA_CACHE=/path/to/cache ./start_llm_server.sh
```

Windows は、`set LLAMA_SERVER=C:\path\to\llama-server.exe` と `set LLAMA_CACHE=C:\path\to\cache` を実行してから、`start_llm_server.bat` を起動します。

元モデルの GGUF（gemma-4-E2B-it の Q8_0 か Q4_K_M）が手元にあるときは、起動スクリプトを使わずに llama-server を直接起動できます。`-hf` の代わりに `-m` で GGUF を指定し、ほかのオプションは起動スクリプトと同じにします。Mini のフォルダ（ソースから使うときはリポジトリ直下）で、次のように起動します。Windows も、llama-server.exe に同じオプションを付けます。

```sh
/path/to/llama-server -m /path/to/gemma-4-E2B-it-Q8_0.gguf \
  --no-mmproj --lora models/bridge-gemma4-e2b-it-lora-v1.gguf \
  -ngl 99 -c 4096 -np 1 -fa on --reasoning off --no-webui \
  --spec-type ngram-simple --spec-ngram-simple-size-n 2 --spec-ngram-simple-size-m 4 \
  --host 127.0.0.1 --port 1234
```

Mini は、ほかの場合と同じく `--assist-llm-endpoint http://127.0.0.1:1234/v1` を付けて起動します。動作を確かめた llama.cpp は build 13186 です。

### 動き

LLM が作るのは本文（文中のタグ）だけです。発言全体の演技は、今までどおり `（演技：…）` とキャラの「いつもの話し方」から決まります。LLM の応答が `--assist-llm-timeout`（既定1500ミリ秒）までに返らないとき、タグの書式が崩れているとき、セリフの言葉が変わっているとき、応答が長すぎて途中で切れたときは、その行を[4](#4-演技を付ける)の辞書による変換で読みます。LLM が日本語の指示を英語タグにせずに残したときは、その指示だけを辞書で変換します。LLM サーバーが止まっていても、読み上げは止まりません。LLM の変換にかかる時間だけ、1行ごとに読み上げが遅れます。

### LoRA のモデルカード

- **元モデル**：Google の [gemma-4-E2B-it](https://huggingface.co/google/gemma-4-E2B-it)。`start_llm_server.sh` と `start_llm_server.bat` は、その GGUF 版 [unsloth/gemma-4-E2B-it-GGUF](https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF) の Q8_0 か Q4_K_M をダウンロードします。
- **ファイル**：`models/bridge-gemma4-e2b-it-lora-v1.gguf`（GGUF、Q8_0、42MB、SHA-256 `02e52dc3887921c464c4f031a85196f6267a3ed2debb11e62d97bcc4e5e3799e`）。このリポジトリにあり、配布版には入っていません（[配布版で使う場合](#配布版で使う場合)）。
- **用途**：日本語の発言から演技を読み取り、セリフに Irodori-TTS v5 の英語タグを付けます。Mini の LLM assist で使う前提で、ほかの用途は想定していません。
- **入力と出力**：system は「日本語の発言から演技を読み取り、セリフだけを Irodori-TTS v5 の英語タグ付きで返す。」、user は発言です（`[ ] < >` は「」に置き換え、`（演技：…）` と `（通常）` はそのまま）。出力は英語タグ付きのセリフです。Mini は、温度0、文法の制約（4,170語と範囲タグ7種だけを許す）、出力の長さの上限（入力の文字数＋24トークン）を付けて送ります。
- **学習データ**：8,156件。セリフは、TRPG のセッションのチャットログ・手記・シナリオ原稿の発言と、それらを元に書き足したものです。演技の指示を付けた入力と、英語タグを付けた正解は、Claude（Anthropic の AI）が作りました。Tier 1・2 の4,165語と、辞書による変換が使う5語は、どれも学習データに入っています。指示が何か所もあるセリフ、`（通常）`、長い発言を分けたあとの部分、範囲タグ7種の例も入れています。
- **学習**：mlx-lm の LoRA（rank 16、scale 20、学習率 1e-4、バッチ 8、2,024ステップ、約1エポック）。llama.cpp の `convert_lora_to_gguf.py` で Q8_0 の GGUF にしました。
- **評価**（元モデル Q8_0、Mini の処理そのもの）：学習に使っていない検証用326件のうち、検査に通ったのは322件（99%）、範囲タグを正しく付けたのは58件中53件です。評価用の45件は、すべて検査に通りました。元モデルが Q4_K_M でも、ほぼ同じ結果です。
- **既知の問題**：
  - 文の一部を落としたり、同じ言葉を2回言ったりすることがあります（「二度とするな」を「二度とな」にする、「助かった」を2回言うなど）。ふつうは検査で落ち、その行は辞書による変換で読みます。
  - ただし、発言の初めか終わりだけを落としたときは検査を通り、そのまま読みます（「だから、そこじゃないってば！」の「だから、」を落とすなど）。
  - 範囲タグの付けすぎや、タグの選び違いは検査では落ちず、そのまま読みます。
- **ライセンス**：Apache License 2.0（元モデルと同じ）。全文は [models/bridge-gemma4-e2b-it-lora-LICENSE.txt](models/bridge-gemma4-e2b-it-lora-LICENSE.txt) にあります。

## 6. ライセンス

| もの                                                             | ライセンス                                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 音声モデル Irodori-TTS-v5-Small                                  | MIT。Smallと同じ利用上の制限があります（[モデルカード](https://huggingface.co/Aratako/Irodori-TTS-v5-Small)） |
| LLM assist の元モデル gemma-4-E2B-it                             | Apache License 2.0                                                                                            |
| LLM assist の LoRA（`models/bridge-gemma4-e2b-it-lora-v1.gguf`） | Apache License 2.0（[全文](models/bridge-gemma4-e2b-it-lora-LICENSE.txt)）                                    |

[README](README.md#利用上の注意)の「利用上の注意」と、[models.md](models.md#注意)の「注意」も守ってください。
