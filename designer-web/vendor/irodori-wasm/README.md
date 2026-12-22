# irodori-wasm（合成部分だけ）

ブラウザ版の声づくりは、[ifritJP/irodori-wasm](https://github.com/ifritJP/irodori-wasm) の合成部分をそのまま使う。画面は `designer-web/` の自作で、irodori-wasm の画面・要約用 LLM・chibi-tts・WebGPU codec は取り込んでいない。

| 項目 | 内容 |
| --- | --- |
| 取得元 | gh-pages ブランチ `b85dbebca6796f0e2a1b1806a21004fb70dbc230`（2026-12-20、main `45818479d3d2859c0d574e46f2df79ae085ef1c8` のビルド） |
| ランタイム | nyosegawa/irodori-cpu 0.2.0（`37305ce`）に追従した WebAssembly 版（SIMD128・Relaxed SIMD・pthreads） |
| ライセンス | Apache License 2.0（`LICENSE`）。改変の内容は `NOTICE.txt` |
| 変更 | なし（ファイルはビルド済みのものをそのまま置いた） |

| ファイル | SHA-256 |
| --- | --- |
| `wasm/irodori_web.js` | `b8a20b05f9a3fdb3525e62ce512795f46342182958abf7741fd733b1c8718309` |
| `wasm/irodori_web.wasm` | `da9a1f47f5afac40bf9ba4719e3b497be880e346b6c392ed379cd0e9c12d4910` |
| `worker.js` | `8ac9181104a840c9dcc9eef2499e3be2e96c545021c180a8cd7dfb39c1800a56` |

`NOTICE.txt` は irodori-wasm の配布物のもので、ここで使わない部品（llama.cpp、要約用 LLM、chibi-tts）の告知も含む。

## 使い方の前提

- `worker.js` は、`wasm/irodori_web.js` と一つの Blob にまとめて起動する（irodori-wasm の `createWorker()` と同じ形。`designer-web/src/engine.js`）。
- マルチスレッド版だけなので、ページがクロスオリジン分離（COOP/COEP）されていないと動かない。
- WebAssembly の固定メモリを 3600 MiB 確保する。Safari（Relaxed SIMD 非対応）とスマートフォンでは動かない。
