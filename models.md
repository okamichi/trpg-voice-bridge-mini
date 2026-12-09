# ほかの音声モデルを使う

TRPG Voice Bridge Miniには、音声モデル「Irodori-TTS-v4.1-Small」のQ4_Kの量子化モデルが入っており、このモデルを利用するように固定化されています。あなたの環境に応じて、このほかに、次のモデルも利用できます。

| モデル                         | どんなモデルか                                                                                                                                      | ファイルの大きさ | ライセンス                                              | 用意のしかた                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------- | -------------------------------------------------------------------- |
| Irodori-TTS-v4.1-Small         | Miniに入っているモデル                                                                                                                              | 0.86GB           | MIT                                                     | 用意は要りません                                                     |
| Irodori-TTS-v4.1-Anime         | Smallを、アニメ調の話し方の音声で追加学習したモデル                                                                                                 | 0.86GB（Q4_K）   | MIT                                                     | スクリプトで作ります（[1](#1-anime版とyomi版を作る)）                |
| Irodori-TTS-v4.1-Small-Yomi    | Smallを、漢字をより正しく読むように追加学習したモデル                                                                                               | 0.86GB（Q4_K）   | MIT                                                     | スクリプトで作ります（[1](#1-anime版とyomi版を作る)）                |
| Irodori-TTS-v4-Large           | Smallの約4倍の大きさのモデル。声の説明や元の音声によく従います。そのかわり、漢字の読みは少し不正確で、音声を作るのに2〜4倍かかります                | 2.62GB（Q4_K）～ | [Gemma Terms of Use](https://ai.google.dev/gemma/terms) | Miniでダウンロードします（[2](#2-large版をダウンロードする)）        |
| Drama-3-Japanese（試験的）     | Fish Audio Drama 3を日本語で追加学習した、とても大きなモデル。笑い・ため息などの演技を、文の中の好きな位置に入れられます                            | 22.4GB（Q4_K）   | Fish Audio Community License                            | ダウンロードします（[4](#4-drama-3-japaneseを使う試験的)）           |
| Irodori-TTS-v5-Small（試験的） | Irodori-TTSの新しい版。文の中に英語のタグで演技を書けて、声の説明と話し方を分けて指定できます | 1.11GB（Q4_K）～ | MIT                                                     | Miniでダウンロードします（[5](#5-irodori-tts-v5-smallを使う試験的)） |

用意したモデルは、起動するときに指定します（[3](#3-モデルを指定して起動する)）。指定しなければ、いつもどおりSmallで起動します。

## 1. Anime版とYomi版を作る

Anime版とYomi版は、Miniで使える形式（GGUF）では公開されていません。そこで、公開されているモデルのファイルを、スクリプトでGGUFに変換します。どちらも同じスクリプトで、作るときにどちらかを選びます。

Yomi版は、Smallを、漢字をより正しく読むように追加学習したモデルです。音読みと訓読みの取り違えや、あまり使われない語の読み間違いが減ります。Yomi版のモデルカードにある、Smallが読み間違える例文5つを読ませたところ、Yomi版では5つとも正しい読みになりました。速さとメモリはSmallと同じです。

### 必要なもの

- Miniを展開したフォルダ（ソースから起動している場合は、そのフォルダ）
- 空き容量：9GB以上。空きが足りないときは、始める前に止まります。できあがるファイルは0.86GBで、作業用のファイルは終わると消えます
- インターネット接続：約3.1GBをダウンロードします

### スクリプトを用意する

次の2つのファイルを、Miniのフォルダ（`trpg-voice-bridge-mini` と同じ場所）に保存します。

| パソコン | 保存するファイル                                                                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS    | [make_model.py](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make_model.py) と [make-model.sh](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make-model.sh)   |
| Windows  | [make_model.py](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make_model.py) と [make-model.bat](https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/make-model.bat) |

リンク先のページの右上にある、ダウンロードのボタン（「Download raw file」）を押すと保存できます。ソースから起動している場合は、最初からフォルダに入っているので、この手順は要りません。

### 作る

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

- 時間の大半はダウンロードです。
- 途中で止まったときは、もう一度同じように実行します。済んだところから続けます。
- 作業用のファイルは、Miniのフォルダの中の `work` フォルダにまとめて置き、できあがったら `work` ごと消します。パソコンのほかの場所には何も入れません。
- 作業の中身は次のとおりです。
  1. 変換に使うPythonと、そのパッケージ（numpy、safetensors、gguf、pyyaml）を `work` に入れます。
  2. モデルのファイルをダウンロードします。Anime版は [phasefield-audio/Irodori-TTS-v4.1-Anime](https://huggingface.co/phasefield-audio/Irodori-TTS-v4.1-Anime) から、Yomi版は [takuma104/Irodori-TTS-v4.1-Small-Yomi](https://huggingface.co/takuma104/Irodori-TTS-v4.1-Small-Yomi) から取ります。
  3. GGUF（F32）に変換します。Smallと共通の部分（音声コーデックなど）は、Miniに入っているSmallのファイルから取ります。
  4. Miniに入っている音声生成のプログラムで、Q4_Kに量子化します。

### Q4_K以外の種類を作る

`--type` で種類を選べます。量子化の種類は `q4_k`（指定しないとき）、`q5_k`、`q6_k`、`q8_0`、`f16` で、サイズが大きくなり、GPUのメモリもより多く消費しますが、精度は上がります。

- macOS：`sh make-model.sh --type q8_0`
- Windows：Miniのフォルダでコマンドプロンプトを開き、`make-model.bat --type q8_0`

`--model anime` か `--model yomi` を付けると、どちらを作るかを聞かれずに始まります（例：`sh make-model.sh --model yomi --type q8_0`）。

Windowsでコマンドプロンプトを開くには、エクスプローラーでMiniのフォルダを開き、上のアドレス欄に `cmd` と入力してEnterを押します。そのフォルダで開いた状態になります。

できるファイルの名前は、`Irodori-TTS-859M-Yomi-v4.1-Q8_0.gguf` のように種類の名前が入ります。

## 2. Large版をダウンロードする

Large版のライセンスは、Small・Animeと違い、[Gemma Terms of Use](https://ai.google.dev/gemma/terms) です。使う前に読んでください。

Miniのフォルダで、次のように入力します。

**macOS**（ターミナルで、[Anime版](#作る)と同じように `cd` してから）

```bash
SPEECH_MODEL_DIR="$PWD/models" ./runtime/speech/speech pull irodori-tts-large:q4_k
```

**Windows**（Miniのフォルダでコマンドプロンプトを開いて）

```bat
set SPEECH_MODEL_DIR=%CD%\models
runtime\speech\speech.exe pull irodori-tts-large:q4_k
```

リリース版のZIPパッケージではなくて、ソースコードからビルドして起動している場合は、`./runtime/speech/speech` を `.packaging/speech-runtime/speech` に置き換えて実行してください。

- `SPEECH_MODEL_DIR` は保存先です。フォルダの場所を最初から（`/` やドライブ名から）書く必要があるので、`"$PWD/models"`（Windowsでは `%CD%\models`）と書いて、今いるフォルダの中の `models` を指定しています。
- 最後に、保存した場所が表示されます。保存先は種類ごとに違い、`q4_k` なら `models/sakasegawa--Irodori-TTS-v4-Large-GGUF/ac3e473f…/Irodori-TTS-3.4B-v4-Q4_K.gguf` です。
- 大きさとSHA-256を確かめてから保存します。途中で止まったときは、もう一度同じように入力すると、続きからダウンロードします。

Large版は、音声を作るときのメモリも多く使います。同じセリフを作ったとき、Smallの約1.1GBに対して、Large版（Q4_K）は約2.9GBでした（Apple M4 MaxのMacで測った値）。

選べる種類は次のとおりです。`irodori-tts-large:q4_k` の `q4_k` の部分を入れ替えます。

| 指定                     | 大きさ         |
| ------------------------ | -------------- |
| `irodori-tts-large:q4_k` | 2.62GB         |
| `irodori-tts-large:q5_k` | 2.93GB         |
| `irodori-tts-large:q6_k` | 3.27GB         |
| `irodori-tts-large`      | 3.88GB（Q8_0） |
| `irodori-tts-large:f16`  | 6.96GB         |

量子化の種類は `q4_k`、`q5_k`、`q6_k`、`q8_0`、`f16` で、サイズが大きくなり、GPUのメモリもより多く消費しますが、精度は上がります。

## 3. モデルを指定して起動する

起動するときに、環境変数 `TRPG_VOICE_BRIDGE_MINI_MODEL` に、使うモデルのファイルの場所を入れます。

**macOS**（ターミナルで、Miniのフォルダに `cd` してから）

```bash
# Anime版
TRPG_VOICE_BRIDGE_MINI_MODEL=./Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf ./trpg-voice-bridge-mini

# Yomi版
TRPG_VOICE_BRIDGE_MINI_MODEL=./Irodori-TTS-859M-Yomi-v4.1-Q4_K.gguf ./trpg-voice-bridge-mini

# Large版
TRPG_VOICE_BRIDGE_MINI_MODEL=./models/sakasegawa--Irodori-TTS-v4-Large-GGUF/ac3e473f393b620c108c18ba848c337abb6d2348844da90c8b291812dd96bd6e/Irodori-TTS-3.4B-v4-Q4_K.gguf ./trpg-voice-bridge-mini
```

**Windows**（Miniのフォルダでコマンドプロンプトを開いて）

```bat
rem Anime版
set TRPG_VOICE_BRIDGE_MINI_MODEL=.\Irodori-TTS-859M-Anime-v4.1-Q4_K.gguf
trpg-voice-bridge-mini.exe
```

```bat
rem Yomi版
set TRPG_VOICE_BRIDGE_MINI_MODEL=.\Irodori-TTS-859M-Yomi-v4.1-Q4_K.gguf
trpg-voice-bridge-mini.exe
```

```bat
rem Large版
set TRPG_VOICE_BRIDGE_MINI_MODEL=.\models\sakasegawa--Irodori-TTS-v4-Large-GGUF\ac3e473f393b620c108c18ba848c337abb6d2348844da90c8b291812dd96bd6e\Irodori-TTS-3.4B-v4-Q4_K.gguf
trpg-voice-bridge-mini.exe
```

ソースから起動している場合は、`./trpg-voice-bridge-mini` を `npm start` に置き換えます。

- 指定が効くのは、その起動のときだけです。次にふつうに起動すると、Smallに戻ります。Windowsの `set` は、そのコマンドプロンプトの画面を閉じるまで効きます。
- ファイルが見つからないときは、「音声モデルが見つかりません」と表示して起動しません。
- 起動オプション（`--steps` など）も、いつもどおり付けられます。
- キャラと声の登録（`data` フォルダ）は、モデルを替えてもそのまま使えます。登録した声の元になる音声は、Anime版・Yomi版・Large版でも読み上げに使えます。Drama-3-Japaneseだけは別のフォルダで使います（[4](#4-drama-3-japaneseを使う試験的)）。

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

### 起動する

**Irodoriとは別のデータフォルダで使います。** `--data-dir` で、新しいフォルダを指定してください。

**macOS**

```bash
TRPG_VOICE_BRIDGE_MINI_MODEL=./models/drama3-ja/Drama-35B-A3B-Japanese-v3-Q4_K.gguf ./trpg-voice-bridge-mini --data-dir ./data-drama3
```

**Windows**

```bat
set TRPG_VOICE_BRIDGE_MINI_MODEL=.\models\drama3-ja\Drama-35B-A3B-Japanese-v3-Q4_K.gguf
trpg-voice-bridge-mini.exe --data-dir .\data-drama3
```

ソースから起動している場合は、`./trpg-voice-bridge-mini` を `npm start --` に置き換えます（例：`npm start -- --data-dir ./data-drama3`）。

- ファイルが大きいので、起動に数分かかることがあります。Miniは、5GBを超えるモデルでは最大10分待ちます。
- Irodoriで作った声は、Drama 3では使えません。Drama 3は、声の元になる音声と、その音声が話している文（読み上げ文）を組にして使いますが、Irodoriで作った声には読み上げ文がないためです。

### Irodoriとの違い

- 声の説明は、参照音声のない声（声づくりで試聴している途中）だけ、読み上げる文の先頭に `[落ち着いた大人の男性の声] こんにちは。` のような形で付けて、モデルに渡します。参照音声のある声では、声も話し方も参照音声から決まるので、声の説明は渡しません。
- ひらがな・カタカナ・漢字が入った丸カッコは、どんな言葉でも、Drama 3の書き方の角カッコ（`（元気そうに）` なら `[元気そうに]`）に直して、書いた位置から効かせます。（笑い）（ため息）など一覧にある言葉は、Drama 3の指示（`[笑い]`、`[ため息]` など）に置き換えます。丸カッコは全角でも半角でもかまいません。読ませたい言葉は丸カッコに入れないでください。英字・数字・記号だけの丸カッコ（`（Verakia）`、`(1d20+5)` など）は、そのまま読み上げます（Irodoriでは、一覧にない言葉の丸カッコは読み上げます）。
- `（演技:〜）` `（感情:〜）` はIrodori用の書き方です。Drama 3では、演技は丸カッコに直接書きます（例：`（震える声で）`）。
- Irodoriで指示になる絵文字は、意味の近いDrama 3の指示に置き換えます（😆 は `[喜びを込めて]`、🤭 は `[笑い]` など。一覧にある言葉と同じ絵文字は、その言葉と同じ指示になります）。ほかの絵文字は、そのまま渡します。
- チャットに `[囁き]` のように、Drama 3の書き方で直接書くこともできます。角カッコは全角（`［囁き］`）でもかまいません。Miniが半角に直してから渡します。
- 話す速度、生成ステップ数（`--steps`）、CFG、感情ブーストは使いません。声づくりのフォームにも出ません。設定できるのは、声の説明、試聴するセリフ、seedです。
- Drama 3は、元の音声の話し方をまねて、どのセリフも話します。説明から作る声は、決定したときの試聴の音声が元の音声になるので、抑揚のあるセリフで試聴してください。最初の試聴のセリフは「はじめまして！これからこの声でお話しします。よろしくお願いします！」です。（ブリッジ声登録）で説明を付けて作る声も、このセリフで作ります。落ち着いたセリフで決めると、棒読みに聞こえやすくなります。
- 声づくりで決定すると、最後に試聴したセリフを、その声の読み上げ文として保存します（`reference-voices.json`）。声を登録するときと、Miniを起動して最初にその声を使うときに、元の音声と読み上げ文から、Drama 3用の声のファイルを作ります。ファイルは作るたびに消します。
- `/bridge help`、`/bridge join` のときのヒント、`/bridge list` も、Drama 3に合わせた内容になります。感情の指示の説明はDrama 3の書き方になり、一覧には速度と感情ブーストを出しません。

### 既知の問題

- （笑い）などの指示のあとで、文の残りを読まずに終わることがあります。モデルの性質で、GPUでもCPUでも起きます。同じ文とseedなら毎回同じになるので、気になる声は、声づくりのフォームでseedを変えてみてください。

## 5. Irodori-TTS-v5-Smallを使う（試験的）

[Irodori-TTS-v5-Small](https://huggingface.co/Aratako/Irodori-TTS-v5-Small) は、Irodori-TTSの新しい版です。文の中に英語のタグ（`[calm]` や `<whisper>…</whisper>` など）を書いて演技を指示したり、声の説明と話し方を分けて指定したりできます。

Mini 0.7.8までに入っているspeechでは、v5はダウンロードも読み込みもできません。

### ダウンロードする

[Large版](#2-large版をダウンロードする)と同じ方法です。Miniのフォルダで、次のように入力します。

**macOS**（ターミナルで、[Anime版](#作る)と同じように `cd` してから）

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

### 起動する

ソースから使う場合は、リポジトリ直下で次を実行します。内蔵のspeech.cppが `models/` から上記のQ8_0を読み込み、Bridgeが `data-v5/` の声と設定を使います。

```sh
npm start -- --irodori-v5-gguf
```

この変更を含む配布版では、macOS は `./trpg-voice-bridge-mini --irodori-v5-gguf`、Windows は `trpg-voice-bridge-mini.exe --irodori-v5-gguf` です。ほかの量子化を試すには、環境変数 `TRPG_VOICE_BRIDGE_MINI_MODEL` に取得したGGUFのパスを指定し、同じオプションで起動します。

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

声作りフォームで指定した「声の説明」は参照音声を作るときに使います。チャットではその音声でキャラの声を指定し、話し方と文中のタグで演技を指示します。たとえば `（笑いをこらえて）本当に？` は `[stifled laugh]本当に？` として生成します。ステップ数の既定は40です。

## 注意

- モデルのライセンスと利用上の制限（モデルカードの記載）に従ってください。
  - Anime版：MITライセンスで、Smallと同じ利用上の制限があります（[モデルカード](https://huggingface.co/phasefield-audio/Irodori-TTS-v4.1-Anime)）。
  - Yomi版：MITライセンスです（[モデルカード](https://huggingface.co/takuma104/Irodori-TTS-v4.1-Small-Yomi)）。
  - Large版：[Gemma Terms of Use](https://ai.google.dev/gemma/terms) です（[モデルカード](https://huggingface.co/Aratako/Irodori-TTS-v4-Large)）。
  - Drama-3-Japanese：Fish Audio Community License です（[モデルカード](https://huggingface.co/Aratako/Drama-3-Japanese)）。
  - v5：MITライセンスで、Smallと同じ利用上の制限があります（[モデルカード](https://huggingface.co/Aratako/Irodori-TTS-v5-Small)）。
- Anime版のモデルカードには、声の説明と絵文字の効き方がSmallと違う場合がある、と書かれています。Miniの声の説明や、（怒り）などの演技の指示の効き方が変わることがあります。
- 音声を作るときのステップ数（最初は12）は、Smallで聴き比べて決めた値です。ほかのモデルで聞こえ方が気になるときは、`--steps` で変えてみてください。
- [README](README.md#利用上の注意)の「利用上の注意」も守ってください。
