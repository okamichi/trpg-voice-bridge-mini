# 声づくり（ブラウザ版）

プレイヤーがブラウザでキャラの声を作り、Bridge Mini に登録できる `.tvoice` ファイルに書き出すページです。合成はブラウザの中だけで行い、入力した文や音声はどこにも送りません。

## 使える環境

- Chrome・Edge・Firefox・Safari の最新版。スマートフォンでは、機種によって動かないことがあります（合成に 3.6 GB のメモリを確保するため）
- メモリ 16 GB 以上を推奨（合成に 3.6 GB を確保します）
- モデルをブラウザに保存するなら、空き 1.8 GB 以上（保存できるのは 1 つだけ）
- ページはクロスオリジン分離（COOP/COEP）されている必要があります。下の「配信する」を参照

## 手元で使う

```sh
npm run web:serve
```

`http://127.0.0.1:8080/` を開きます。`serve.mjs` が COOP/COEP を付けて配信します。ポートは `npm run web:serve -- --port 8081` で変えられます。

## 配信する

```sh
npm run web:build
```

`dist/designer-web/` に静的ファイル一式ができます（書き出し先は `node designer-web/build.mjs <フォルダ>` で変えられます）。どの静的ホストにも置けます。

- `_headers` を読むホスト（Cloudflare Pages、Netlify など）は、それで COOP/COEP を付けます
- ヘッダーを付けられないホスト（GitHub Pages）では、`coi-sw.js` が付けます。初回だけページが 1 回再読み込みされます
- このリポジトリの GitHub Pages には、`.github/workflows/pages.yml` が置きます。リリースを公開したときはそのタグの版を、手動で動かしたときは選んだブランチの版を、`<Pages の URL>/designer-web/` に置きます。リポジトリの設定で、Pages の Source を「GitHub Actions」にし、Environments の `github-pages` で `v*` のタグからの配信を許可しておきます

### 自分のサーバーに置く

`dist/designer-web/` の中身を、そのままサーバーに置きます（`designer-web/` の元のフォルダでも動きますが、版の表示が「dev」になり、ビルドやテストのファイルも一緒に置くことになります）。

- HTTPS で配信します（手元の `localhost` を除き、HTTP では動きません）
- どのフォルダの下に置いても動きます
- Apache では、同じフォルダに次の `.htaccess` を置くと COOP/COEP を付けられます。ヘッダーを付けられないサーバーでも、`coi-sw.js` が代わりに付けます（初回だけページが 1 回再読み込みされます）

```apache
# Apache: WebAssembly のマルチスレッドに必要なクロスオリジン分離（COOP/COEP）を付ける
<IfModule mod_headers.c>
  Header set Cross-Origin-Opener-Policy "same-origin"
  Header set Cross-Origin-Embedder-Policy "require-corp"
  Header set Cross-Origin-Resource-Policy "same-origin"
</IfModule>
AddType application/wasm .wasm
AddType text/javascript .js
```

- 新しい版に置き換えたあと、ブラウザが古い JavaScript をキャッシュから使い、画面がおかしくなることがあります（モデル欄が空になる、など）。そのときは、ブラウザのキャッシュを空にして読み込み直します

## モデル

声の説明から声を作れる Irodori-TTS v5 の Q8_0 を、次の 3 つから選びます。画面には精度の高い順に並び、既定は v5-Small です。リビジョン・大きさ・SHA-256 は、irodori-cpu のモデル一覧と同じ値に固定しています（`src/model.js`）。

| 順  | モデル             | 取得元とリビジョン                                            | ファイル（バイト数）                                       | ステップ数 |
| --- | ------------------ | ------------------------------------------------------------- | ---------------------------------------------------------- | ---------- |
| 1   | v5-Small（RF）     | `sakasegawa/Irodori-TTS-v5-Small-GGUF` の `2ee8d8a`           | `Irodori-TTS-1.3B-v5-Q8_0.gguf`（1,658,369,632）           | 40         |
| 2   | v5-Small-PDD-4step | `sakasegawa/Irodori-TTS-v5-Small-PDD-4step-GGUF` の `555e378` | `Irodori-TTS-1.3B-PDD-4step-v5-Q8_0.gguf`（1,759,757,216） | 4          |
| 3   | v5-Small-PDD-2step | `sakasegawa/Irodori-TTS-v5-Small-PDD-2step-GGUF` の `e74afc9` | `Irodori-TTS-1.3B-PDD-2step-v5-Q8_0.gguf`（1,759,669,920） | 2          |

- 精度の順は irodori-cpu の測定（`int8`）によります。短い 20 文の聞き取りの誤り（CER）は v5-Small 0.91%、PDD-2step 1.41%、PDD-4step 1.91% です。長い段落を続けて話させると PDD-4step 5.61%、PDD-2step 19.9% で、PDD-2step は長い文で言葉が崩れやすくなります
- v5-Small は、Bridge Mini と同じリポジトリ・リビジョンです（Mini は同じモデルの Q4_K で読み上げます）
- PDD の 2 つは、v5-Small をそれぞれ 4・2 ステップに蒸留したもので、候補を速く作れます。詳細設定で、同梱の小さい decoder `w768-48k` も選べます（元の decoder とほぼ同じ音で、速い）。精度の落ちる `w384-48k` は選べません
- 「モデルをダウンロード」：選んだモデルを Hugging Face から取得し、大きさと SHA-256 を確かめてからブラウザ（OPFS）に保存します。次からは自動で読み込みます
- 「手元の GGUF を選ぶ」：大きさと SHA-256 から 3 つのどれかを見分けて使います。「ブラウザにも保存する」にチェックすると、保存して次から自動で読み込みます
- ブラウザに保存できるモデルは 1 つだけです。別のモデルを保存すると、前のモデルは消えます（確認が出ます）。保存したモデルは、詳細設定の「保存済みモデルを削除」で消せます
- PDD で作った声を、Mini で同じ声の説明と seed から作り直すと、Mini の v5-Small で作るので別の声になります。ブラウザで作った声は、書き出した参照音声で使ってください

合成部分は [irodori-wasm](https://github.com/ifritJP/irodori-wasm) のビルド済みファイルを、そのまま `vendor/irodori-wasm/` に置いています。版とライセンスは `vendor/irodori-wasm/README.md` にあります。

## 声の作り方

1. キャラ名、声の説明、試聴する台詞を入れます。キャラ名は VTT で使う名前と同じにします。話し方は任意ですが、設定すると棒読みになる確率が減ります。「サンプルを使う（設定例）」の「このサンプルを使う」で、サンプルの設定を入れることもできます（`src/samples.js`）
2. 「候補を作る」で 1〜3 案を作ります（標準は 2 案）。同じ説明・台詞・話し方で、seed だけを変えます。押してから 60 秒を超えそうなときは、そこで止めます
3. 候補を聴いて 1 つ選びます。説明を変えて作り直すときは「選んだ候補の声を元に作り直す」が使えます
4. 「この声で試す」で、選んだ候補を参照にして別の台詞を読ませます。話し方を空欄にすると、候補と同じ話し方で読みます。書き出す参照音声は変わりません
5. 「.tvoice を書き出す」で内容を確かめて保存します

## `.tvoice` の中身

ZIP で、`voice.json` と `reference.wav`（選んだ候補の音声。モノラル 16-bit PCM）の 2 ファイルです。形式は Voice Package v1（`format: "trpg-voice-bridge-voice"`、`version: 1`、`modelFamily: "irodori-v5"`）で、Mini の取り込みと同じ規則で確かめてから書き出します（`src/tvoice.js`）。選んだ候補を作ったときの話し方を `voice.style` に書き、Mini は卓での読み上げにも同じ話し方を使います（空欄なら書きません）。速度・ステップ数・CFG は書かず、Mini の設定に任せます。`generator` には、選んだ候補を作ったモデル・ステップ数・decoder を記録します（記録用で、Mini の読み上げには使いません）。

## Discord での登録

- 音声担当（`/bridge join` をした人）が `/bridge import` を実行し、`file` に `.tvoice` を添付します
- または、Mini が読み上げているテキストチャンネルで Mini の Bot をメンションし、同じ投稿に `.tvoice` を 1 件添付します。JOINテキストチャンネルのメンバーなら誰でも確認ボタンを押せます
