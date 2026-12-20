# ほかの音声モデルを使う

TRPG Voice Bridge Miniには、音声モデル「Irodori-TTS-v5-Small」のQ4_Kの量子化モデルが入っています。あなたの環境に応じて、このほかに、次のモデルも利用できます。

| モデル                                   | 種類    | どんなモデルか                                                                                                                            | ファイルの大きさ | ライセンス                                              | 用意のしかた                                                       |
| ---------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| Irodori-TTS-v5-Small（Q4_K）             | v5      | Miniに入っているモデル                                                                                                                    | 1.11GB           | MIT                                                     | 用意は要りません                                                   |
| Irodori-TTS-v5-Small（Q8_0など）         | v5      | 同じモデルの、量子化の種類が違うもの                                                                                                      | 1.66GB（Q8_0）   | MIT                                                     | Miniでダウンロードします（[2](#2-v5の仲間を使うq8_0pdd)）          |
| Irodori-TTS-v5-Small-PDD-4step           | v5      | DeNAが、v5-Smallを4ステップで作れるように蒸留したモデル。v5-Smallの約7倍の速さで作れます。ステップ数とCFGは変えられません                 | 1.22GB（Q4_K）～ | MIT                                                     | Miniでダウンロードします（[2](#2-v5の仲間を使うq8_0pdd)）          |
| Irodori-TTS-v5-Small-PDD-2step（試験的） | v5      | 2ステップに蒸留したモデル。いちばん速いかわりに、長い文で言葉が崩れることがあります                                                       | 1.22GB（Q4_K）～ | MIT                                                     | Miniでダウンロードします（[2](#2-v5の仲間を使うq8_0pdd)）          |
| Irodori-TTS-v4.1-Small                   | v4      | 0.7.11までのMiniに入っていたモデル                                                                                                        | 0.86GB（Q4_K）～ | MIT                                                     | Miniでダウンロードします（[3.1](#31-v41-smallをダウンロードする)） |
| Irodori-TTS-v4.1-Anime                   | v4      | v4.1-Smallを、アニメ調の話し方の音声で追加学習したモデル                                                                                  | 0.86GB（Q4_K）   | MIT                                                     | スクリプトで作ります（[3.2](#32-anime版とyomi版を作る)）           |
| Irodori-TTS-v4.1-Small-Yomi              | v4      | v4.1-Smallを、漢字をより正しく読むように追加学習したモデル                                                                                | 0.86GB（Q4_K）   | MIT                                                     | スクリプトで作ります（[3.2](#32-anime版とyomi版を作る)）           |
| Irodori-TTS-v4-Large                     | v4      | v4.1-Smallの約4倍の大きさのモデル。声の説明や元の音声によく従います。そのかわり、漢字の読みは少し不正確で、音声を作るのに2〜4倍かかります | 2.62GB（Q4_K）～ | [Gemma Terms of Use](https://ai.google.dev/gemma/terms) | Miniでダウンロードします（[3.3](#33-large版をダウンロードする)）   |
| Drama-3-Japanese（試験的）               | Drama 3 | Fish Audio Drama 3を日本語で追加学習した、とても大きなモデル。笑い・ため息などの演技を、文の中の好きな位置に入れられます                  | 22.4GB（Q4_K）   | Fish Audio Community License                            | ダウンロードします（[4](#4-drama-3-japaneseを使う試験的)）         |

用意したモデルは、起動するときに指定します（[1](#1-モデルを指定して起動する)）。指定しなければ、いつもどおりv5-Small（Q4_K）で起動します。

「種類」が同じモデル同士は、声を作るしくみと、声づくりの画面・感情の付け方が同じです。v5の使い方は [README](README.md) と [irodori-v5.md](irodori-v5.md) に、v4の使い方は[3.4](#34-v4系のモデルの使い方)に、Drama 3の使い方は[4](#4-drama-3-japaneseを使う試験的)にあります。

## 1. モデルを指定して起動する

起動オプション `--model` で、使うモデルを指定します。指定のしかたは2つあります。

- **名前**：Miniでダウンロードしたモデルは、`irodori-tts-v5-pdd4:q4_k` のように、ダウンロードしたときと同じ名前で指定します。Miniは、Miniのフォルダの `models` の中から探します。まだダウンロードしていないときは、ダウンロードのコマンドを表示して止まります。
- **ファイルの場所**：スクリプトで作ったモデルなどは、GGUFファイルの場所で指定します。

**macOS**（ターミナルで、Miniのフォルダに `cd` してから）

```bash
# v5-Small-PDD-4step（Q4_K）
./trpg-voice-bridge-mini --model irodori-tts-v5-pdd4:q4_k

# v4.1-Small
./trpg-voice-bridge-mini --model irodori-tts:q4_k

# Anime版
./trpg-voice-bridge-mini --model ./Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf

# Large版
./trpg-voice-bridge-mini --model irodori-tts-large:q4_k
```

**Windows**（Miniのフォルダでコマンドプロンプトを開いて）

```bat
rem v5-Small-PDD-4step（Q4_K）
trpg-voice-bridge-mini.exe --model irodori-tts-v5-pdd4:q4_k

rem Anime版
trpg-voice-bridge-mini.exe --model .\Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf
```

ソースから起動している場合は、`./trpg-voice-bridge-mini` を `npm start --` に置き換えます（例：`npm start -- --model irodori-tts-v5-pdd4:q4_k`）。

- 指定が効くのは、その起動のときだけです。次に `--model` を付けずに起動すると、v5-Small（Q4_K）に戻ります。
- 環境変数 `TRPG_VOICE_BRIDGE_MINI_MODEL` でも、同じように指定できます。
- 起動すると、使うモデルの名前と保存先が表示されます。
- ファイルが見つからないときは、「音声モデルが見つかりません」と表示して起動しません。
- 起動オプション（`--steps` など）も、いつもどおり付けられます。
- 名前の「:q4_k」を省くと、そのモデルの標準の種類（多くはQ8_0、v4.1-SmallはF16）になります。

### 保存先（データのフォルダ）

キャラと声の保存先は、モデルの種類ごとに自動で分かれます。声は、作ったモデルの種類でしか使えないためです。

| 種類    | 保存先        |
| ------- | ------------- |
| v5      | `data`        |
| v4      | `data-v4`     |
| Drama 3 | `data-drama3` |

- 保存先には、初めて使ったときにモデルの種類を記録します。ほかの種類のモデルで開こうとすると、Miniは起動を止めます。
- 同じ種類のモデル同士は、同じ保存先を使います。たとえば、v5-Smallで作った声をPDDで読んだり、v4.1-Smallで作った声をLarge版で読んだりできます。ただし、同じ声でも聞こえ方は少し変わります。
- 別のモデルで作った声を混ぜたくないときは、`--data-dir` でモデルごとに保存先を指定します。

  ```bash
  ./trpg-voice-bridge-mini --model irodori-tts-v5-pdd4:q4_k --data-dir data-v5-pdd4
  ```

- 同じように、卓やセッションごとに保存先を分ければ、それぞれ別のデータとして持てます。
- 新しい保存先で初めて起動したときは、声も設定も空の状態から始まります。Botのトークンを聞かれ、Collectorの承認ももう一度要ります。

## 2. v5の仲間を使う（Q8_0、PDD）

### ダウンロードする

Miniのフォルダで、次のように入力します。例は PDD-4step の Q4_K です。

**macOS**（ターミナルで、Miniのフォルダに `cd` してから）

```bash
SPEECH_MODEL_DIR="$PWD/models" ./runtime/speech/speech pull irodori-tts-v5-pdd4:q4_k
```

**Windows**（Miniのフォルダでコマンドプロンプトを開いて）

```bat
set SPEECH_MODEL_DIR=%CD%\models
runtime\speech\speech.exe pull irodori-tts-v5-pdd4:q4_k
```

リリース版のZIPパッケージではなくて、ソースコードからビルドして起動している場合は、`./runtime/speech/speech` を `.packaging/speech-runtime/speech` に置き換えて実行してください。

- `SPEECH_MODEL_DIR` は保存先です。フォルダの場所を最初から（`/` やドライブ名から）書く必要があるので、`"$PWD/models"`（Windowsでは `%CD%\models`）と書いて、今いるフォルダの中の `models` を指定しています。
- 最後に、保存した場所が表示されます。起動するときは、ダウンロードしたときと同じ名前を `--model` に指定するだけで、場所を書く必要はありません。
- 大きさとSHA-256を確かめてから保存します。途中で止まったときは、もう一度同じように入力すると、続きからダウンロードします。

選べるものは次のとおりです。

| 指定                       | 大きさ                                                         |
| -------------------------- | -------------------------------------------------------------- |
| `irodori-tts-v5:q4_k`      | 1.11GB（Miniに入っているものと同じ。ダウンロードは要りません） |
| `irodori-tts-v5:q5_k`      | 1.25GB                                                         |
| `irodori-tts-v5:q6_k`      | 1.39GB                                                         |
| `irodori-tts-v5:q8_0`      | 1.66GB                                                         |
| `irodori-tts-v5:f16`       | 2.75GB                                                         |
| `irodori-tts-v5-pdd4:q4_k` | 1.22GB                                                         |
| `irodori-tts-v5-pdd4:q8_0` | 1.76GB                                                         |
| `irodori-tts-v5-pdd2:q4_k` | 1.22GB                                                         |
| `irodori-tts-v5-pdd2:q8_0` | 1.76GB                                                         |

PDD は、ほかに `q5_k`、`q6_k`、`f16` もあります。量子化の種類は `q4_k`、`q5_k`、`q6_k`、`q8_0`、`f16` の順にサイズが大きくなり、GPUのメモリもより多く消費しますが、元のモデルに近くなります。

### PDD について

[Irodori-TTS-v5-Small-PDD-4step](https://huggingface.co/dena-ai/Irodori-TTS-v5-Small-PDD-4step) と [Irodori-TTS-v5-Small-PDD-2step](https://huggingface.co/dena-ai/Irodori-TTS-v5-Small-PDD-2step) は、DeNAが、v5-Smallを少ないステップで作れるように蒸留したモデルです。声の説明から声を作ること、元の音声（参照音声）で読むこと、話し方と演技のタグは、v5-Smallと同じように使えます。

- 速さ（M4 MaxのMac、Q4_K）：音声の長さに対して、v5-Small（40ステップ）は約2.9倍、PDD-4stepは約20倍、PDD-2stepは約26倍の速さで作れます。最初の音が出るまでの時間は、v5-Smallの約0.8秒に対して、PDDは約0.1秒です。
- Miniは、PDDのGGUFに入っている、蒸留した音声のデコーダー（`w768-48k`）を使います。元のデコーダーと同じように聞こえ、約1.4倍速くなります。
- ステップ数はモデルで決まっていて、CFGもありません。`--steps` を付けても使いません。声づくりの画面に、詳細設定のボタンは出ません。
- PDD-2step（試験的）は、長い文章を続けて読ませると、言葉が崩れることがあります。公式の実装でも同じことが起きます。Miniは100文字を超える発言を文ごとに分けて作りますが、気になるときはPDD-4stepを使ってください。
- 保存先はv5-Smallと同じ `data` です。v5-Smallで作った声も、PDDで作った声も、どちらのモデルでも読めます。分けたいときは `--data-dir` を使います（[1](#保存先データのフォルダ)）。

## 3. v4系のモデルを使う

v4系のモデル（v4.1-Small、Anime版、Yomi版、Large版）は、使い方が同じです。保存先は `data-v4` で、0.7.11までのMiniで作った声も使えます（[README](README.md#以前の版から移るとき)）。

### 3.1 v4.1-Smallをダウンロードする

0.7.11までのMiniに入っていたモデルです。[2](#ダウンロードする)と同じ方法で、`irodori-tts:q4_k` を指定します。

**macOS**

```bash
SPEECH_MODEL_DIR="$PWD/models" ./runtime/speech/speech pull irodori-tts:q4_k
```

**Windows**

```bat
set SPEECH_MODEL_DIR=%CD%\models
runtime\speech\speech.exe pull irodori-tts:q4_k
```

起動するときは `--model irodori-tts:q4_k` を付けます。`irodori-tts` だけだと、F16（1.91GB）になります。

### 3.2 Anime版とYomi版を作る

Anime版とYomi版は、Miniで使える形式（GGUF）では公開されていません。そこで、公開されているモデルのファイルを、スクリプトでGGUFに変換します。どちらも同じスクリプトで、作るときにどちらかを選びます。

Yomi版は、v4.1-Smallを、漢字をより正しく読むように追加学習したモデルです。音読みと訓読みの取り違えや、あまり使われない語の読み間違いが減ります。Yomi版のモデルカードにある、v4.1-Smallが読み間違える例文5つを読ませたところ、Yomi版では5つとも正しい読みになりました。速さとメモリはv4.1-Smallと同じです。

#### 必要なもの

- Miniを展開したフォルダ（ソースから起動している場合は、そのフォルダ）
- 空き容量：9GB以上（v4.1-Smallをまだダウンロードしていないときは、さらに0.86GB）。空きが足りないときは、始める前に止まります。できあがるファイルは0.86GBで、作業用のファイルは終わると消えます
- インターネット接続：約3.1GBをダウンロードします（v4.1-Smallをまだダウンロードしていないときは、さらに0.86GB）

#### スクリプトを用意する

次の2つのファイルを、Miniのフォルダ（`trpg-voice-bridge-mini` と同じ場所）に保存します。

| パソコン | 保存するファイル                                                                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS    | [make_model.py](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make_model.py) と [make-model.sh](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make-model.sh)   |
| Windows  | [make_model.py](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make_model.py) と [make-model.bat](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make-model.bat) |

リンク先のページの右上にある、ダウンロードのボタン（「Download raw file」）を押すと保存できます。ソースから起動している場合は、最初からフォルダに入っているので、この手順は要りません。

#### 作る

**macOS**

1. ターミナルを開きます。
2. `cd` と空白を1つ入力してから、Miniのフォルダをターミナルの画面にドラッグ＆ドロップし、Enterを押します。
3. `sh make-model.sh` と入力して、Enterを押します。
4. 「開発元を確認できない」という警告が出たら、READMEの「[起動時の警告](README.md#起動時の警告)」のとおりに許可して、もう一度実行します。

**Windows**

1. Miniのフォルダの `make-model.bat` をダブルクリックします。
2. 警告が出たら、「詳細情報」を押してから「実行」を押します。

どちらのモデルを作るかを聞かれるので、番号を入力してEnterを押します。

```text
どのモデルを作りますか？
  1) Anime（アニメ調の話し方）
  2) Yomi（漢字の読みを改善）
番号>
```

「1/4」から「4/4」まで順に進み、「できました」と表示されたら完成です。Miniのフォルダに、次のファイルができています。Windowsでは、何かキーを押すと画面が閉じます。

- Anime版：`Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf`
- Yomi版：`Irodori-TTS-859M-Yomi-v4.1-Q4_K.gguf`

起動するときは、`--model ./Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf` のように、できたファイルの場所を指定します（[1](#1-モデルを指定して起動する)）。

- 時間の大半はダウンロードです。
- 途中で止まったときは、もう一度同じように実行します。済んだところから続けます。
- 作業用のファイルは、Miniのフォルダの中の `work` フォルダにまとめて置き、できあがったら `work` ごと消します。パソコンのほかの場所には何も入れません。
- 作業の中身は次のとおりです。
  1. 変換に使うPythonと、そのパッケージ（numpy、safetensors、gguf、pyyaml）を `work` に入れます。
  2. モデルのファイルをダウンロードします。Anime版は [phasefield-audio/Irodori-TTS-v4.1-Anime](https://huggingface.co/phasefield-audio/Irodori-TTS-v4.1-Anime) から、Yomi版は [takuma104/Irodori-TTS-v4.1-Small-Yomi](https://huggingface.co/takuma104/Irodori-TTS-v4.1-Small-Yomi) から取ります。v4.1-Small（`irodori-tts:q4_k`）をまだダウンロードしていないときは、[3.1](#31-v41-smallをダウンロードする)と同じように `models` にダウンロードします。v4.1-Smallは、作り終わっても `models` に残します。
  3. GGUF（F32）に変換します。v4.1-Smallと共通の部分（音声コーデックなど）は、v4.1-Smallのファイルから取ります。
  4. Miniに入っている音声生成のプログラムで、Q4_Kに量子化します。

#### Q4_K以外の種類を作る

`--type` で種類を選べます。量子化の種類は `q4_k`（指定しないとき）、`q5_k`、`q6_k`、`q8_0`、`f16` で、サイズが大きくなり、GPUのメモリもより多く消費しますが、精度は上がります。

- macOS：`sh make-model.sh --type q8_0`
- Windows：Miniのフォルダでコマンドプロンプトを開き、`make-model.bat --type q8_0`

`--model anime` か `--model yomi` を付けると、どちらを作るかを聞かれずに始まります（例：`sh make-model.sh --model yomi --type q8_0`）。

Windowsでコマンドプロンプトを開くには、エクスプローラーでMiniのフォルダを開き、上のアドレス欄に `cmd` と入力してEnterを押します。そのフォルダで開いた状態になります。

できるファイルの名前は、`Irodori-TTS-859M-Yomi-v4.1-Q8_0.gguf` のように種類の名前が入ります。

### 3.3 Large版をダウンロードする

Large版のライセンスは、v4.1-Small・Animeと違い、[Gemma Terms of Use](https://ai.google.dev/gemma/terms) です。使う前に読んでください。

[2](#ダウンロードする)と同じ方法で、`irodori-tts-large:q4_k` を指定します。

**macOS**

```bash
SPEECH_MODEL_DIR="$PWD/models" ./runtime/speech/speech pull irodori-tts-large:q4_k
```

**Windows**

```bat
set SPEECH_MODEL_DIR=%CD%\models
runtime\speech\speech.exe pull irodori-tts-large:q4_k
```

Large版は、音声を作るときのメモリも多く使います。同じセリフを作ったとき、v4.1-Smallの約1.1GBに対して、Large版（Q4_K）は約2.9GBでした（Apple M4 MaxのMacで測った値）。

選べる種類は次のとおりです。`irodori-tts-large:q4_k` の `q4_k` の部分を入れ替えます。

| 指定                     | 大きさ         |
| ------------------------ | -------------- |
| `irodori-tts-large:q4_k` | 2.62GB         |
| `irodori-tts-large:q5_k` | 2.93GB         |
| `irodori-tts-large:q6_k` | 3.27GB         |
| `irodori-tts-large`      | 3.88GB（Q8_0） |
| `irodori-tts-large:f16`  | 6.96GB         |

### 3.4 v4系のモデルの使い方

v5とは、声の説明の書き方、声づくりの画面、感情や演技の付け方が違います。v5と同じところ（`（ブリッジ声登録）`、`/bridge voice`、`/bridge list` などの入口）は、[README](README.md#キャラの声を作る)を見てください。

**声の説明**

v4では、誰の声かと、どう話すかを、まとめて声の説明に書きます（例：`落ち着いた、やさしい女性の声。ゆっくり話す。`）。v5のような「話し方」の欄はありません。

**声づくりの画面**

- 新しく声を作る：先に声の説明の入力欄が開き、その説明から最初の候補を作ります。最初の試聴するセリフは「これからこの声でお話しします。」です。
- 声を修正：今の声（元になった音声と設定）のまま始めます。声の説明を変えても、元になった音声は外しません。

| ボタン             | すること                                                              |
| ------------------ | --------------------------------------------------------------------- |
| 別の候補           | seedを変えて、声の説明から別の声を作ります                            |
| 前の候補           | 1つ前の候補に戻します                                                 |
| 基本設定           | 声の説明、話す速度（0.5〜2）、試聴するセリフを変えます                |
| 詳細設定           | テキストCFG・説明CFG・参照音声CFGと、感情ブーストを変えます（下の表） |
| キャラの声から選択 | ほかのキャラの声を、設定ごと使います                                  |
| 参照音声から選択   | 登録済みの声の元になった音声を選んで使います                          |
| 決定               | 今の候補の声を登録し、キャラに付けます                                |
| 取消               | 声づくりをやめます。声は前のままです                                  |

| 項目         | 内容                                               | 空欄のとき |
| ------------ | -------------------------------------------------- | ---------- |
| テキストCFG  | 読み上げる文への従い方を調整します                 | 3          |
| 説明CFG      | 声の説明や演技の指示への従い方を調整します         | 3          |
| 参照音声CFG  | 元になった音声の声質への従い方を調整します         | 5          |
| 感情ブースト | オンにすると、演技や感情の指示が効きやすくなります | オフ       |

CFGは、高いほどよいわけではありません。上げすぎると、音声が不自然になることがあります。1つずつ少しずつ変えて、試聴しながら決めてください。

感情ブーストをオンにすると、元になった音声の効き方を弱めて、セリフの演技や感情の指示を効きやすくします。そのかわり、声が少し変わることがあります。効くのは元になった音声がある声だけなので、声の説明から新しく作る声では、「決定」で登録したあとのセリフから効きます。

画面のそのほかの決まり（期限、1人1件までなど）は、v5と同じです（[README](README.md#discordの声づくりの画面)）。

**感情や演技を付ける**

セリフの中に、絵文字か丸カッコで指示を書きます。丸カッコは全角 `（）` でも半角 `()` でもかまいません。丸カッコの指示は読み上げません。

```text
（怒り）ふざけるな！（間）……もういい。
😲えっ、本当に？
（演技:震える声で、怯えながら）誰か……いるの？
```

使える言葉と絵文字：

喜び😆 怒り😠 悲しみ😭 驚き😲 心配😟 緊張😰 安堵😌 自信😎 照れ🫣 囁き・ささやき・小声👂 優しく🫶 笑い🤭 ため息😮‍💨 早口⏩ ゆっくり🐢 叫び😱 眠そう😪 懇願🙏 ナレーション📖 間⏸️

- `（演技:〜）` や `（感情:〜）` と書くと、自由な文章で指示できます。発言全体に効きます。
- 上の言葉でも「演技:」「感情:」付きでもない丸カッコ（例：`（小さく笑う）` `（Verakia）`）は、そのまま読み上げます。
- 100文字を超える発言を文ごとに分けたとき、言葉や絵文字の指示（`（怒り）` や 😠）は、書いた文にだけ効きます。文ごとに変えられます。

**ステップ数**

音声を作るときのステップ数は、最初は12です。v4.1-Smallで、20と聴き比べて決めた値です（聞こえも、音声認識での読み取りも悪くならず、速くなりました）。ほかのモデルで聞こえ方が気になるときは、`--steps` で変えてみてください。

## 4. Drama-3-Japaneseを使う（試験的）

[Drama-3-Japanese](https://huggingface.co/Aratako/Drama-3-Japanese) は、Fish Audio Drama 3を日本語で追加学習したモデルです。speech.cpp用のGGUFが [StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf](https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf) で公開されています。

### 必要なもの

- 22.4GB（Q4_K）のファイルを置ける空き容量
- 約22GiBのメモリ（MacではGPUと共有のメモリ）。足りないと、起動できないか、とても遅くなります。
- ライセンスは [Fish Audio Community License](https://huggingface.co/Aratako/Drama-3-Japanese) です。使う前に、モデルカードとライセンスを読んでください。

### ダウンロードする

**スクリプトでダウンロードする**

次のファイルを、Miniのフォルダ（`trpg-voice-bridge-mini` と同じ場所）に保存します。保存のしかたは[Anime版のスクリプト](#スクリプトを用意する)と同じです。

| パソコン | 保存するファイル                                                                                                |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| macOS    | [get-model_drama3-ja.sh](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/get-model_drama3-ja.sh)   |
| Windows  | [get-model_drama3-ja.bat](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/get-model_drama3-ja.bat) |

- macOS：ターミナルで、[Anime版](#作る)と同じように `cd` してから、`sh get-model_drama3-ja.sh` と入力してEnterを押します。
- Windows：Miniのフォルダの `get-model_drama3-ja.bat` をダブルクリックします。警告が出たら、「詳細情報」を押してから「実行」を押します。

下の手順と同じことをします。保存先も同じ `models/drama3-ja` で、SHA-256も確かめます。「できました」と表示されたら完了です。途中で止まったときは、もう一度実行すると続きからダウンロードします。

**手で入力してダウンロードする**

Miniのフォルダで、次のように入力します。

**macOS**（ターミナルで、[Anime版](#作る)と同じように `cd` してから）

```bash
mkdir -p models/drama3-ja && cd models/drama3-ja
B=https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf/resolve/main
curl -L -C - -O $B/Drama-35B-A3B-Japanese-v3-Q4_K.gguf
curl -L -O $B/SHA256SUMS.txt
shasum -a 256 -c --ignore-missing SHA256SUMS.txt
cd ../..
```

最後に `Drama-35B-A3B-Japanese-v3-Q4_K.gguf: OK` と表示されれば、ファイルは正しくダウンロードできています。途中で止まったときは、もう一度同じように入力すると、続きからダウンロードします。

**Windows**（Miniのフォルダでコマンドプロンプトを開いて）

```bat
mkdir models\drama3-ja
cd models\drama3-ja
curl -L -C - -O https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf/resolve/main/Drama-35B-A3B-Japanese-v3-Q4_K.gguf
curl -L -O https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf/resolve/main/SHA256SUMS.txt
certutil -hashfile Drama-35B-A3B-Japanese-v3-Q4_K.gguf SHA256
cd ..\..
```

`certutil` が表示した値が、`SHA256SUMS.txt` の `Drama-35B-A3B-Japanese-v3-Q4_K.gguf` の行の値と同じなら、ファイルは正しくダウンロードできています。

speech.cppのモデルの一覧にある `drama-3` は、別のリポジトリ（sakasegawa/drama-3-GGUF）のモデルです。Miniで確かめたのは、上のDrama-3-Japaneseだけです。

### 起動する

**macOS**

```bash
./trpg-voice-bridge-mini --model ./models/drama3-ja/Drama-35B-A3B-Japanese-v3-Q4_K.gguf
```

**Windows**

```bat
trpg-voice-bridge-mini.exe --model .\models\drama3-ja\Drama-35B-A3B-Japanese-v3-Q4_K.gguf
```

ソースから起動している場合は、`./trpg-voice-bridge-mini` を `npm start --` に置き換えます。

- 保存先は、自動で `data-drama3` になります。
- ファイルが大きいので、起動に数分かかることがあります。Miniは、5GBを超えるモデルでは最大10分待ちます。
- Irodoriで作った声は、Drama 3では使えません。Drama 3は、声の元になる音声と、その音声が話している文（読み上げ文）を組にして使いますが、Irodoriで作った声には読み上げ文がないためです。

### Irodoriとの違い

- 声の説明は、参照音声のない声（声づくりで試聴している途中）だけ、読み上げる文の先頭に `[落ち着いた大人の男性の声] こんにちは。` のような形で付けて、モデルに渡します。参照音声のある声では、声も話し方も参照音声から決まるので、声の説明は渡しません。
- ひらがな・カタカナ・漢字が入った丸カッコは、どんな言葉でも、Drama 3の書き方の角カッコ（`（元気そうに）` なら `[元気そうに]`）に直して、書いた位置から効かせます。（笑い）（ため息）など一覧にある言葉は、Drama 3の指示（`[笑い]`、`[ため息]` など）に置き換えます。丸カッコは全角でも半角でもかまいません。読ませたい言葉は丸カッコに入れないでください。英字・数字・記号だけの丸カッコ（`（Verakia）`、`(1d20+5)` など）は、そのまま読み上げます（Irodoriでは、一覧にない言葉の丸カッコは読み上げます）。
- `（演技:〜）` `（感情:〜）` はIrodori用の書き方です。Drama 3では、演技は丸カッコに直接書きます（例：`（震える声で）`）。
- Irodori v4で指示になる絵文字は、意味の近いDrama 3の指示に置き換えます（😆 は `[喜びを込めて]`、🤭 は `[笑い]` など。一覧にある言葉と同じ絵文字は、その言葉と同じ指示になります）。ほかの絵文字は、そのまま渡します。
- チャットに `[囁き]` のように、Drama 3の書き方で直接書くこともできます。角カッコは全角（`［囁き］`）でもかまいません。Miniが半角に直してから渡します。
- 話す速度、生成ステップ数（`--steps`）、CFG、感情ブーストは使いません。声づくりの画面の基本設定で変えられるのは、声の説明と試聴するセリフです。詳細設定のボタンはありません。seedは「別の候補」で変わります。
- Drama 3は、元の音声の話し方をまねて、どのセリフも話します。説明から作る声は、決定したときの試聴の音声が元の音声になるので、抑揚のあるセリフで試聴してください。最初の試聴のセリフは「はじめまして！これからこの声でお話しします。よろしくお願いします！」です。（ブリッジ声登録）で説明を付けて作る声も、このセリフで作ります。落ち着いたセリフで決めると、棒読みに聞こえやすくなります。
- 声づくりで決定すると、最後に試聴したセリフを、その声の読み上げ文として保存します（`reference-voices.json`）。声を登録するときと、Miniを起動して最初にその声を使うときに、元の音声と読み上げ文から、Drama 3用の声のファイルを作ります。ファイルは作るたびに消します。
- `/bridge help`、`/bridge join` のときのヒント、`/bridge list` も、Drama 3に合わせた内容になります。感情の指示の説明はDrama 3の書き方になり、一覧には速度と感情ブーストを出しません。

使える言葉と、置き換わるDrama 3の指示：

喜び→`[喜びを込めて]` 怒り→`[怒りを込めて]` 悲しみ→`[悲しげに]` 驚き→`[驚いて]` 心配→`[心配そうに]` 緊張→`[慌てて]` 安堵→`[安堵して]` 自信→`[得意げに]` 照れ→`[照れながら]` 囁き・ささやき・小声→`[囁き]` 優しく→`[優しく]` 笑い→`[笑い]` ため息→`[ため息]` 早口→`[早口で]` ゆっくり→`[ゆっくりと]` 叫び→`[叫び]` 眠そう→`[眠そうに]` 懇願→`[懇願するように]` ナレーション→`[ナレーション]` 間→`[少し間を置いて]`

### 既知の問題

- （笑い）などの指示のあとで、文の残りを読まずに終わることがあります。モデルの性質で、GPUでもCPUでも起きます。同じ文とseedなら毎回同じになるので、気になる声は、声づくりの画面の「別の候補」でseedを変えてみてください。

## 注意

- モデルのライセンスと利用上の制限（モデルカードの記載）に従ってください。
  - v5-Small（Q8_0など）：MITライセンスで、利用上の制限があります（[モデルカード](https://huggingface.co/Aratako/Irodori-TTS-v5-Small)）。
  - PDD-4step・PDD-2step：MITライセンスです（[PDD-4stepのモデルカード](https://huggingface.co/dena-ai/Irodori-TTS-v5-Small-PDD-4step)、[PDD-2stepのモデルカード](https://huggingface.co/dena-ai/Irodori-TTS-v5-Small-PDD-2step)）。
  - v4.1-Small：MITライセンスで、利用上の制限があります（[モデルカード](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small)）。
  - Anime版：MITライセンスで、v4.1-Smallと同じ利用上の制限があります（[モデルカード](https://huggingface.co/phasefield-audio/Irodori-TTS-v4.1-Anime)）。
  - Yomi版：MITライセンスです（[モデルカード](https://huggingface.co/takuma104/Irodori-TTS-v4.1-Small-Yomi)）。
  - Large版：[Gemma Terms of Use](https://ai.google.dev/gemma/terms) です（[モデルカード](https://huggingface.co/Aratako/Irodori-TTS-v4-Large)）。
  - Drama-3-Japanese：Fish Audio Community License です（[モデルカード](https://huggingface.co/Aratako/Drama-3-Japanese)）。
- Anime版のモデルカードには、声の説明と絵文字の効き方がv4.1-Smallと違う場合がある、と書かれています。Miniの声の説明や、（怒り）などの演技の指示の効き方が変わることがあります。
- [README](README.md#利用上の注意)の「利用上の注意」も守ってください。
