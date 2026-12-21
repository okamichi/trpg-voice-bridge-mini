import { rmSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../src/http.mjs";
import { initialConfig } from "../src/store.mjs";
import { createExtension } from "../discord/extension.mjs";
import { createBot } from "../discord/bot.mjs";
import { forgetRooms, identify } from "./identity.mjs";
import { MiniDiscord } from "./discord.mjs";
import { VoiceTidy, forgetVoiceless } from "./voices.mjs";
import { shapeSynthesis } from "./synthesis.mjs";
import { shapeVoiceUpload } from "./voice-file.mjs";

// A new data directory starts from this. Chat registration is always on, and
// there is no Player to publish text to. With a reference voice, a line's
// acting or emotion direction replaces the voice description: the reference
// carries the voice, and a shorter description is generated faster. A long
// line is split at sentence ends from MINI_SPLIT_CHARS characters instead of
// Bridge's 150, so its first sentence is heard sooner.
export const MINI_SPLIT_CHARS = 100;
export function miniConfig(ttsPort) {
  return {
    ...initialConfig({}),
    roomId: "bridge-mini",
    publishTextToPlayers: false,
    chatVoiceRegistrationEnabled: true,
    deliveryCaptionMode: "replace",
    sentenceSplitThresholdChars: MINI_SPLIT_CHARS,
    provider: {
      type: "speech",
      baseUrl: `http://127.0.0.1:${ttsPort}`,
      model: "irodori-tts",
    },
  };
}

// Bridge's Engine, Collector API and Discord Bot without any web page.
// tts() gives { status, error } of the bundled speech.cpp. speech is its CPU
// build as [program, ...args] and model the GGUF it serves, with which a voice
// file is made for a model that takes one (mini/voice-file.mjs). family is
// that model's, as voiceConstraints() gives it, for what Discord is told and
// how a long line is split.
export function createMini({
  dataDir,
  localOrigin,
  ttsPort = 18088,
  steps,
  speech,
  model,
  family = null,
  // What a v5 model takes, as v5Tuning() gives it (mini/discord.mjs).
  tuning,
  tts,
  providerOptions = {},
  createBotImpl = createBot,
  installed,
  log = (message) => console.error(message),
  pairingPollMs,
  // The clock, limits and LLM of the voice design, for tests.
  designerOptions,
  // How Discord's attachments are fetched (mini/voice-import.mjs), for tests.
  attachmentFetch,
}) {
  let discord, extension;
  // The greetings are kept as files and reused while their text and voice
  // stay the same. Mini makes them again at each start, so a change in how
  // it generates speech reaches them.
  for (const kind of ["enter", "leave"])
    rmSync(join(dataDir, `discord-${kind}.wav`), { force: true });
  const app = createApp({
    dataDir,
    localOrigin,
    initial: miniConfig(ttsPort),
    providerOptions: {
      ...providerOptions,
      family,
      fetchImpl: shapeVoiceUpload(
        family === "irodori-v5"
          ? (providerOptions.fetchImpl ?? fetch)
          : shapeSynthesis(providerOptions.fetchImpl ?? fetch, steps),
        { speech, model, tmpDir: join(dataDir, "tmp") },
      ),
      identify: (event, store) => {
        const named = identify(event, store);
        return discord ? discord.chatCommand(named) : named;
      },
    },
    extensions: [
      (options) =>
        (extension = createExtension({
          ...options,
          ...(installed === undefined ? {} : { installed }),
          // The bot logs in after createApp returns, when discord exists.
          botFactory: (bot) => discord.botFactory(createBotImpl)(bot),
          log: (message) => log(`[Discord] ${message}`),
        })),
    ],
  });
  if (!extension) {
    void app.close();
    throw Error("Discord Botを初期化できませんでした");
  }
  // Data brought over from Bridge may hold other settings for these.
  if (
    !app.store.config.chatVoiceRegistrationEnabled ||
    app.store.config.deliveryCaptionMode !== "replace" ||
    app.store.config.sentenceSplitThresholdChars !== MINI_SPLIT_CHARS
  )
    app.store.change((config) => {
      config.chatVoiceRegistrationEnabled = true;
      config.deliveryCaptionMode = "replace";
      config.sentenceSplitThresholdChars = MINI_SPLIT_CHARS;
    });
  forgetRooms(app.store);
  forgetVoiceless(app.store);
  discord = new MiniDiscord({
    app,
    tts,
    family,
    tuning,
    log,
    pairingPollMs,
    designerOptions,
    attachmentFetch,
  });
  discord.extension = extension;
  // Replaces the extension's designer, which follows Bridge's admin setting:
  // a chat command with a description registers at once, and a voice is
  // designed only from Discord.
  app.engine.chatVoices.designer = null;
  // A v5 voice registered from a chat command is made with the way of
  // speaking the LLM writes for it, where there is one.
  app.engine.chatVoices.speakingStyle = (caption, line, signal) =>
    discord.voiceDesigner.speakingStyle(caption, line, signal);
  const tidy = new VoiceTidy({
    store: app.store,
    engine: app.engine,
    uses: () => extension.voiceProfileUses(),
    log,
  });
  app.engine.on("notification", (n) => {
    if (n.type === "characters.changed") void tidy.changed();
  });
  const status = () =>
    extension.admin({ method: "GET", path: "status" }).then((r) => r.data);
  return {
    app,
    discord,
    extension,
    tidy,
    status,
    // Saving the token also logs the bot in.
    async login(token) {
      const current = await status();
      if (token || !current.enabled)
        await extension.admin({
          method: "PUT",
          path: "settings",
          body: { enabled: true, ...(token ? { token } : {}) },
        });
      await extension.ready;
      return status();
    },
    async close() {
      tidy.close();
      discord.close();
      await app.close();
    },
  };
}
