import { accessSync, constants, lstatSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { exposed, platformBackends } from "../src/runtime/settings.mjs";
import { SpeechRuntime } from "../src/runtime/speech.mjs";
import { checkDataDir, probePort } from "../src/runtime/startup.mjs";
import { speechModel } from "../src/tts-api.mjs";
import { modelFamily } from "../src/voice-constraints.mjs";
import { createMini } from "./app.mjs";
import { inviteUrl } from "./discord.mjs";
import { V5_Q8_MODEL, MINI_STEPS } from "./model.mjs";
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

async function askToken(first) {
  if (!process.stdin.isTTY)
    throw exposed(
      first
        ? `Discord Botのトークンがありません。端末から起動して入力するか、環境変数 ${TOKEN_ENV} で指定してください`
        : "トークンを確認して、起動し直してください",
    );
  console.log(
    first
      ? "\nDiscord Botのトークンを貼り付けて、Enterを押してください。\n（Discord Developer PortalのBotのページで発行できます。入力した値は保存先のdiscord.jsonに保存されます）"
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
    throw exposed(
      "--assist-llm-endpoint は Irodori-TTS v5（--irodori-v5 または --irodori-v5-gguf）で使えます",
    );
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

// The bot reads without the LLM if it is not up; say so at the start.
async function announceAssist({ endpoint, timeoutMs }) {
  console.log(
    `LLM assist を使います（${endpoint}、待ち時間の上限 ${timeoutMs}ms）`,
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

// layout() gives { dataDir, speechDir, speechPlace, model } for this start:
// the package and the source tree keep them in different places.
export async function runMini({
  args = process.argv.slice(2),
  version,
  selfTest,
  v5DataDir,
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
      "irodori-v5": { type: "boolean" },
      "irodori-v5-gguf": { type: "boolean" },
      "assist-llm-endpoint": { type: "string" },
      "assist-llm-timeout": { type: "string" },
      "ai-voice-designer": { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      `TRPG Voice Bridge Mini\n--help --version --data-dir <path> --port <1-65535> --tts-port <1-65535>\n--steps <1-100> (default ${MINI_STEPS})\n--tts-backend <vulkan|cpu> (Windows)\n--irodori-v5 (外部TTS・保存先 data-v5・既定TTSポート8089)\n--irodori-v5-gguf (内蔵speech.cpp・Q8_0・保存先 data-v5)\n--assist-llm-endpoint <URL> (v5のみ。例 http://127.0.0.1:1234/v1。演技の指示をLLMで英語タグにする。GPUのないPCには勧めません)\n--assist-llm-timeout <100-60000> (LLMの応答を待つミリ秒、既定 ${ASSIST_TIMEOUT_MS})\n--ai-voice-designer (v5のみ。--assist-llm-endpoint のローカル llama-server が、/bridge design で声の説明と調整を提案する)`,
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
  const external = Boolean(values["irodori-v5"]);
  const nativeV5 = Boolean(values["irodori-v5-gguf"]);
  const v5 = external || nativeV5;
  if (external && nativeV5)
    throw exposed("v5の起動方式は一つだけ選んでください");
  if (nativeV5 && values["data-dir"] !== undefined)
    throw exposed("--irodori-v5-gguf の保存先は data-v5 です");
  if (
    external &&
    (values["data-dir"] !== undefined || values["tts-backend"] !== undefined)
  )
    throw exposed(
      "--irodori-v5 は専用の保存先 data-v5 と外部TTSを使います。--data-dir、--tts-backend は省いてください",
    );
  const assistLlm = assistOption(
    values["assist-llm-endpoint"],
    values["assist-llm-timeout"],
    v5,
  );
  let designerAi;
  if (values["ai-voice-designer"]) {
    try {
      designerAi = { endpoint: designerUrl(assistLlm?.endpoint).href };
    } catch {
      console.warn(
        "AI声作りを使うには v5 とローカルの --assist-llm-endpoint が必要です。AI声作りなしで起動します。",
      );
    }
  }
  const place = external ? null : layout();
  if (nativeV5) {
    place.model = resolve(
      process.env.TRPG_VOICE_BRIDGE_MINI_MODEL ??
        join(dirname(resolve(v5DataDir)), V5_Q8_MODEL),
    );
    place.modelHint = "irodori-v5.md の取得手順を確認してください。";
  }
  const bridgePort = port(values.port, 8090, "ポート");
  const ttsPort = port(
    values["tts-port"],
    external ? 8089 : 18088,
    "TTSポート",
  );
  const steps =
    values.steps === undefined ? (v5 ? 40 : MINI_STEPS) : Number(values.steps);
  if (!Number.isInteger(steps) || steps < 1 || steps > 100)
    throw exposed("--steps は1～100の整数で指定してください");
  const backends = platformBackends();
  if (
    values["tts-backend"] !== undefined &&
    !backends.includes(values["tts-backend"])
  )
    throw exposed(`--tts-backend は${backends.join("、")}から指定してください`);
  let modelBytes;
  try {
    if (place) {
      const stat = statSync(place.model);
      if (!stat.isFile()) throw Error();
      accessSync(place.model, constants.R_OK);
      modelBytes = stat.size;
    }
  } catch {
    throw exposed(
      `音声モデルが見つかりません（${place.model}）。${place.modelHint}`,
    );
  }
  // The v5 experiment never opens the bundled model's data directory.
  const dataDir = !v5
    ? resolve(values["data-dir"] ?? place.dataDir)
    : resolve(v5DataDir);
  if (v5 && lstatSync(dataDir, { throwIfNoEntry: false })?.isSymbolicLink())
    throw exposed(
      `Irodori-TTS v5 の保存先には通常のディレクトリを使ってください（${dataDir}）`,
    );
  checkDataDir(dataDir);
  await probePort(bridgePort, "127.0.0.1");

  console.log(
    `TRPG Voice Bridge Mini ${version()}${steps === MINI_STEPS ? "" : `（生成ステップ数 ${steps}）`}`,
  );
  const openSpeech = async (backend) => {
    const created = new SpeechRuntime({
      dataDir,
      runtimeDir: place.speechDir,
      place: place.speechPlace,
      backends,
      overrides: { mode: "bundled", model: place.model, ttsPort, backend },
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
    if (v5) console.log(`Irodori-TTS v5 の保存先（${dataDir}）`);
    if (assistLlm) await announceAssist(assistLlm);
    // The model is the one speech.cpp was started with. Without an answer,
    // Discord is told what suits Irodori; synthesis reports its own errors.
    let family = v5 ? "irodori-v5" : null;
    try {
      if (runtime && !nativeV5)
        family = modelFamily(
          await speechModel(runtime.provider({}), runtime.fetch),
        );
    } catch {
      /* Irodori's texts */
    }
    if (nativeV5) {
      const model = await speechModel(runtime.provider({}), runtime.fetch);
      if (
        !model.speech.options?.some((option) => option.name === "voice_caption")
      )
        throw exposed(
          "選択したGGUFはIrodori-TTS v5の声の説明に対応していません",
        );
    }
    if (family === "drama3" && values.steps !== undefined)
      console.log("--steps はDrama 3では使われません。");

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
      model: place?.model,
      family,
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
                nativeV5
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
    if (client?.user && !client.guilds.cache.size)
      console.log(
        `Botをサーバーに招待してください：\n${inviteUrl(client.user.id)}`,
      );
    console.log(
      `Collectorの接続先：http://127.0.0.1:${bridgePort}\n準備ができました。Discordで /bridge join を実行してください。終了するにはCtrl+Cを押します。`,
    );
  } catch (error) {
    await stop();
    throw error;
  }
}
