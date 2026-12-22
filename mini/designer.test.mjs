import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBot } from "../discord/bot.mjs";
import { fakeDiscord, until } from "../discord/test-helpers.mjs";
import { mockWav } from "../src/provider.mjs";
import {
  IRODORI_V5_VOICE_CONFIRMATION,
  V5_SAMPLE_STYLE,
  VOICE_DESIGN_TIP,
} from "../src/voice-defaults.mjs";
import {
  ACTED_TRIAL_LINE,
  CAPTION_LABELS,
  STYLE_LABEL,
} from "../src/voice-designer.mjs";
import { createMini } from "./app.mjs";
import { COMMAND, V5_COMMAND } from "./discord.mjs";
import { LlmBusyError } from "../src/llm-gate.mjs";

// A form's rows of fields; a line of text has none.
const fieldRows = (modal) => modal.components.filter((c) => c.type === 1);
const keys = (modal) => fieldRows(modal).map((r) => r.components[0].custom_id);

const GUILD = "11111111111111111",
  VOICE = "11111111111111111",
  TEXT = "11111111111111119",
  OWNER = "900",
  NAME = "メリッサ";
const GREETINGS = ["声の準備が整いました", "物語の続きは"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeClock() {
  const clock = { t: Date.now(), timers: new Set() };
  clock.now = () => clock.t;
  clock.setTimer = (fn, ms) => {
    const timer = { at: clock.t + ms, fn };
    clock.timers.add(timer);
    return timer;
  };
  clock.clearTimer = (timer) => clock.timers.delete(timer);
  clock.advance = (ms) => {
    const end = clock.t + ms;
    for (;;) {
      const [next] = [...clock.timers]
        .filter((x) => x.at <= end)
        .sort((a, b) => a.at - b.at);
      if (!next) break;
      clock.t = next.at;
      clock.timers.delete(next);
      next.fn();
    }
    clock.t = end;
  };
  return clock;
}

// A WAV whose bytes follow the seed and the line, so that previews differ.
function wavFor(body) {
  const seed = BigInt(String(body.irodori?.seed ?? 0).split(".")[0]);
  return mockWav(
    0.05 + Number(seed % 97n) / 2000 + [...body.input].length / 20000,
  );
}

async function setup(
  t,
  { dataDir: shared, clock, assistLlm, askAi, askStyle, tuning } = {},
) {
  const dataDir = shared ?? mkdtempSync(join(tmpdir(), "mini-designer-"));
  const fake = fakeDiscord();
  const posts = [],
    generations = [],
    urls = [],
    llm = [],
    logs = [],
    registered = [];
  // The TTS can be held, and a synthesis or a registration made to fail, by
  // the test.
  const tts = { gate: null, failRegister: false, failSpeech: false };
  const guild = fake.guilds.get(GUILD);
  const textChannel = {
    id: TEXT,
    guild,
    guildId: GUILD,
    name: "卓",
    type: 0,
    permissionsFor: () => ({ has: () => true }),
    send: async (payload) => {
      const message = {
        id: String(40000000000000000n + BigInt(posts.length)),
        payload,
        edit: async (next) => {
          message.payload = { ...message.payload, ...next };
          return message;
        },
      };
      posts.push(message);
      return message;
    },
  };
  guild.channels.cache.set(TEXT, textChannel);
  const mini = createMini({
    dataDir,
    localOrigin: "http://127.0.0.1:0",
    tts: () => ({ status: "ready", error: "" }),
    family: "irodori-v5",
    ...(tuning ? { tuning } : {}),
    installed: true,
    pairingPollMs: 5,
    log: (message) => logs.push(message),
    designerOptions: {
      clock,
      ...(askAi || askStyle
        ? { ai: { endpoint: "http://127.0.0.1:1234/v1" } }
        : {}),
      ...(askAi ? { askAi } : {}),
      ...(askStyle ? { askStyle } : {}),
    },
    providerOptions: {
      resolveProvider: (saved) => ({
        ...saved,
        type: "irodori",
        irodoriV5: true,
        ...(assistLlm ? { assistLlm } : {}),
      }),
      // LLM assist asks with this; without assistLlm nothing may call it.
      assistFetch: async (url, init) => {
        llm.push({ url: String(url), body: JSON.parse(init.body) });
        return Response.json({}, { status: 500 });
      },
      fetchImpl: async (url, init = {}) => {
        urls.push(String(url));
        if (String(url).endsWith("/v1/audio/speech")) {
          const body = JSON.parse(init.body);
          // The bot's greetings are made at login; they are not counted.
          if (!GREETINGS.some((line) => body.input.startsWith(line)))
            generations.push(body);
          // Held, it answers when let go, or fails when aborted, as fetch does.
          if (tts.gate)
            await new Promise((resolve, reject) => {
              tts.gate.then(resolve);
              const { signal } = init;
              if (signal?.aborted) reject(signal.reason);
              signal?.addEventListener("abort", () => reject(signal.reason), {
                once: true,
              });
            });
          if (tts.failSpeech)
            return Response.json(
              { error: { message: "unavailable" } },
              { status: 503 },
            );
          return new Response(wavFor(body));
        }
        // A registration asks the TTS for its voices first.
        if (tts.failRegister && String(url).endsWith("/v1/audio/voices"))
          return Response.json(
            { error: { message: "unavailable" } },
            { status: 503 },
          );
        if (init.method === "POST")
          return Response.json(
            { id: init.body.get("voice_id") },
            { status: 201 },
          );
        return Response.json({ data: [] });
      },
    },
    createBotImpl: async (options) => {
      const bot = await createBot({ ...options, deps: fake.deps });
      bot.client.channels = { fetch: async () => textChannel };
      bot.client.application = {
        commands: { set: async (commands) => registered.push(commands) },
      };
      return bot;
    },
  });
  await new Promise((r) => mini.app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${mini.app.server.address().port}`;
  let closed;
  const close = () => (closed ??= mini.close());
  t.after(close);

  // Each person's ephemeral screen, as the designer's edits leave it.
  const screens = new Map();
  const show = (user, payload) => {
    const current = screens.get(user) ?? { files: [] };
    screens.set(user, {
      content: payload.content ?? current.content,
      components: payload.components ?? current.components,
      files: "attachments" in payload ? (payload.files ?? []) : current.files,
    });
  };
  const interaction = (extra = {}) => ({
    guildId: GUILD,
    channelId: TEXT,
    user: { id: OWNER },
    member: { voice: { channel: { id: VOICE } } },
    replies: [],
    edits: [],
    followUps: [],
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isModalSubmit: () => false,
    async deferReply(options) {
      this.deferred = true;
      this.deferFlags = options?.flags;
    },
    async deferUpdate() {
      this.deferred = true;
      this.updated = true;
    },
    async editReply(payload) {
      this.edits.push(payload);
      if (this.screen) show(this.user.id, payload);
    },
    async reply(payload) {
      this.replied = true;
      this.replies.push(payload);
    },
    async update(payload) {
      this.replied = true;
      this.replies.push(payload);
    },
    async followUp(payload) {
      this.followUps.push(payload);
    },
    async showModal(modal) {
      this.modal = modal;
    },
    ...extra,
  });
  const handle = async (i) => {
    await mini.discord.handle(i);
    return i;
  };
  const command = (sub, options = {}, extra = {}) =>
    handle(
      interaction({
        isChatInputCommand: () => true,
        commandName: "bridge",
        options: {
          getSubcommand: () => sub,
          getString: (key) => options[key] ?? null,
        },
        ...extra,
      }),
    );
  // /bridge voice, as one person runs it. The choice it may answer with is
  // shown as that person's screen.
  const voiceCommand = async (name, { user = OWNER, description } = {}) => {
    const i = await command(
      "voice",
      { character: name, description },
      { user: { id: user }, screen: true },
    );
    if (
      i.replies[0]?.components?.length &&
      !i.replies[0].content.includes("1人1件")
    )
      show(user, i.replies[0]);
    return i;
  };
  const screen = (user = OWNER) => screens.get(user);
  const buttons = (user = OWNER) =>
    screen(user)
      .components.flatMap((r) => r.components)
      .filter((c) => c.type === 2);
  const labels = (user = OWNER) =>
    screen(user).components.map((r) =>
      r.components.filter((c) => c.type === 2).map((c) => c.label),
    );
  const find = (label, user = OWNER) => {
    const found = buttons(user).find((b) => b.label === label);
    assert.ok(
      found,
      `「${label}」がありません：${buttons(user).map((b) => b.label)}`,
    );
    return found;
  };
  const press = async (label, user = OWNER, extra = {}) => {
    const b = find(label, user);
    assert.ok(!b.disabled, `「${label}」が押せません`);
    return handle(
      interaction({
        customId: b.custom_id,
        user: { id: user },
        screen: true,
        ...extra,
      }),
    );
  };
  // Opens the form under a button and sends it with these values, the
  // others as the form shows them.
  const submit = async (label, values = {}, user = OWNER) => {
    const opened = await press(label, user);
    assert.ok(
      opened.modal,
      `「${label}」でフォームが開きません：${JSON.stringify(opened.followUps.concat(opened.replies))}`,
    );
    const shown = Object.fromEntries(
      fieldRows(opened.modal).map((r) => [
        r.components[0].custom_id,
        r.components[0].value ?? "",
      ]),
    );
    const chosen = Object.fromEntries(
      opened.modal.components
        .filter((c) => c.type === 18)
        .map((c) => [
          c.component.custom_id,
          c.component.options.find((o) => o.default)?.value,
        ]),
    );
    return handle(
      interaction({
        customId: opened.modal.custom_id,
        isModalSubmit: () => true,
        fields: {
          getTextInputValue: (key) => values[key] ?? shown[key] ?? "",
          getStringSelectValues: (key) => [values[key] ?? chosen[key]],
        },
        user: { id: user },
        screen: true,
        modal: opened.modal,
      }),
    );
  };
  // Chooses from the select menu of a list screen.
  const menu = (user = OWNER) =>
    screen(user)
      .components.flatMap((r) => r.components)
      .find((c) => c.type === 3);
  const pick = async (label, user = OWNER) => {
    const select = menu(user);
    assert.ok(select, "一覧がありません");
    const option = select.options.find((o) => o.label === label);
    assert.ok(
      option,
      `「${label}」がありません：${select.options.map((o) => o.label)}`,
    );
    return handle(
      interaction({
        customId: select.custom_id,
        values: [option.value],
        user: { id: user },
        screen: true,
      }),
    );
  };
  const call = (path, method = "GET", data, headers = {}) =>
    fetch(base + path, {
      method,
      headers: {
        ...(data ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  let collector;
  async function connect() {
    const key = "ab".repeat(32);
    const first = await (
      await call("/api/v1/pairings", "POST", { key })
    ).json();
    await until(() =>
      posts.some((m) => m.payload.content.includes(first.code)),
    );
    const post = posts.find((m) => m.payload.content.includes(first.code));
    const [approve] = post.payload.components[0].components;
    await handle(interaction({ customId: approve.custom_id }));
    const { token } = await (
      await call("/api/v1/pairings", "POST", { key })
    ).json();
    const source = {
      adapter: "ccfolia",
      instanceId: "vtt",
      contextId: "room-1",
    };
    const headers = { Authorization: `Bearer ${token}` };
    const joined = await (
      await call(
        "/api/v1/collectors/connect",
        "POST",
        { source, collectorId: "collector-1" },
        headers,
      )
    ).json();
    collector = { source, headers, ...joined };
  }
  let message = 0;
  const say = async (text, name = NAME) =>
    (
      await call(
        "/api/v1/events",
        "POST",
        {
          schemaVersion: 1,
          eventId: `event-${++message}`,
          roomId: collector.roomId,
          sessionId: collector.sessionId,
          source: {
            ...collector.source,
            messageId: `m${message}`,
            revision: 0,
          },
          speaker: { kind: "character", id: `uid-${name}`, name },
          channel: "main",
          visibility: "public",
          kind: "dialogue",
          text,
          occurredAt: new Date().toISOString(),
        },
        { ...collector.headers, "X-Collector-Id": "collector-1" },
      )
    ).json();
  const character = (name = NAME) =>
    mini.app.store.config.characters.find((c) => c.displayName === name);
  const voice = (name = NAME) =>
    mini.app.store.config.voiceProfiles.find(
      (v) => v.id === character(name)?.voiceProfileId,
    );
  const file = (name, user = OWNER) =>
    screen(user).files.find((f) => f.name === name)?.attachment;
  // Waits for a preview of this number to be shown and the design to be
  // idle again.
  const made = (number, user = OWNER) =>
    until(
      () =>
        file(`preview-${number}.wav`, user) && !/⏳/.test(screen(user).content),
    );
  // A voice made from its description and registered, as the screen does.
  const register = async (caption, name = NAME, user = OWNER) => {
    await voiceCommand(name, { user, description: caption });
    await made(1, user);
    await press("決定", user);
    await until(() => /声を登録しました/.test(screen(user).content));
    return voice(name);
  };
  // The reference a voice was registered with, as Mini keeps it.
  const reference = (id) => readFileSync(join(dataDir, "voices", `${id}.wav`));
  return {
    mini,
    tts,
    reference,
    posts,
    generations,
    urls,
    llm,
    logs,
    registered,
    close,
    interaction,
    handle,
    command,
    voiceCommand,
    screen,
    buttons,
    labels,
    find,
    press,
    submit,
    menu,
    pick,
    connect,
    say,
    character,
    voice,
    file,
    made,
    register,
  };
}

test("/bridge voice tells what a description holds for the model; v5 adds /bridge import; /bridge design is gone", () => {
  const names = (command) => command.options.map((o) => o.name);
  assert.deepEqual(
    names(V5_COMMAND),
    names(COMMAND).flatMap((n) => (n === "voice" ? [n, "import"] : [n])),
  );
  assert.ok(!names(V5_COMMAND).includes("design"));
  const description = (command) =>
    command.options
      .find((o) => o.name === "voice")
      .options.find((o) => o.name === "description").description;
  assert.ok(description(V5_COMMAND).startsWith(CAPTION_LABELS.v5));
  assert.ok(description(COMMAND).startsWith(CAPTION_LABELS.v4));
  for (const command of [COMMAND, V5_COMMAND])
    assert.ok([...description(command)].length <= 100);
});

test("a voice is described, made at once, changed and heard again, and registered with its settings; Mini started again reads with them", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "mini-designer-"));
  const first = await setup(t, { dataDir });
  await first.mini.login("token-1");
  assert.deepEqual(first.registered, [[V5_COMMAND]]);
  await first.command("join");

  // A name without a voice decides its description first.
  const started = await first.voiceCommand(NAME);
  assert.equal(started.deferFlags, 64, "only the owner sees it");
  assert.match(first.screen().content, /メリッサはどんな声ですか/);
  assert.ok(first.screen().content.includes(VOICE_DESIGN_TIP));
  assert.deepEqual(first.labels(), [
    ["声の説明を入力", "選択肢から作る", "取消"],
  ]);
  const caption = "透明感のある少し高めの声。柔らかく、芯がある。";
  const typed = await first.press("声の説明を入力");
  assert.deepEqual(keys(typed.modal), ["caption"]);
  assert.equal(
    fieldRows(typed.modal)[0].components[0].label,
    CAPTION_LABELS.v5,
  );
  assert.ok(!typed.modal.components.some((c) => c.type === 10), "no tip");
  await first.submit("声の説明を入力", { caption });
  await first.made(1);
  const one = first.generations.at(-1);
  assert.equal(one.voice, "none");
  assert.equal(one.irodori.voice_caption, caption, "the description as typed");
  assert.equal(one.irodori.style_caption, V5_SAMPLE_STYLE);
  assert.equal(one.input, IRODORI_V5_VOICE_CONFIRMATION);
  assert.equal(one.speed, 1);
  assert.ok(first.screen().content.includes(`声の説明：${caption}`));
  assert.ok(first.screen().content.includes(`話し方：${V5_SAMPLE_STYLE}`));
  assert.ok(first.screen().content.includes(VOICE_DESIGN_TIP));
  assert.deepEqual(
    first.screen().files.map((f) => f.name),
    ["preview-1.wav"],
  );
  assert.deepEqual(first.labels(), [
    ["別の候補", "基本設定", "詳細設定", "別のセリフ"],
    ["参照音声から選択", "キャラの声から選択", "決定", "取消"],
  ]);
  const preview1 = first.file("preview-1.wav");

  // Another line, heard with the preview as its reference.
  const trial = await first.press("別のセリフ");
  assert.equal(
    fieldRows(trial.modal)[0].components[0].placeholder,
    ACTED_TRIAL_LINE,
  );
  await first.submit("別のセリフ", {
    text: "（怒り）今日はここまでにしましょう。",
  });
  await until(() => first.file("trial.wav"));
  assert.match(first.generations.at(-1).input, /^\[angry\]/);
  assert.ok(first.generations.at(-1).irodori.ref_wav);
  assert.equal(first.generations.at(-1).irodori.style_caption, V5_SAMPLE_STYLE);

  // Another candidate has another seed; the one before comes back.
  await first.press("別の候補");
  await first.made(2);
  assert.notEqual(first.generations.at(-1).irodori.seed, one.irodori.seed);
  assert.equal(
    first.file("trial.wav"),
    undefined,
    "the trial was the old one's",
  );
  await first.press("前の候補");
  assert.deepEqual(
    first.screen().files.map((f) => f.name),
    ["preview-1.wav"],
  );
  assert.equal(sha(first.file("preview-1.wav")), sha(preview1));
  assert.ok(first.find("前の候補"), "pressed again, the one after");

  // Each form changes the voice and makes it again from all of it.
  const basic = await first.press("基本設定");
  assert.deepEqual(keys(basic.modal), ["caption", "style", "sample", "speed"]);
  // In place of the steps, the choice of the seed the game's lines are read
  // with: the voice's own, unless chosen otherwise.
  const seedChoice = basic.modal.components.find((c) => c.type === 18);
  assert.equal(seedChoice.label, "ゲームのセリフを読むseed");
  assert.equal(seedChoice.component.custom_id, "seedMode");
  assert.deepEqual(
    seedChoice.component.options.map((o) => [o.label, o.default]),
    [
      ["声を作ったときのseed", true],
      ["毎回ランダム", false],
    ],
  );
  assert.match(
    first.screen().content,
    /話す速度：1／ゲームのseed：声を作ったときのseed/,
  );
  const fields = fieldRows(basic.modal).map((r) => r.components[0]);
  assert.equal(fields[1].label, STYLE_LABEL);
  assert.equal(fields[1].value, V5_SAMPLE_STYLE);
  assert.equal(fields[1].placeholder, "空欄なら指定なし");
  assert.equal(fields[2].placeholder, "空欄なら既定のセリフ");
  await first.submit("基本設定", {
    style: "穏やかで優しい話し方。",
    speed: "1.05",
  });
  await first.made(3);
  const three = first.generations.at(-1);
  assert.equal(three.irodori.seed, one.irodori.seed, "the seed stays");
  assert.equal(three.irodori.style_caption, "穏やかで優しい話し方。");
  assert.equal(three.speed, 1.05);
  // Every voice is read in the steps of the launch.
  assert.equal(three.irodori.num_steps, 40);
  const advanced = await first.press("詳細設定");
  assert.deepEqual(keys(advanced.modal), [
    "cfgScaleVoice",
    "cfgScaleText",
    "cfgScaleSpeaker",
    "cfgScaleStyle",
    "cfgScaleTag",
  ]);
  await first.submit("詳細設定", {
    cfgScaleText: "2.5",
    cfgScaleSpeaker: "0",
    cfgScaleTag: "4",
  });
  await first.made(4);
  const four = first.generations.at(-1);
  assert.equal(four.irodori.cfg_scale_text, 2.5);
  assert.equal(four.irodori.cfg_scale_tag, 4);
  // Sent unchanged, a form makes nothing.
  await first.submit("詳細設定");
  assert.match(first.screen().content, /設定は変わっていません/);
  assert.equal(first.generations.at(-1), four);
  assert.equal(first.voice(), undefined, "nothing is registered yet");
  const preview4 = first.file("preview-4.wav");

  await first.press("決定");
  await until(() => /声を登録しました/.test(first.screen().content));
  assert.deepEqual(first.screen().components, []);
  const voice = first.voice();
  assert.match(voice.voiceId, /^chat-/);
  assert.equal(voice.caption, caption);
  assert.equal(voice.seed, String(one.irodori.seed));
  assert.equal(voice.speed, 1.05);
  assert.equal(voice.v5Steps, undefined);
  assert.equal(voice.seedRandom, undefined);
  assert.equal(voice.style, "穏やかで優しい話し方。");
  assert.equal(voice.sampleStyle, undefined, "one way of speaking");
  assert.equal(voice.cfgScaleText, 2.5);
  assert.equal(voice.cfgScaleSpeaker, 0);
  assert.equal(voice.cfgScaleStyle, undefined);
  assert.equal(voice.cfgScaleTag, 4);
  assert.match(voice.name, /^メリッサの声 /, "the name is given by Mini");
  // The words of the reference are the line it was made with, not a trial's.
  assert.equal(voice.sample, IRODORI_V5_VOICE_CONFIRMATION);
  // The WAV registered is the preview as it was heard, not made again.
  assert.equal(sha(first.reference(voice.voiceId)), sha(preview4));
  assert.equal(first.mini.discord.voiceDesigner.count(), 0);
  assert.equal(first.mini.app.engine.chatVoices.reservations.size, 0);
  assert.ok(
    !first.posts.some((m) => /声を登録|候補/.test(m.payload.content)),
    "nothing went to the shared channel",
  );
  assert.equal(first.llm.length, 0, "no LLM was asked");
  await first.close();

  // Mini started again reads with the voice and the settings registered.
  const second = await setup(t, { dataDir });
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  await second.mini.login("token-1");
  await second.command("join");
  await second.connect();
  await second.say("こんにちは。");
  await until(() => second.generations.length === 1);
  const read = second.generations[0];
  assert.equal(read.voice, voice.voiceId);
  assert.equal(read.speed, 1.05);
  assert.equal(read.irodori.num_steps, 40);
  // A line of the game is read with the voice's seed, as it was heard.
  assert.equal(String(read.irodori.seed), voice.seed);
  assert.equal(read.irodori.cfg_scale_text, 2.5);
  assert.equal(read.irodori.cfg_scale_speaker, 0);
  assert.equal(read.irodori.cfg_scale_tag, 4);
  assert.equal(read.irodori.style_caption, "穏やかで優しい話し方。");
  assert.equal(read.irodori.voice_caption, undefined);
  await second.say("（怒り）ふざけないで！");
  await until(() => second.generations.length === 2);
  assert.match(second.generations[1].input, /^\[angry\]ふざけないで！/);
});

test("a model that takes neither the step count nor the CFG, as PDD does, leaves them out of the design and help", async (t) => {
  const s = await setup(t, { tuning: { steps: false, cfg: false } });
  await s.mini.login("token-1");
  await s.voiceCommand(NAME, { description: "低く落ち着いた声。" });
  await s.made(1);
  assert.ok(!s.buttons().some((b) => b.label === "詳細設定"));
  assert.doesNotMatch(s.screen().content, /^CFG：|生成ステップ数：/m);
  assert.match(
    s.screen().content,
    /生成ステップ数とCFG：このモデルでは使いません/,
  );
  const basic = (await s.press("基本設定")).modal;
  assert.deepEqual(keys(basic), ["caption", "style", "sample", "speed"]);
  // The seed of the game's lines is chosen here as well.
  assert.ok(
    basic.components.some((c) => c.component?.custom_id === "seedMode"),
  );
  await s.submit("基本設定", { speed: "1.1" });
  await s.made(2);
  assert.match(s.screen().content, /話す速度：1.1/);
  const help = (await s.command("help", { topic: "voice" })).replies[0].content;
  assert.match(
    help,
    /話す速度（0.8〜1.2）を変えると、すぐ作り直します。生成ステップ数と効き具合（CFG）は、このモデルでは使いません。/,
  );
  await s.press("取消");
});

test("choices make the description and the first preview at once; going back keeps the choice", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.voiceCommand(NAME);
  await s.press("選択肢から作る");
  assert.match(s.screen().content, /声の高さを選んでください/);
  await s.press("戻る");
  assert.match(s.screen().content, /メリッサはどんな声ですか/);
  await s.press("選択肢から作る");
  await s.press("高め");
  assert.match(s.screen().content, /響きを選んでください/);
  await s.press("戻る");
  assert.equal(s.find("高め").style, 1, "the choice made is shown");
  await s.press("高め");
  assert.equal(s.generations.length, 0, "nothing is made before");
  await s.press("透明感のある");
  await s.made(1);
  assert.equal(s.generations.length, 1);
  assert.equal(
    s.generations[0].irodori.voice_caption,
    "透明感のある高めの声。",
  );
  assert.ok(s.screen().content.includes("声の説明：透明感のある高めの声。"));
});

test("each person's design is their own; one at a time each, one per name, and eight in all", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.command("join");
  await s.voiceCommand(NAME);
  await s.voiceCommand("ゼノ", { user: "901" });
  // Another's button, another's name.
  const stranger = await s.handle(
    s.interaction({
      customId: s.find("声の説明を入力").custom_id,
      user: { id: "901" },
    }),
  );
  assert.match(stranger.replies[0].content, /始めた人だけ/);
  const taken = await s.voiceCommand(NAME, { user: "902" });
  assert.match(taken.replies[0].content, /ほかの人が声づくりの最中/);
  const described = await s.voiceCommand(NAME, {
    user: "903",
    description: "低い声。",
  });
  assert.match(described.replies[0].content, /ほかの人が声づくりの最中/);
  // One design per person; the old one can be ended from the answer.
  const again = await s.voiceCommand("ノア");
  assert.match(again.replies[0].content, /1人1件/);
  assert.equal(again.replies[0].flags, 64);

  // A stale screen and a double press are refused.
  const old = s.find("選択肢から作る").custom_id;
  await s.submit("声の説明を入力", { caption: "低い声。" });
  await s.made(1);
  const stale = await s.handle(s.interaction({ customId: old, screen: true }));
  assert.match(stale.replies[0].content, /古い画面/);
  const twice = s.find("別の候補").custom_id;
  const [one, two] = await Promise.all([
    s.handle(s.interaction({ customId: twice, screen: true })),
    s.handle(s.interaction({ customId: twice, screen: true })),
  ]);
  const refused = [one, two].flatMap((i) => [...i.replies, ...i.followUps]);
  assert.equal(refused.length, 1);
  assert.match(refused[0].content, /処理中|古い画面/);
  await s.made(2);
  assert.equal(
    s.generations.filter((g) => g.irodori.voice_caption === "低い声。").length,
    2,
  );

  // Ending the old one from the answer frees the person.
  const end = again.replies[0].components[0].components[0];
  const ended = await s.handle(s.interaction({ customId: end.custom_id }));
  assert.match(ended.replies[0].content, /前の声づくりを終了しました/);
  assert.match(s.screen().content, /声づくりをやめました/);
  assert.equal(
    s.mini.app.engine.chatVoices.reservations.has(s.character().id),
    false,
  );

  // Eight at once; the ninth is told to wait; one ending lets it start.
  for (let n = 0; n < 7; n++)
    await s.voiceCommand(`キャラ${n}`, { user: String(910 + n) });
  assert.equal(s.mini.discord.voiceDesigner.count(), 8);
  const ninth = await s.voiceCommand("九人目", { user: "990" });
  assert.match(ninth.replies[0].content, /同時に8件まで/);
  await s.press("取消", "901");
  assert.match(s.screen("901").content, /やめました/);
  const late = await s.voiceCommand("九人目", { user: "990" });
  assert.equal(late.deferFlags, 64);
  assert.match(s.screen("990").content, /九人目はどんな声ですか/);
});

test("a bare （ブリッジ声登録） offers buttons to everyone; the one who presses makes the voice alone, and the message tells how it went", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.command("join");
  await s.connect();
  await s.say("（ブリッジ声登録）", "ノア");
  await until(() => s.posts.some((m) => m.payload.content.includes("ノア")));
  const offer = s.posts.find((m) => m.payload.content.includes("ノア"));
  assert.match(offer.payload.content, /押した人だけに見える画面で作ります/);
  const [make, cancel] = offer.payload.components[0].components;
  assert.deepEqual(
    [make.label, cancel.label],
    ["新しく声を作る", "キャンセル"],
  );
  const pressed = await s.handle(
    s.interaction({
      customId: make.custom_id,
      user: { id: "905" },
      member: { displayName: "ゼノ使い", voice: { channel: { id: VOICE } } },
      message: offer,
      screen: true,
    }),
  );
  assert.equal(pressed.deferFlags, 64);
  assert.match(s.screen("905").content, /ノアはどんな声ですか/);
  await until(() => /声づくり中/.test(offer.payload.content));
  assert.equal(
    offer.payload.content,
    "**ゼノ使い** さんが **ノア** の声づくり中です。",
  );
  assert.deepEqual(offer.payload.components, []);
  // While it is open, a description in the chat does not register.
  await s.say("（ブリッジ声登録）高い声。", "ノア");
  await until(() =>
    s.posts.some((m) =>
      /ノア\*\* の声を登録できませんでした/.test(m.payload.content),
    ),
  );
  assert.equal(s.voice("ノア"), undefined);
  const posted = s.posts.length;
  await s.submit("声の説明を入力", { caption: "明るい少年の声。" }, "905");
  await s.made(1, "905");
  await s.press("決定", "905");
  await until(() => /声を登録しました/.test(offer.payload.content));
  assert.match(
    offer.payload.content,
    /^\*\*ノア\*\* の声を登録しました。\n試しに/,
  );
  assert.equal(offer.payload.files, undefined, "no sound goes to the channel");
  assert.equal(s.posts.length, posted, "nothing else is posted");
  assert.ok(s.voice("ノア"));

  // A name with a voice is offered to fix it too; cancelling the design
  // tells the channel the voice stays.
  await s.say("（ブリッジ声登録）", "ノア");
  await until(() => s.posts.length === posted + 1);
  const again = s.posts.at(-1);
  assert.deepEqual(
    again.payload.components[0].components.map((c) => c.label),
    ["声を修正", "新しく声を作る", "キャンセル"],
  );
  await s.handle(
    s.interaction({
      customId: again.payload.components[0].components[0].custom_id,
      user: { id: "905" },
      message: again,
      screen: true,
    }),
  );
  await s.made(1, "905");
  assert.match(again.payload.content, /\*\* さんが \*\*ノア\*\* の声づくり中/);
  await s.press("取消", "905");
  await until(() => /やめました/.test(again.payload.content));
  assert.equal(
    again.payload.content,
    "**ノア** の声づくりをやめました。声は前のままです。",
  );
  // キャンセル under the line takes the buttons away.
  await s.say("（ブリッジ声登録）", "ノア");
  await until(() => s.posts.length === posted + 2);
  const third = s.posts.at(-1);
  const declined = await s.handle(
    s.interaction({
      customId: third.payload.components[0].components[2].custom_id,
      message: third,
    }),
  );
  assert.match(declined.replies[0].content, /ノア\*\* の声づくりをやめました/);
  assert.deepEqual(declined.replies[0].components, []);
});

test("the screen lives ten minutes from its owner's last operation, past the first answer's fifteen", async (t) => {
  const clock = fakeClock();
  const s = await setup(t, { clock });
  await s.mini.login("token-1");
  const start = await s.voiceCommand(NAME);
  clock.advance(9 * 60000);
  const typed = await s.submit("声の説明を入力", { caption: "低い声。" });
  await s.made(1);
  clock.advance(7 * 60000);
  // Sixteen minutes after the first answer, the newest one edits the screen.
  const pressed = await s.press("別の候補");
  await s.made(2);
  assert.ok(!start.edits.some((e) => /preview-2/.test(JSON.stringify(e))));
  assert.ok(typed.edits.length > 0);
  assert.ok(pressed.edits.some((e) => e.content.includes("候補2")));
  const session = [...s.mini.discord.voiceDesigner.sessions.values()][0];
  assert.equal(
    session.expires,
    clock.now() + 10 * 60000,
    "progress does not extend it",
  );
  // A refused operation does not extend it either.
  const opened = await s.press("別のセリフ");
  const expires = session.expires;
  clock.advance(60000);
  const refused = await s.handle(
    s.interaction({
      customId: opened.modal.custom_id,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => "" },
      screen: true,
    }),
  );
  assert.match(refused.followUps[0].content, /1〜500文字/);
  assert.equal(session.expires, expires);
  // A preview still being made is let go at the end.
  let release;
  s.tts.gate = new Promise((resolve) => (release = resolve));
  t.after(() => release());
  await s.press("別の候補");
  await until(() => s.screen().content.includes("声を生成中"));
  clock.advance(10 * 60000 - 1);
  assert.equal(s.mini.discord.voiceDesigner.count(), 1);
  clock.advance(1);
  await until(() => /最後の操作から10分/.test(s.screen().content));
  assert.match(s.screen().content, /`\/bridge voice` で始められます/);
  assert.equal(s.mini.discord.voiceDesigner.count(), 0);
  assert.equal(s.mini.app.engine.chatVoices.reservations.size, 0);
  assert.deepEqual(s.screen().components, []);
  assert.deepEqual(s.screen().files, []);
});

test("the game reads a voice with its seed, or each line with one of its own when 基本設定 chooses so; the designer always reads with the candidate's", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  const old = await s.register("低く落ち着いた声。");
  await s.command("join");
  await s.connect();
  s.generations.length = 0;
  await s.say("卓の発言です。");
  await until(() => s.generations.length === 1);
  assert.equal(s.generations[0].voice, old.voiceId);
  assert.equal(String(s.generations[0].irodori.seed), old.seed);

  // Chosen alone, the seed of the game's lines makes nothing again.
  await s.voiceCommand(NAME);
  await s.press("声を修正");
  await s.made(1);
  const heard = s.generations.length;
  await s.submit("基本設定", { seedMode: "random" });
  assert.match(
    s.screen().content,
    /ゲームのセリフを「毎回ランダム」で読みます。この画面の声は変わりません。/,
  );
  assert.match(s.screen().content, /ゲームのseed：毎回ランダム/);
  assert.equal(s.generations.length, heard);
  // Another line is heard with the candidate's seed all the same.
  await s.submit("別のセリフ", { text: "別のセリフです。" });
  await until(() => s.file("trial.wav"));
  assert.equal(s.generations.at(-1).input, "別のセリフです。");
  assert.equal(String(s.generations.at(-1).irodori.seed), old.seed);
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  assert.equal(s.voice().seedRandom, true);
  assert.equal(s.voice().seed, old.seed, "the seed stays");
  await s.say("次の発言です。");
  await until(() => s.generations.at(-1).input === "次の発言です。");
  assert.equal(s.generations.at(-1).irodori.seed, undefined);

  // Chosen back, the game reads with the voice's seed again.
  await s.voiceCommand(NAME);
  await s.press("声を修正");
  await s.made(1);
  const choice = (await s.press("基本設定")).modal.components.find(
    (c) => c.type === 18,
  );
  assert.deepEqual(
    choice.component.options.map((o) => o.default),
    [false, true],
  );
  await s.submit("基本設定", { seedMode: "fixed" });
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  assert.equal(s.voice().seedRandom, undefined);
  await s.say("もう一度です。");
  await until(() => s.generations.at(-1).input === "もう一度です。");
  assert.equal(String(s.generations.at(-1).irodori.seed), old.seed);
});

test("fixing a voice starts from its reference; settings keep it, a new description drops it, and a voice without one is refused", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  const old = await s.register("低く落ち着いた声。");
  // A saved line with a delivery for the whole line, as an older voice has.
  s.mini.app.store.change((config) => {
    config.voiceProfiles.find((v) => v.id === old.id).sample =
      "（演技：囁くように）前のセリフ。";
  });

  const asked = await s.voiceCommand(NAME);
  assert.equal(asked.replies[0].flags, 64);
  assert.deepEqual(s.labels(), [["声を修正", "新しく声を作る", "キャンセル"]]);
  const fixing = await s.press("声を修正");
  assert.equal(fixing.updated, true, "the choice becomes the screen");
  await s.made(1);
  const heard = s.generations.at(-1);
  assert.equal(heard.voice, old.voiceId);
  assert.equal(heard.input, "前のセリフ。", "without the line's delivery");
  assert.equal(heard.irodori.style_caption, V5_SAMPLE_STYLE);
  assert.equal(heard.irodori.voice_caption, undefined);
  assert.ok(
    s.screen().content.includes(`参照音声（${old.voiceId}）で読んでいます`),
  );
  await s.submit("基本設定", { speed: "0.9", style: "淡々とした話し方。" });
  await s.made(2);
  assert.equal(s.generations.at(-1).voice, old.voiceId, "the reference stays");
  assert.equal(s.generations.at(-1).speed, 0.9);
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  const kept = s.voice();
  assert.notEqual(kept.id, old.id);
  assert.equal(kept.voiceId, old.voiceId, "no copy of the reference is made");
  assert.equal(kept.sample, "（演技：囁くように）前のセリフ。");
  assert.equal(kept.speed, 0.9);
  assert.equal(kept.style, "淡々とした話し方。");
  assert.equal(kept.seed, old.seed);

  // A new description is heard from the description, with the same seed.
  await s.voiceCommand(NAME);
  await s.press("声を修正");
  await s.made(1);
  await s.submit("基本設定", { caption: "高く明るい声。" });
  await s.made(2);
  const remade = s.generations.at(-1);
  assert.equal(remade.voice, "none");
  assert.equal(remade.irodori.voice_caption, "高く明るい声。");
  assert.equal(String(remade.irodori.seed), old.seed);
  assert.doesNotMatch(s.screen().content, /参照音声（/);
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  assert.notEqual(s.voice().voiceId, old.voiceId, "a new reference");

  // A voice without a reference cannot be fixed.
  s.mini.app.store.change((config) => {
    config.voiceProfiles.find((v) => v.id === s.voice().id).voiceId = "none";
  });
  await s.voiceCommand(NAME);
  const refused = await s.press("声を修正");
  assert.match(
    refused.edits.at(-1)?.content ?? refused.replies[0]?.content,
    /参照音声がありません。「新しく声を作る」で作ってください/,
  );
});

test("a new voice for a name with one decides its description with the old one shown, keeps its settings and takes a new seed", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.voiceCommand(NAME, { description: "低く落ち着いた声。" });
  await s.made(1);
  await s.submit("基本設定", { speed: "0.9", style: "淡々とした話し方。" });
  await s.made(2);
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  const old = s.voice();

  await s.voiceCommand(NAME);
  await s.press("新しく声を作る");
  assert.match(s.screen().content, /メリッサの声を新しく作る/);
  assert.ok(s.screen().content.includes("今の説明：低く落ち着いた声。"));
  const typed = await s.press("声の説明を入力");
  assert.equal(
    fieldRows(typed.modal)[0].components[0].value,
    "低く落ち着いた声。",
  );
  await s.submit("声の説明を入力");
  await s.made(1);
  const heard = s.generations.at(-1);
  assert.notEqual(String(heard.irodori.seed), old.seed);
  assert.equal(heard.voice, "none");
  assert.equal(heard.speed, 0.9);
  assert.equal(heard.irodori.style_caption, "淡々とした話し方。");
  await s.press("取消");

  // With a description, the seed and the settings are kept.
  await s.voiceCommand(NAME, { description: "高く明るい声。" });
  await s.made(1);
  const described = s.generations.at(-1);
  assert.equal(String(described.irodori.seed), old.seed);
  assert.equal(described.irodori.voice_caption, "高く明るい声。");
  assert.equal(described.speed, 0.9);
});

test("another character's voice or a saved reference is picked from a list and heard with it", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  const zeno = await s.register("低くかすれた老人の声。", "ゼノ");
  await s.register("明るい少女の声。", "アン");
  await s.voiceCommand(NAME, { description: "落ち着いた女性の声。" });
  await s.made(1);
  await s.press("キャラの声から選択");
  assert.deepEqual(
    s.menu().options.map((o) => o.label),
    ["アン", "ゼノ"],
    "the others, by name",
  );
  assert.equal(s.menu().options[1].description, "低くかすれた老人の声。");
  await s.pick("ゼノ");
  await s.made(2);
  const heard = s.generations.at(-1);
  assert.equal(heard.voice, zeno.voiceId);
  assert.equal(heard.input, IRODORI_V5_VOICE_CONFIRMATION);
  assert.equal(String(heard.irodori.seed), zeno.seed);
  assert.ok(s.screen().content.includes("声の説明：低くかすれた老人の声。"));

  await s.press("参照音声から選択");
  const listed = s.menu().options.map((o) => o.label);
  assert.ok(listed.includes(zeno.voiceId));
  await s.press("戻る");
  assert.match(s.screen().content, /候補2/);
  await s.press("参照音声から選択");
  await s.pick(s.voice("アン").voiceId);
  await s.made(3);
  assert.equal(s.generations.at(-1).voice, s.voice("アン").voiceId);
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  assert.equal(s.voice().voiceId, s.voice("アン").voiceId);
});

test("bad values, a failed preview and a failed registration leave everything as it was", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.voiceCommand(NAME, { description: "低く落ち着いた声。" });
  await s.made(1);
  const shown = s.screen().content;
  const tooFast = await s.submit("基本設定", { speed: "1.5" });
  assert.match(tooFast.followUps[0].content, /話す速度は0.8〜1.2/);
  const tooStrong = await s.submit("詳細設定", { cfgScaleText: "11" });
  assert.match(tooStrong.followUps[0].content, /本文CFGは空欄または0〜10/);
  assert.equal(s.screen().content, shown, "nothing changed");

  // A preview that could not be made is made again from the same settings.
  s.tts.failSpeech = true;
  await s.submit("基本設定", { speed: "1.1" });
  await until(() => /声を作れませんでした/.test(s.screen().content));
  assert.ok(!s.buttons().some((b) => b.label === "決定"));
  assert.ok(s.find("再度生成"));
  assert.match(s.screen().content, /前の設定のままの候補/);
  s.tts.failSpeech = false;
  await s.press("再度生成");
  await s.made(2);
  assert.equal(s.generations.at(-1).speed, 1.1);
  assert.ok(s.find("決定"));

  s.tts.failRegister = true;
  await s.press("決定");
  await until(() => /登録できませんでした/.test(s.screen().content));
  assert.equal(s.voice(), undefined, "no voice yet");
  assert.equal(s.mini.discord.voiceDesigner.count(), 1);
  assert.ok(
    !s.posts.some((m) => /登録できませんでした/.test(m.payload.content)),
  );
  s.tts.failRegister = false;
  await s.press("決定");
  await until(() => /声を登録しました/.test(s.screen().content));
  assert.equal(s.voice().speed, 1.1);
});

test("eight people's previews take turns and a line from the table goes first", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.register("卓で読み上げる声。");
  await s.command("join");
  await s.connect();
  s.generations.length = 0;
  let open;
  s.tts.gate = new Promise((resolve) => (open = resolve));
  for (let n = 0; n < 8; n++)
    await s.voiceCommand(`PL${n}`, {
      user: String(920 + n),
      description: `声${n}。`,
    });
  await until(() => s.generations.length === 1);
  await s.say("卓の発言です。");
  s.tts.gate = null;
  open();
  await until(() => s.generations.length === 9);
  assert.equal(s.generations[1].input, "卓の発言です。");
  assert.deepEqual(
    s.generations
      .filter((g) => g.irodori.voice_caption)
      .map((g) => g.irodori.voice_caption),
    [0, 1, 2, 3, 4, 5, 6, 7].map((n) => `声${n}。`),
  );
});

test("with LLM assist on, the voice's description is never sent to the LLM", async (t) => {
  const s = await setup(t, {
    assistLlm: { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 },
  });
  await s.mini.login("token-1");
  const caption = "低くかすれた老人の声。";
  await s.voiceCommand(NAME, { description: caption });
  await s.made(1);
  await s.submit("別のセリフ", { text: "（怒り）帰ってくれ。" });
  await until(() => s.file("trial.wav"));
  await flush();
  // The acting is converted as a line in the game is.
  assert.ok(
    s.llm.some((r) => r.body.messages.at(-1).content.includes("（怒り）")),
  );
  assert.ok(!s.llm.some((r) => JSON.stringify(r.body).includes(caption)));
  // The LLM failed: the dictionary read the line.
  assert.match(s.generations.at(-1).input, /^\[angry\]/);
});

test("the LLM's proposal waits to be taken; its changes to the voice heard apply at once and never register", async (t) => {
  const requests = [];
  const before = "落ち着いた低めの声。柔らかく、少しかすれている。";
  const after = "落ち着いた中くらいの声。柔らかく、少しかすれている。";
  const s = await setup(t, {
    askAi: async (input) => {
      requests.push(input);
      if (input.mode === "design")
        return {
          action: "design",
          caption: before,
          style: "穏やかに語りかける。",
          sample: "大丈夫です。",
        };
      if (input.request === "もう少し高くして")
        return { action: "update", caption: after };
      if (input.request === "怒りを試したい")
        return { action: "update", trialText: "（怒り）帰ってください。" };
      if (input.request === "少しゆっくり")
        return {
          action: "update",
          speed: 0.95,
          explanation: "少し遅くします。",
        };
      if (input.request === "この声に決める") return { action: "finish" };
      if (input.request === "前に戻して") return { action: "undo" };
      if (input.request === "混んでいる") throw new LlmBusyError();
      throw Error("timeout");
    },
  });
  await s.mini.login("token-1");
  await s.voiceCommand(NAME);
  await s.submit("LLM補助", { request: "優しい神官です" });
  await until(() => s.screen().content.includes("LLM の提案"));
  assert.ok(s.screen().content.includes("話し方：穏やかに語りかける。"));
  assert.equal(s.generations.length, 0);
  // The default line is not given: Gemma kept it as the line it proposed.
  assert.ok(!Object.hasOwn(requests[0].current, "sample"));
  await s.press("この条件で進む");
  await s.made(1);
  const first = s.generations.at(-1);
  assert.equal(first.irodori.voice_caption, before);
  assert.equal(first.irodori.style_caption, "穏やかに語りかける。");
  assert.equal(first.input, "大丈夫です。");
  assert.deepEqual(s.labels()[1], [
    "参照音声から選択",
    "キャラの声から選択",
    "LLM修正補助",
    "決定",
    "取消",
  ]);

  await s.submit("LLM修正補助", { request: "もう少し高くして" });
  await s.made(2);
  assert.equal(s.generations.at(-1).irodori.seed, first.irodori.seed);
  assert.equal(s.generations.at(-1).irodori.voice_caption, after);
  assert.equal(requests[1].mode, "adjust");
  assert.equal(requests[1].current.caption, before);
  await s.submit("LLM修正補助", { request: "前に戻して" });
  await until(() => s.screen().content.includes(`声の説明：${before}`));
  assert.match(s.screen().content, /候補1に戻しました/);
  await s.submit("LLM修正補助", { request: "怒りを試したい" });
  await until(() => s.file("trial.wav"));
  assert.ok(s.generations.at(-1).irodori.ref_wav);
  assert.ok(!s.generations.at(-1).irodori.voice_caption);
  await s.submit("LLM修正補助", { request: "少しゆっくり" });
  await s.made(3);
  assert.match(s.screen().content, /LLM：少し遅くします。/);
  assert.equal(s.generations.at(-1).speed, 0.95);
  await s.submit("LLM修正補助", { request: "この声に決める" });
  await until(() => /［決定］で登録します/.test(s.screen().content));
  assert.equal(s.voice(), undefined, "the LLM does not register");
  await s.submit("LLM修正補助", { request: "応答失敗" });
  await until(() =>
    s.screen().content.includes("LLMの提案を取得できませんでした"),
  );
  // Live lines kept the LLM busy: the user is told so.
  await s.submit("LLM修正補助", { request: "混んでいる" });
  await until(() =>
    s
      .screen()
      .content.includes(
        "LLM がチャットの読み上げに使われていて、提案を作れませんでした。［LLM修正補助］でもう一度頼むか",
      ),
  );
  assert.ok(!s.posts.some((m) => /LLM|かすれている/.test(m.payload.content)));
});

test("a described chat command on v5 is registered at once with the way of speaking the LLM wrote, or the default", async (t) => {
  const asked = [];
  let answer = async () => "高めの若い女性の声で、明るく弾むように。";
  const s = await setup(t, {
    askStyle: async (input, options) => {
      asked.push({ input, options });
      return answer();
    },
  });
  await s.mini.login("token-1");
  await s.command("join");
  await s.connect();
  const caption = "高めの若い女性の声。明るく澄んだ響き。";
  assert.equal((await s.say(`（ブリッジ声登録）${caption}`)).status, "queued");
  await until(() => s.voice());
  const [{ input, options }] = asked;
  assert.equal(input.endpoint, "http://127.0.0.1:1234/v1");
  assert.equal(input.caption, caption);
  assert.equal(input.line, IRODORI_V5_VOICE_CONFIRMATION);
  assert.ok(options.signal, "a cancelled registration stops the request");
  // The reference is made with it, and every line is read with it.
  const made = s.generations.at(-1);
  assert.equal(made.voice, "none");
  assert.equal(made.irodori.voice_caption, caption);
  assert.equal(
    made.irodori.style_caption,
    "高めの若い女性の声で、明るく弾むように。",
  );
  assert.equal(s.voice().style, "高めの若い女性の声で、明るく弾むように。");
  assert.equal(s.voice().sampleStyle, undefined);
  await until(() =>
    s.posts.some((m) => m.payload.content.includes("** の声を登録しました")),
  );
  const before = s.generations.length;
  await s.say("こんにちは。");
  await until(() => s.generations.length > before);
  assert.equal(
    s.generations.at(-1).irodori.style_caption,
    "高めの若い女性の声で、明るく弾むように。",
  );
  assert.equal(s.mini.discord.voiceDesigner.count(), 0, "no screen opens");

  // Made again, without an answer from the LLM, the voice takes the default;
  // why is logged.
  answer = async () => {
    throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
  };
  const seed = s.voice().seed;
  await s.say("（ブリッジ声登録）低い男性の声。");
  await until(() => s.voice()?.caption === "低い男性の声。");
  assert.equal(s.voice().seed, seed);
  assert.equal(s.voice().style, V5_SAMPLE_STYLE);
  assert.equal(s.generations.at(-1).irodori.style_caption, V5_SAMPLE_STYLE);
  assert.ok(
    s.logs.some((m) =>
      m.includes(
        "話し方をLLMで作れなかったので、既定の話し方で登録します（15秒以内に返ってきませんでした）",
      ),
    ),
  );
  answer = async () => {
    throw new LlmBusyError();
  };
  await s.say("（ブリッジ声登録）明るい少年の声。");
  await until(() => s.voice()?.caption === "明るい少年の声。");
  assert.ok(
    s.logs.some((m) => m.includes("LLM がチャットの読み上げに使われていて")),
  );
  // The design never asks for it: its way of speaking is shown and edited.
  await s.voiceCommand(NAME, { description: "穏やかな声。" });
  await s.made(1);
  assert.equal(asked.length, 3);
});
