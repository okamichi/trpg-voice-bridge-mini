import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBot } from "../discord/bot.mjs";
import { fakeDiscord, until } from "../discord/test-helpers.mjs";
import { mockWav } from "../src/provider.mjs";
import { createMini } from "./app.mjs";
import {
  COMMAND,
  DRAMA_JOIN_HINTS,
  JOIN_HINTS,
  miniReason,
} from "./discord.mjs";
import { DELIVERY_DRAMA_TAGS, DELIVERY_EMOJI } from "../delivery.mjs";
import { HELP_TOPICS } from "./help.mjs";
import { V5_SAMPLE_STYLE } from "../src/voice-defaults.mjs";
import { CAPTION_LABELS } from "../src/voice-designer.mjs";
import { ensureCharacter } from "./identity.mjs";
import { unpack } from "../src/voice-package.mjs";
import { buildTvoice } from "../designer-web/src/tvoice.js";
import { pcmToWav } from "../designer-web/src/wav.js";

const GUILD = "11111111111111111",
  VOICE = "11111111111111111",
  TEXT = "11111111111111119",
  OWNER = "900",
  NAME = "メリッサ・クローデル";

async function setup(
  t,
  {
    tts = { status: "ready", error: "" },
    dataDir: shared,
    family,
    attachmentFetch,
  } = {},
) {
  // A test that starts Mini twice on one directory passes it to the second
  // setup; only the setup that made the directory removes it.
  const dataDir = shared ?? mkdtempSync(join(tmpdir(), "mini-app-"));
  const fake = fakeDiscord(),
    posts = [],
    registered = [],
    logs = [],
    generations = [];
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
    tts: () => tts,
    family,
    installed: true,
    pairingPollMs: 5,
    attachmentFetch,
    log: (message) => logs.push(message),
    providerOptions: {
      resolveProvider: (saved) => ({
        ...saved,
        type: "irodori",
        ...(family === "irodori-v5" ? { irodoriV5: true } : {}),
      }),
      fetchImpl: async (url, init = {}) => {
        if (String(url).endsWith("/v1/audio/speech")) {
          generations.push(JSON.parse(init.body));
          return new Response(mockWav());
        }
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
  t.after(async () => {
    await close();
    // Windows cannot remove a file another Mini still has open. A failed
    // removal must not stop the hooks that close the other Minis, or their
    // servers keep the test process alive.
    if (!shared)
      try {
        rmSync(dataDir, { recursive: true, force: true });
      } catch {
        /* the temporary directory is left behind */
      }
  });
  // Each person's screen of the voice design, as its edits leave it.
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
      this.replies.push(payload);
      if (this.screen) show(this.user.id, payload);
    },
    async followUp(payload) {
      this.followUps.push(payload);
    },
    async reply(payload) {
      this.replied = true;
      this.replies.push(payload);
    },
    async update(payload) {
      this.replied = true;
      this.replies.push(payload);
    },
    async showModal(modal) {
      this.modal = modal;
    },
    ...extra,
  });
  const send = async (i) => {
    await mini.discord.handle(i);
    return i;
  };
  const command = (sub, options = {}, extra = {}) =>
    send(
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
  const call = (path, method = "GET", data, headers = {}) =>
    fetch(base + path, {
      method,
      headers: {
        ...(data ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  // Pairs a Collector through the Discord button, then connects a room.
  let collector;
  async function pair() {
    const key = "ab".repeat(32);
    const first = await (
      await call("/api/v1/pairings", "POST", { key })
    ).json();
    await until(() =>
      posts.some((m) => m.payload.content.includes(first.code)),
    );
    const post = posts.find((m) => m.payload.content.includes(first.code));
    const [approve] = post.payload.components[0].components;
    return { key, first, post, approve };
  }
  async function connect(contextId = "room-1") {
    const { key, approve } = await pair();
    await send(interaction({ customId: approve.custom_id }));
    const { token } = await (
      await call("/api/v1/pairings", "POST", { key })
    ).json();
    const source = { adapter: "ccfolia", instanceId: "vtt", contextId };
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
    return collector;
  }
  let message = 0;
  const say = async (text, name = NAME, fields = {}) =>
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
          ...fields,
        },
        { ...collector.headers, "X-Collector-Id": "collector-1" },
      )
    ).json();
  const character = (name = NAME) =>
    mini.app.store.config.characters.find((c) => c.displayName === name);
  const screen = (user = OWNER) => screens.get(user);
  const labels = (user = OWNER) =>
    screen(user).components.map((r) =>
      r.components.filter((c) => c.type === 2).map((c) => c.label),
    );
  const find = (label, user = OWNER) => {
    const found = screen(user)
      .components.flatMap((r) => r.components)
      .find((b) => b.label === label);
    assert.ok(found, `「${label}」がありません：${labels(user)}`);
    return found;
  };
  // Presses a button of the design's screen, or of a message posted to the
  // channel when one is given.
  const press = async (label, { user = OWNER, message, ...extra } = {}) => {
    const b = message
      ? message.payload.components
          .flatMap((r) => r.components)
          .find((c) => c.label === label)
      : find(label, user);
    assert.ok(b && !b.disabled, `「${label}」が押せません`);
    return send(
      interaction({
        customId: b.custom_id,
        user: { id: user },
        message,
        screen: true,
        ...extra,
      }),
    );
  };
  // Sends the form a press opened with these values, the others as shown.
  const submit = async (opened, values = {}, extra = {}) => {
    assert.ok(opened.modal, "フォームが開いていません");
    const shown = Object.fromEntries(
      opened.modal.components
        .filter((c) => c.type === 1)
        .map((r) => [r.components[0].custom_id, r.components[0].value ?? ""]),
    );
    const chosen = Object.fromEntries(
      opened.modal.components
        .filter((c) => c.type === 18)
        .map((c) => [
          c.component.custom_id,
          c.component.options.find((o) => o.default)?.value,
        ]),
    );
    return send(
      interaction({
        customId: opened.modal.custom_id,
        isModalSubmit: () => true,
        fields: {
          getTextInputValue: (key) => values[key] ?? shown[key] ?? "",
          getStringSelectValues: (key) => [values[key] ?? chosen[key]],
        },
        user: opened.user,
        message: opened.message,
        screen: true,
        ...extra,
      }),
    );
  };
  // Waits for the design to show this preview and be idle again.
  const made = (number, user = OWNER) =>
    until(
      () =>
        screen(user)?.files.some((f) => f.name === `preview-${number}.wav`) &&
        !/⏳/.test(screen(user).content),
    );
  return {
    mini,
    close,
    fake,
    posts,
    registered,
    logs,
    generations,
    interaction,
    send,
    command,
    call,
    pair,
    connect,
    say,
    character,
    screen,
    labels,
    find,
    press,
    submit,
    made,
  };
}

test("only the Collector's routes are served", async (t) => {
  const { call } = await setup(t);
  assert.equal((await call("/healthz")).status, 200);
  for (const path of [
    "/admin/",
    "/player/",
    "/web/admin.js",
    "/downloads/chatter.zip",
    "/api/v1/admin/config",
    "/api/v1/participant/session",
  ])
    assert.equal((await call(path)).status, 404, path);
  assert.equal(
    (await call("/api/v1/admin-login", "POST", { access: "x" })).status,
    404,
  );
  assert.equal(
    (await call("/api/v1/events", "POST", {})).status,
    401,
    "Collector API stays behind its token",
  );
});

test("login registers the command; join enters the caller's voice channel and starts reading", async (t) => {
  const { mini, registered, command, fake } = await setup(t);
  const status = await mini.login("token-1");
  assert.equal(status.state, "logged-in");
  assert.deepEqual(registered, [[COMMAND]]);
  assert.equal(mini.app.engine.accepting, false);

  const outside = await command("join", {}, { member: { voice: {} } });
  assert.match(outside.replies[0].content, /先にボイスチャンネルに入って/);
  assert.equal(mini.app.engine.accepting, false);

  const joined = await command("join");
  assert.match(joined.replies[0].content, /入室し、読み上げを始めました/);
  assert.match(joined.replies[0].content, /Collector：未接続/);
  assert.deepEqual(joined.replies[0].allowedMentions, { parse: [] });
  assert.equal(mini.app.engine.accepting, true);
  assert.equal(fake.connections[0].joinConfig.channelId, VOICE);
  assert.deepEqual(mini.discord.channel, { guildId: GUILD, channelId: TEXT });

  const left = await command("leave");
  assert.match(left.replies[0].content, /退出しました/);
  assert.equal(mini.app.engine.accepting, false);
});

test("join waits for the model and needs a text channel the bot can post in", async (t) => {
  const tts = { status: "starting", error: "" };
  const { mini, command } = await setup(t, { tts });
  await mini.login("token-1");
  assert.match((await command("join")).replies[0].content, /準備中/);
  tts.status = "error";
  tts.error = "モデルを読み込めません";
  assert.match(
    (await command("join")).replies[0].content,
    /開始できませんでした：モデルを読み込めません/,
  );
  tts.status = "ready";
  const thread = await command("join", {}, { channelId: "55555555555555555" });
  assert.match(thread.replies[0].content, /通常のテキストチャンネル/);
  assert.equal(mini.app.engine.accepting, false);
});

test("a Collector is approved by the button, and only by whoever ran join", async (t) => {
  const { mini, command, pair, send, interaction, call, logs } = await setup(t);
  await mini.login("token-1");
  const key = "cd".repeat(32);
  await call("/api/v1/pairings", "POST", { key });
  await until(() => logs.some((l) => l.includes("/bridge join")));

  await command("join");
  const { first, approve, post, key: pairedKey } = await pair();
  assert.equal(first.status, "pending");
  assert.match(post.payload.content, new RegExp(first.code));

  const stranger = await send(
    interaction({ customId: approve.custom_id, user: { id: "901" } }),
  );
  assert.match(stranger.replies[0].content, /実行した人だけ/);
  assert.equal(
    (await (await call("/api/v1/pairings", "POST", { key: pairedKey })).json())
      .status,
    "pending",
  );

  const owner = await send(interaction({ customId: approve.custom_id }));
  assert.match(owner.replies[0].content, /承認しました/);
  assert.deepEqual(owner.replies[0].components, []);
  const approved = await (
    await call("/api/v1/pairings", "POST", { key: pairedKey })
  ).json();
  assert.equal(approved.status, "approved");
  assert.match(approved.token, /^[a-f0-9]{64}$/);
});

test("an unvoiced name is left alone; a chat command with a description registers at once", async (t) => {
  const { mini, command, connect, say, posts, character, generations } =
    await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  const before = posts.length;

  assert.equal((await say("こんにちは。")).status, "ignored");
  assert.equal((await say("もう一度。", "村人A")).status, "ignored");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(
    posts.length,
    before,
    "nothing is posted for names without a voice",
  );

  const registered = await say(
    "（ブリッジ声登録）落ち着いた知的な若い女性の声。",
  );
  assert.equal(registered.status, "queued");
  await until(() => character().voiceProfileId);
  await until(() =>
    posts.some((m) => m.payload.content.includes("** の声を登録しました")),
  );
  assert.equal(
    generations.at(-1).irodori.caption,
    "落ち着いた知的な若い女性の声。",
  );
  assert.ok(!posts.some((m) => m.payload.content.includes("の声づくり")));

  const spoken = await say("さあ、冒険に出かけよう！");
  assert.equal(spoken.status, "queued");

  await say("（ブリッジ声削除）");
  await until(() =>
    posts.some((m) => m.payload.content.includes("割り当てを外しました")),
  );
  assert.equal(character().voiceProfileId, null);
});

test("a chat command without a description offers buttons; nothing is generated until one is used, in a screen only its presser sees", async (t) => {
  const {
    mini,
    command,
    connect,
    say,
    posts,
    send,
    interaction,
    character,
    generations,
    labels,
    press,
    submit,
    made,
  } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  const before = generations.length;

  assert.equal((await say("（ブリッジ声登録）")).status, "failed");
  await until(() =>
    posts.some((m) => m.payload.content.includes("の声を作りますか")),
  );
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(generations.length, before, "no audio is made for the offer");
  assert.ok(
    !posts.some((m) => m.payload.content.includes("登録できませんでした")),
    "the bare command is not reported as a failure",
  );
  const offer = posts.find((m) =>
    m.payload.content.includes("の声を作りますか"),
  );
  const [button, cancel] = offer.payload.components[0].components;
  assert.deepEqual(
    [button.label, cancel.label],
    ["新しく声を作る", "キャンセル"],
  );
  assert.equal(button.custom_id, `mini:voice:${character().id}:chat`);

  // v4 asks for the description first, in a form.
  const opened = await press("新しく声を作る", { message: offer });
  assert.equal(opened.modal.custom_id, button.custom_id);
  const field = opened.modal.components[0].components[0];
  assert.equal(field.label, CAPTION_LABELS.v4);
  assert.equal(field.value, undefined);
  assert.equal(generations.length, before);

  const submitted = await submit(opened, { description: "低く落ち着いた声。" });
  assert.equal(submitted.deferFlags, 64, "only the one who pressed sees it");
  await made(1);
  assert.equal(generations.at(-1).irodori.caption, "低く落ち着いた声。");
  assert.deepEqual(labels(), [
    ["別の候補", "基本設定", "詳細設定"],
    ["キャラの声から選択", "参照音声から選択", "決定", "取消"],
  ]);
  await until(() => /声づくり中/.test(offer.payload.content));
  assert.deepEqual(offer.payload.components, []);
  await press("決定");
  await until(() => character().voiceProfileId);
  await until(() => /声を登録しました/.test(offer.payload.content));
  assert.ok(
    !posts.some(
      (m) => m !== offer && /の声を登録しました/.test(m.payload.content),
    ),
    "the message under the line tells it",
  );

  // Asked again, a name with a voice is offered to fix it or make a new one.
  await say("（ブリッジ声登録）");
  const choice = () =>
    posts.find((m) => m.payload.content.includes("の声を修正しますか"));
  await until(() => choice());
  const [fix, remake, decline] = choice().payload.components[0].components;
  assert.deepEqual(
    [fix.label, remake.label, decline.label],
    ["声を修正", "新しく声を作る", "キャンセル"],
  );
  const voiceBefore = character().voiceProfileId;
  const declined = await send(interaction({ customId: decline.custom_id }));
  assert.deepEqual(declined.replies[0].components, []);
  assert.equal(
    declined.replies[0].content,
    `**${NAME}** の声づくりをやめました。`,
  );
  assert.equal(character().voiceProfileId, voiceBefore, "the voice stays");
  assert.equal(fix.custom_id, `mini:edit:${character().id}:chat`);
  assert.equal(remake.custom_id, button.custom_id);
  // A new one starts from the description the character now has.
  const again = await send(interaction({ customId: remake.custom_id }));
  assert.equal(
    again.modal.components[0].components[0].value,
    "低く落ち着いた声。",
  );

  // A command that fails for another reason is still reported.
  mini.app.store.change((c) => {
    for (let n = c.voiceProfiles.length; n < 500; n++)
      c.voiceProfiles.push({
        id: `v${n}`,
        name: `声${n}`,
        provider: "irodori-local",
        voiceId: "none",
        caption: "x",
        seed: "1",
        speed: 1,
        steps: 20,
      });
  });
  await say("（ブリッジ声登録）明るい声。", "村人A");
  await until(() => posts.some((m) => m.payload.content.includes("上限")));
});

test("without join there is no channel for a form, and the bare command asks for a description", async (t) => {
  const { mini, command, connect, say, close } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  mini.discord.channel = null;
  const result = await say("（ブリッジ声登録）");
  assert.equal(result.status, "failed");
  assert.match(result.reason, /声の説明を入力/);
  await close();
});

test("the same name keeps its voice in another room", async (t) => {
  const { mini, command, connect, say, character } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect("room-1");
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => character().voiceProfileId);
  await connect("room-2");
  assert.equal((await say("別の部屋でも同じ声です。")).status, "queued");
  assert.equal(mini.app.store.config.characters.length, 1);
});

test("voice asks v4 for a description in a form, also for a name that has not spoken yet, and makes the voice in a screen only the asker sees", async (t) => {
  const {
    mini,
    command,
    posts,
    send,
    interaction,
    character,
    screen,
    press,
    submit,
    made,
  } = await setup(t);
  await mini.login("token-1");
  await command("join");

  const asked = await command("voice", { character: NAME });
  assert.ok(asked.modal, "a form for the description");
  assert.ok(!asked.deferred, "the form is Discord's first answer");
  assert.equal(asked.modal.custom_id, `mini:voice:${character().id}`);
  assert.equal(character().voiceProfileId, null);

  const started = await command(
    "voice",
    { character: ` ${NAME}`, description: "澄んだ中性的な声。" },
    { screen: true },
  );
  assert.equal(started.deferFlags, 64);
  await made(1);
  assert.match(screen().content, /澄んだ中性的な声/);
  await press("決定");
  await until(() => character().voiceProfileId);
  await until(() => /声を登録しました/.test(screen().content));
  const voice = mini.app.store.config.voiceProfiles.at(-1);
  assert.equal(voice.caption, "澄んだ中性的な声。");
  assert.match(voice.voiceId, /^chat-/);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(
    !posts.some((m) => /の声を登録しました|声づくり/.test(m.payload.content)),
    "nothing goes to the channel",
  );

  // A name with a voice is asked; a new voice's form replaces the choice.
  const again = await command("voice", { character: NAME });
  assert.equal(again.replies[0].flags, 64);
  const offered = again.replies[0].components[0].components;
  assert.deepEqual(
    offered.map((c) => c.label),
    ["声を修正", "新しく声を作る", "キャンセル"],
  );
  const form = await send(
    interaction({ customId: offered[1].custom_id, screen: true }),
  );
  assert.equal(
    form.modal.components[0].components[0].value,
    "澄んだ中性的な声。",
  );
  const replaced = await submit(form, { description: "明るい声。" });
  assert.equal(replaced.updated, true);
  await made(1);
  assert.match(screen().content, /声の説明：明るい声。/);
});

test("character names are offered while typing", async (t) => {
  const { mini, send, interaction } = await setup(t);
  await mini.login("token-1");
  for (const name of [NAME, "村人A", "村人B"])
    ensureCharacter(mini.app.store, name);
  let offered;
  await send(
    interaction({
      isAutocomplete: () => true,
      commandName: "bridge",
      options: { getFocused: () => "村人" },
      respond: async (choices) => {
        offered = choices;
      },
    }),
  );
  assert.deepEqual(
    offered.map((c) => c.value),
    ["村人A", "村人B"],
  );
});

test("data brought from Bridge gets chat registration turned on", async (t) => {
  const { mini } = await setup(t);
  assert.equal(mini.app.store.config.chatVoiceRegistrationEnabled, true);
  assert.equal(mini.app.store.config.deliveryCaptionMode, "replace");
  assert.equal(mini.app.engine.config.provider.type, "irodori");
  assert.equal(mini.app.store.config.provider.type, "speech");
});

test("a replaced or removed voice is deleted with its audio; other voices stay", async (t) => {
  const { mini, command, connect, say, character } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  // A voice nobody is assigned, as data brought from Bridge may hold.
  mini.app.store.change((c) =>
    c.voiceProfiles.push({
      id: "spare",
      name: "予備の声",
      provider: "irodori-local",
      voiceId: "none",
      caption: "予備",
      seed: "1",
      speed: 1,
      steps: 20,
    }),
  );
  const voices = () => mini.app.store.config.voiceProfiles;
  const files = () =>
    readdirSync(join(mini.app.store.dir, "voices")).filter((f) =>
      f.endsWith(".wav"),
    );

  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => character().voiceProfileId);
  const first = character().voiceProfileId;
  await until(() => files().length === 1);

  await say("（ブリッジ声登録）明るく元気な声。");
  await until(() => character().voiceProfileId !== first);
  await until(() => !voices().some((v) => v.id === first));
  await until(() => files().length === 1);
  assert.deepEqual(
    voices().map((v) => v.id),
    ["spare", character().voiceProfileId],
  );

  await say("（ブリッジ声削除）");
  await until(() => voices().length === 1);
  assert.equal(voices()[0].id, "spare");
  await until(() => files().length === 0);
  assert.ok(
    !existsSync(join(mini.app.store.dir, "voices-detached")) ||
      !readdirSync(join(mini.app.store.dir, "voices-detached")).length,
  );
});

test("names left without a voice are cleared at the next start", async (t) => {
  const first = await setup(t);
  await first.mini.login("token-1");
  await first.command("join");
  await first.connect();
  await first.say("こんにちは。", "村人A");
  await first.say("（ブリッジ声登録）落ち着いた声。");
  await until(() => first.character().voiceProfileId);
  assert.equal(first.mini.app.store.config.characters.length, 2);
  const dataDir = first.mini.app.store.dir;
  await first.close();
  const again = await setup(t, { dataDir });
  assert.deepEqual(
    again.mini.app.store.config.characters.map((c) => c.displayName),
    [NAME],
  );
  // Close it here, before the first setup's hook removes the directory.
  await again.close();
});

test("a line is split at sentence ends from 101 characters, also in data brought from Bridge", async (t) => {
  const first = await setup(t);
  assert.equal(first.mini.app.store.config.sentenceSplitThresholdChars, 100);
  first.mini.app.store.change((c) => {
    c.sentenceSplitThresholdChars = 150;
  });
  const dataDir = first.mini.app.store.dir;
  await first.close();
  const { mini, command, connect, say, character, generations, close } =
    await setup(t, { dataDir });
  assert.equal(mini.app.store.config.sentenceSplitThresholdChars, 100);
  await mini.login("token-1");
  await command("join");
  await connect();
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => character().voiceProfileId);
  const sentence = `${"あ".repeat(49)}。`;
  for (const [text, made] of [
    [sentence + sentence, 1],
    [`${sentence}い${sentence}`, 2],
  ]) {
    const before = generations.length;
    const queued = await say(text);
    assert.equal(queued.status, "queued");
    await until(() => generations.length >= before + made);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(generations.length - before, made, `${[...text].length}`);
  }
  await close();
});

test("the voice limit is explained without pointing at an admin page", async (t) => {
  const { mini, command, connect, say, posts } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  mini.app.store.change((c) => {
    for (let n = 0; n < 500; n++)
      c.voiceProfiles.push({
        id: `v${n}`,
        name: `声${n}`,
        provider: "irodori-local",
        voiceId: "none",
        caption: "x",
        seed: "1",
        speed: 1,
        steps: 20,
      });
  });
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => posts.some((m) => m.payload.content.includes("上限")));
  const notice = posts.find((m) => m.payload.content.includes("上限"));
  assert.match(notice.payload.content, /（ブリッジ声削除）/);
  assert.doesNotMatch(notice.payload.content, /管理画面/);
});

test("v4's 基本設定 is the description, speed and line, and 詳細設定 the CFG scales and the emotion boost; another candidate and the one before work as v5's", async (t) => {
  const { mini, command, character, generations, screen, press, submit, made } =
    await setup(t);
  await mini.login("token-1");
  await command("join");
  await command(
    "voice",
    { character: NAME, description: "澄んだ声。" },
    { screen: true },
  );
  await made(1);
  const first = generations.at(-1);
  const basic = await press("基本設定");
  assert.deepEqual(
    basic.modal.components.map((f) => f.components[0].custom_id),
    ["caption", "speed", "sample"],
  );
  assert.equal(
    basic.modal.components[0].components[0].label,
    CAPTION_LABELS.v4,
  );
  const opened = await press("詳細設定");
  const fields = opened.modal.components;
  assert.deepEqual(
    fields.map((f) => f.components?.[0].custom_id ?? f.component.custom_id),
    ["cfgScaleText", "cfgScaleCaption", "cfgScaleSpeaker", "emotionBoost"],
  );
  // The boost is a choice, off for a new voice.
  const boost = fields.at(-1);
  assert.equal(boost.type, 18);
  assert.equal(boost.component.type, 3);
  assert.deepEqual(
    boost.component.options.map((o) => [o.value, o.default]),
    [
      ["off", true],
      ["on", false],
    ],
  );
  await submit(opened, { cfgScaleText: "2", emotionBoost: "on" });
  await made(2);
  assert.match(screen().content, /感情ブースト：オン/);
  assert.equal(generations.at(-1).irodori.cfg_scale_text, 2);
  assert.equal(generations.at(-1).irodori.seed, first.irodori.seed);
  await press("別の候補");
  await made(3);
  assert.notEqual(generations.at(-1).irodori.seed, first.irodori.seed);
  await press("前の候補");
  assert.ok(screen().files.some((f) => f.name === "preview-2.wav"));
  await press("決定");
  await until(() => character().voiceProfileId);
  const voice = mini.app.store.config.voiceProfiles.find(
    (v) => v.id === character().voiceProfileId,
  );
  assert.equal(voice.emotionBoost, true);
  assert.equal(voice.cfgScaleText, 2);
  assert.equal(voice.seed, String(first.irodori.seed));
  assert.match(voice.name, new RegExp(`^${NAME}の声 `));
});

test("reasons that point at Bridge's admin page are rewritten for Discord", () => {
  for (const reason of [
    "TTSが不調です。管理画面で確認してください",
    "キャラを登録できません。登録上限と設定を管理画面で確認してください。",
    "登録上限です。管理画面で確認してください",
    "参照音声を登録できませんでした。管理画面で確認してください。",
    "参照音声「chat-1」の元WAVがありません。元のWAVを戻すか、管理画面で管理対象から外して登録し直してください",
    "接続先の参照音声「chat-1」と保存済み音声が衝突しています。同じ音声か管理画面で確認してください",
  ])
    assert.doesNotMatch(miniReason(reason), /管理画面|Player/, reason);
  assert.equal(
    miniReason("TTSが不調です。管理画面で確認してください"),
    "TTSが不調です。",
  );
  assert.match(
    miniReason(
      "参照音声「chat-1」の元WAVがありません。元のWAVを戻すか、管理画面で管理対象から外して登録し直してください",
    ),
    /（ブリッジ声登録）で声を作り直してください$/,
  );
  assert.match(
    miniReason(
      "キャラを登録できません。登録上限と設定を管理画面で確認してください。",
    ),
    /キャラは500人まで/,
  );
});

test("a new voice gets a random seed; remaking it from its settings keeps the seed", async (t) => {
  const {
    mini,
    command,
    connect,
    say,
    posts,
    send,
    interaction,
    character,
    generations,
  } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  const voice = () =>
    mini.app.store.config.voiceProfiles.find(
      (v) => v.id === character()?.voiceProfileId,
    );

  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => voice());
  const first = voice().seed;
  assert.notEqual(first, "1");
  assert.equal(String(generations.at(-1).irodori.seed), first);

  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => voice() && voice().seed !== first);
  const second = voice().seed;
  assert.notEqual(second, first, "the same description makes another voice");

  // /bridge voice without a description offers to fix the current voice.
  const made = generations.length;
  const asked = await command("voice", { character: NAME });
  const [fix] = asked.replies[0].components[0].components;
  assert.equal(fix.label, "声を修正");
  await send(interaction({ customId: fix.custom_id, screen: true }));
  await until(() => generations.length > made);
  assert.equal(String(generations.at(-1).irodori.seed), second);
  assert.ok(!posts.some((m) => m.payload.content.includes("声づくり")));
});

test("with a reference voice, a direction replaces the voice description", async (t) => {
  const { mini, command, connect, say, character, generations } =
    await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  await say("（ブリッジ声登録）活発な若い男の低い声。");
  await until(() => character().voiceProfileId);
  // The confirmation sample has no reference yet; it is made from the description.
  assert.equal(generations.at(-1).irodori.caption, "活発な若い男の低い声。");

  const made = generations.length;
  await say("（演技:小声で）待って、この先に見張りがいる。");
  await until(() => generations.length > made);
  assert.equal(generations.at(-1).irodori.caption, "演技: 小声で");

  const plain = generations.length;
  await say("この先に見張りがいる、音を立てるなよ。");
  await until(() => generations.length > plain);
  assert.equal(generations.at(-1).irodori.caption, "活発な若い男の低い声。");
});

test("fixing a voice keeps its reference and its seed; only its settings are saved", async (t) => {
  const {
    mini,
    command,
    connect,
    say,
    posts,
    character,
    generations,
    press,
    made,
  } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  const voice = () =>
    mini.app.store.config.voiceProfiles.find(
      (v) => v.id === character()?.voiceProfileId,
    );
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => voice());
  const before = structuredClone(voice());
  assert.match(before.voiceId, /^chat-/);

  await say("（ブリッジ声登録）");
  const choice = () =>
    posts.find((m) => m.payload.content.includes("の声を修正しますか"));
  await until(() => choice());
  const count = generations.length;
  const opened = await press("声を修正", { message: choice() });
  assert.equal(opened.deferFlags, 64);
  // It is heard with the voice's own reference and seed.
  await until(() => generations.length > count);
  assert.equal(generations.at(-1).voice, before.voiceId);
  assert.equal(String(generations.at(-1).irodori.seed), before.seed);
  await made(1);
  await press("決定");
  await until(() => voice() && voice().id !== before.id);
  assert.equal(voice().voiceId, before.voiceId, "the reference is kept");
  assert.equal(voice().seed, before.seed);
  // The settings it replaces go; their reference stays with the new ones.
  await until(
    () => !mini.app.store.config.voiceProfiles.some((v) => v.id === before.id),
  );
  assert.ok(
    mini.app.store.config.voiceProfiles.some(
      (v) => v.voiceId === before.voiceId,
    ),
  );
});

// A character with a voice, as a chat registration leaves one.
function giveVoice(mini, name, fields = {}) {
  const { character } = ensureCharacter(mini.app.store, name);
  const id = `voice-${character.id}`;
  mini.app.store.change((c) => {
    c.voiceProfiles.push({
      id,
      name: `${name}の声`,
      provider: "irodori-local",
      voiceId: "none",
      caption: "落ち着いた声。",
      seed: "1",
      speed: 1,
      steps: 20,
      ...fields,
    });
    c.characters.find((x) => x.id === character.id).voiceProfileId = id;
  });
  return character;
}
const listed = (reply) =>
  reply.content
    .split("\n")
    .slice(1)
    .map((line) => line.match(/^\*\*(.*?)\*\*/)[1]);
const controls = (reply) => reply.components.flatMap((r) => r.components);

test("help answers only the asker, and every topic fits in one message", async (t) => {
  const { command } = await setup(t);
  for (const topic of [undefined, ...HELP_TOPICS.map((h) => h.value)]) {
    const { replies } = await command("help", { topic });
    assert.equal(replies[0].flags, 64, String(topic));
    assert.ok([...replies[0].content].length <= 2000, String(topic));
    assert.match(replies[0].content, /github\.com\/okamichi/);
  }
  const emotion = (await command("help", { topic: "emotion" })).replies[0];
  for (const word of Object.keys(DELIVERY_EMOJI).filter((w) => w !== "通常"))
    assert.ok(emotion.content.includes(word), word);
});

test("the list shows names without a voice first, then by name, a page at a time", async (t) => {
  const { mini, command, send, interaction } = await setup(t);
  giveVoice(mini, "メリッサ", {
    caption:
      "透明感のある若い女性の声。明るく可愛らしく、少し早口で話す。驚くと声が高くなる。",
    emotionBoost: true,
  });
  for (let n = 1; n <= 20; n++)
    giveVoice(mini, `村人${String(n).padStart(2, "0")}`);
  ensureCharacter(mini.app.store, "ジャック");
  const first = (await command("list")).replies[0];
  assert.equal(first.flags, 64);
  assert.match(first.content, /^登録キャラ 22人（声なし 1人）　1\/2ページ/);
  assert.deepEqual(listed(first).slice(0, 3), [
    "ジャック",
    "メリッサ",
    "村人01",
  ]);
  assert.match(
    first.content,
    /\*\*メリッサ\*\*（速度1・感情ブースト）：透明感のある若い女性の声。明るく可愛らしく、少し早口で話す。…\n/,
  );
  assert.match(first.content, /\*\*ジャック\*\*：声なし/);
  const [menu, back, next] = controls(first);
  assert.equal(menu.options.length, 20);
  assert.deepEqual(
    menu.options.slice(0, 2).map((o) => [o.label, o.description]),
    [
      ["ジャック", "声なし"],
      [
        "メリッサ",
        "透明感のある若い女性の声。明るく可愛らしく、少し早口で話す。驚くと声が高くなる。",
      ],
    ],
  );
  assert.equal(back.disabled, true);
  assert.equal(next.disabled, false);

  const turned = await send(interaction({ customId: next.custom_id }));
  const second = turned.replies[0];
  assert.match(second.content, /2\/2ページ/);
  assert.deepEqual(listed(second), ["村人19", "村人20"]);
  assert.deepEqual(
    controls(second)[0].options.map((o) => o.label),
    ["村人19", "村人20"],
  );
  assert.equal(controls(second)[1].disabled, false);
  assert.equal(controls(second)[2].disabled, true);

  // A page past the end, after names went, shows the last page.
  mini.app.store.change((c) => {
    c.characters = c.characters.filter(
      (x) => !x.displayName.startsWith("村人1"),
    );
  });
  const shrunk = await send(interaction({ customId: next.custom_id }));
  assert.match(
    shrunk.replies[0].content,
    /登録キャラ 12人（声なし 1人）　1\/1ページ/,
  );
  assert.equal(
    controls(shrunk.replies[0]).length,
    1,
    "one page has no buttons",
  );
});

test("the list's filter matches as /bridge voice's suggestions do", async (t) => {
  const { mini, command, send, interaction } = await setup(t);
  for (const name of ["Verakia", "ヴェラ", "村人:A*", "メリッサ"])
    giveVoice(mini, name);
  for (const typed of ["ＶＥＲＡ", "vera", "村人:", "*"]) {
    let offered;
    await send(
      interaction({
        isAutocomplete: () => true,
        commandName: "bridge",
        options: { getFocused: () => typed },
        respond: async (choices) => {
          offered = choices.map((c) => c.value);
        },
      }),
    );
    const reply = (await command("list", { name: typed })).replies[0];
    assert.deepEqual(
      controls(reply)[0]?.options.map((o) => o.label) ?? [],
      offered,
      typed,
    );
  }
  const odd = (await command("list", { name: "村人" })).replies[0];
  assert.match(odd.content, /^「村人」を含むキャラ 1人/);
  assert.match(odd.content, /\*\*村人:A\*\*/, "Discord's marks are taken out");
  assert.match(
    (await command("list", { name: "ゴブリン" })).replies[0].content,
    /^「ゴブリン」を含むキャラはいません/,
  );
});

test("a list's buttons stop working after Discord's 15 minutes", async (t) => {
  const { mini, command, send, interaction } = await setup(t);
  for (let n = 0; n < 25; n++) giveVoice(mini, `村人${n}`);
  const next = controls((await command("list")).replies[0])[2];
  for (const list of mini.discord.lists.values()) list.created -= 16 * 60000;
  const late = await send(interaction({ customId: next.custom_id }));
  assert.match(late.replies[0].content, /もう一度 `\/bridge list`/);
  assert.equal(late.replies[0].flags, 64);
  const unknown = await send(
    interaction({ customId: "mini:list:ffffffffffff:1" }),
  );
  assert.match(unknown.replies[0].content, /もう一度 `\/bridge list`/);
});

test("every page of a long list fits in one message", async (t) => {
  const { mini, command, send, interaction } = await setup(t);
  for (let n = 0; n < 100; n++)
    giveVoice(mini, `${"長".repeat(190)}${String(n).padStart(3, "0")}`, {
      caption: "とても長い声の説明。".repeat(100),
    });
  let reply = (await command("list")).replies[0];
  for (let page = 1; page <= 5; page++) {
    assert.ok([...reply.content].length <= 2000, `page ${page}`);
    for (const o of controls(reply)[0].options) {
      assert.ok([...o.label].length <= 100);
      assert.ok([...o.description].length <= 100);
    }
    const next = controls(reply)[2];
    if (page < 5)
      reply = (await send(interaction({ customId: next.custom_id })))
        .replies[0];
  }
  assert.match(reply.content, /5\/5ページ/);
});

test("choosing a name in the list fixes its voice, or asks how a new one should sound", async (t) => {
  const { mini, command, send, interaction, posts, generations } =
    await setup(t);
  await mini.login("token-1");
  await command("join");
  const melissa = giveVoice(mini, "メリッサ");
  const { character: jack } = ensureCharacter(mini.app.store, "ジャック");
  const { character: gone } = ensureCharacter(mini.app.store, "消えた人");
  const menu = controls((await command("list")).replies[0])[0];
  assert.deepEqual(
    menu.options.map((o) => o.value),
    [jack.id, gone.id, melissa.id],
  );
  const pick = (id) =>
    send(interaction({ customId: menu.custom_id, values: [id] }));

  const made = generations.length;
  const fixing = await pick(melissa.id);
  assert.equal(fixing.replies[0].flags, 64);
  assert.deepEqual(
    fixing.replies[0].components[0].components.map((c) => c.label),
    ["声を修正", "新しく声を作る", "キャンセル"],
  );
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(generations.length, made, "nothing is made before a choice");
  assert.ok(!posts.some((m) => m.payload.content.includes("声づくり")));

  const asking = await pick(jack.id);
  assert.equal(asking.modal.custom_id, `mini:voice:${jack.id}`);
  assert.ok(!asking.deferred, "the form is Discord's first answer");

  mini.app.store.change((c) => {
    c.characters = c.characters.filter((x) => x.id !== gone.id);
  });
  const missing = await pick(gone.id);
  assert.match(missing.replies[0].content, /キャラが見つかりません/);
});

test("join and a new voice point at acting a line", async (t) => {
  const { mini, command, connect, say, posts, character } = await setup(t);
  await mini.login("token-1");
  const joined = (await command("join")).replies[0].content;
  assert.ok(JOIN_HINTS.some((hint) => joined.includes(hint)));
  assert.match(joined, /`\/bridge help`/);
  const again = (await command("join")).replies[0].content;
  assert.ok(
    !JOIN_HINTS.some((hint) => joined.includes(hint) && again.includes(hint)),
    "the hint changes",
  );
  await connect();
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => character().voiceProfileId);
  await until(() =>
    posts.some(
      (m) =>
        m.payload.content.includes("の声を登録しました") &&
        m.payload.content.includes("（喜び）こんにちは！"),
    ),
  );
});

test("a line too long to read is told in one line, and neither spoken nor taken as a command", async (t) => {
  const { mini, command, connect, say, posts, character, generations } =
    await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => character().voiceProfileId);
  const made = generations.length;
  const told = (m) => m.payload.content.includes("長すぎて読めませんでした");
  const head = "巨大な足音と、近づいてくる低い唸…";
  assert.equal((await say(head, NAME, { kind: "too_long" })).status, "ignored");
  await until(() => posts.some(told));
  assert.equal(
    posts.find(told).payload.content,
    `⚠ **${NAME}** の発言は長すぎて読めませんでした（500文字まで）：「${head}」`,
  );
  await say("（ブリッジ声登録）低くしゃがれた…", "村人A", { kind: "too_long" });
  await until(() => posts.filter(told).length === 2);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(generations.length, made, "nothing is spoken");
  assert.ok(
    !mini.app.store.config.characters.some((c) => c.displayName === "村人A"),
  );
  assert.equal((await say(`${"あ".repeat(499)}。`)).status, "queued");
});

test("while reading has stopped, the first refused line is told, and so is the restart", async (t) => {
  const { mini, command, connect, say, posts, character } = await setup(t);
  await mini.login("token-1");
  await command("join");
  await connect();
  await say("（ブリッジ声登録）落ち着いた声。");
  await until(() => character().voiceProfileId);
  const count = (text) =>
    posts.filter((m) => m.payload.content.includes(text)).length;
  const engine = mini.app.engine;

  engine.degraded = true;
  for (const line of ["こんにちは。", "こんにちは。", "まだ止まっている？"])
    assert.notEqual((await say(line)).status, "queued");
  await until(() => count("読み上げが止まっています") === 1);
  assert.match(
    posts.find((m) => m.payload.content.includes("読み上げが止まっています"))
      .payload.content,
    new RegExp(`\\*\\*${NAME}\\*\\* の発言を読めませんでした`),
  );
  engine.recover();
  await until(() => count("読み上げを再開しました。") === 1);

  // A generation that ran out of time stops reading; the restart is told.
  engine.degraded = true;
  engine.notify("order.skipped", {
    status: "failed",
    reason: "生成処理タイムアウト",
    characterId: character().id,
  });
  await until(() => count("回復するまで、読み上げを止めます") === 1);
  engine.recover();
  await until(() => count("読み上げを再開しました。") === 2);

  // Nothing was told, so a recovery is not announced.
  engine.degraded = true;
  engine.recover();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(count("読み上げを再開しました。"), 2);
});

test("with Drama 3, help, hints, the list and the design speak of what it takes", async (t) => {
  const { mini, command, screen, labels, press, made } = await setup(t, {
    family: "drama3",
  });
  // The engine splits a long line as Drama 3 counts it.
  assert.equal(mini.app.engine.options.family, "drama3");
  const emoji = /\p{Extended_Pictographic}/u;
  for (const topic of [undefined, ...HELP_TOPICS.map((h) => h.value)]) {
    const { content } = (await command("help", { topic })).replies[0];
    assert.ok([...content].length <= 2000, String(topic));
    assert.doesNotMatch(content, emoji, String(topic));
  }
  const emotion = (await command("help", { topic: "emotion" })).replies[0]
    .content;
  for (const [word, tag] of Object.entries(DELIVERY_DRAMA_TAGS).filter(
    ([w]) => w !== "通常",
  )) {
    assert.ok(emotion.includes(word), word);
    assert.ok(emotion.includes(tag), tag);
  }
  assert.match(emotion, /`\[笑い\]` `\[ため息\]` のように/);
  const voice = (await command("help", { topic: "voice" })).replies[0].content;
  assert.match(voice, /基本設定：声の説明・試聴するセリフ/);
  assert.doesNotMatch(voice, /速度|CFG|感情ブースト/);
  // Irodori's texts stay as they were.
  const irodori = await setup(t);
  const plain = (await irodori.command("help", { topic: "voice" })).replies[0]
    .content;
  assert.match(plain, /話す速度/);

  await mini.login("token-1");
  const hints = [];
  for (let n = 0; n < DRAMA_JOIN_HINTS.length; n++)
    hints.push((await command("join")).replies[0].content);
  for (const hint of DRAMA_JOIN_HINTS)
    assert.ok(
      hints.some((joined) => joined.includes(hint)),
      hint,
    );
  assert.ok(!hints.some((joined) => emoji.test(joined)));

  giveVoice(mini, "メリッサ", { caption: "明るい声。", emotionBoost: true });
  const list = (await command("list")).replies[0].content;
  assert.match(list, /\*\*メリッサ\*\*：明るい声。/);
  assert.doesNotMatch(list, /速度|感情ブースト/);

  // The design offers the description and the line, and nothing to tune.
  await command(
    "voice",
    { character: "ゼノ", description: "低い声。" },
    { screen: true },
  );
  await made(1);
  assert.deepEqual(labels(), [
    ["別の候補", "基本設定"],
    ["キャラの声から選択", "参照音声から選択", "決定", "取消"],
  ]);
  assert.match(
    screen().content,
    /Drama 3：速度・ステップ数・CFG・感情ブーストは使いません。/,
  );
  assert.deepEqual(
    (await press("基本設定")).modal.components.map(
      (f) => f.components[0].custom_id,
    ),
    ["caption", "sample"],
  );
  await press("取消");
});

test("v5 registers a chat command with a description at once, with one way of speaking; it is offered what v4 is", async (t) => {
  const { mini, command, connect, say, posts, character, generations } =
    await setup(t, { family: "irodori-v5" });
  await mini.login("token-1");
  await command("join");
  await connect();
  const voice = () =>
    mini.app.store.config.voiceProfiles.find(
      (v) => v.id === character()?.voiceProfileId,
    );

  await say("（ブリッジ声登録）低く落ち着いた声。");
  await until(() => voice());
  await until(() =>
    posts.some((m) => m.payload.content.includes("** の声を登録しました")),
  );
  const heard = generations.at(-1);
  assert.equal(heard.voice, "none");
  assert.equal(heard.irodori.voice_caption, "低く落ち着いた声。");
  assert.equal(heard.irodori.style_caption, V5_SAMPLE_STYLE);
  const made = voice();
  assert.match(made.voiceId, /^chat-/);
  assert.equal(made.style, V5_SAMPLE_STYLE);
  assert.equal(made.sampleStyle, undefined);
  assert.ok(!posts.some((m) => m.payload.content.includes("声づくり")));

  // Registered again, it keeps its seed; the way of speaking it had may name
  // another voice's age or sex, and without an LLM the default replaces it.
  mini.app.store.change((c) => {
    c.voiceProfiles.find((v) => v.id === made.id).style =
      "低い男性の声で淡々と。";
  });
  await say("（ブリッジ声登録）高く明るい声。");
  await until(() => voice()?.caption === "高く明るい声。");
  assert.equal(voice().seed, made.seed);
  assert.equal(voice().style, V5_SAMPLE_STYLE);

  // A voice saved with only the way it was made with reads lines with it.
  mini.app.store.change((c) => {
    const v = c.voiceProfiles.find((x) => x.id === voice().id);
    delete v.style;
    v.sampleStyle = "明るく弾むように。";
  });
  const count = generations.length;
  await say("こんにちは。");
  await until(() => generations.length > count);
  assert.equal(generations.at(-1).irodori.style_caption, "明るく弾むように。");

  // A bare command and /bridge voice offer what they offer for v4.
  await say("（ブリッジ声登録）");
  const choice = () =>
    posts.findLast((m) => m.payload.content.includes("の声を修正しますか"));
  await until(() => choice());
  const buttons = choice().payload.components[0].components;
  assert.deepEqual(
    buttons.map((c) => c.label),
    ["声を修正", "新しく声を作る", "キャンセル"],
  );
  assert.deepEqual(
    buttons.map((c) => c.style),
    [1, 2, 2],
  );
  const asked = await command("voice", { character: NAME });
  assert.equal(asked.replies[0].flags, 64);
  assert.deepEqual(
    asked.replies[0].components[0].components.map((c) => c.label),
    ["声を修正", "新しく声を作る", "キャンセル"],
  );
});

// ---- voices brought in as .tvoice (designer-web/) ----

const IMPORTED = "宿屋の主人";
// A .tvoice as the browser designer saves it, made by its own code.
function tvoice({
  characterName = IMPORTED,
  voiceName = "主人の声",
  ...over
} = {}) {
  const pcm = new Float32Array(24000);
  for (let n = 0; n < pcm.length; n++)
    pcm[n] = 0.2 * Math.sin((n / 48000) * 220 * Math.PI * 2);
  return buildTvoice({
    characterName,
    voiceName,
    style: "ぶっきらぼうに、短く",
    candidate: {
      seed: 1222082386,
      caption: "落ち着いた低い声の年配の男性。",
      line: "よく来たな。まずは座ってくれ。",
      sampleStyle: "",
      wav: pcmToWav(pcm, 48000),
    },
    generator: { app: "test" },
    ...over,
  });
}

// Attachments as Discord serves them: by the URL it gives each.
function discordFiles() {
  const files = new Map();
  return {
    attach(name, bytes) {
      const url = `https://cdn.discordapp.com/attachments/1/${files.size + 1}/${encodeURIComponent(name)}`;
      files.set(url, Buffer.from(bytes));
      return { name, url, size: bytes.length };
    },
    fetch: async (url) => {
      const bytes = files.get(String(url));
      return bytes ? new Response(bytes) : new Response(null, { status: 404 });
    },
  };
}

async function importSetup(t, options = {}) {
  const files = discordFiles();
  const s = await setup(t, {
    family: "irodori-v5",
    attachmentFetch: files.fetch,
    ...options,
  });
  const importCommand = (file, { character, wav, user = OWNER } = {}) =>
    s.send(
      s.interaction({
        isChatInputCommand: () => true,
        commandName: "bridge",
        user: { id: user },
        options: {
          getSubcommand: () => "import",
          getString: (key) =>
            key === "character" ? (character ?? null) : null,
          getAttachment: (key) =>
            key === "file" ? file : key === "wav" ? (wav ?? null) : null,
        },
      }),
    );
  const pressIn = (reply, label, user = OWNER) => {
    const b = reply.components
      ?.flatMap((r) => r.components)
      .find((c) => c.label === label);
    assert.ok(b, `「${label}」がありません`);
    return s.send(s.interaction({ customId: b.custom_id, user: { id: user } }));
  };
  const voiceOf = (name) =>
    s.mini.app.store.config.voiceProfiles.find(
      (v) => v.id === s.character(name)?.voiceProfileId,
    );
  return { ...s, files, importCommand, pressIn, voiceOf };
}

test("v5 alone has /bridge import; it registers a .tvoice only after the one who ran join hears it", async (t) => {
  const s = await importSetup(t);
  const { mini, registered, command, files, importCommand, pressIn, posts } = s;
  await mini.login("token-1");
  assert.ok(
    registered[0][0].options.some((o) => o.name === "import"),
    "v5 のコマンドに import がありません",
  );
  const { bytes, json } = tvoice();
  const file = files.attach("宿屋の主人.tvoice", bytes);

  // Not before join, and not by anyone else.
  const early = await importCommand(file);
  assert.match(early.replies[0].content, /\/bridge join を実行した人だけ/);
  assert.equal(early.replies[0].flags, 64);
  await command("join");
  const other = await importCommand(file, { user: "901" });
  assert.match(other.replies[0].content, /\/bridge join を実行した人だけ/);

  // The review: only the asker sees it, with the reference to hear.
  const asked = await importCommand(file);
  assert.equal(asked.deferFlags, 64);
  const review = asked.replies.at(-1);
  assert.match(
    review.content,
    /\*\*宿屋の主人\*\* に「主人の声」を登録しますか/,
  );
  assert.match(review.content, /新しいキャラとして追加します/);
  assert.match(
    review.content,
    /参照音声の台詞：よく来たな。まずは座ってくれ。/,
  );
  assert.equal(review.files[0].name, "reference.wav");
  const [, packed] = await unpack(Buffer.from(bytes));
  assert.deepEqual(Buffer.from(review.files[0].attachment), packed);
  assert.deepEqual(
    review.components[0].components.map((c) => c.label),
    ["登録", "キャンセル"],
  );
  assert.equal(s.character(IMPORTED), undefined);

  // Nobody else can confirm it.
  const stranger = await pressIn(review, "登録", "901");
  assert.match(stranger.replies[0].content, /\/bridge join を実行した人だけ/);
  assert.equal(s.character(IMPORTED), undefined);

  const saved = await pressIn(review, "登録");
  assert.equal(saved.replies[0].content, "登録しています…");
  assert.deepEqual(saved.replies[0].attachments, []);
  assert.equal(saved.replies.at(-1).content, "声を登録しました");
  const voice = s.voiceOf(IMPORTED);
  assert.match(voice.voiceId, /^import-/);
  assert.equal(voice.name, "主人の声");
  assert.equal(voice.caption, json.voice.caption);
  assert.equal(voice.seed, "1222082386");
  assert.equal(voice.sample, "よく来たな。まずは座ってくれ。");
  assert.equal(voice.style, "ぶっきらぼうに、短く");
  // The result was told to the one who confirmed it alone.
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!posts.some((m) => m.payload.content.includes(IMPORTED)));

  // Its lines are read with the voice.
  await s.connect();
  const count = s.generations.length;
  await s.say("こんにちは。", IMPORTED);
  await until(() => s.generations.length > count);
  assert.equal(s.generations.at(-1).voice, voice.voiceId);

  // The same file again is not registered twice.
  const again = await importCommand(file);
  const twice = again.replies.at(-1);
  assert.match(twice.content, /いまの声「主人の声」を上書きします/);
  assert.equal(
    (await pressIn(twice, "上書き登録")).replies.at(-1).content,
    "この声は登録済みです",
  );
  assert.equal(s.voiceOf(IMPORTED).id, voice.id);
});

test("an import can go to another character, be cancelled, replace a voice, and lapses with leave", async (t) => {
  const s = await importSetup(t);
  const { mini, command, files, importCommand, pressIn } = s;
  await mini.login("token-1");
  await command("join");
  const first = files.attach("a.tvoice", tvoice().bytes);

  // character names another character than the file's.
  const elsewhere = (
    await importCommand(first, { character: "門番" })
  ).replies.at(-1);
  assert.match(elsewhere.content, /\*\*門番\*\* に「主人の声」/);
  const cancelled = await pressIn(elsewhere, "キャンセル");
  assert.equal(cancelled.replies[0].content, "取り込みをキャンセルしました。");
  assert.equal(s.character("門番"), undefined);
  // A button of a finished review does nothing.
  const late = await pressIn(elsewhere, "登録");
  assert.match(late.replies[0].content, /期限が切れたか、もう操作済み/);

  await pressIn((await importCommand(first)).replies.at(-1), "登録");
  const old = s.voiceOf(IMPORTED);
  // Another file for the same character replaces its voice when confirmed.
  const second = files.attach(
    "b.tvoice",
    tvoice({ voiceName: "主人の新しい声" }).bytes,
  );
  const replace = (await importCommand(second)).replies.at(-1);
  assert.match(replace.content, /いまの声「主人の声」を上書きします/);
  assert.equal(
    (await pressIn(replace, "上書き登録")).replies.at(-1).content,
    "声を登録しました",
  );
  assert.equal(s.voiceOf(IMPORTED).name, "主人の新しい声");
  assert.notEqual(s.voiceOf(IMPORTED).voiceId, old.voiceId);

  // A review waiting when join's session ends cannot be confirmed.
  const third = files.attach(
    "c.tvoice",
    tvoice({ characterName: "旅人" }).bytes,
  );
  const waiting = (await importCommand(third)).replies.at(-1);
  await command("leave");
  const after = await pressIn(waiting, "登録");
  assert.match(after.replies[0].content, /期限が切れたか、もう操作済み/);
  assert.equal(s.character("旅人"), undefined);
});

test("an import refuses what is not a .tvoice, and takes voice.json with its WAV as before", async (t) => {
  const s = await importSetup(t);
  const { mini, command, files, importCommand, pressIn } = s;
  await mini.login("token-1");
  await command("join");
  const { bytes } = tvoice();
  const refused = await importCommand(files.attach("voice.zip", bytes));
  assert.match(refused.replies.at(-1).content, /\.tvoice/);
  const broken = await importCommand(
    files.attach("broken.tvoice", Buffer.from(bytes).subarray(0, 200)),
  );
  assert.match(broken.replies.at(-1).content, /voice\.json と reference\.wav/);
  // Not the bytes Discord was asked for.
  const gone = await importCommand({
    name: "gone.tvoice",
    url: "https://cdn.discordapp.com/attachments/9/9/gone.tvoice",
    size: 100,
  });
  assert.match(gone.replies.at(-1).content, /取得できませんでした/);

  const [json, wav] = await unpack(Buffer.from(bytes));
  const split = await importCommand(files.attach("voice.json", json), {
    wav: files.attach("reference.wav", wav),
  });
  assert.equal(
    (await pressIn(split.replies.at(-1), "登録")).replies.at(-1).content,
    "声を登録しました",
  );
  assert.match(s.voiceOf(IMPORTED).voiceId, /^import-/);

  // The Muse designer's .tvbvoice is the same format.
  const muse = await importCommand(
    files.attach("old.tvbvoice", tvoice({ characterName: "旅人" }).bytes),
  );
  await pressIn(muse.replies.at(-1), "登録");
  assert.match(s.voiceOf("旅人").voiceId, /^import-/);
});

test("a failed import is told to its confirmer alone, and leaves the character as it was", async (t) => {
  const s = await importSetup(t);
  const { mini, command, files, importCommand, pressIn, posts } = s;
  await mini.login("token-1");
  await command("join");
  mini.app.engine.references.register = async () => {
    throw new Error("upload failed");
  };
  const review = (
    await importCommand(files.attach("a.tvoice", tvoice().bytes))
  ).replies.at(-1);
  const failed = await pressIn(review, "登録");
  assert.match(failed.replies.at(-1).content, /登録できませんでした/);
  assert.equal(s.voiceOf(IMPORTED), undefined);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!posts.some((m) => /登録でき/.test(m.payload.content)));
  // The reference it began is kept from use until an import completes it.
  const row = mini.app.store.db.prepare("SELECT * FROM voice_imports").get();
  assert.equal(row.profileId, null);
  assert.ok(mini.app.engine.references.hidden.has(row.referenceId));
});

test("an imported voice is still read after Mini starts again", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "mini-app-"));
  t.after(() => {
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch {}
  });
  const first = await importSetup(t, { dataDir });
  await first.mini.login("token-1");
  await first.command("join");
  const review = (
    await first.importCommand(first.files.attach("a.tvoice", tvoice().bytes))
  ).replies.at(-1);
  await first.pressIn(review, "登録");
  const voiceId = first.voiceOf(IMPORTED).voiceId;
  await first.close();

  const second = await importSetup(t, { dataDir });
  await second.mini.login("token-1");
  await second.command("join");
  await second.connect();
  assert.equal(second.voiceOf(IMPORTED).voiceId, voiceId);
  assert.ok(!second.mini.app.engine.references.hidden.has(voiceId));
  const count = second.generations.length;
  await second.say("また来たのか。", IMPORTED);
  await until(() => second.generations.length > count);
  assert.equal(second.generations.at(-1).voice, voiceId);
});

test("v4 has no /bridge import", async (t) => {
  const { mini, registered, command } = await setup(t);
  await mini.login("token-1");
  assert.ok(!registered[0][0].options.some((o) => o.name === "import"));
  await command("join");
  const asked = await command("import");
  assert.match(asked.replies[0].content, /Irodori v5 のときだけ/);
});

// A post in the channel, as Discord delivers one to the bot.
function post(s, { files = [], mentions = ["123"], ...over } = {}) {
  const replies = [];
  const message = {
    id: String(50000000000000000n + BigInt(++post.count)),
    guildId: GUILD,
    channelId: TEXT,
    author: { id: "901", bot: false },
    webhookId: null,
    system: false,
    createdTimestamp: Date.now(),
    mentions: { users: new Map(mentions.map((id) => [id, { id }])) },
    attachments: new Map(files.map((f, i) => [String(i), f])),
    replies,
    async reply(payload) {
      const sent = {
        id: String(60000000000000000n + BigInt(++post.count)),
        payload,
        async edit(next) {
          sent.payload = { ...sent.payload, ...next };
          return sent;
        },
      };
      replies.push(sent);
      return sent;
    },
    ...over,
  };
  s.mini.discord.bot.client.emit("messageCreate", message);
  return message;
}
post.count = 0;

test("a player's post that mentions the bot with a .tvoice waits for the one who ran join to hear and register it", async (t) => {
  const s = await importSetup(t);
  const { mini, command, files, pressIn, posts } = s;
  await mini.login("token-1");
  assert.deepEqual(s.fake.clients[0].options.intents, [1, 2, 512]);
  const { bytes } = tvoice();
  const file = () => files.attach("宿屋の主人.tvoice", bytes);

  // Before join nothing is taken.
  const early = post(s, { files: [file()] });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(early.replies.length, 0);
  await command("join");

  const sent = post(s, { files: [file()] });
  await until(() => sent.replies.length);
  const asked = sent.replies[0];
  assert.match(
    asked.payload.content,
    /\*\*宿屋の主人\*\* の声「主人の声」を受け取りました/,
  );
  assert.deepEqual(asked.payload.allowedMentions, { parse: [] });
  assert.equal(asked.payload.files, undefined, "the reference is not posted");
  assert.deepEqual(
    asked.payload.components[0].components.map((c) => c.label),
    ["確認する", "見送る"],
  );
  // Registering needs the review first, and only the one who ran join can.
  const stranger = await pressIn(asked.payload, "確認する", "901");
  assert.match(stranger.replies[0].content, /\/bridge join を実行した人だけ/);
  assert.equal(stranger.replies[0].flags, 64);

  const reviewed = await pressIn(asked.payload, "確認する");
  assert.equal(reviewed.deferFlags, 64);
  const review = reviewed.replies.at(-1);
  assert.match(
    review.content,
    /\*\*宿屋の主人\*\* に「主人の声」を登録しますか/,
  );
  assert.equal(review.files[0].name, "reference.wav");
  assert.equal(s.character(IMPORTED), undefined, "nothing changes before 登録");
  const saved = await pressIn(review, "登録");
  assert.equal(saved.replies.at(-1).content, "声を登録しました");
  assert.match(s.voiceOf(IMPORTED).voiceId, /^import-/);
  assert.equal(asked.payload.content, "**宿屋の主人** の声を登録しました。");
  assert.deepEqual(asked.payload.components, []);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!posts.some((m) => m.payload.content.includes(IMPORTED)));

  // Sent again, it is already the character's voice.
  const again = post(s, { files: [file()] });
  await until(() => again.replies.length);
  assert.match(again.replies[0].payload.content, /もう登録されています/);
});

test("posts that do not mention this bot in join's channel with one .tvoice are not taken", async (t) => {
  const s = await importSetup(t);
  const { mini, command, files } = s;
  await mini.login("token-1");
  await command("join");
  const file = () => files.attach("a.tvoice", tvoice().bytes);
  const ignored = [
    post(s, { files: [file()], mentions: [] }),
    post(s, { files: [file()], mentions: ["999"] }),
    post(s, { files: [file()], channelId: "22222222222222222" }),
    post(s, { files: [file()], guildId: "33333333333333333" }),
    post(s, { files: [file()], guildId: null }),
    post(s, { files: [file()], webhookId: "44444444444444444" }),
    post(s, { files: [file()], author: { id: "902", bot: true } }),
    post(s, { files: [file()], createdTimestamp: Date.now() - 3600000 }),
  ];
  // The same post delivered twice is taken once.
  const once = post(s, { files: [file()] });
  s.mini.discord.bot.client.emit("messageCreate", once);
  await until(() => once.replies.length);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(once.replies.length, 1);
  for (const m of ignored) assert.equal(m.replies.length, 0);

  // A post with two files, or another kind of file, is told how to send it.
  const two = post(s, { files: [file(), file()] });
  const other = post(s, { files: [files.attach("voice.zip", tvoice().bytes)] });
  const none = post(s, { files: [] });
  await until(
    () => two.replies.length && other.replies.length && none.replies.length,
  );
  for (const m of [two, other, none])
    assert.match(
      m.replies[0].payload.content,
      /\.tvoice` ファイルを1件だけ添付してください。.*もう一度 Bot をメンションして添付/,
    );
  assert.equal(s.character(IMPORTED), undefined);
});

test("a voice posted lapses unless confirmed: 見送る, a changed character, or leave", async (t) => {
  const s = await importSetup(t);
  const { mini, command, files, pressIn } = s;
  await mini.login("token-1");
  await command("join");
  const send = async (over) => {
    const m = post(s, {
      files: [files.attach("a.tvoice", tvoice(over).bytes)],
    });
    await until(() => m.replies.length);
    return m.replies[0];
  };

  const declined = await send();
  const no = declined.payload.components[0].components.find(
    (c) => c.label === "見送る",
  );
  const pressed = await s.send(
    s.interaction({ customId: no.custom_id, message: declined }),
  );
  assert.equal(
    pressed.replies[0].content,
    "この声の取り込みは見送られました。",
  );
  assert.equal(s.character(IMPORTED), undefined);

  // The character changes between the review and 登録.
  ensureCharacter(mini.app.store, IMPORTED);
  const changed = await send();
  const review = (await pressIn(changed.payload, "確認する")).replies.at(-1);
  giveVoice(mini, IMPORTED);
  const refused = await pressIn(review, "登録");
  assert.match(refused.replies.at(-1).content, /他の人が変更しています/);
  // The voice it was given in between stays.
  assert.equal(s.voiceOf(IMPORTED).voiceId, "none");
  assert.match(changed.payload.content, /登録できませんでした/);

  const waiting = await send();
  await command("leave");
  const late = await pressIn(waiting.payload, "確認する");
  assert.match(late.replies[0].content, /期限が切れたか、もう操作済み/);
});

test("the same .tvoice registers the same voice by a post and by /bridge import", async (t) => {
  const { bytes } = tvoice();
  const settings = async (way) => {
    const s = await importSetup(t);
    await s.mini.login("token-1");
    await s.command("join");
    const file = s.files.attach("a.tvoice", bytes);
    let review;
    if (way === "post") {
      const m = post(s, { files: [file] });
      await until(() => m.replies.length);
      review = (await s.pressIn(m.replies[0].payload, "確認する")).replies.at(
        -1,
      );
    } else review = (await s.importCommand(file)).replies.at(-1);
    await s.pressIn(review, "登録");
    const { id, voiceId, ...rest } = s.voiceOf(IMPORTED);
    assert.match(voiceId, /^import-/);
    const wav = s.mini.app.engine.references.store.wav(voiceId);
    return { rest, review: review.content, wav: Buffer.from(wav) };
  };
  const byPost = await settings("post");
  const byCommand = await settings("command");
  assert.deepEqual(byPost.rest, byCommand.rest);
  assert.equal(byPost.review, byCommand.review);
  assert.deepEqual(byPost.wav, byCommand.wav);
});
