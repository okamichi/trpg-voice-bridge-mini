import { randomBytes } from "node:crypto";
import { check } from "../src/contracts.mjs";
import { voiceCommand } from "../src/chat-voices.mjs";
import {
  CAPTION_EXAMPLE,
  CAPTION_LABELS,
  designKind,
} from "../src/voice-designer.mjs";
import { ensureCharacter, findByName, normalizeName } from "./identity.mjs";
import { HELP_TOPICS, helpText } from "./help.mjs";
import { VoiceDesigner } from "./designer.mjs";
import { VoiceImports, receive, receiveFiles } from "./voice-import.mjs";
import { PACKAGE_EXTENSIONS, PACKAGE_LIMIT } from "../src/voice-package.mjs";

// Everything Bridge Mini is operated with: five subcommands, a Collector
// approval button, buttons that start a voice design and the list's pages.
// The description of /bridge voice says what a description holds for the
// model: v5 is told how a line is spoken apart from it.
const voiceDescription = (label) =>
  `${label}。省略すると、今の声を修正するか新しく作るかを選べます`;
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
          description: voiceDescription(CAPTION_LABELS.v4),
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

// v5 alone takes a voice made in the browser designer (designer-web/).
export const IMPORT_COMMAND = {
  type: 1,
  name: "import",
  description: "ブラウザの声づくりで作った声（.tvoice）を登録します",
  options: [
    {
      type: 11,
      name: "file",
      description: ".tvoice ファイル（または voice.json）",
      required: true,
    },
    {
      type: 3,
      name: "character",
      description: "登録するキャラ名（省略するとファイルのキャラ名）",
      required: false,
      autocomplete: true,
      max_length: 200,
    },
    {
      type: 11,
      name: "wav",
      description: "file に voice.json を指定したときの参照WAV",
      required: false,
    },
  ],
};

export const V5_COMMAND = {
  ...COMMAND,
  options: COMMAND.options.flatMap((option) =>
    option.name === "voice"
      ? [
          {
            ...option,
            options: option.options.map((o) =>
              o.name === "description"
                ? { ...o, description: voiceDescription(CAPTION_LABELS.v5) }
                : o,
            ),
          },
          IMPORT_COMMAND,
        ]
      : [option],
  ),
};

// A voice brought in waits this long for the one who ran join to confirm
// it, and no more than this many wait at once. Posts with a file are taken
// one at a time, with no more than POSTS_WAITING behind the one taken.
export const IMPORT_TTL_MS = 5 * 60000;
const IMPORT_PENDING_MAX = 5;
const POSTS_WAITING = 3;
const POSTS_REMEMBERED = 256;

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
// Who pressed a button, as the channel is told.
const presser = (i) =>
  i.member?.displayName ?? i.user?.globalName ?? i.user?.username ?? "";
const validName = (name) =>
  normalizeName(name) &&
  [...name].length <= 200 &&
  !/[<>\u0000-\u001f\u007f]/.test(name);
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

// Shown at every start: Discord offers no invitation of its own, and a bot
// already in one server may still be wanted in another.
export const inviteGuide = (clientId) => `
### Bridge Bot をサーバへ招待する方法 ###
初めて使うとき、サーバーに招待し直すとき、新しいサーバーに招待するときは、サーバーの管理者権限を持つ人に次の招待URLを開いてもらい、Botをサーバーに招待してください。すでに招待してあれば、何もしなくてかまいません。
招待URL：${inviteUrl(clientId)}

※招待URLを開くと「アプリケーションが非公開」と出る場合は、Botの公開設定がオフで、Botの持ち主しか招待できない状態です。招待の間だけ、Botの持ち主がオンにしてください。
  1. Discord Developer Portal（ https://discord.com/developers/applications ）でBotのアプリを開きます。
  2. 左のメニューの「Bot」を開きます。
  3. 「Public Bot（公開Bot）」をオンにして、「Save Changes」で保存します。
  4. サーバーの管理者に、同じ招待URLをもう一度開いてもらいます。
  招待が終わったら、オフに戻すのがおすすめです。オンの間は、招待URLを知っている人なら誰でも、自分のサーバーにこのBotを入れられます。オフに戻しても、すでに入ったサーバーからは抜けません。
  オフに戻すときに「非公開のアプリにはデフォルトの認証リンクを設定できない」という内容のエラーが出たら、左のメニューの「Installation」で「Install Link」を「None」にして保存し、もう一度オフにしてください。
`;

export class MiniDiscord {
  // tts() gives { status, error } of the bundled speech.cpp. family is its
  // model's, as voiceConstraints() gives it: help, hints and the list follow it.
  // tuning is what a v5 model takes, as v5Tuning() gives it: the voice design
  // and help offer the step count and the CFG only where it takes them.
  constructor({
    app,
    tts,
    family = null,
    tuning = { steps: true, cfg: true },
    log = () => {},
    pairingPollMs = 1000,
    // The clock, limits and LLM of the voice design, for tests.
    designerOptions = {},
    // How Discord's attachments are fetched, for tests.
    attachmentFetch = fetch,
  }) {
    Object.assign(this, { app, tts, family, tuning, log, attachmentFetch });
    this.engine = app.engine;
    this.store = app.store;
    // Voices brought in as files (mini/voice-import.mjs): v5 only. Each
    // waits in pendingImports for the one who ran join, in the session they
    // ran it in.
    if (family === "irodori-v5")
      this.imports = new VoiceImports(this.engine, log);
    this.pendingImports = new Map();
    this.importSession = null;
    this.importGeneration = Symbol();
    // Posts already taken, so that one delivered again is not taken twice.
    this.seenPosts = new Set();
    this.postQueue = Promise.resolve();
    this.postsWaiting = 0;
    this.onMessage = (m) => this.receivePost(m);
    this.started = Date.now();
    this.channel = null;
    this.owner = null;
    this.reported = new Set();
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
    // Registrations the voice design reports to its owner alone.
    this.quietJobs = new Set();
    this.voiceDesigner = new VoiceDesigner({
      discord: this,
      explain: miniReason,
      log: (message) => this.log(message),
      ...designerOptions,
    });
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
  // Wraps Bridge's createBot so the same client also serves Mini's commands.
  // Mini makes voices in its own design, seen by the one making it; Bridge's
  // form, posted to the channel, stays off.
  botFactory(createBot) {
    return async (options) => {
      const bot = await createBot({
        ...options,
        designSettings: () => ({ enabled: false }),
        // v5 takes a .tvoice posted with a mention of the bot.
        guildMessages: Boolean(this.imports),
      });
      await this.attach(bot);
      return bot;
    };
  }
  async attach(bot) {
    // A conversation does not outlive the bot it was started with.
    if (this.bot) void this.voiceDesigner.endAll("reconnect");
    this.resetImport();
    this.bot?.client.off("interactionCreate", this.onInteraction);
    this.bot?.client.off("messageCreate", this.onMessage);
    this.bot = bot;
    bot.client.on("interactionCreate", this.onInteraction);
    if (this.imports) bot.client.on("messageCreate", this.onMessage);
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
    this.resetImport();
    clearInterval(this.timer);
    this.engine.off("notification", this.onNotification);
    this.engine.off("unread", this.onUnread);
    this.engine.off("recovered", this.onRecovered);
    this.bot?.client.off("interactionCreate", this.onInteraction);
    this.bot?.client.off("messageCreate", this.onMessage);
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
  // only offers buttons: nothing is generated until someone asks for it, in
  // a design only they see. A name that has a voice is offered to fix that
  // voice, from its settings and its reference, or to make a new one.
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
      const offer = this.voiceChoice(character, "chat");
      // A line in the VTT cannot tell who wrote it: the design is the one
      // who presses a button.
      void this.post({
        ...offer,
        content: `${offer.content}\n押した人だけに見える画面で作ります。`,
      });
    });
    return event;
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
      // The voice design tells its owner, and the message it started from.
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
      else
        void this.post({
          content: `**${name}** の声を登録しました。\n${voicedHint(name)}`,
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
    // A join starts a new session: voices waiting for the last one lapse.
    this.resetImport();
    const generation = this.importGeneration;
    await i.deferReply();
    const voice = i.member?.voice?.channel;
    check(voice, "先にボイスチャンネルに入ってから実行してください");
    this.requireTts();
    await this.requireTextChannel(i);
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
    if (generation === this.importGeneration)
      this.importSession = {
        started: Date.now(),
        owner: i.user.id,
        guild: i.guildId,
        channel: i.channelId,
      };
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
          `<#${voice.id}> に入室し、読み上げを始めました。通知は、このチャンネルに出します。`,
          online
            ? `Collector：接続中（${online}件）`
            : "Collector：未接続。VTTのタブでCollectorを接続してください。",
          ...(silent.length
            ? [
                `声が未登録のキャラ：${silent.slice(0, 10).join("、")}${silent.length > 10 ? ` ほか${silent.length - 10}人` : ""}`,
              ]
            : []),
          "声の登録：VTTのチャットで `（ブリッジ声登録）声の説明` と発言します。説明を省いて `（ブリッジ声登録）` だけにすると、ここに「新しく声を作る」ボタンを出します。押した人だけに見える画面で作ります。",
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
    this.resetImport();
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
  // What a character is offered, the same for every model: to fix the voice
  // it has, or to make a new one. marker tells where the buttons are shown:
  // "chat" under a chat line, seen by everyone, or "menu" in the choice only
  // the asker sees.
  voiceChoice(character, marker) {
    const name = safe(character.displayName);
    const voiced = this.voiced(character);
    const id = (kind) => `mini:${kind}:${character.id}:${marker}`;
    return {
      content: voiced
        ? `**${name}** の声を修正しますか？ 新しく作りますか？`
        : `**${name}** の声を作りますか？`,
      components: [
        row(
          ...(voiced ? [button(id("edit"), "声を修正", 1)] : []),
          button(id("voice"), "新しく声を作る", voiced ? 2 : 1),
          button(id("cancel"), "キャンセル"),
        ),
      ],
    };
  }
  // The choice, seen by the one who asked: /bridge voice and the list's menu.
  async offerChoice(i, character) {
    const { content, components } = this.voiceChoice(character, "menu");
    await i.reply({ ...plain(content, { components }), flags: EPHEMERAL });
  }
  // How a design started by a button answers: one under a chat line also
  // rewrites that message, one in the choice replaces the choice.
  where(i, marker) {
    return {
      ...(marker === "chat" && i.message
        ? { origin: { message: i.message, by: presser(i) } }
        : {}),
      update: marker === "menu",
    };
  }
  // A new voice starts from a description: v5 decides it in its design, v4
  // and Drama 3 ask for it in a form. The form has to be Discord's first
  // answer to the press, so nothing is deferred first; its custom ID keeps
  // where the button was.
  async newVoice(i, character, marker = "") {
    if (this.family === "irodori-v5")
      return this.voiceDesigner.start(
        i,
        character.displayName,
        this.where(i, marker),
      );
    const current = this.store.config.voiceProfiles.find(
      (v) => v.id === character.voiceProfileId,
    );
    await i.showModal({
      custom_id: `mini:voice:${character.id}${marker ? `:${marker}` : ""}`,
      title: `${character.displayName.slice(0, 30)}の声を作る`,
      components: [
        row({
          type: 4,
          custom_id: "description",
          label: CAPTION_LABELS[designKind(this.family)],
          style: 2,
          required: true,
          max_length: 1000,
          placeholder: CAPTION_EXAMPLE,
          ...(current?.caption ? { value: current.caption } : {}),
        }),
      ],
    });
  }
  // /bridge voice: a description makes a voice from it at once; without
  // one, a name with a voice is offered the choice, and a name without one
  // a new voice.
  async voice(i) {
    const name = i.options.getString("character") ?? "";
    const caption = (i.options.getString("description") ?? "").trim();
    const character = findByName(this.store.config, normalizeName(name));
    if (caption) return this.voiceDesigner.start(i, name, { caption });
    if (character?.enabled && this.voiced(character))
      return this.offerChoice(i, character);
    if (this.family === "irodori-v5") return this.voiceDesigner.start(i, name);
    check(this.bot, "Discord Botにログインしてください", 503);
    check(validName(name), "キャラ名が不正です");
    this.requireTts();
    const { character: made, created } = ensureCharacter(this.store, name);
    if (created) this.engine.notify("characters.changed");
    check(made.enabled, "キャラが無効です");
    await this.newVoice(i, made);
  }
  // ---- voices brought in as files ----

  resetImport() {
    for (const pending of this.pendingImports.values())
      clearTimeout(pending.timer);
    this.pendingImports.clear();
    this.importSession = null;
    this.importGeneration = Symbol();
  }
  // Commands are for the one who ran join. A voice posted with a mention can
  // be confirmed by a member in that joined text channel.
  authorizeImport(i, session, channelMember = false) {
    check(
      this.imports && this.engine.config.provider.irodoriV5,
      "声の取り込みは Irodori v5 のときだけ使えます",
    );
    check(
      session &&
        session === this.importSession &&
        (channelMember || session.owner === i.user.id) &&
        session.guild === i.guildId &&
        session.channel === i.channelId &&
        this.bot?.status().state === "connected",
      channelMember
        ? "声を確認できるのは、読み上げ中の JOIN テキストチャンネルのメンバーだけです"
        : "声を登録できるのは、/bridge join を実行した人だけです。読み上げ中に、同じテキストチャンネルで操作してください",
      403,
    );
    this.requireTts();
  }
  // Keeps a preview until it is confirmed, cancelled, or its time is up.
  // message is the channel's post that asked for it, if one did.
  addPendingImport({ session, preview, reviewed, message = null }) {
    check(
      this.pendingImports.size < IMPORT_PENDING_MAX,
      "確認を待っている声が多すぎます。先に登録するかキャンセルしてください",
      429,
    );
    const id = randomBytes(12).toString("hex");
    const pending = { id, session, preview, reviewed, message };
    pending.timer = setTimeout(() => {
      if (this.pendingImports.get(id) !== pending) return;
      this.pendingImports.delete(id);
      void this.settleImportPost(
        pending,
        "確認の期限（5分）が切れました。もう一度ファイルを添付して送ってください。",
      );
    }, IMPORT_TTL_MS);
    pending.timer.unref?.();
    this.pendingImports.set(id, pending);
    return pending;
  }
  takePendingImport(id) {
    const pending = this.pendingImports.get(id);
    clearTimeout(pending?.timer);
    this.pendingImports.delete(id);
    return pending;
  }
  // Rewrites the channel's post a voice came with to say how it ended.
  async settleImportPost(pending, content) {
    try {
      await pending.message?.edit(plain(content, { components: [] }));
    } catch {
      this.log("Discordの取り込みの投稿を更新できませんでした");
    }
  }
  // What the one confirming sees: the character, the voice it would
  // replace, the description and the reference to listen to.
  importReview(pending) {
    const { pkg, name, snapshot } = pending.preview;
    const old = snapshot.voice;
    return plain(
      [
        `**${safe(name)}** に「${safe(pkg.base.name)}」を登録しますか？（5分以内）`,
        old
          ? `いまの声「${safe(old.name)}」を上書きします。`
          : snapshot.character
            ? "このキャラには、まだ声がありません。"
            : "新しいキャラとして追加します。キャラ名が VTT での名前と同じか確かめてください。",
        `声の説明：${safe(pkg.base.caption)}`,
        `参照音声の台詞：${safe(pkg.transcript)}`,
      ].join("\n"),
      {
        files: [{ attachment: pkg.wav, name: "reference.wav" }],
        components: [
          row(
            button(
              `mini:import:${pending.id}:save`,
              old ? "上書き登録" : "登録",
              old ? 4 : 3,
            ),
            button(`mini:import:${pending.id}:cancel`, "キャンセル"),
          ),
        ],
      },
    );
  }
  // /bridge import: everything is answered to the one who ran it alone.
  async importFromCommand(i) {
    const session = this.importSession;
    this.authorizeImport(i, session);
    await i.deferReply({ flags: EPHEMERAL });
    const pkg = await receive(i.options, this.attachmentFetch);
    this.authorizeImport(i, session);
    const preview = this.imports.preview(
      pkg,
      i.options.getString("character") ?? undefined,
    );
    const pending = this.addPendingImport({ session, preview, reviewed: true });
    await i.editReply(this.importReview(pending));
  }
  // The buttons of a voice brought in: review (under a post in the
  // channel), save and cancel (in the review only the confirmer sees).
  async answerImport(i, id, action) {
    const pending = this.pendingImports.get(id);
    check(
      pending,
      "確認の期限が切れたか、もう操作済みです。もう一度取り込んでください",
      410,
    );
    const channelMember = Boolean(pending.message);
    const authorize = () =>
      this.authorizeImport(i, pending.session, channelMember);
    authorize();
    if (action === "review") {
      await i.deferReply({ flags: EPHEMERAL });
      authorize();
      check(
        this.pendingImports.get(id) === pending,
        "確認の期限が切れたか、もう操作済みです",
        410,
      );
      // The character as it is now, not as it was when the file came.
      pending.preview = this.imports.preview(
        pending.preview.pkg,
        pending.preview.name,
      );
      pending.reviewed = true;
      await i.editReply(this.importReview(pending));
      return;
    }
    check(action === "save" || action === "cancel", "未対応の操作です", 400);
    check(
      pending.reviewed || action === "cancel",
      "先に「確認する」を押して、参照音声を聴いてください",
      409,
    );
    this.takePendingImport(id);
    if (action === "cancel") {
      const declined = "この声の取り込みは見送られました。";
      // 見送る under the post in the channel rewrites that post itself.
      if (pending.message && i.message?.id === pending.message.id) {
        await i.update(plain(declined, { components: [] }));
        return;
      }
      await i.update(
        plain("取り込みをキャンセルしました。", {
          components: [],
          attachments: [],
        }),
      );
      await this.settleImportPost(pending, declined);
      return;
    }
    await i.update(
      plain("登録しています…", { components: [], attachments: [] }),
    );
    let result;
    try {
      // The registration tells its result here alone, never in the channel.
      result = await this.imports.commit(
        pending.preview,
        authorize,
        (orderId) => this.quietJobs.add(orderId),
      );
    } catch (error) {
      await this.settleImportPost(
        pending,
        "この声を登録できませんでした。音声担当に確かめてもらってください。",
      );
      throw error;
    }
    await i.editReply(plain(result));
    await this.settleImportPost(
      pending,
      `**${safe(pending.preview.name)}** の声を登録しました。`,
    );
  }

  // A post in join's channel that mentions the bot, with one .tvoice: the
  // voice then waits for the one who ran join, as one sent by /bridge
  // import does. Nothing else of a post is read, its words least of all.
  receivePost(m) {
    const session = this.importSession;
    const me = this.bot?.client.user?.id;
    if (
      !this.imports ||
      !session ||
      !me ||
      !m.guildId ||
      m.guildId !== session.guild ||
      m.channelId !== session.channel ||
      m.author?.bot ||
      m.webhookId ||
      m.system ||
      !m.mentions?.users?.has?.(me) ||
      !(m.createdTimestamp >= session.started) ||
      this.seenPosts.has(m.id)
    )
      return;
    this.seenPosts.add(m.id);
    if (this.seenPosts.size > POSTS_REMEMBERED)
      this.seenPosts.delete(this.seenPosts.values().next().value);
    if (this.postsWaiting > POSTS_WAITING) {
      void this.replyToPost(
        m,
        "ほかの声を受け取っている最中です。少し待ってから、もう一度添付して送ってください。",
      );
      return;
    }
    this.postsWaiting++;
    this.postQueue = this.postQueue
      .then(() => this.acceptPost(m, session))
      .catch((error) =>
        this.replyToPost(
          m,
          `${error.status ? String(error.message).replace(/。$/, "") : "声を受け取れませんでした"}。ブラウザで書き出した .tvoice を、もう一度 Bot をメンションして添付してください（音声担当は /bridge import でも登録できます）。`,
        ),
      )
      .finally(() => this.postsWaiting--);
  }
  async replyToPost(m, content, extra = {}) {
    try {
      return await m.reply(plain(content, extra));
    } catch {
      this.log("Discordの投稿に返信できませんでした");
      return null;
    }
  }
  async acceptPost(m, session) {
    const authorize = () => {
      check(
        session === this.importSession &&
          this.bot?.status().state === "connected" &&
          this.engine.config.provider.irodoriV5,
        "読み上げの接続が変わりました",
        409,
      );
      this.requireTts();
    };
    authorize();
    const files = [...(m.attachments?.values?.() ?? [])];
    check(
      files.length === 1 && PACKAGE_EXTENSIONS.test(files[0].name ?? ""),
      "`.tvoice` ファイルを1件だけ添付してください",
    );
    check(
      files[0].size > 0 && files[0].size <= PACKAGE_LIMIT,
      "ファイルが大きすぎます（10 MiBまで）",
    );
    const pkg = await receiveFiles(files[0], null, this.attachmentFetch);
    authorize();
    const preview = this.imports.preview(pkg);
    if (this.imports.registered(pkg, preview.snapshot.character)) {
      await this.replyToPost(
        m,
        `**${safe(preview.name)}** には、この声がもう登録されています。`,
      );
      return;
    }
    const pending = this.addPendingImport({
      session,
      preview,
      reviewed: false,
    });
    const posted = await this.replyToPost(
      m,
      `**${safe(preview.name)}** の声「${safe(pkg.base.name)}」を受け取りました。音声担当（/bridge join を実行した人）が5分以内に「確認する」で聴いてから登録します。`,
      {
        components: [
          row(
            button(`mini:import:${pending.id}:review`, "確認する", 1),
            button(`mini:import:${pending.id}:cancel`, "見送る"),
          ),
        ],
      },
    );
    if (posted && this.pendingImports.get(pending.id) === pending)
      pending.message = posted;
    else this.takePendingImport(pending.id);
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
        else if (sub === "voice") await this.voice(i);
        else if (sub === "import") await this.importFromCommand(i);
        return;
      }
      if (i.customId?.startsWith("dz:")) {
        await this.voiceDesigner.handle(i);
        return;
      }
      const [prefix, kind, id, action] = (i.customId ?? "").split(":");
      if (prefix !== "mini") return;
      if (kind === "import") await this.answerImport(i, id, action);
      else if (kind === "pair") await this.pair(i, id, action);
      else if (kind === "list") await this.turnPage(i, id, action);
      // Declining the offer takes its buttons away; the voice stays as it is.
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
        if (kind === "pick")
          await (this.voiced(character)
            ? this.offerChoice(i, character)
            : this.newVoice(i, character));
        else if (kind === "edit")
          await this.voiceDesigner.start(i, character.displayName, {
            from: "fix",
            ...this.where(i, action),
          });
        else if (kind === "voice" && i.isModalSubmit?.())
          await this.voiceDesigner.start(i, character.displayName, {
            caption: i.fields.getTextInputValue("description"),
            ...this.where(i, action),
          });
        // Buttons posted before the design was one keep working: 声を作り直す
        // and 聴き比べて作る make a new voice.
        else if (["voice", "remake", "design"].includes(kind))
          await this.newVoice(i, character, action);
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
