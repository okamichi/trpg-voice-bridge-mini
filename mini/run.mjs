import { accessSync, constants, statSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { exposed, platformBackends } from "../src/runtime/settings.mjs";
import { SpeechRuntime } from "../src/runtime/speech.mjs";
import { probePort } from "../src/runtime/startup.mjs";
import { modelFamily, v5Tuning } from "../src/voice-constraints.mjs";
import { createMini } from "./app.mjs";
import { openDataDir } from "./data-dir.mjs";
import { inviteGuide } from "./discord.mjs";
import { MINI_MODEL, V4_STEPS, V5_STEPS } from "./model.mjs";
import {
  MODEL_ENV,
  modelInfo,
  modelKind,
  resolveModel,
  speechCommand,
} from "./model-choice.mjs";
import { ASSIST_TIMEOUT_MS } from "../src/llm-assist.mjs";
import { designerUrl } from "../src/voice-designer-ai.mjs";

const TOKEN_ENV = "TRPG_VOICE_BRIDGE_DISCORD_TOKEN";
// SpeechRuntime's default wait suits Irodori's 0.9 GB. A model of tens of
// gigabytes, such as Drama 3's 22 GB, read from an external disk, takes longer.
const LARGE_MODEL_BYTES = 5 * 1024 ** 3;
const LARGE_MODEL_STARTUP_MS = 600000;

const port = (value, fallback, label) => {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535)
    throw exposed(`${label}は1～65535で指定してください`);
  return number;
};
const validToken = (token) =>
  token.length > 0 && token.length <= 200 && !/\s/.test(token);

// Shown when no token is saved, which is all a start can tell of a bot that
// has not been made yet.
export const TOKEN_GUIDE = `
Discord Botのトークンがまだ登録されていません。

### Discord Bot を作る方法 ###
すでにBotを作ってある場合は、1と2は不要です。
  1. Discord Developer Portal（ https://discord.com/developers/applications ）を開き、「New Application」を押して、名前を付けて作成します。
  2. 左のメニューの「Bot」を開きます。「Privileged Gateway Intents」は、すべてオフのままにします。
  3. 「Bot」の画面で「Reset Token」を押し、表示されたトークンをコピーします。トークンは一度しか表示されません。パスワードと同じなので、人に見せないでください。
     すでに使っているBotで「Reset Token」を押すと、前のトークンは使えなくなります。控えがあれば、それを使ってください。
  4. 下にトークンを貼り付けて、Enterを押します。入力した値は、保存先のdiscord.jsonに保存されます。
サーバーへの招待の方法は、ログインしたあとに表示します。
`;

async function askToken(first) {
  if (!process.stdin.isTTY)
    throw exposed(
      first
        ? `Discord Botのトークンがありません。端末から起動して入力するか、環境変数 ${TOKEN_ENV} で指定してください`
        : "トークンを確認して、起動し直してください",
    );
  console.log(
    first
      ? TOKEN_GUIDE
      : "\nもう一度、Discord Botのトークンを貼り付けて、Enterを押してください。",
  );
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    for (;;) {
      const token = (await terminal.question("トークン> ")).trim();
      if (validToken(token)) return token;
      console.log("トークンは空白を含まない200文字以内の文字列です。");
    }
  } finally {
    terminal.close();
  }
}

// --assist-llm-endpoint: a llama.cpp server for v5 acting tags. Returns
// undefined when it is not given.
export function assistOption(endpoint, timeout, v5) {
  if (endpoint === undefined) {
    if (timeout !== undefined)
      throw exposed(
        "--assist-llm-timeout は --assist-llm-endpoint と一緒に指定してください",
      );
    return undefined;
  }
  if (!v5)
    throw exposed("--assist-llm-endpoint は Irodori-TTS v5 のモデルで使えます");
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    url = null;
  }
  if (!url || !["http:", "https:"].includes(url.protocol))
    throw exposed(
      "--assist-llm-endpoint は http://127.0.0.1:1234/v1 のようなURLで指定してください",
    );
  const timeoutMs = timeout === undefined ? ASSIST_TIMEOUT_MS : Number(timeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000)
    throw exposed(
      "--assist-llm-timeout は100～60000の整数（ミリ秒）で指定してください",
    );
  return { endpoint: endpoint.replace(/\/+$/u, ""), timeoutMs };
}

// The LLM's proposals while a voice is designed take a llama-server's /v1, on
// this machine or another (src/voice-designer-ai.mjs): another endpoint tags
// lines alone.
export function designerOption(assistLlm) {
  if (!assistLlm) return undefined;
  try {
    return { endpoint: designerUrl(assistLlm.endpoint).href };
  } catch {
    return undefined;
  }
}

// The bot reads without the LLM if it is not up; say so at the start.
async function announceAssist({ endpoint, timeoutMs }, designerAi) {
  console.log(
    `LLM assist を使います（${endpoint}、待ち時間の上限 ${timeoutMs}ms）`,
  );
  if (!designerAi)
    console.log(
      "声づくりのLLMの提案は使いません（llama-server の /v1 を指定したときだけ使えます）",
    );
  try {
    const response = await fetch(`${endpoint}/models`, {
      signal: AbortSignal.timeout(3000),
    });
    await response.body?.cancel().catch(() => {});
    if (!response.ok) throw Error();
  } catch {
    console.warn(
      "LLM assist のサーバーに接続できません。起動するまでは従来の変換で読みます。",
    );
  }
}

// The last lines of a start. No Collector is connected yet, so they say how.
export const readyGuide = (port) => `### 準備完了 ###
準備ができました。次の順に進めてください。
  1. Discordでボイスチャンネルに入り、テキストチャンネルで /bridge join を実行します。
  2. Collectorをつなぎます。ChromeでVTTの部屋を開き、拡張機能のCollectorのアイコンから「このタブを接続」を押してください。つなぐまで、チャットは読み上げません。
     初めてつなぐときは、Discordに出る確認コードがCollectorの表示と同じか確かめて「承認」を押し、もう一度「このタブを接続」を押します。
     Collectorの接続先（Bridge URL）：http://127.0.0.1:${port}
終了するにはCtrl+Cを押します。`;

// layout() gives { speechDir, speechPlace, model, modelHint } for this start,
// model being the GGUF Mini carries: the package and the source tree keep
// them in different places. root is the folder that holds the data
// directories (mini/data-dir.mjs) and models, where `speech pull` fetches.
export async function runMini({
  args = process.argv.slice(2),
  version,
  selfTest,
  root,
  layout,
}) {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: "boolean" },
      version: { type: "boolean" },
      ...(selfTest ? { "self-test": { type: "boolean" } } : {}),
      "data-dir": { type: "string" },
      port: { type: "string" },
      "tts-port": { type: "string" },
      steps: { type: "string" },
      "tts-backend": { type: "string" },
      model: { type: "string" },
      // Irodori-TTS-Server, the Python server of Irodori-TTS's author, which
      // reads v5 alone.
      "irodori-tts-server-v5": { type: "boolean" },
      // Gone since v5 is the model Mini carries; named only to say so.
      "irodori-v5-gguf": { type: "boolean" },
      "assist-llm-endpoint": { type: "string" },
      "assist-llm-timeout": { type: "string" },
    },
  });
  if (values.help) {
    console.log(
      `TRPG Voice Bridge Mini\n--help --version --port <1-65535> --tts-port <1-65535>\n--model <名前かGGUFのパス> (既定 ${MINI_MODEL.choice}。例 irodori-tts-v5-pdd4:q4_k、irodori-tts:q4_k。環境変数 ${MODEL_ENV} でも指定できる)\n--data-dir <path> (既定はモデルの種類ごとに data（v5）、data-v4（v4）、data-drama3（Drama 3）)\n--steps <1-100> (既定 v5は${V5_STEPS}、v4は${V4_STEPS})\n--tts-backend <vulkan|cpu> (Windows)\n--irodori-tts-server-v5 (Irodori-TTS-Server（v5）につなぐ・保存先 data・既定TTSポート8089)\n--assist-llm-endpoint <URL> (v5のみ。例 http://127.0.0.1:1234/v1。演技の指示をLLMで英語タグにする。llama-server の /v1 なら（別のPCでも）、声づくりでLLMの提案も使える。GPUのないPCには勧めません)\n--assist-llm-timeout <100-60000> (LLMの応答を待つミリ秒、既定 ${ASSIST_TIMEOUT_MS})`,
    );
    return;
  }
  if (values.version) {
    console.log(version());
    return;
  }
  if (values["self-test"]) {
    await selfTest();
    return;
  }
  if (values["irodori-v5-gguf"])
    throw exposed(
      `--irodori-v5-gguf はなくなりました。v5が既定のモデルになったので、付けずに起動してください（Q8_0は --model irodori-tts-v5:q8_0）`,
    );
  const external = Boolean(values["irodori-tts-server-v5"]);
  if (
    external &&
    (values["data-dir"] !== undefined ||
      values["tts-backend"] !== undefined ||
      values.model !== undefined)
  )
    throw exposed(
      "--irodori-tts-server-v5 は保存先 data と外部TTSを使います。--data-dir、--tts-backend、--model は省いてください",
    );
  const bridgePort = port(values.port, 8090, "ポート");
  const ttsPort = port(
    values["tts-port"],
    external ? 8089 : 18088,
    "TTSポート",
  );
  const stepsGiven =
    values.steps === undefined ? undefined : Number(values.steps);
  if (
    stepsGiven !== undefined &&
    !(Number.isInteger(stepsGiven) && stepsGiven >= 1 && stepsGiven <= 100)
  )
    throw exposed("--steps は1～100の整数で指定してください");
  const backends = platformBackends();
  if (
    values["tts-backend"] !== undefined &&
    !backends.includes(values["tts-backend"])
  )
    throw exposed(`--tts-backend は${backends.join("、")}から指定してください`);
  // The kind of the model decides the directory, the steps and what v5 alone
  // offers. speech.cpp reads it from the file's metadata before the start.
  const place = external ? null : layout();
  let model, info, modelBytes;
  if (place) {
    const program = join(
      place.speechDir,
      `speech${process.platform === "win32" ? ".exe" : ""}`,
    );
    const modelDir = join(root, "models");
    const speech = speechCommand(program, modelDir);
    model = await resolveModel({
      value: values.model ?? (process.env[MODEL_ENV] || undefined),
      label: values.model !== undefined ? "--model" : `環境変数 ${MODEL_ENV}`,
      bundled: { path: place.model, hint: place.modelHint },
      speech,
      program,
      modelDir,
    });
    try {
      const stat = statSync(model.path);
      if (!stat.isFile()) throw Error();
      accessSync(model.path, constants.R_OK);
      modelBytes = stat.size;
    } catch {
      throw exposed(
        `音声モデルが見つかりません（${model.path}）。${model.hint}`,
      );
    }
    info = await modelInfo(speech, model.path);
  }
  const kind = external ? "v5" : modelKind(info);
  const v5 = kind === "v5";
  const assistLlm = assistOption(
    values["assist-llm-endpoint"],
    values["assist-llm-timeout"],
    v5,
  );
  const designerAi = designerOption(assistLlm);
  // What a v5 model takes of the step count and the CFG: the forms and help
  // follow it. Irodori-TTS-Server's v5 takes both.
  const tuning = external ? v5Tuning() : v5Tuning({ speech: info });
  const defaultSteps = v5 ? V5_STEPS : V4_STEPS;
  const steps = stepsGiven ?? defaultSteps;
  const dataDir = openDataDir({ kind, option: values["data-dir"], root });
  await probePort(bridgePort, "127.0.0.1");

  console.log(
    `TRPG Voice Bridge Mini ${version()}${steps === defaultSteps || (v5 && !tuning.steps) ? "" : `（生成ステップ数 ${steps}）`}`,
  );
  console.log(
    `音声モデル：${external ? "Irodori-TTS v5（外部TTS）" : `${info.name ?? basename(model.path)}${info.weight_type ? `（${info.weight_type}）` : ""}`}\n保存先：${dataDir}`,
  );
  const openSpeech = async (backend) => {
    const created = new SpeechRuntime({
      dataDir,
      runtimeDir: place.speechDir,
      place: place.speechPlace,
      backends,
      overrides: { mode: "bundled", model: model.path, ttsPort, backend },
      restoreReferences: false,
      ...(modelBytes > LARGE_MODEL_BYTES
        ? { startupTimeout: LARGE_MODEL_STARTUP_MS }
        : {}),
    });
    await created.acquire();
    return created;
  };
  const externalProvider = {
    type: "irodori",
    baseUrl: `http://127.0.0.1:${ttsPort}`,
    model: "irodori-tts",
    irodoriV5: true,
    steps,
    ...(assistLlm ? { assistLlm } : {}),
  };
  let runtime = external
    ? null
    : await openSpeech(values["tts-backend"] ?? backends[0]);
  let mini, stopping;
  const stop = () =>
    (stopping ??= (async () => {
      for (const name of ["SIGINT", "SIGTERM"]) process.off(name, signal);
      await mini?.close();
      await runtime?.close();
    })());
  const signal = () => {
    console.log("\n終了しています…");
    stop().then(
      () => process.exit(process.exitCode ?? 0),
      () => process.exit(1),
    );
  };
  for (const name of ["SIGINT", "SIGTERM"]) process.once(name, signal);
  const startSpeech = async () => {
    process.stdout.write("音声モデルを読み込んでいます");
    const dots = setInterval(() => process.stdout.write("."), 2000);
    try {
      await runtime.start();
    } finally {
      clearInterval(dots);
      process.stdout.write("\n");
    }
  };
  try {
    // The bot greets with a generated line, so the model is loaded before the
    // bot logs in.
    if (external) {
      try {
        const response = await fetch(`${externalProvider.baseUrl}/health`, {
          signal: AbortSignal.timeout(5000),
        });
        const health = await response.json();
        if (
          !response.ok ||
          health.model?.id !== externalProvider.model ||
          !/Irodori-TTS-v5/i.test(health.model.hf_checkpoint ?? "")
        )
          throw Error();
      } catch {
        throw exposed(
          `Irodori-TTS v5 サーバーを確認できませんでした（${externalProvider.baseUrl}）`,
        );
      }
    } else {
      await startSpeech();
      // Without --tts-backend, a PC with no usable GPU gets the CPU build.
      if (
        runtime.status === "error" &&
        !stopping &&
        values["tts-backend"] === undefined &&
        runtime.settings.active.backend === "vulkan"
      ) {
        console.log("GPU（Vulkan）版を使えないため、CPU版で起動します。");
        await runtime.close();
        runtime = await openSpeech("cpu");
        await startSpeech();
      }
      if (stopping) return;
      if (runtime.status !== "ready")
        throw exposed(`内蔵TTSを開始できませんでした。${runtime.error}`);
      runtime.onFatal = signal;
    }
    if (assistLlm) await announceAssist(assistLlm, designerAi);
    // What Discord is told and how a long line is split follow the family
    // of the model speech.cpp was started with, read from it before the
    // start. A model of no family Bridge knows is told what suits Irodori.
    const family = v5 ? "irodori-v5" : modelFamily({ speech: info });
    if (family === "drama3" && values.steps !== undefined)
      console.log("--steps はDrama 3では使われません。");
    if (v5 && !tuning.steps && values.steps !== undefined)
      console.log(
        "--steps はこのモデルでは使われません（ステップ数が決まっています）。",
      );

    mini = createMini({
      dataDir,
      ttsPort,
      steps,
      // The CPU build on every platform: a voice file is made on the CPU.
      speech: place && [
        join(
          place.speechDir,
          `speech${process.platform === "win32" ? ".exe" : ""}`,
        ),
      ],
      model: model?.path,
      family,
      ...(v5 ? { tuning } : {}),
      ...(designerAi ? { designerOptions: { ai: designerAi } } : {}),
      localOrigin: `http://127.0.0.1:${bridgePort}`,
      tts: () =>
        runtime
          ? { status: runtime.status, error: runtime.error }
          : { status: "ready" },
      providerOptions: external
        ? {
            resolveProvider: () => externalProvider,
          }
        : {
            resolveProvider: (saved) =>
              runtime.provider(
                v5
                  ? {
                      ...saved,
                      irodoriV5: true,
                      steps,
                      ...(assistLlm ? { assistLlm } : {}),
                    }
                  : saved,
              ),
            fetchImpl: (...request) => runtime.fetch(...request),
          },
    });
    await new Promise((done, fail) => {
      mini.app.server.once("error", fail);
      mini.app.server.listen(bridgePort, "127.0.0.1", () => {
        mini.app.server.off("error", fail);
        done();
      });
    });

    let token = process.env[TOKEN_ENV]?.trim();
    if (token && !validToken(token))
      throw exposed(`環境変数 ${TOKEN_ENV} のトークンが不正です`);
    if (!token && !(await mini.status()).tokenSet) token = await askToken(true);
    let bot = await mini.login(token);
    if (!bot.installed)
      throw exposed(
        "Discordに接続するための部品が見つかりません。展開したフォルダを確認してください",
      );
    while (bot.state !== "logged-in" && !stopping) {
      console.error(
        "Discord Botにログインできませんでした。トークンとネットワークを確認してください。",
      );
      bot = await mini.login(await askToken(false));
    }
    if (stopping) return;

    const client = mini.discord.bot?.client;
    console.log(`Discord Bot「${bot.botName}」でログインしました。`);
    if (client?.user) console.log(inviteGuide(client.user.id));
    console.log(readyGuide(bridgePort));
  } catch (error) {
    await stop();
    throw error;
  }
}
