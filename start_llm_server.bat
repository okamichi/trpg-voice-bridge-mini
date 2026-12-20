@echo off
rem Irodori-TTS v5 の LLM assist 用に、llama.cpp の llama-server を起動する（Windows）。
rem 元モデル gemma-4-E2B-it は初回だけ Hugging Face から取得し、Mini の LoRA を重ねる。
rem 使い方: start_llm_server.bat [q8^|q4] [ポート]   既定は q8・1234
rem   元モデルは q8 が Q8_0（約5GB）、q4 が Q4_K_M（約3.1GB）。q4 は VRAM の少ない GPU 向け。
rem   GPU のない環境や重いマシンには LLM assist を勧めない。
rem   ダウンロードした元モデルの保存先は、llama.cpp の LLAMA_CACHE で変えられる。
rem   llama-server.exe の場所は LLAMA_SERVER で指定できる（未指定なら .\llama.cpp の中、次に PATH）。
rem   待ち受けるアドレスは LLAMA_HOST で変えられる（未指定なら 127.0.0.1 で、このパソコンからだけつなげる）。
rem   別のパソコンの Mini から使うときは、set LLAMA_HOST=0.0.0.0 としてから起動する。
rem   パスワードはないので、家の中など信頼できるネットワークだけで使う。
setlocal
chcp 65001 > nul
cd /d "%~dp0"
set "QUANT=%~1"
if "%QUANT%"=="" set "QUANT=q8"
set "PORT=%~2"
if "%PORT%"=="" set "PORT=1234"
set "HOST=%LLAMA_HOST%"
if "%HOST%"=="" set "HOST=127.0.0.1"
set "LORA=models\bridge-gemma4-e2b-it-lora-v1.gguf"

if /i "%QUANT%"=="q8" (
  set "BASE=unsloth/gemma-4-E2B-it-GGUF:Q8_0"
) else if /i "%QUANT%"=="q4" (
  set "BASE=unsloth/gemma-4-E2B-it-GGUF:Q4_K_M"
) else (
  echo 量子化は q8 か q4 で指定してください（例: start_llm_server.bat q8 1234）
  exit /b 1
)

set "SERVER=%LLAMA_SERVER%"
if "%SERVER%"=="" if exist ".\llama.cpp\llama-server.exe" set "SERVER=.\llama.cpp\llama-server.exe"
if "%SERVER%"=="" if exist ".\llama.cpp\build\bin\Release\llama-server.exe" set "SERVER=.\llama.cpp\build\bin\Release\llama-server.exe"
if "%SERVER%"=="" for %%I in (llama-server.exe) do if not "%%~$PATH:I"=="" set "SERVER=%%~$PATH:I"
if "%SERVER%"=="" (
  echo llama-server.exe が見つかりません。
  echo 公式リリース https://github.com/ggml-org/llama.cpp/releases から、
  echo GPU に合う版（NVIDIA は CUDA、それ以外は Vulkan）を .\llama.cpp に展開してください。
  echo 場所を指定するときは set LLAMA_SERVER=C:\path\to\llama-server.exe としてから起動してください。
  exit /b 1
)
if not exist "%LORA%" (
  echo LoRA が見つかりません（%LORA%）。
  echo https://github.com/okamichi/trpg-voice-bridge-mini/blob/main/irodori-v5.md の「配布版で使う場合」を見てください。
  exit /b 1
)

set "OPEN=1"
if /i "%HOST%"=="127.0.0.1" set "OPEN="
if /i "%HOST%"=="localhost" set "OPEN="
set "ADDRESS=%HOST%"
if "%HOST%"=="0.0.0.0" set "ADDRESS=（このパソコンのアドレス）"
if not defined OPEN echo Mini は次のオプションを付けて起動してください: --assist-llm-endpoint http://127.0.0.1:%PORT%/v1
if defined OPEN echo 別のパソコンの Mini は、次のオプションを付けて起動してください: --assist-llm-endpoint http://%ADDRESS%:%PORT%/v1
if defined OPEN echo パスワードなしで、同じネットワークの誰でも使えます。家の中など、信頼できるネットワークだけで使ってください。
"%SERVER%" -hf %BASE% --no-mmproj --lora "%LORA%" -ngl 99 -c 4096 -np 1 -fa on --reasoning off --no-webui --spec-type ngram-simple --spec-ngram-simple-size-n 2 --spec-ngram-simple-size-m 4 --host %HOST% --port %PORT%
