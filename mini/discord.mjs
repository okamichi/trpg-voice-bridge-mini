import { randomBytes } from "node:crypto";
import { check } from "../src/contracts.mjs";
import { voiceCommand } from "../src/chat-voices.mjs";
import { hasReferenceVoice } from "../src/provider.mjs";
import { remakeVoice } from "../src/voice-defaults.mjs";
import { DESIGNER } from "../src/voice-designer.mjs";
import { ensureCharacter, findByName, normalizeName } from "./identity.mjs";
import { HELP_TOPICS, helpText } from "./help.mjs";
import { VoiceDesigner } from "./designer.mjs";

// Everything Bridge Mini is operated with: five subcommands, a Collector
// approval button, buttons that start a voice design and the list's pages.
export const COMMAND = {
  name: "bridge",
  description: "TRPG Voice Bridge Mini",
  dm_permission: false,
  options: [
    {
      type: 1,
      name: "join",
      description: "あなたがいるボイスチャンネルに入室し、読み上げを始めます",
    },
    { type: 1, name: "leave", description: "読み上げを止めて退出します" },
    {
      type: 1,
      name: "voice",
      description: "キャラの声を作ります",
      options: [
        {
          type: 3,
          name: "character",
          description: "キャラ名（VTTでの名前と同じにします）",
          required: true,
          autocomplete: true,
          max_length: 200,
        },
        {
          type: 3,
          name: "description",
          description: "声の説明。省略すると、今の声をもとに作り直します",
          required: false,
          max_length: 1000,
        },
      ],
    },
    {
      type: 1,
      name: "list",
      description: "登録したキャラと声の一覧を出します",
      options: [
        {
          type: 3,
          name: "name",
          description: "名前の一部で絞り込みます",
          required: false,
          max_length: 50,
        },
      ],
    },
    {
      type: 1,
      name: "help",
      description: "使い方を出します",
      options: [
        {
          type: 3,
          name: "topic",
          description: "知りたいこと",
          required: false,
          choices: HELP_TOPICS,
        },
      ],
    },
  ],
};

// Irodori-TTS v5 also has /bridge design, after /bridge voice.
export const V5_COMMAND = {
  ...COMMAND,
  options: COMMAND.options.flatMap((option) =>
    option.name === "voice"
      ? [
          option,
          {
            type: 1,
            name: "design",
            description:
              "候補を聴き比べながら、あなただけに見える画面で声を作ります",
            options: [
              {
                type: 3,
                name: "character",
                description: "キャラ名（VTTでの名前と同じにします）",
                required: true,
                autocomplete: true,
                max_length: 200,
              },
            ],
          },
        ]
      : [option],
  ),
};

const EPHEMERAL = 64;
const row = (...components) => ({ type: 1, components });
const button = (custom_id, label, style = 2) => ({
  type: 2,
  custom_id,
  label,
  style,
});
// The list's pages: 20 characters each, every voice description cut to this
// many characters, and a page's filter kept for as long as Discord lets its
// buttons be pressed.
export const LIST_PAGE = 20;
const LIST_CAPTION = 30;
const LIST_NAME = 30;
const PICK_CAPTION = 50;
export const LIST_TTL_MS = 15 * 60000;
const LIST_KEPT = 100;
const collator = new Intl.Collator("ja");
const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
const cut = (text, length) => {
  const parts = [...graphemes.segment(text)].map((g) => g.segment);
  return parts.length > length ? `${parts.slice(0, length).join("")}…` : text;
};
const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();
// The same match for /bridge voice's suggestions and /bridge list: width,
// spacing and letter case do not matter.
const nameKey = (name) => normalizeName(String(name)).toLowerCase();

// Shown at /bridge join, one at a time, and when a voice is made, so the
// people who write the lines learn that they can be acted.
export const JOIN_HINTS = [
  "ヒント：セリフに `（怒り）` や 😠 を書くと、感情を込めて読みます。詳しくは `/bridge help topic:感情`",
  "ヒント：`（演技:震える声で）` のように書くと、自由な言葉で演技を指示できます。詳しくは `/bridge help topic:感情`",
  "ヒント：`（間）` や ⏸️ で間を空け、`（囁き）` や 👂 で小声にできます。詳しくは `/bridge help topic:感情`",
];
// The same for Drama 3, which reads a cue in square brackets where it stands.
export const DRAMA_JOIN_HINTS = [
  "ヒント：セリフに `（怒り）` のように書くと、感情を込めて読みます。詳しくは `/bridge help topic:感情`",
  "ヒント：`（震える声で）` のように、丸カッコに自由な言葉で演技を書けます。書いた位置から効きます。詳しくは `/bridge help topic:感情`",
  "ヒント：`（笑い）` や `[ため息]` を、セリフの好きな位置に入れられます。詳しくは `/bridge help topic:感情`",
];
const voicedHint = (name) =>
  `試しに **${name}** として \`（喜び）こんにちは！\` のように、感情を付けて発言してみてください。書き方は \`/bridge help topic:感情\``;

const safe = (value) =>
  String(value)
    .replace(/[\\`*_~|<>@]/g, "")
    .slice(0, 200);
const plain = (content, extra = {}) => ({
  content,
  allowedMentions: { parse: [] },
  ...extra,
});

// Bridge's reasons point at its admin page or Player, which Mini does not
// have. Each is turned into what can be done from the chat or Discord.
export const miniReason = (reason) =>
  reason.startsWith("キャラを登録できません")
    ? "キャラを登録できません。キャラは500人まで登録できます"
    : reason.includes("登録上限")
      ? "声の数が上限（500件）に達しています。使わなくなったキャラとして（ブリッジ声削除）と発言し、声を外してください"
      : reason
          .replace(
            /元のWAVを戻すか、管理画面で管理対象から外して登録し直してください|同じ音声か管理画面で確認してください/g,
            "（ブリッジ声登録）で声を作り直してください",
          )
          .replace(/。?管理画面で確認してください。?/g, "。");

// The same permissions Bridge asks for; slash commands need their own scope.
export const inviteUrl = (clientId) =>
  `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=3247104`;

export class MiniDiscord {
  // tts() gives { status, error } of the bundled speech.cpp. family is its
  // model's, as voiceConstraints() gives it: help, hints and the list follow it.
  // tuning is what a v5 model takes, as v5Tuning() gives it: /bridge design
  // and help offer the step count and the CFG only where it takes them.
  constructor({
    app,
    tts,
    family = null,
    tuning = { steps: true, cfg: true },
    log = () => {},
    pairingPollMs = 1000,
    // The clock and limits of /bridge design, for tests.
    designerOptions = {},
  }) {
    Object.assign(this, { app, tts, family, tuning, log });
    this.engine = app.engine;
    this.store = app.store;
    this.started = Date.now();
    this.channel = null;
    this.owner = null;
    this.reported = new Set();
    this.designJobs = new Set();
    this.pairings = new Map();
    this.lastFailure = 0;
    // /bridge list's filters, by the ID its buttons carry.
    this.lists = new Map();
    this.hints = 0;
    // Set while reading has stopped and the table was told so; recovery is
    // announced only then. One refused line is told per stop.
    this.paused = false;
    this.toldRefused = false;
    // Names a bare （ブリッジ声登録） was just answered with a button for.
    this.offered = new Map();
    // Registrations /bridge design reports to its owner alone.
    this.quietJobs = new Set();
    this.voiceDesigner = new VoiceDesigner({
      discord: this,
      explain: miniReason,
      log: (message) => this.log(message),
      ...designerOptions,
    });
    // Chat commands register at once; the form opens only from Discord.
    this.designer = {
      enabled: () => this.family === "irodori-v5",
      run: (task, valid) => {
        check(this.bot?.designVoice, "Discord Botにログインしてください", 503);
        this.designJobs.add(task.job.id);
        return this.bot.designVoice(task, valid);
      },
    };
    this.onNotification = (n) => this.notification(n);
    this.engine.on("notification", this.onNotification);
    this.onUnread = (u) => this.unread(u);
    this.engine.on("unread", this.onUnread);
    this.onRecovered = () => this.recovered();
    this.engine.on("recovered", this.onRecovered);
    this.onInteraction = (interaction) => void this.handle(interaction);
    this.timer = setInterval(() => void this.announcePairings(), pairingPollMs);
    this.timer.unref();
  }
  // The voice design form is posted where /bridge join was run.
  designSettings = () =>
    this.channel
      ? { enabled: true, ...this.channel }
      : { enabled: false, guildId: "", channelId: "" };
  // Wraps Bridge's createBot so the same client also serves Mini's commands.
  botFactory(createBot) {
    return async (options) => {
      const bot = await createBot({
        ...options,
        designSettings: this.designSettings,
        // Steps are a launch option, not a property of a voice; that leaves
        // the form's fifth field to the emotion boost.
        designAdvancedKeys: [
          "seed",
          "cfgScaleText",
          "cfgScaleCaption",
          "cfgScaleSpeaker",
          "emotionBoost",
        ],
        // The forms and /bridge design share one limit.
        designLimit: DESIGNER.slots,
        designOthers: () => this.voiceDesigner.count(),
      });
      await this.attach(bot);
      return bot;
    };
  }
  async attach(bot) {
    // A conversation does not outlive the bot it was started with.
    if (this.bot) void this.voiceDesigner.endAll("reconnect");
    this.bot?.client.off("interactionCreate", this.onInteraction);
    this.bot = bot;
    bot.client.on("interactionCreate", this.onInteraction);
    try {
      await bot.client.application?.commands.set([
        this.family === "irodori-v5" ? V5_COMMAND : COMMAND,
      ]);
    } catch {
      this.log(
        "スラッシュコマンドを登録できませんでした。Botを招待し直してください",
      );
    }
  }
  close() {
    void this.voiceDesigner.close();
    clearInterval(this.timer);
    this.engine.off("notification", this.onNotification);
    this.engine.off("unread", this.onUnread);
    this.engine.off("recovered", this.onRecovered);
    this.bot?.client.off("interactionCreate", this.onInteraction);
  }

  async post(payload) {
    if (!this.channel || !this.bot?.client.isReady()) return null;
    try {
      const channel = await this.bot.client.channels.fetch(
        this.channel.channelId,
      );
      return await channel.send(plain(payload.content, payload));
    } catch {
      this.log("Discordへ通知を投稿できませんでした");
      return null;
    }
  }
  characterName(id) {
    return (
      this.store.config.characters.find((c) => c.id === id)?.displayName ??
      "キャラ"
    );
  }

  // Engine's identify hook passes every chat line here first. With a
  // description, （ブリッジ声登録） registers at once, as in Bridge. Bare, it
  // only offers buttons: nothing is generated until someone asks for it. A
  // name that has a voice is offered to fix that voice, from its settings and
  // its reference, or to make a new one from a description.
  chatCommand(event) {
    const command = voiceCommand(event.text);
    if (command?.kind !== "register" || command.caption || !this.channel)
      return event;
    const name = normalizeName(event.speaker.name);
    // Engine will refuse the bare command for lacking a description; that
    // refusal is the expected path here, not a failure to report.
    this.offered.set(name, Date.now());
    setImmediate(() => {
      const character = findByName(this.store.config, name);
      if (!character?.enabled) return;
      const voiced = this.store.config.voiceProfiles.some(
        (v) => v.id === character.voiceProfileId,
      );
      void this.post(
        this.withDesigner(
          voiced
            ? this.voicedChoice(character)
            : {
                content: `**${safe(character.displayName)}** の声を作りますか？`,
                components: [
                  row(
                    button(`mini:voice:${character.id}`, "声を作る", 1),
                    button(`mini:cancel:${character.id}`, "キャンセル"),
                  ),
                ],
              },
          character,
        ),
      );
    });
    return event;
  }
  // v5 adds, before キャンセル, a button that opens /bridge design for the
  // one who presses it: a line in the VTT cannot tell who wrote it.
  withDesigner(offer, character) {
    if (this.family !== "irodori-v5") return offer;
    const [first] = offer.components;
    const buttons = [...first.components];
    buttons.splice(
      buttons.length - 1,
      0,
      button(`mini:design:${character.id}`, "聴き比べて作る"),
    );
    return {
      ...offer,
      content: `${offer.content}\n「聴き比べて作る」は、押した人だけに見える画面で候補を聴き比べて作ります。`,
      components: [row(...buttons), ...offer.components.slice(1)],
    };
  }
  notification(n) {
    if (n.type === "characters.changed") this.reportVoiceCommands();
    else if (
      n.type === "order.skipped" &&
      n.status === "failed" &&
      Date.now() - this.lastFailure > 60000
    ) {
      this.lastFailure = Date.now();
      // A generation that ran out of time stops reading until speech.cpp
      // answers again.
      const stopping = this.engine.degraded;
      if (stopping) this.paused = true;
      void this.post({
        content: `**${safe(this.characterName(n.characterId))}** の読み上げに失敗しました：${safe(miniReason(String(n.reason ?? "")))}${stopping ? "\n回復するまで、読み上げを止めます。再開したら、ここでお知らせします。" : ""}`,
      });
    }
  }
  // Lines Engine did not read: one over 500 characters, sent as its start,
  // or one refused while reading has stopped.
  unread(u) {
    if (u.reason === "too_long")
      void this.post({
        content: `⚠ **${safe(oneLine(normalizeName(String(u.speakerName))))}** の発言は長すぎて読めませんでした（500文字まで）：「${safe(oneLine(u.head ?? ""))}」`,
      });
    else if (u.reason === "degraded" && !this.toldRefused) {
      this.toldRefused = true;
      this.paused = true;
      void this.post({
        content: `⚠ 読み上げが止まっています（TTSの不調）。**${safe(this.characterName(u.characterId))}** の発言を読めませんでした。再開したら、ここでお知らせします。`,
      });
    }
  }
  recovered() {
    const told = this.paused;
    this.paused = false;
    this.toldRefused = false;
    if (told) void this.post({ content: "読み上げを再開しました。" });
  }
  // Bridge shows these results on its admin page; Mini posts them.
  reportVoiceCommands() {
    for (const job of this.store.voiceCommands.all()) {
      if (
        job.updated < this.started ||
        this.reported.has(job.id) ||
        !job.characterId ||
        !["completed", "failed", "rejected"].includes(job.status)
      )
        continue;
      this.reported.add(job.id);
      // /bridge design tells its owner alone.
      if (this.quietJobs.delete(job.id)) continue;
      const name = safe(this.characterName(job.characterId));
      const offered = this.offered.get(
        normalizeName(this.characterName(job.characterId)),
      );
      if (
        job.kind === "register" &&
        job.status === "failed" &&
        offered &&
        job.updated - offered < 5000
      ) {
        this.offered.delete(normalizeName(this.characterName(job.characterId)));
        continue;
      }
      if (job.status !== "completed")
        void this.post({
          content: `**${name}** の声を${job.kind === "delete" ? "外せ" : "登録でき"}ませんでした：${safe(miniReason(job.reason ?? ""))}`,
        });
      else if (job.kind === "delete")
        void this.post({ content: `**${name}** の声の割り当てを外しました。` });
      // The design form reports its own registration; the hint follows it.
      else
        void this.post({
          content: this.designJobs.has(job.id)
            ? voicedHint(name)
            : `**${name}** の声を登録しました。\n${voicedHint(name)}`,
        });
    }
  }
  async announcePairings() {
    const waiting = this.app.pendingPairings();
    for (const id of this.pairings.keys())
      if (!waiting.some((p) => p.id === id)) this.pairings.delete(id);
    for (const pairing of waiting) {
      if (this.pairings.has(pairing.id)) continue;
      if (!this.channel) {
        if (!this.pairingHint) {
          this.pairingHint = true;
          this.log(
            "Collectorが接続を求めています。Discordで /bridge join を実行すると、承認のボタンが表示されます",
          );
        }
        continue;
      }
      this.pairings.set(pairing.id, null);
      const message = await this.post({
        content: `Collectorが接続を求めています。確認コード：**${pairing.code}**\nCollectorに表示されたコードと同じなら、承認してください。`,
        components: [
          row(
            button(`mini:pair:${pairing.id}:approve`, "承認", 3),
            button(`mini:pair:${pairing.id}:reject`, "拒否", 4),
          ),
        ],
      });
      if (message) this.pairings.set(pairing.id, message);
      else this.pairings.delete(pairing.id);
    }
  }

  requireTts() {
    const { status, error } = this.tts();
    check(
      status === "ready",
      status === "error"
        ? `内蔵TTSを開始できませんでした：${error}`
        : "内蔵TTSの準備中です。少し待ってから、もう一度実行してください",
      503,
    );
  }
  async requireTextChannel(i) {
    const channels = (await this.bot.textChannels()) ?? [];
    check(
      channels.some(
        (c) =>
          c.guildId === i.guildId && c.channelId === i.channelId && c.canSend,
      ),
      "Botがメッセージの送信とファイルの添付をできる、通常のテキストチャンネルで実行してください",
      403,
    );
  }
  async join(i) {
    await i.deferReply();
    const voice = i.member?.voice?.channel;
    check(voice, "先にボイスチャンネルに入ってから実行してください");
    this.requireTts();
    await this.requireTextChannel(i);
    if (this.channel && this.channel.channelId !== i.channelId)
      this.bot.cancelDesigns();
    this.channel = { guildId: i.guildId, channelId: i.channelId };
    this.owner = i.user.id;
    await this.extension.admin({
      method: "PUT",
      path: "settings",
      body: { channel: { guildId: i.guildId, channelId: voice.id } },
    });
    const { data } = await this.extension.admin({
      method: "POST",
      path: "connect",
    });
    check(
      data.state === "connected",
      `ボイスチャンネルに接続できませんでした。${data.error || "Botの権限を確認してください"}`,
      502,
    );
    this.engine.accepting = true;
    this.engine.pump();
    const online = [...this.engine.collectors.values()].filter(
      (c) => Date.now() - c.seen < 60000,
    ).length;
    const silent = this.store.config.characters
      .filter((c) => c.enabled && !c.voiceProfileId)
      .map((c) => safe(c.displayName));
    await i.editReply(
      plain(
        [
          `<#${voice.id}> に入室し、読み上げを始めました。通知と声づくりのフォームは、このチャンネルに出します。`,
          online
            ? `Collector：接続中（${online}件）`
            : "Collector：未接続。VTTのタブでCollectorを接続してください。",
          ...(silent.length
            ? [
                `声が未登録のキャラ：${silent.slice(0, 10).join("、")}${silent.length > 10 ? ` ほか${silent.length - 10}人` : ""}`,
              ]
            : []),
          "声の登録：VTTのチャットで `（ブリッジ声登録）声の説明` と発言します。説明を省いて `（ブリッジ声登録）` だけにすると、ここに「声を作る」ボタンを出します。",
          this.hint(),
          "使い方：`/bridge help`　声の一覧：`/bridge list`",
        ].join("\n"),
      ),
    );
    void this.announcePairings();
  }
  // The hints take turns, one at each /bridge join.
  hint() {
    if (this.family === "irodori-v5")
      return "演技の例：`門は閉まりました。（囁き）裏口へ。（通常）明朝またお越しください。`";
    const hints = this.family === "drama3" ? DRAMA_JOIN_HINTS : JOIN_HINTS;
    return hints[this.hints++ % hints.length];
  }
  async leave(i) {
    await i.deferReply();
    await this.extension.admin({ method: "POST", path: "disconnect" });
    this.engine.reset();
    await i.editReply(plain("読み上げを止めて、退出しました。"));
  }
  // A page of /bridge list. Built from the data as it is now, so a page turned
  // later shows later changes; a page past the end shows the last one.
  listPage(id, page) {
    const { filter } = this.lists.get(id);
    const voices = new Map(
      this.store.config.voiceProfiles.map((v) => [v.id, v]),
    );
    const key = nameKey(filter);
    const found = this.store.config.characters
      .filter((c) => c.enabled && nameKey(c.displayName).includes(key))
      .map((c) => ({ character: c, voice: voices.get(c.voiceProfileId) }))
      .sort(
        (a, b) =>
          !!a.voice - !!b.voice ||
          collator.compare(a.character.displayName, b.character.displayName),
      );
    const shown = filter
      ? `「${safe(oneLine(filter))}」を含むキャラ`
      : "登録キャラ";
    if (!found.length)
      return plain(
        filter
          ? `${shown}はいません。`
          : "登録キャラはいません。VTTのチャットで `（ブリッジ声登録）声の説明` と発言すると、キャラと声が登録されます。",
        { components: [] },
      );
    const pages = Math.ceil(found.length / LIST_PAGE);
    page = Math.min(Math.max(0, page), pages - 1);
    const entries = found.slice(page * LIST_PAGE, (page + 1) * LIST_PAGE);
    const silent = found.filter((f) => !f.voice).length;
    const lines = entries.map(({ character, voice }) => {
      const name = `**${cut(safe(oneLine(character.displayName)), LIST_NAME)}**`;
      if (!voice) return `${name}：声なし`;
      // Drama 3 uses neither the speed nor the boost.
      const notes =
        this.family === "drama3"
          ? []
          : [
              `速度${voice.speed}`,
              ...(voice.emotionBoost && this.family !== "irodori-v5"
                ? ["感情ブースト"]
                : []),
            ];
      const caption = oneLine(voice.caption ?? "");
      return `${name}${notes.length ? `（${notes.join("・")}）` : ""}：${caption ? cut(safe(caption), LIST_CAPTION) : "説明なし"}`;
    });
    return plain(
      [
        `${shown} ${found.length}人（声なし ${silent}人）　${page + 1}/${pages}ページ`,
        ...lines,
      ].join("\n"),
      {
        components: [
          row({
            type: 3,
            custom_id: "mini:pick",
            placeholder: "このキャラの声を直す",
            options: entries.map(({ character, voice }) => ({
              label: cut(oneLine(character.displayName), 90),
              value: character.id,
              description: voice
                ? cut(oneLine(voice.caption ?? "") || "説明なし", PICK_CAPTION)
                : "声なし",
            })),
          }),
          ...(pages > 1
            ? [
                row(
                  {
                    ...button(`mini:list:${id}:${page - 1}`, "前へ"),
                    disabled: page === 0,
                  },
                  {
                    ...button(`mini:list:${id}:${page + 1}`, "次へ"),
                    disabled: page === pages - 1,
                  },
                ),
              ]
            : []),
        ],
      },
    );
  }
  async list(i) {
    const now = Date.now();
    for (const [id, { created }] of this.lists)
      if (now - created > LIST_TTL_MS || this.lists.size >= LIST_KEPT)
        this.lists.delete(id);
    const id = randomBytes(6).toString("hex");
    this.lists.set(id, {
      filter: (i.options.getString("name") ?? "").trim(),
      created: now,
    });
    await i.reply({ ...this.listPage(id, 0), flags: EPHEMERAL });
  }
  async turnPage(i, id, page) {
    const list = this.lists.get(id);
    check(
      list && Date.now() - list.created <= LIST_TTL_MS,
      "この一覧は古くなりました。もう一度 `/bridge list` を実行してください",
      410,
    );
    await i.update(this.listPage(id, Number(page) || 0));
  }
  voiced(character) {
    return this.store.config.voiceProfiles.some(
      (v) => v.id === character.voiceProfileId,
    );
  }
  // What a character with a voice is offered. v5 makes the voice again from
  // its description, or keeps it and changes how it reads.
  voicedChoice(character) {
    const name = safe(character.displayName);
    return this.family === "irodori-v5"
      ? {
          content: `**${name}** の声を作り直しますか？ 声はそのままで設定を変えますか？`,
          components: [
            row(
              button(`mini:remake:${character.id}`, "声を作り直す"),
              button(`mini:edit:${character.id}`, "声はそのまま設定を変える"),
              button(`mini:cancel:${character.id}`, "キャンセル"),
            ),
          ],
        }
      : {
          content: `**${name}** の声を直しますか？ 新しく作りますか？`,
          components: [
            row(
              button(`mini:edit:${character.id}`, "今の声を直す", 1),
              button(`mini:voice:${character.id}`, "新しく作る"),
              button(`mini:cancel:${character.id}`, "キャンセル"),
            ),
          ],
        };
  }
  // The choice, seen by the one who asked: /bridge voice and the list's menu.
  async offerChoice(i, character) {
    const { content, components } = this.voicedChoice(character);
    await i.reply({ ...plain(content, { components }), flags: EPHEMERAL });
  }
  // The buttons under a line and /bridge list's menu start a design the same
  // way. Fixing starts from the current voice, with its settings and its
  // reference, as /bridge voice without a description does; v5 opens its
  // form that keeps the reference.
  async fixVoice(i, character) {
    check(
      this.voiced(character),
      "このキャラにはまだ声がありません。（ブリッジ声登録）で作ってください",
    );
    await i.deferReply({ flags: EPHEMERAL });
    await this.design(i, character.displayName, { mode: "settings" });
  }
  // v5 makes a voice again from the description it has, asked for first when
  // it has none.
  async remake(i, character) {
    const current = this.store.config.voiceProfiles.find(
      (v) => v.id === character.voiceProfileId,
    );
    if (!current?.caption.trim()) return this.newVoice(i, character);
    await i.deferReply({ flags: EPHEMERAL });
    await this.design(i, character.displayName, { mode: "reference" });
  }
  // A new voice starts from a description, asked for in a form. The form has
  // to be Discord's first answer to the press, so nothing is deferred first.
  async newVoice(i, character) {
    const current = this.store.config.voiceProfiles.find(
      (v) => v.id === character.voiceProfileId,
    );
    await i.showModal({
      custom_id: `mini:voice:${character.id}`,
      title: `${character.displayName.slice(0, 30)}の声を作る`,
      components: [
        row({
          type: 4,
          custom_id: "description",
          label: "声の説明",
          style: 2,
          required: true,
          max_length: 1000,
          placeholder: "例：落ち着いた知的な若い女性の声。",
          ...(current?.caption ? { value: current.caption } : {}),
        }),
      ],
    });
  }
  // mode is v5's form: "reference" or "settings".
  async design(i, name, { caption = "", mode = "reference" } = {}) {
    check(this.bot, "Discord Botにログインしてください", 503);
    check(
      normalizeName(name) &&
        [...name].length <= 200 &&
        !/[<>\u0000-\u001f\u007f]/.test(name),
      "キャラ名が不正です",
    );
    check(
      [...caption].length <= 1000 && !/[<>\u0000]/.test(caption),
      "声の説明が不正です",
    );
    this.requireTts();
    if (!this.channel) {
      await this.requireTextChannel(i);
      this.channel = { guildId: i.guildId, channelId: i.channelId };
    }
    const { character, created } = ensureCharacter(this.store, name);
    if (created) this.engine.notify("characters.changed");
    const current = this.store.config.voiceProfiles.find(
      (v) => v.id === character.voiceProfileId,
    );
    let base = caption ? undefined : current;
    if (this.family === "irodori-v5")
      if (mode === "settings") {
        check(
          current,
          "このキャラにはまだ声がありません。（ブリッジ声登録）で作ってください",
        );
        check(
          hasReferenceVoice(current.voiceId),
          "この声には参照音声がありません。「声を作り直す」で作ってください",
        );
        base = current;
      } else {
        // Made again, a voice keeps its seed and its settings for reading.
        base = current && remakeVoice(current);
        check(caption || base?.caption.trim(), "声の説明を入力してください");
      }
    check(caption || base, "声の説明を入力してください");
    const { orderId } = this.engine.chatVoices.design(
      character,
      this.designer,
      { caption, base, mode },
    );
    this.designJobs.add(orderId);
    await i.editReply(
      plain(
        `**${safe(character.displayName)}** の声づくりを <#${this.channel.channelId}> で始めました。`,
      ),
    );
  }
  async pair(i, id, action) {
    check(
      i.user.id === this.owner,
      "承認できるのは /bridge join を実行した人だけです",
      403,
    );
    const approve = action === "approve";
    this.app.resolvePairing(id, approve);
    this.pairings.delete(id);
    await i.update(
      plain(
        approve
          ? "Collectorを承認しました。VTTのタブで、もう一度Collectorの接続を押してください。"
          : "Collectorの接続を拒否しました。",
        { components: [] },
      ),
    );
  }
  autocomplete(i) {
    const typed = nameKey(i.options.getFocused() ?? "");
    return i.respond(
      this.store.config.characters
        .filter((c) => c.enabled && nameKey(c.displayName).includes(typed))
        .slice(0, 25)
        .map((c) => ({
          name: c.displayName.slice(0, 100),
          value: c.displayName.slice(0, 100),
        })),
    );
  }
  async handle(i) {
    try {
      if (i.isAutocomplete?.()) {
        if (i.commandName === COMMAND.name) await this.autocomplete(i);
        return;
      }
      if (i.isChatInputCommand?.()) {
        if (i.commandName !== COMMAND.name) return;
        check(i.guildId, "サーバーの中で実行してください");
        const sub = i.options.getSubcommand();
        if (sub === "join") await this.join(i);
        else if (sub === "leave") await this.leave(i);
        else if (sub === "list") await this.list(i);
        else if (sub === "help")
          await i.reply(
            plain(
              helpText(i.options.getString("topic") ?? undefined, {
                family: this.family,
                tuning: this.tuning,
              }),
              { flags: EPHEMERAL },
            ),
          );
        else if (sub === "design")
          await this.voiceDesigner.start(
            i,
            i.options.getString("character") ?? "",
          );
        else if (sub === "voice") {
          const name = i.options.getString("character") ?? "";
          const caption = (i.options.getString("description") ?? "").trim();
          const character = findByName(this.store.config, normalizeName(name));
          // Without a description, v5 asks which form a voice opens with.
          if (
            this.family === "irodori-v5" &&
            !caption &&
            character?.enabled &&
            this.voiced(character)
          )
            await this.offerChoice(i, character);
          else {
            await i.deferReply({ flags: EPHEMERAL });
            await this.design(i, name, { caption });
          }
        }
        return;
      }
      if (i.customId?.startsWith("dz:")) {
        await this.voiceDesigner.handle(i);
        return;
      }
      const [prefix, kind, id, action] = (i.customId ?? "").split(":");
      if (prefix !== "mini") return;
      if (kind === "pair") await this.pair(i, id, action);
      else if (kind === "list") await this.turnPage(i, id, action);
      // Declining the offer under a bare （ブリッジ声登録） takes its buttons
      // away; the voice stays as it is.
      else if (kind === "cancel") {
        const name = this.store.config.characters.find(
          (c) => c.id === id,
        )?.displayName;
        await i.update(
          plain(`${name ? `**${safe(name)}** の` : ""}声づくりをやめました。`, {
            components: [],
          }),
        );
      } else {
        // The buttons carry the character's ID; the list's menu, its value.
        const characterId = kind === "pick" ? i.values?.[0] : id;
        const character = this.store.config.characters.find(
          (c) => c.id === characterId,
        );
        // A name removed from the list after it was shown is not found.
        check(
          character && (kind !== "pick" || character.enabled),
          "キャラが見つかりません",
          404,
        );
        // The menu decides by the data as it is when a name is chosen.
        const voiced = this.store.config.voiceProfiles.some(
          (v) => v.id === character.voiceProfileId,
        );
        if (kind === "design")
          await this.voiceDesigner.start(i, character.displayName);
        else if (kind === "remake") await this.remake(i, character);
        else if (kind === "pick" && voiced && this.family === "irodori-v5")
          await this.offerChoice(i, character);
        else if (kind === "edit" || (kind === "pick" && voiced))
          await this.fixVoice(i, character);
        else if (kind === "voice" && i.isModalSubmit?.()) {
          await i.deferReply({ flags: EPHEMERAL });
          await this.design(i, character.displayName, {
            caption: i.fields.getTextInputValue("description").trim(),
          });
        } else if (kind === "voice" || kind === "pick")
          await this.newVoice(i, character);
      }
    } catch (error) {
      const content = error.status
        ? error.message
        : "操作できませんでした。もう一度お試しください。";
      if (!error.status) this.log("Discordの操作に失敗しました");
      try {
        if (i.deferred || i.replied) await i.editReply(plain(content));
        else if (i.reply) await i.reply(plain(content, { flags: EPHEMERAL }));
      } catch {
        this.log("Discordへ操作の結果を返信できませんでした");
      }
    }
  }
}
