# 声づくり（ブラウザ版）

プレイヤーがブラウザでキャラの声を作り、Bridge Mini に登録できる `.tvoice` ファイルに書き出すページです。合成はブラウザの中だけで行い、入力した文や音声はどこにも送りません。

## 使える環境

- PC の Chrome・Edge・Firefox の最新版。Safari とスマートフォンでは動きません（WebAssembly の Relaxed SIMD とメモリのため）
- メモリ 16 GB 以上を推奨（合成に 3.6 GB を確保します）
- モデルをブラウザに保存するなら、空き 1.7 GB 以上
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

## モデル

Irodori-TTS v5-Small（RF）の Q8_0 を使います。Bridge Mini と同じリポジトリ・リビジョンに固定しています（`src/model.js`）。

| 項目     | 値                                                                                   |
| -------- | ------------------------------------------------------------------------------------ |
| 取得元   | `sakasegawa/Irodori-TTS-v5-Small-GGUF` の `2ee8d8a2446038ea34ef09d55f5c0ad51251af33` |
| ファイル | `Irodori-TTS-1.3B-v5-Q8_0.gguf`（1,658,369,632 バイト）                              |
| SHA-256  | `b7e32a22df96c0de6c720b8f1fefcb44e4f4f2660e8e55d1ca310e703ac6cda7`                   |

- 「モデルをダウンロード」：Hugging Face から取得し、大きさと SHA-256 を確かめてからブラウザ（OPFS）に保存します。次からは自動で読み込みます
- 「手元の GGUF を選ぶ」：同じファイルを持っていれば、それを確かめて使います。「ブラウザにも保存する」にチェックすると、保存して次から自動で読み込みます
- 保存したモデルは、詳細設定の「保存済みモデルを削除」で消せます

合成部分は [irodori-wasm](https://github.com/ifritJP/irodori-wasm) のビルド済みファイルを、そのまま `vendor/irodori-wasm/` に置いています。版とライセンスは `vendor/irodori-wasm/README.md` にあります。

## 声の作り方

1. キャラ名、声の説明、試聴する台詞を入れます。キャラ名は VTT で使う名前と同じにします
2. 「候補を作る」で 1〜3 案を作ります（標準は 2 案）。同じ説明と台詞で、seed だけを変えます。押してから 60 秒を超えそうなときは、そこで止めます
3. 候補を聴いて 1 つ選びます。説明を変えて作り直すときは「選んだ候補の seed で作り直す」が使えます
4. 「この声で試す」で、選んだ候補を参照にして別の台詞を読ませます。書き出す参照音声は変わりません
5. 「.tvoice を書き出す」で内容を確かめて保存します

## `.tvoice` の中身

ZIP で、`voice.json` と `reference.wav`（選んだ候補の音声。モノラル 16-bit PCM）の 2 ファイルです。形式は Voice Package v1（`format: "trpg-voice-bridge-voice"`、`version: 1`、`modelFamily: "irodori-v5"`）で、Mini の取り込みと同じ規則で確かめてから書き出します（`src/tvoice.js`）。速度・ステップ数・CFG は書かず、Mini の設定に任せます。

## Discord での登録

- 音声担当（`/bridge join` をした人）が `/bridge import` を実行し、`file` に `.tvoice` を添付します
- または、Mini が読み上げているテキストチャンネルで Mini の Bot をメンションし、同じ投稿に `.tvoice` を 1 件添付します。音声担当が確認ボタンを押すと登録されます
