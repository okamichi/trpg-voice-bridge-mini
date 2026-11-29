#!/bin/sh
#
# 「Drama-3-Japanese」のspeech.cpp用GGUF（Q4_K、22.4GB）をダウンロードするスクリプト。
# Miniのフォルダの models/drama3-ja に保存し、SHA-256を確かめる。
# 途中で止まったときは、もう一度実行すると続きからダウンロードする。
#
# ダウンロードしたモデルは、次のように環境変数で指定し、Irodoriとは別のデータフォルダで使う
# TRPG_VOICE_BRIDGE_MINI_MODEL=./models/drama3-ja/Drama-35B-A3B-Japanese-v3-Q4_K.gguf ./trpg-voice-bridge-mini --data-dir ./data-drama3
#
cd "$(dirname "$0")" || exit 1
dir=models/drama3-ja
file=Drama-35B-A3B-Japanese-v3-Q4_K.gguf
base=https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf/resolve/main

mkdir -p "$dir" && cd "$dir" || exit 1
# モデルは止まったところから続け、小さいファイルは毎回取り直す。
if ! curl --fail --location --retry 5 --continue-at - --remote-name "$base/$file" ||
  ! curl --fail --location --retry 5 --silent --show-error --remote-name "$base/$file.json" ||
  ! curl --fail --location --retry 5 --silent --show-error --remote-name "$base/SHA256SUMS.txt"; then
  echo "ダウンロードできませんでした。ネットワークを確認して、もう一度実行してください。続きからダウンロードします。"
  exit 1
fi
echo "SHA-256を確かめています。数分かかります…"
if ! shasum -a 256 -c --ignore-missing SHA256SUMS.txt; then
  echo "ダウンロードしたファイルの中身が想定と違いました。$dir/$file を消してから、もう一度実行してください。"
  exit 1
fi
echo "できました。$dir/$file に保存しました。"
