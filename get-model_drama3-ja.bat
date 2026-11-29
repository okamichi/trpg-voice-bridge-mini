@echo off
setlocal
for /f "tokens=2 delims=:." %%c in ('chcp') do set "OLDCP=%%c"
chcp 65001 >nul
rem
rem 「Drama-3-Japanese」のspeech.cpp用GGUF（Q4_K、22.4GB）をダウンロードするスクリプト。
rem Miniのフォルダの models\drama3-ja に保存し、SHA-256を確かめる。
rem 途中で止まったときは、もう一度実行すると続きからダウンロードする。
rem
rem ダウンロードしたモデルは、次のように環境変数で指定し、Irodoriとは別のデータフォルダで使う
rem set TRPG_VOICE_BRIDGE_MINI_MODEL=.\models\drama3-ja\Drama-35B-A3B-Japanese-v3-Q4_K.gguf
rem trpg-voice-bridge-mini.exe --data-dir .\data-drama3
rem
rem 日本語を正しく読むため、先頭で文字コードをUTF-8（65001）に切り替え、終わったら戻す。
rem
cd /d "%~dp0"
set "DIR=models\drama3-ja"
set "FILE=Drama-35B-A3B-Japanese-v3-Q4_K.gguf"
set "BASE=https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf/resolve/main"
set "CURL=%SystemRoot%\System32\curl.exe"

if not exist "%DIR%" mkdir "%DIR%"
cd /d "%DIR%"
rem モデルは止まったところから続け、小さいファイルは毎回取り直す。
"%CURL%" --fail --location --retry 5 --continue-at - --remote-name "%BASE%/%FILE%"
if errorlevel 1 goto nodownload
"%CURL%" --fail --location --retry 5 --silent --show-error --remote-name "%BASE%/%FILE%.json"
if errorlevel 1 goto nodownload
"%CURL%" --fail --location --retry 5 --silent --show-error --remote-name "%BASE%/SHA256SUMS.txt"
if errorlevel 1 goto nodownload

echo SHA-256を確かめています。数分かかります…
call :verify "%FILE%"
if errorlevel 1 goto badsum
call :verify "%FILE%.json"
if errorlevel 1 goto badsum
echo できました。%DIR%\%FILE% に保存しました。
goto end

:nodownload
echo ダウンロードできませんでした。ネットワークを確認して、もう一度実行してください。続きからダウンロードします。
goto end

:badsum
echo ダウンロードしたファイルの中身が想定と違いました。%DIR%\%FILE% を消してから、もう一度実行してください。
goto end

rem SHA256SUMS.txt の「ハッシュ  ファイル名」の行と、ファイルのSHA-256を比べる。
:verify
set "WANT="
for /f "usebackq tokens=1,2" %%a in ("SHA256SUMS.txt") do if "%%b"=="%~1" set "WANT=%%a"
if not defined WANT exit /b 1
set "GOT=none"
for /f "delims=" %%h in ('certutil -hashfile "%~1" SHA256 ^| findstr /v ":"') do set "GOT=%%h"
if /i not "%GOT: =%"=="%WANT%" exit /b 1
echo %~1: OK
exit /b 0

:end
pause
chcp %OLDCP% >nul
