#!/bin/sh
# Irodori-TTS v5 の LLM assist 用に、llama.cpp の llama-server を起動する（Mac）。
# 元モデル gemma-4-E2B-it は初回だけ Hugging Face から取得し、Mini の LoRA を重ねる。
# 使い方: ./start_llm_server.sh [q8|q4] [ポート]   既定は q8・1234
#   元モデルは q8 が Q8_0（約5GB）、q4 が Q4_K_M（約3.1GB）。q4 はメモリの少ない機種向け。
#   GPU のない環境や重いマシンには LLM assist を勧めない。
#   ダウンロードした元モデルの保存先は、llama.cpp の LLAMA_CACHE で変えられる。
#   llama-server の場所は LLAMA_SERVER で指定できる（未指定なら ./llama.cpp の中、次に PATH）。
#   待ち受けるアドレスは LLAMA_HOST で変えられる（未指定なら 127.0.0.1 で、このパソコンからだけつなげる）。
#   別のパソコンの Mini から使うときは LLAMA_HOST=0.0.0.0 ./start_llm_server.sh。
#   パスワードはないので、家の中など信頼できるネットワークだけで使う。
set -eu
cd "$(dirname "$0")"
QUANT="${1:-q8}"
PORT="${2:-1234}"
HOST="${LLAMA_HOST:-127.0.0.1}"
LORA="models/bridge-gemma4-e2b-it-lora-v1.gguf"

case "$QUANT" in
  q8) BASE="unsloth/gemma-4-E2B-it-GGUF:Q8_0" ;;
  q4) BASE="unsloth/gemma-4-E2B-it-GGUF:Q4_K_M" ;;
  *) echo "量子化は q8 か q4 で指定してください（例: ./start_llm_server.sh q8 1234）" >&2; exit 1 ;;
esac

SERVER="${LLAMA_SERVER:-}"
if [ -z "$SERVER" ]; then
  for candidate in ./llama.cpp/build/bin/llama-server ./llama.cpp/llama-server; do
    if [ -x "$candidate" ]; then SERVER="$candidate"; break; fi
  done
fi
if [ -z "$SERVER" ]; then SERVER="$(command -v llama-server || true)"; fi
if [ -z "$SERVER" ]; then
  cat >&2 <<'EOF'
llama-server が見つかりません。次のどれかで用意してください。
  - Homebrew: brew install llama.cpp
  - 公式リリース（macOS arm64）を ./llama.cpp に展開: https://github.com/ggml-org/llama.cpp/releases
  - ソースからビルド: git clone https://github.com/ggml-org/llama.cpp ./llama.cpp
場所を指定するときは LLAMA_SERVER=/path/to/llama-server を付けて起動してください。
EOF
  exit 1
fi
if [ ! -f "$LORA" ]; then
  echo "LoRA が見つかりません（${LORA}）。https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/irodori-v5.md の「配布版で使う場合」を見てください。" >&2
  exit 1
fi

case "$HOST" in
  127.0.0.1|localhost|::1)
    echo "Mini は次のオプションを付けて起動してください: --assist-llm-endpoint http://127.0.0.1:${PORT}/v1" ;;
  *)
    case "$HOST" in
      0.0.0.0|::) ADDRESS="（このパソコンのアドレス）" ;;
      *) ADDRESS="$HOST" ;;
    esac
    echo "別のパソコンの Mini は、次のオプションを付けて起動してください: --assist-llm-endpoint http://${ADDRESS}:${PORT}/v1"
    echo "パスワードなしで、同じネットワークの誰でも使えます。家の中など、信頼できるネットワークだけで使ってください。" ;;
esac
exec "$SERVER" -hf "$BASE" --no-mmproj --lora "$LORA" \
  -ngl 99 -c 4096 -np 1 -fa on --reasoning off --no-webui \
  --spec-type ngram-simple --spec-ngram-simple-size-n 2 --spec-ngram-simple-size-m 4 \
  --host "$HOST" --port "$PORT"
