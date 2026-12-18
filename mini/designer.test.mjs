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
import { createMini } from "./app.mjs";
import { COMMAND, V5_COMMAND } from "./discord.mjs";
import { LlmBusyError } from "../src/llm-gate.mjs";

// A form's rows of fields; a line of text, such as the tip, has none.
const fieldRows = (modal) => modal.components.filter((c) => c.type === 1);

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

// A WAV whose bytes follow the seed and the line, so that candidates differ.
function wavFor(body) {
  const seed = BigInt(String(body.irodori?.seed ?? 0).split(".")[0]);
  return mockWav(
    0.05 + Number(seed % 97n) / 2000 + [...body.input].length / 20000,
  );
}

async function setup(
  t,
  { dataDir: shared, clock, assistLlm, askAi, tuning } = {},
) {
  const dataDir = shared ?? mkdtempSync(join(tmpdir(), "mini-designer-"));
  const fake = fakeDiscord();
  const posts = [],
    generations = [],
    urls = [],
    llm = [],
    registered = [];
  // The TTS can be held, and a registration made to fail, by the test.
  const tts = { gate: null, failRegister: false };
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
    log: () => {},
    designerOptions: {
      clock,
      ...(askAi ? { ai: { endpoint: "http://127.0.0.1:1234/v1" }, askAi } : {}),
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
    async deferReply() {
      this.deferred = true;
    },
    async deferUpdate() {
      this.deferred = true;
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
  const design = async (name, user = OWNER) => {
    const i = await command(
      "design",
      { character: name },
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
    screen(user).components.flatMap((r) => r.components);
  const find = (label, user = OWNER) => {
    const found = buttons(user).find((b) => b.label === label);
    assert.ok(
      found,
      `「${label}」がありません：${buttons(user).map((b) => b.label)}`,
    );
    return found;
  };
  const press = async (label, user = OWNER) => {
    const b = find(label, user);
    assert.ok(!b.disabled, `「${label}」が押せません`);
    return handle(
      interaction({ customId: b.custom_id, user: { id: user }, screen: true }),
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
    return handle(
      interaction({
        customId: opened.modal.custom_id,
        isModalSubmit: () => true,
        fields: {
          getTextInputValue: (key) => values[key] ?? shown[key] ?? "",
        },
        user: { id: user },
        screen: true,
        modal: opened.modal,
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
    registered,
    close,
    interaction,
    handle,
    command,
    design,
    screen,
    buttons,
    find,
    press,
    submit,
    connect,
    say,
    character,
    voice,
    file,
  };
}

test("v5 registers /bridge design beside /bridge voice; other models do not", () => {
  const names = (command) => command.options.map((o) => o.name);
  assert.deepEqual(names(V5_COMMAND), [
    "join",
    "leave",
    "voice",
    "design",
    "list",
    "help",
  ]);
  assert.ok(!names(COMMAND).includes("design"));
});

test("guided mode without an LLM: typed description, two candidates, trials, settings, registration, and reading after a restart", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "mini-designer-"));
  const first = await setup(t, { dataDir });
  await first.mini.login("token-1");
  assert.deepEqual(first.registered, [[V5_COMMAND]]);
  await first.command("join");

  const started = await first.design(NAME);
  assert.equal(started.replies[0].flags, 64, "only the owner sees it");
  assert.match(first.screen().content, /メリッサはどんな声ですか/);
  const caption = "透明感のある少し高めの声。柔らかく、芯がある。";
  await first.submit("声の説明を入力", { caption });
  assert.match(first.screen().content, /生成前の確認/);
  assert.ok(first.screen().content.includes(`声の説明：${caption}`));
  assert.match(first.screen().content, /約60秒を目安/);

  await first.press("2案を生成（標準）");
  await until(() => first.screen().content.includes("（2 / 2 完了）"));
  const made = first.generations.slice(-2);
  for (const g of made) {
    assert.equal(g.voice, "none");
    assert.equal(g.irodori.voice_caption, caption, "the description as typed");
    assert.equal(g.irodori.style_caption, V5_SAMPLE_STYLE);
    assert.equal(g.input, IRODORI_V5_VOICE_CONFIRMATION);
    assert.equal(g.speed, 1);
  }
  assert.notEqual(
    made[0].irodori.seed,
    made[1].irodori.seed,
    "only the seed differs",
  );
  assert.deepEqual(
    first.screen().files.map((f) => f.name),
    ["A.wav", "B.wav"],
  );
  const b = first.file("B.wav");
  assert.notEqual(sha(b), sha(first.file("A.wav")));

  await first.press("Bを選択");
  assert.match(first.screen().content, /候補Bを選択中（まだ登録していません）/);
  assert.equal(first.voice(), undefined, "choosing registers nothing");

  // Acting and another line, heard with B as the reference.
  await first.press("怒り");
  await until(() => first.file("trial.wav"));
  assert.match(first.generations.at(-1).input, /^\[angry\]/);
  assert.ok(first.generations.at(-1).irodori.ref_wav);
  await first.submit("別のセリフで試す", {
    text: "今日はここまでにしましょう。",
  });
  await until(() =>
    /別のセリフ「今日はここまでに/.test(first.screen().content),
  );
  assert.equal(first.generations.at(-1).input, "今日はここまでにしましょう。");

  await first.press("調整する");
  await first.press("少し速く");
  await until(
    () => first.generations.at(-1).speed === 1.05 && first.file("trial.wav"),
  );
  assert.match(first.screen().content, /話す速度：1.05/);
  await first.press("戻る");
  await first.press("読み上げ設定へ");
  assert.match(first.screen().content, /読み上げ設定\*\* — 候補B/);
  await first.submit("基本設定", {
    name: "メリッサの声",
    style: "穏やかで優しい話し方。",
    speed: "1.05",
    v5Steps: "32",
  });
  await first.submit("詳細設定", {
    cfgScaleText: "2.5",
    cfgScaleSpeaker: "0",
    cfgScaleStyle: "",
    cfgScaleTag: "4",
  });
  assert.match(first.screen().content, /声の名前：メリッサの声/);
  await first.submit("通常の台詞で試す");
  await until(() => /通常の台詞「/.test(first.screen().content));
  const normal = first.generations.at(-1);
  assert.equal(normal.speed, 1.05);
  assert.equal(normal.irodori.num_steps, 32);
  assert.equal(normal.irodori.cfg_scale_text, 2.5);
  assert.equal(normal.irodori.cfg_scale_speaker, 0);
  assert.equal(normal.irodori.cfg_scale_style, undefined);
  assert.equal(normal.irodori.cfg_scale_tag, 4);
  assert.equal(normal.irodori.style_caption, "穏やかで優しい話し方。");
  assert.ok(normal.irodori.ref_wav);
  await first.submit("演技タグ付きで試す");
  await until(() => /演技タグ付き「/.test(first.screen().content));
  assert.match(first.generations.at(-1).input, /<whisper>裏口へ。<\/whisper>/);

  await first.press("この声と設定を登録");
  await until(() => /声を登録しました/.test(first.screen().content));
  assert.deepEqual(first.screen().components, []);
  const voice = first.voice();
  assert.match(voice.voiceId, /^chat-/);
  assert.equal(voice.name, "メリッサの声");
  assert.equal(voice.caption, caption);
  assert.equal(voice.seed, String(made[1].irodori.seed));
  assert.equal(voice.speed, 1.05);
  assert.equal(voice.v5Steps, 32);
  assert.equal(voice.style, "穏やかで優しい話し方。");
  assert.equal(voice.cfgScaleText, 2.5);
  assert.equal(voice.cfgScaleSpeaker, 0);
  assert.equal(voice.cfgScaleStyle, undefined);
  assert.equal(voice.cfgScaleTag, 4);
  // The words of the reference are the line B was made with, not a trial's.
  assert.equal(voice.sample, IRODORI_V5_VOICE_CONFIRMATION);
  assert.equal(voice.sampleStyle, V5_SAMPLE_STYLE);
  // The WAV registered is B as it was heard, not made again.
  assert.equal(sha(first.reference(voice.voiceId)), sha(b));
  assert.equal(first.mini.discord.voiceDesigner.count(), 0);
  assert.equal(first.mini.app.engine.chatVoices.reservations.size, 0);
  assert.ok(
    !first.posts.some((m) => /声を登録|候補/.test(m.payload.content)),
    "nothing went to the shared channel",
  );
  assert.equal(first.llm.length, 0, "no LLM was asked");
  assert.ok(!first.urls.some((u) => u.includes("chat/completions")));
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
  assert.equal(read.irodori.num_steps, 32);
  assert.equal(read.irodori.cfg_scale_text, 2.5);
  assert.equal(read.irodori.cfg_scale_speaker, 0);
  assert.equal(read.irodori.cfg_scale_tag, 4);
  assert.equal(read.irodori.style_caption, "穏やかで優しい話し方。");
  assert.equal(read.irodori.voice_caption, undefined);
  await second.say("（怒り）ふざけないで！");
  await until(() => second.generations.length === 2);
  assert.equal(second.generations[1].voice, voice.voiceId);
  assert.match(second.generations[1].input, /^\[angry\]ふざけないで！/);
  assert.equal(second.generations[1].speed, 1.05);
  assert.equal(second.llm.length, 0);
});

test("the forms of what a voice is made from open with the tip, under Discord's notice", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.command("join");
  await s.design(NAME);
  const first = async (label) => (await s.press(label)).modal.components[0];
  const tip = { type: 10, content: VOICE_DESIGN_TIP };
  assert.deepEqual(await first("声の説明を入力"), tip);
  await s.submit("声の説明を入力", { caption: "高めの若い女性の声。" });
  assert.deepEqual(await first("試聴条件を編集"), tip);
  assert.equal((await first("詳細設定")).type, 1, "the seed's form has none");
  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await s.press("Aを選択");
  await s.press("調整する");
  assert.deepEqual(await first("声の高さ・響きを変える"), tip);
});

test("a model that takes neither the step count nor the CFG, as PDD does, leaves them out of /bridge design and help", async (t) => {
  const s = await setup(t, { tuning: { steps: false, cfg: false } });
  await s.mini.login("token-1");
  await s.command("join");
  await s.design(NAME);
  await s.submit("声の説明を入力", { caption: "低く落ち着いた声。" });
  const keys = (opened) =>
    fieldRows(opened.modal).map((r) => r.components[0].custom_id);
  assert.deepEqual(keys(await s.press("詳細設定")), ["seed"]);
  await s.submit("詳細設定", { seed: "7" });
  assert.match(s.screen().content, /詳細設定：候補Aのseed 7\n/);
  assert.doesNotMatch(s.screen().content, /声の説明CFG/);
  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await s.press("Aを選択");
  await s.press("読み上げ設定へ");
  assert.doesNotMatch(s.screen().content, /^(生成ステップ数|CFG)：/m);
  assert.match(
    s.screen().content,
    /生成ステップ数とCFG：このモデルでは使いません/,
  );
  assert.ok(!s.buttons().some((b) => b.label === "詳細設定"));
  assert.deepEqual(keys(await s.press("基本設定")), ["name", "style", "speed"]);
  await s.submit("基本設定", { name: "低い声", speed: "1.1" });
  assert.match(s.screen().content, /声の名前：低い声/);
  assert.match(s.screen().content, /話す速度：1.1/);
  const help = (await s.command("help", { topic: "voice" })).replies[0].content;
  assert.match(help, /「詳細設定」でseedを指定できます。/);
  assert.match(
    help,
    /話す速度（0.8〜1.2）。生成ステップ数と効き具合（CFG）は、このモデルでは使いません。/,
  );
  await s.press("取消");
});

test("choices make the description, going back keeps it, and one candidate stays one until more are asked for", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.design(NAME);
  await s.press("選択肢から作る");
  assert.match(s.screen().content, /声の高さを選んでください/);
  await s.press("高め");
  assert.match(s.screen().content, /響きを選んでください/);
  await s.press("透明感のある");
  assert.ok(s.screen().content.includes("声の説明：透明感のある高めの声。"));
  // Back to the start, the description is still there.
  await s.press("戻る");
  assert.ok(s.screen().content.includes("今の説明：透明感のある高めの声。"));
  await s.press("選択肢から作る");
  assert.equal(s.find("高め").style, 1, "the choice made is shown");
  await s.press("戻る");
  await s.press("この説明で次へ");
  assert.ok(s.screen().content.includes("声の説明：透明感のある高めの声。"));

  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(s.generations.length, 1, "nothing is added without asking");
  const a = s.file("A.wav");
  await s.press("もう1案だけ追加");
  await until(() => s.screen().content.includes("（2 / 2 完了）"));
  assert.equal(sha(s.file("A.wav")), sha(a), "A stays as it was");
  await s.press("もう1案だけ追加");
  await until(() => s.screen().content.includes("（3 / 3 完了）"));
  assert.ok(!s.buttons().some((b) => b.label === "もう1案だけ追加"));
  assert.equal(s.generations.length, 3);

  // The speed stops at both ends of v5's range; going back undoes a step.
  await s.press("Aを選択");
  await s.press("調整する");
  for (let n = 0; n < 4; n++) {
    await s.press("少し速く");
    await until(() => !s.find("標準の速さ").disabled && s.file("trial.wav"));
  }
  assert.match(s.screen().content, /話す速度：1.2/);
  assert.equal(s.find("少し速く").disabled, true);
  await s.press("標準の速さ");
  await until(() => s.file("trial.wav"));
  for (let n = 0; n < 4; n++) {
    await s.press("少し遅く");
    await until(() => !s.find("標準の速さ").disabled && s.file("trial.wav"));
  }
  assert.match(s.screen().content, /話す速度：0.8/);
  assert.equal(s.find("少し遅く").disabled, true);
  await s.press("戻る");
  await s.press("前に戻す");
  assert.match(s.screen().content, /話す速度：0.85/);

  // Another voice of the same kind, and back to the one before.
  await s.press("調整する");
  await s.press("同じ条件で別の声");
  await until(() => /調整1を選択中/.test(s.screen().content));
  assert.equal(s.generations.at(-1).voice, "none");
  assert.equal(
    s.generations.at(-1).irodori.voice_caption,
    "透明感のある高めの声。",
  );
  await s.press("前に戻す");
  assert.match(s.screen().content, /候補Aを選択中/);
  // Pitch and timbre chosen again make the voice again with its seed.
  const seed = s.generations[0].irodori.seed;
  await s.press("調整する");
  await s.press("声の高さ・響きを変える");
  await s.press("低め");
  await s.press("ハスキーな");
  await until(() => /調整2を選択中/.test(s.screen().content));
  assert.equal(
    s.generations.at(-1).irodori.voice_caption,
    "ハスキーな低めの声。",
  );
  assert.equal(s.generations.at(-1).irodori.seed, seed);
});

test("each person's design is their own; one at a time each, one per name, and eight in all", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.command("join");
  await s.design(NAME);
  await s.design("ゼノ", "901");
  // Another's button, another's name.
  const stranger = await s.handle(
    s.interaction({
      customId: s.find("声の説明を入力").custom_id,
      user: { id: "901" },
    }),
  );
  assert.match(stranger.replies[0].content, /始めた人だけ/);
  const taken = await s.design(NAME, "902");
  assert.match(taken.replies[0].content, /ほかの人が声づくりの最中/);
  // One design per person; the old one can be ended from the answer.
  const again = await s.design("ノア");
  assert.match(again.replies[0].content, /1人1件/);
  assert.equal(again.replies[0].flags, 64);

  // Other ways of registering wait for the name.
  const voiced = await s.command("voice", {
    character: NAME,
    description: "低い声。",
  });
  assert.match(voiced.edits.at(-1).content, /ほかの人が声づくりの最中/);

  // A stale screen and a double press are refused.
  await s.submit("声の説明を入力", { caption: "低い声。" });
  const old = s.find("1案だけ").custom_id;
  await s.press("戻る");
  const stale = await s.handle(s.interaction({ customId: old, screen: true }));
  assert.match(stale.replies[0].content, /古い画面/);
  await s.press("この説明で次へ");
  const twice = s.find("1案だけ").custom_id;
  const [one, two] = await Promise.all([
    s.handle(s.interaction({ customId: twice, screen: true })),
    s.handle(s.interaction({ customId: twice, screen: true })),
  ]);
  const refused = [one, two].flatMap((i) => [...i.replies, ...i.followUps]);
  assert.equal(refused.length, 1);
  assert.match(refused[0].content, /処理中|古い画面/);
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  assert.equal(
    s.generations.filter((g) => g.irodori.voice_caption === "低い声。").length,
    1,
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
  for (let n = 0; n < 7; n++) await s.design(`キャラ${n}`, String(910 + n));
  assert.equal(s.mini.discord.voiceDesigner.count(), 8);
  const ninth = await s.design("九人目", "990");
  assert.match(ninth.replies[0].content, /同時に8件まで/);
  await s.press("取消", "901");
  assert.match(s.screen("901").content, /やめました/);
  const late = await s.design("九人目", "990");
  assert.equal(late.replies[0].flags, 64);
  assert.match(s.screen("990").content, /九人目はどんな声ですか/);
});

test("a bare （ブリッジ声登録） offers the conversation to whoever presses it", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.command("join");
  await s.connect();
  await s.say("（ブリッジ声登録）", "ノア");
  await until(() => s.posts.some((m) => m.payload.content.includes("ノア")));
  const offer = s.posts.find((m) => m.payload.content.includes("ノア"));
  const labels = offer.payload.components[0].components.map((c) => c.label);
  assert.deepEqual(labels, ["声を作る", "聴き比べて作る", "キャンセル"]);
  const pressed = await s.handle(
    s.interaction({
      customId: offer.payload.components[0].components[1].custom_id,
      user: { id: "905" },
    }),
  );
  assert.equal(pressed.replies[0].flags, 64);
  assert.match(pressed.replies[0].content, /ノアはどんな声ですか/);
  // While it is open, a description in the chat does not register.
  await s.say("（ブリッジ声登録）高い声。", "ノア");
  await until(() =>
    s.posts.some((m) =>
      /ノア\*\* の声を登録できませんでした/.test(m.payload.content),
    ),
  );
  assert.equal(s.voice("ノア"), undefined);
});

test("the screen lives ten minutes from its owner's last operation, past the first answer's fifteen", async (t) => {
  const clock = fakeClock();
  const s = await setup(t, { clock });
  await s.mini.login("token-1");
  const start = await s.design(NAME);
  clock.advance(9 * 60000);
  const typed = await s.submit("声の説明を入力", { caption: "低い声。" });
  assert.match(typed.edits.at(-1).content, /生成前の確認/);
  clock.advance(7 * 60000);
  // Sixteen minutes after the first answer, the newest one edits the screen.
  const pressed = await s.press("2案を生成（標準）");
  await until(() => s.screen().content.includes("（2 / 2 完了）"));
  assert.equal(start.edits.length, 0);
  assert.ok(pressed.edits.some((e) => e.content.includes("（2 / 2 完了）")));
  const session = [...s.mini.discord.voiceDesigner.sessions.values()][0];
  assert.equal(
    session.expires,
    clock.now() + 10 * 60000,
    "progress does not extend it",
  );
  // A refused operation does not extend it either.
  await s.press("Aを選択");
  const opened = await s.press("別のセリフで試す");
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
  // A candidate still being made is let go at the end.
  await s.press("比較に戻る");
  let release;
  s.tts.gate = new Promise((resolve) => (release = resolve));
  t.after(() => release());
  await s.press("別の候補を生成");
  await until(() => s.screen().content.includes("生成中"));
  clock.advance(10 * 60000 - 1);
  assert.equal(s.mini.discord.voiceDesigner.count(), 1);
  clock.advance(1);
  await until(() => /最後の操作から10分/.test(s.screen().content));
  assert.equal(s.mini.discord.voiceDesigner.count(), 0);
  assert.equal(s.mini.app.engine.chatVoices.reservations.size, 0);
  assert.equal(s.mini.discord.voiceDesigner.scheduler.line.length, 0);
  assert.equal(s.mini.discord.voiceDesigner.scheduler.current, null);
  assert.deepEqual(s.screen().components, []);
  assert.deepEqual(s.screen().files, []);
});

test("a voice made again starts from its settings; bad values and a failed registration leave everything as it was", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  const register = async (pick) => {
    await s.press("1案だけ");
    await until(() => s.screen().content.includes("（1 / 1 完了）"));
    await s.press("Aを選択");
    await s.press("読み上げ設定へ");
    await pick?.();
    await s.press("この声と設定を登録");
    await until(() =>
      /声を登録しました|登録できませんでした/.test(s.screen().content),
    );
  };
  await s.design(NAME);
  await s.submit("声の説明を入力", { caption: "低く落ち着いた声。" });
  await register(async () => {
    await s.submit("基本設定", { name: "初代", speed: "0.9", v5Steps: "24" });
    await s.submit("詳細設定", { cfgScaleText: "3", cfgScaleTag: "0" });
  });
  const old = s.voice();
  assert.equal(old.cfgScaleTag, 0);

  await s.design(NAME);
  assert.match(s.screen().content, /メリッサの声を作り直す/);
  assert.ok(s.screen().content.includes("今の説明：低く落ち着いた声。"));
  await s.press("この説明で次へ");
  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await s.press("Aを選択");
  await s.press("読み上げ設定へ");
  const shown = s.screen().content;
  for (const text of [
    "声の名前：初代",
    "話す速度：0.9",
    "生成ステップ数：24",
    "本文 3",
    "文中のタグ 0",
    "参照音声 既定",
  ])
    assert.ok(shown.includes(text), text);
  // A CFG of 0 is shown as 0, and sent back unchanged it stays 0.
  const opened = await s.press("詳細設定");
  const shownTag = fieldRows(opened.modal)
    .map((r) => r.components[0])
    .find((c) => c.custom_id === "cfgScaleTag");
  assert.equal(shownTag.value, "0");
  const tooFast = await s.submit("基本設定", { speed: "1.5" });
  assert.match(tooFast.followUps[0].content, /話す速度は0.8〜1.2/);
  const tooStrong = await s.submit("詳細設定", { cfgScaleText: "11" });
  assert.match(tooStrong.followUps[0].content, /本文CFGは空欄または0〜10/);
  assert.equal(s.screen().content, shown, "nothing changed");
  await s.submit("詳細設定", { cfgScaleText: "" });

  s.tts.failRegister = true;
  await s.press("この声と設定を登録");
  await until(() => /登録できませんでした/.test(s.screen().content));
  assert.deepEqual(s.voice(), old, "the voice it had stays");
  assert.equal(s.mini.discord.voiceDesigner.count(), 1);
  assert.ok(
    !s.posts.some((m) => /登録できませんでした/.test(m.payload.content)),
  );
  s.tts.failRegister = false;
  await s.press("この声と設定を登録");
  await until(() => /声を登録しました/.test(s.screen().content));
  const made = s.voice();
  assert.notEqual(made.id, old.id);
  assert.equal(made.name, "初代");
  assert.equal(made.speed, 0.9);
  assert.equal(made.v5Steps, 24);
  assert.equal(made.cfgScaleText, undefined, "blank is the TTS's default");
  assert.equal(made.cfgScaleTag, 0, "0 is kept");
});

test("eight people get candidates in turns and a line from the table goes first", async (t) => {
  const s = await setup(t);
  await s.mini.login("token-1");
  await s.design(NAME);
  await s.submit("声の説明を入力", { caption: "卓で読み上げる声。" });
  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await s.press("Aを選択");
  await s.press("読み上げ設定へ");
  await s.press("この声と設定を登録");
  await until(() => s.screen().content.includes("声を登録しました"));
  await s.command("join");
  await s.connect();
  s.generations.length = 0;
  let open;
  s.tts.gate = new Promise((resolve) => (open = resolve));
  for (let n = 0; n < 8; n++) {
    const user = String(920 + n);
    await s.design(`PL${n}`, user);
    await s.submit("声の説明を入力", { caption: `声${n}。` }, user);
    await s.press("2案を生成（標準）", user);
  }
  await until(() => s.generations.length === 1);
  await s.say("卓の発言です。");
  s.tts.gate = null;
  open();
  await until(() => s.generations.length === 17);
  assert.equal(s.generations[1].input, "卓の発言です。");
  const order = s.generations
    .filter((g) => g.irodori.voice_caption)
    .map((g) => g.irodori.voice_caption);
  assert.deepEqual(
    order.slice(0, 8),
    [0, 1, 2, 3, 4, 5, 6, 7].map((n) => `声${n}。`),
  );
  assert.deepEqual(
    order.slice(8),
    [0, 1, 2, 3, 4, 5, 6, 7].map((n) => `声${n}。`),
  );
});

test("with LLM assist on, the voice's description is never sent to the LLM", async (t) => {
  const s = await setup(t, {
    assistLlm: { endpoint: "http://127.0.0.1:1234/v1", timeoutMs: 1500 },
  });
  await s.mini.login("token-1");
  await s.design(NAME);
  const caption = "低くかすれた老人の声。";
  await s.submit("声の説明を入力", { caption });
  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await s.press("Aを選択");
  await s.press("怒り");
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

test("an AI design waits for approval; an AI adjustment applies at once, keeps the seed and can be undone", async (t) => {
  const requests = [];
  const before = "落ち着いた低めの声。柔らかく、少しかすれている。";
  const after = "落ち着いた中くらいの声。柔らかく、少しかすれている。";
  const s = await setup(t, {
    askAi: async (input) => {
      requests.push(input);
      if (input.mode === "design")
        return { action: "design", caption: before, sample: "大丈夫です。" };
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
      if (input.request === "混んでいる") throw new LlmBusyError();
      throw Error("timeout");
    },
  });
  await s.mini.login("token-1");
  await s.design(NAME);
  await s.submit("AIにキャラを説明", { request: "優しい神官です" });
  await until(() => s.screen().content.includes("AIの提案"));
  assert.equal(s.generations.length, 0);
  // The default line is not given: Gemma kept it as the line it proposed.
  assert.ok(!Object.hasOwn(requests[0].current, "sample"));
  await s.press("この条件で進む");
  await s.press("1案だけ");
  await until(() => s.screen().content.includes("（1 / 1 完了）"));
  await s.press("Aを選択");
  // With the AI, 希望を伝える replaces 調整する.
  assert.ok(!s.buttons().some((b) => b.label === "調整する"));
  await s.submit("希望を伝える", { request: "もう少し高くして" });
  // No screen to approve an adjustment: it is made and heard at once.
  await until(
    () =>
      s.generations.length === 2 &&
      s.screen().content.includes("調整1を選択中"),
  );
  assert.ok(!s.buttons().some((b) => b.label === "提案を反映"));
  assert.ok(s.screen().content.includes(after));
  assert.equal(s.generations[1].irodori.seed, s.generations[0].irodori.seed);
  assert.equal(s.generations[1].irodori.voice_caption, after);
  assert.equal(requests[1].current.caption, before);
  await s.press("前に戻す");
  assert.ok(s.screen().content.includes(before));
  await s.submit("希望を伝える", { request: "怒りを試したい" });
  await until(() => s.file("trial.wav"));
  assert.ok(s.generations.at(-1).irodori.ref_wav);
  assert.ok(!s.generations.at(-1).irodori.voice_caption);
  await s.submit("希望を伝える", { request: "少しゆっくり" });
  await until(() => s.screen().content.includes("AIの提案（話す速度 0.95）"));
  assert.match(s.screen().content, /AI：少し遅くします。/);
  assert.equal(s.generations.at(-1).speed, 0.95);
  assert.ok(s.generations.at(-1).irodori.ref_wav);
  await s.submit("希望を伝える", { request: "応答失敗" });
  await until(() =>
    s.screen().content.includes("AIの提案を取得できませんでした"),
  );
  assert.ok(s.screen().content.includes(before));
  assert.equal(s.generations.length, 4);
  // Once the AI could not answer, 調整する is offered too.
  assert.ok(s.buttons().some((b) => b.label === "調整する"));
  assert.ok(
    !s.posts.some((m) => /AIの提案|かすれている/.test(m.payload.content)),
  );
  // Live lines kept the LLM busy: the user is told so.
  await s.submit("希望を伝える", { request: "混んでいる" });
  await until(() =>
    s
      .screen()
      .content.includes(
        "LLM がチャットの読み上げに使われていて、提案を作れませんでした。「希望を伝える」で再試行するか",
      ),
  );
});
