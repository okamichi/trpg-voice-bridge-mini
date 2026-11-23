import { accessSync, constants, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { exposed, platformBackends } from "../src/runtime/settings.mjs";
import { SpeechRuntime } from "../src/runtime/speech.mjs";
import { checkDataDir, probePort } from "../src/runtime/startup.mjs";
import { createMini } from "./app.mjs";
import { inviteUrl } from "./discord.mjs";
import { MINI_STEPS } from "./model.mjs";
import { Sa3SfxProvider, sfxBaseUrl } from "../src/sfx/sa3-provider.mjs";

const TOKEN_ENV = "TRPG_VOICE_BRIDGE_DISCORD_TOKEN";
const SFX_URL_ENV = "TRPG_VOICE_BRIDGE_SFX_URL";
export const SFX_STEPS = 8;
// sa3-server normalizes near full scale; half amplitude sits closer to speech.
export const SFX_VOLUME = 50;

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

// Sound effects stay on even when the server cannot be reached now: it may
// be started later, and each sound effect asks it again. Loading the model
// here makes the first sound as quick as the rest.
export async function prepareSfx(provider, url, log = console.log) {
  const health = await provider.health();
  if (!health.available) {
    log(
      `効果音サーバー（${url}）に接続できません。sa3-server を起動すると効果音を使えます。`,
    );
    return;
  }
  if (health.model && !/sfx/i.test(health.model))
    log(
      `効果音サーバーのモデルが「${health.model}」です。効果音には --model small-sfx で起動した sa3-server をおすすめします。`,
    );
  if (!health.loaded) {
    process.stdout.write("効果音モデルを読み込んでいます");
    const dots = setInterval(() => process.stdout.write("."), 2000);
    try {
      await provider.load();
    } catch (error) {
      process.stdout.write("\n");
      log(
        `${error.status ? error.message : "効果音モデルを読み込めませんでした"}。最初の効果音のときに、もう一度読み込みます。`,
      );
      return;
    } finally {
      clearInterval(dots);
    }
    process.stdout.write("\n");
  }
  log(
    `効果音：有効（${url}${health.model ? `、${health.model}` : ""}${health.encoding ? `/${health.encoding}` : ""}）`,
  );
}

// layout() gives { dataDir, speechDir, speechPlace, model } for this start:
// the package and the source tree keep them in different places.
export async function runMini({
  args = process.argv.slice(2),
  version,
  selfTest,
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
      "sfx-url": { type: "string" },
      "sfx-steps": { type: "string" },
      "sfx-volume": { type: "string" },
    },
  });
  if (values.help) {
    console.log(
      `TRPG Voice Bridge Mini\n--help --version --data-dir <path> --port <1-65535> --tts-port <1-65535>\n--steps <1-100> (default ${MINI_STEPS})\n--tts-backend <vulkan|cpu> (Windows)\n効果音（お試し）：--sfx-url <sa3-serverのURL 例 http://127.0.0.1:8006>（環境変数 ${SFX_URL_ENV} でも可）\n--sfx-steps <1-100> (default ${SFX_STEPS}) --sfx-volume <1-100> (default ${SFX_VOLUME})`,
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
  const place = layout();
  const dataDir = resolve(values["data-dir"] ?? place.dataDir);
  const bridgePort = port(values.port, 8090, "ポート");
  const ttsPort = port(values["tts-port"], 18088, "TTSポート");
  const steps = values.steps === undefined ? MINI_STEPS : Number(values.steps);
  if (!Number.isInteger(steps) || steps < 1 || steps > 100)
    throw exposed("--steps は1～100の整数で指定してください");
  const backends = platformBackends();
  if (
    values["tts-backend"] !== undefined &&
    !backends.includes(values["tts-backend"])
  )
    throw exposed(`--tts-backend は${backends.join("、")}から指定してください`);
  const sfxUrlValue = values["sfx-url"] ?? process.env[SFX_URL_ENV]?.trim();
  const sfxUrl = sfxUrlValue ? sfxBaseUrl(sfxUrlValue) : null;
  if (sfxUrlValue && !sfxUrl)
    throw exposed(
      "--sfx-url は http://127.0.0.1:8006 のような、効果音サーバー（sa3-server）のURLで指定してください",
    );
  const sfxSteps =
    values["sfx-steps"] === undefined ? SFX_STEPS : Number(values["sfx-steps"]);
  if (!Number.isInteger(sfxSteps) || sfxSteps < 1 || sfxSteps > 100)
    throw exposed("--sfx-steps は1～100の整数で指定してください");
  const sfxVolume =
    values["sfx-volume"] === undefined
      ? SFX_VOLUME
      : Number(values["sfx-volume"]);
  if (!Number.isInteger(sfxVolume) || sfxVolume < 1 || sfxVolume > 100)
    throw exposed("--sfx-volume は1～100の整数で指定してください");
  if (!sfxUrl && (values["sfx-steps"] || values["sfx-volume"]))
    throw exposed(
      "--sfx-steps と --sfx-volume は --sfx-url と一緒に指定してください",
    );
  try {
    if (!statSync(place.model).isFile()) throw Error();
    accessSync(place.model, constants.R_OK);
  } catch {
    throw exposed(
      `音声モデルが見つかりません（${place.model}）。${place.modelHint}`,
    );
  }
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
    });
    await created.acquire();
    return created;
  };
  let runtime = await openSpeech(values["tts-backend"] ?? backends[0]);
  let mini, stopping;
  const stop = () =>
    (stopping ??= (async () => {
      for (const name of ["SIGINT", "SIGTERM"]) process.off(name, signal);
      await mini?.close();
      await runtime.close();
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

    const sfx = sfxUrl
      ? {
          provider: new Sa3SfxProvider({ baseUrl: sfxUrl }),
          steps: sfxSteps,
          gain: sfxVolume / 100,
        }
      : undefined;
    if (sfx) await prepareSfx(sfx.provider, sfxUrl);
    if (stopping) return;

    mini = createMini({
      dataDir,
      ttsPort,
      steps,
      localOrigin: `http://127.0.0.1:${bridgePort}`,
      tts: () => ({ status: runtime.status, error: runtime.error }),
      sfx,
      providerOptions: {
        resolveProvider: (saved) => runtime.provider(saved),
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
