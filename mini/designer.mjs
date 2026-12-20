// 声づくり: a voice made in a conversation only its owner sees, for every
// model. One preview is made from the voice's settings and heard; each change
// makes it again from all of them, until it is registered. v5 decides the
// description first (typed, made from choices or with the LLM); v4 and
// Drama 3 are given one, or start from the voice they have, as v5 does to
// fix a voice. Every answer, sound and button is an ephemeral reply to the
// owner's latest interaction; a design started from the buttons under a
// chat line also rewrites that message, without the sounds.
import { randomBytes } from "node:crypto";
import { check } from "../src/contracts.mjs";
import { hasReferenceVoice } from "../src/provider.mjs";
import { referenceTranscript } from "../src/chat-voices.mjs";
import { encodeOggOpus, loadOpus } from "../src/audio-format.mjs";
import { currentVoiceConstraints } from "../src/voice-constraints.mjs";
import {
  ACTED_TRIAL_LINE,
  CAPTION_EXAMPLE,
  CAPTION_LABELS,
  CFG_FIELDS,
  DESIGNER,
  DesignDraft,
  STYLE_LABEL,
  VOICE_PITCHES,
  VOICE_TIMBRES,
  checkTrialLine,
  designKind,
  speedRange,
} from "../src/voice-designer.mjs";
import { ensureCharacter, findByName, normalizeName } from "./identity.mjs";
import {
  requestSpeakingStyle,
  requestVoiceProposal,
} from "../src/voice-designer-ai.mjs";
import { LlmBusyError } from "../src/llm-gate.mjs";
import { VOICE_DESIGN_TIP } from "../src/voice-defaults.mjs";

const EPHEMERAL = 64;
const row = (...components) => ({ type: 1, components });
const button = (custom_id, label, { style = 2, disabled = false } = {}) => ({
  type: 2,
  custom_id,
  label,
  style,
  disabled,
});
const input = (
  custom_id,
  label,
  { paragraph, required, max, value, placeholder },
) =>
  row({
    type: 4,
    custom_id,
    label,
    style: paragraph ? 2 : 1,
    required: !!required,
    max_length: max,
    // 0 is a value to show; only nothing is left blank.
    ...(value === undefined || value === null || value === ""
      ? {}
      : { value: String(value) }),
    ...(placeholder ? { placeholder } : {}),
  });
const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
const cut = (text, length) => {
  const parts = [...graphemes.segment(String(text ?? ""))].map(
    (g) => g.segment,
  );
  return parts.length > length
    ? `${parts.slice(0, length).join("")}…`
    : parts.join("");
};
const oneLine = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
const safe = (value, length = 300) =>
  cut(oneLine(String(value ?? "").replace(/[\\`*_~|<>@]/g, "")), length);
const plain = (content, extra = {}) => ({
  content,
  allowedMentions: { parse: [] },
  ...extra,
});
const collator = new Intl.Collator("ja");
// Discord takes about this much in one message; more is sent as Opus.
const UPLOAD_LIMIT = 8 * 1024 * 1024;
// 基本設定's choice of the seed a v5 voice reads the game's lines with.
const SEED_LABEL = "ゲームのセリフを読むseed";
const SEED_CHOICES = Object.freeze({
  fixed: "声を作ったときのseed",
  random: "毎回ランダム",
});
// The fields of the forms that are a choice, not a text field.
const CHOICES = ["seedMode", "emotionBoost"];
const opusCache = new WeakMap();
// A select menu holds 25 choices.
const LIST_SIZE = 25;
const tryActing = (name) =>
  `試しに **${name}** として \`（喜び）こんにちは！\` のように、感情を付けて発言してみてください。書き方は \`/bridge help topic:感情\``;

export class VoiceDesigner {
  // discord is MiniDiscord: its engine, store, family, tuning, bot and checks.
  // explain turns a registration's reason into words for Discord. ai, when
  // given, is the llama-server the LLM's proposals come from, and the way of
  // speaking of a voice registered from a chat command.
  constructor({
    discord,
    explain = (reason) => reason,
    clock = {},
    limits = {},
    ai,
    askAi = requestVoiceProposal,
    askStyle = requestSpeakingStyle,
    log = () => {},
  }) {
    Object.assign(this, { discord, explain, log, ai, askAi, askStyle });
    this.aiTail = Promise.resolve();
    this.engine = discord.engine;
    this.store = discord.store;
    this.now = clock.now ?? Date.now;
    this.setTimer = clock.setTimer ?? setTimeout;
    this.clearTimer = clock.clearTimer ?? clearTimeout;
    this.ttlMs = limits.ttlMs ?? DESIGNER.ttlMs;
    this.slots = limits.slots ?? DESIGNER.slots;
    this.sessions = new Map();
    this.closed = false;
  }
  count() {
    return this.sessions.size;
  }
  // What a v5 model takes of the step count and the CFG: DeNA's PDD
  // distillations take neither, and their fields are left out.
  tuning() {
    return this.discord.tuning ?? { steps: true, cfg: true };
  }
  // What the model leaves out, said once, or null when it takes both.
  untuned() {
    const { steps, cfg } = this.tuning();
    const out = [...(steps ? [] : ["生成ステップ数"]), ...(cfg ? [] : ["CFG"])];
    return out.length ? `${out.join("と")}：このモデルでは使いません` : null;
  }
  holds(characterId) {
    return [...this.sessions.values()].some(
      (s) => s.characterId === characterId,
    );
  }
  // The way of speaking the LLM writes for a v5 voice registered from a chat
  // command, its description and the line its reference says. Nothing, for
  // the default, without the LLM or when it gave none in time; why is logged.
  async speakingStyle(caption, line, signal) {
    if (!this.ai) return undefined;
    try {
      return await this.askStyle({ ...this.ai, caption, line }, { signal });
    } catch (error) {
      if (!signal?.aborted)
        this.log(
          `話し方をLLMで作れなかったので、既定の話し方で登録します（${
            error instanceof LlmBusyError
              ? error.message
              : error?.name === "TimeoutError"
                ? "15秒以内に返ってきませんでした"
                : String(error?.message ?? error).slice(0, 100)
          }）`,
        );
      return undefined;
    }
  }

  // Starts a design for the one who asked. from "fix" starts from the voice
  // the character has, its reference included; otherwise from caption, or
  // for v5 from 説明を決める. v5 keeps a voice's settings and seed, and v4 a
  // fixed voice's settings. origin is the message under a chat line whose
  // button was pressed, and who pressed it. update answers by editing the
  // message the interaction came from, as the choice of /bridge voice is.
  async start(i, name, { caption = "", from, origin, update = false } = {}) {
    check(!this.closed, "アプリ終了中です", 503);
    check(this.discord.bot, "Discord Botにログインしてください", 503);
    name = String(name ?? "");
    check(
      normalizeName(name) &&
        [...name].length <= 200 &&
        !/[<>\u0000-\u001f\u007f]/.test(name),
      "キャラ名が不正です",
    );
    caption = String(caption ?? "").trim();
    this.discord.requireTts();
    const mine = [...this.sessions.values()].find(
      (s) => s.userId === i.user.id,
    );
    if (mine) {
      await i.reply(
        plain(
          `**${safe(mine.name, 100)}** の声づくりが開いたままです。声づくりは1人1件までです。前の画面で続けるか、終了してから始め直してください。`,
          {
            flags: EPHEMERAL,
            components: [
              row(
                button(`dz:${mine.id}:end`, "前の声づくりを終了する", {
                  style: 4,
                }),
              ),
            ],
          },
        ),
      );
      return;
    }
    check(
      this.sessions.size < this.slots,
      `声づくりは同時に${this.slots}件までです。ほかの声づくりが終わってから、もう一度実行してください`,
      429,
    );
    const known = findByName(this.store.config, name);
    if (known)
      check(
        !this.holds(known.id),
        "このキャラは、ほかの人が声づくりの最中です。終わってからもう一度実行してください",
        409,
      );
    const kind = designKind(this.discord.family);
    const fix = from === "fix";
    const { character, created } = ensureCharacter(this.store, name);
    if (created) this.engine.notify("characters.changed");
    check(character.enabled, "キャラが無効です");
    const current = this.store.config.voiceProfiles.find(
      (v) => v.id === character.voiceProfileId,
    );
    if (fix) {
      check(
        current,
        "このキャラにはまだ声がありません。「新しく声を作る」で作ってください",
      );
      check(
        kind !== "v5" || hasReferenceVoice(current.voiceId),
        "この声には参照音声がありません。「新しく声を作る」で作ってください",
      );
    }
    check(kind === "v5" || fix || caption, "声の説明を入力してください");
    const draft = new DesignDraft({
      kind,
      current,
      from: fix ? "fix" : kind === "v5" ? "remake" : "new",
    });
    if (caption) draft.setCaption(caption);
    const id = randomBytes(6).toString("hex");
    // No other registration of this name starts until the design ends.
    this.engine.chatVoices.reserve(character.id, id);
    const s = {
      id,
      kind,
      userId: i.user.id,
      guildId: i.guildId,
      characterId: character.id,
      name: character.displayName,
      remake: !!current,
      provider: structuredClone(this.engine.config.provider),
      draft,
      screen: caption || fix ? "main" : "describe",
      version: 0,
      notice: "",
      controller: new AbortController(),
      last: i,
      sentAudio: "",
      origin,
    };
    this.sessions.set(id, s);
    this.renew(s);
    try {
      if (!i.deferred && !i.replied)
        await (update ? i.deferUpdate() : i.deferReply({ flags: EPHEMERAL }));
      await this.refreshConstraints(s);
      if (s.screen === "main") this.make(s);
      void this.tellOrigin(s, "busy");
      await this.publish(s);
    } catch (error) {
      await this.end(s, "failed", false);
      throw error;
    }
  }
  // v4's MeanFlow model takes 4 steps and no CFG; the design learns it from
  // the model, as the voice it registers is saved for it.
  async refreshConstraints(s) {
    try {
      s.constraints = await currentVoiceConstraints(
        s.provider,
        this.engine.options?.fetchImpl ?? fetch,
      );
    } catch {
      /* the fields of a model that cannot be read are all offered */
    }
  }
  fixedSteps(s) {
    return s.kind === "v4" ? (s.constraints?.fixedSteps ?? null) : null;
  }
  // Whether 詳細設定 is offered: v5 where the model takes the CFG, v4 but
  // for MeanFlow, never Drama 3.
  hasAdvanced(s) {
    if (s.kind === "v5") return this.tuning().cfg;
    return s.kind === "v4" && this.fixedSteps(s) === null;
  }

  renew(s) {
    if (s.ended) return;
    s.expires = this.now() + this.ttlMs;
    this.clearTimer(s.timer);
    s.timer = this.setTimer(() => this.expire(s), this.ttlMs);
    s.timer?.unref?.();
  }
  // A registration under way is let finish.
  expire(s) {
    if (s.ended) return;
    if (s.registering) {
      s.timer = this.setTimer(() => this.expire(s), 5000);
      s.timer?.unref?.();
      return;
    }
    void this.end(s, "expired");
  }
  busy(s) {
    return !!(s.aiRequest || s.job || s.registering);
  }
  // What stops an operation while the design is busy.
  idle(s) {
    check(
      !this.busy(s),
      s.registering
        ? "登録しています。終わるまでお待ちください"
        : s.aiRequest
          ? "LLMが提案を作っています。お待ちください"
          : "生成中です。できあがるまでお待ちください",
      409,
    );
  }

  async handle(i) {
    const [, id, version, action, arg] = (i.customId ?? "").split(":");
    try {
      const s = this.sessions.get(id);
      check(
        s && !s.ended,
        "この声づくりは終了しています。もう一度 `/bridge voice` を実行してください",
        410,
      );
      check(
        i.user?.id === s.userId && i.guildId === s.guildId,
        "この声づくりを操作できるのは、始めた人だけです",
        403,
      );
      if (version === "end") {
        check(!s.registering, "登録中です。終わってから操作してください", 409);
        await i.update(
          plain("前の声づくりを終了しました。もう一度始めてください。", {
            components: [],
          }),
        );
        await this.end(s, "cancelled");
        return;
      }
      check(
        String(s.version) === version,
        "古い画面です。最新の画面から操作してください",
        409,
      );
      check(!s.lock, "処理中です。少し待ってから操作してください", 409);
      const modal = this.modal(s, action);
      if (modal) {
        await i.showModal(modal);
        this.renew(s);
        return;
      }
      s.lock = true;
      try {
        await i.deferUpdate();
        // The latest token edits the screen, so the conversation outlives
        // the fifteen minutes of the first one.
        s.last = i;
        s.notice = "";
        await this.act(s, action, arg, i);
        s.version++;
        this.renew(s);
      } finally {
        s.lock = false;
      }
      await this.publish(s);
    } catch (error) {
      await this.tell(i, error);
    }
  }
  // A refused operation is told in a reply of its own; the screen stays.
  async tell(i, error) {
    const content = error?.status
      ? error.message
      : "操作できませんでした。もう一度お試しください。";
    if (!error?.status) this.log("声づくりの操作に失敗しました");
    try {
      if (i.deferred || i.replied)
        await i.followUp(plain(content, { flags: EPHEMERAL }));
      else await i.reply(plain(content, { flags: EPHEMERAL }));
    } catch {
      this.log("声づくりの操作結果を返信できませんでした");
    }
  }

  // The fields of 基本設定 and 詳細設定, as [key, label, options].
  fields(s, form) {
    const d = s.draft;
    const v = d.voice;
    const { min, max } = speedRange(s.kind);
    const caption = [
      "caption",
      CAPTION_LABELS[s.kind],
      {
        paragraph: true,
        max: 1000,
        value: v.caption,
        placeholder: CAPTION_EXAMPLE,
      },
    ];
    const sample = [
      "sample",
      "試聴するセリフ",
      {
        paragraph: true,
        max: 500,
        value: d.sample,
        placeholder: "空欄なら既定のセリフ",
      },
    ];
    const speed = [
      "speed",
      `話す速度（${min}〜${max}）`,
      { required: true, max: 10, value: v.speed },
    ];
    if (form === "basic")
      return s.kind === "v5"
        ? [
            caption,
            [
              "style",
              STYLE_LABEL,
              {
                paragraph: true,
                max: 200,
                value: v.style,
                placeholder: "空欄なら指定なし",
              },
            ],
            sample,
            speed,
            // The seed of the game's lines, a choice of two. Every voice is
            // read in the steps of the launch.
            ["seedMode", SEED_LABEL, {}],
          ]
        : [caption, ...(s.kind === "drama3" ? [] : [speed]), sample];
    return [
      ...(CFG_FIELDS[s.kind] ?? []).map(([key, label]) => [
        key,
        `${label}（空欄または0〜10）`,
        { max: 10, value: v[key], placeholder: "空欄ならTTSの既定値" },
      ]),
      // v4 also offers the emotion boost, a choice of off and on.
      ...(s.kind === "v4" ? [["emotionBoost", "感情ブースト", {}]] : []),
    ];
  }
  // The values a form was sent with, read by the fields it showed.
  values(s, form, i) {
    return Object.fromEntries(
      this.fields(s, form).map(([key]) => [
        key,
        CHOICES.includes(key)
          ? i.fields.getStringSelectValues(key)[0]
          : i.fields.getTextInputValue(key),
      ]),
    );
  }

  // The forms a button opens. null for a button that acts at once.
  modal(s, action) {
    const d = s.draft;
    const form = (save, heading, components) => ({
      custom_id: `dz:${s.id}:${s.version}:${save}`,
      title: cut(heading, 45),
      components,
    });
    switch (action) {
      case "aiInput": {
        check(this.ai, "LLMの提案は使えません", 409);
        this.idle(s);
        const adjust = s.screen === "main";
        return form("aiSubmit", adjust ? "LLM修正補助" : "LLM補助", [
          input(
            "request",
            adjust ? "どう変えたいですか？" : "どんなキャラクターですか？",
            {
              paragraph: true,
              required: true,
              max: 1000,
              value: s.lastAiInput,
              placeholder: adjust
                ? "例：声をもう少し高くして"
                : "例：優しく勇敢な若い神官",
            },
          ),
        ]);
      }
      case "typed":
        this.idle(s);
        return form("captionSave", `${s.name}の声の説明`, [
          input("caption", CAPTION_LABELS[s.kind], {
            paragraph: true,
            required: true,
            max: 1000,
            value: d.voice.caption,
            placeholder: CAPTION_EXAMPLE,
          }),
        ]);
      case "basic":
        this.idle(s);
        return form(
          "basicSave",
          "基本設定",
          this.fields(s, "basic").map(([key, label, options]) =>
            key === "seedMode"
              ? {
                  type: 18,
                  label,
                  description:
                    "ランダムにすると、セリフごとに声の質が変わることがあります。この画面の試聴と［別のセリフ］は、いつも候補のseedで読みます。",
                  component: {
                    type: 3,
                    custom_id: key,
                    options: [
                      {
                        label: SEED_CHOICES.fixed,
                        value: "fixed",
                        default: !d.voice.seedRandom,
                      },
                      {
                        label: SEED_CHOICES.random,
                        value: "random",
                        default: !!d.voice.seedRandom,
                      },
                    ],
                  },
                }
              : input(key, label, options),
          ),
        );
      case "advanced":
        this.idle(s);
        check(this.hasAdvanced(s), "このモデルでは、詳細設定は使いません", 409);
        return form(
          "advancedSave",
          "詳細設定",
          this.fields(s, "advanced").map(([key, label, options]) =>
            key === "emotionBoost"
              ? {
                  type: 18,
                  label,
                  description:
                    "オンにすると演技や感情の指示が効きやすくなります。登録した声から少し離れることがあります。",
                  component: {
                    type: 3,
                    custom_id: key,
                    options: [
                      { label: "オフ", value: "off", default: !d.voice[key] },
                      { label: "オン", value: "on", default: !!d.voice[key] },
                    ],
                  },
                }
              : input(key, label, options),
          ),
        );
      case "trial":
        this.idle(s);
        check(s.kind === "v5" && d.preview, "声ができてから押してください");
        return form("trialSave", "別のセリフ", [
          input("text", "セリフ（演技タグも書けます）", {
            paragraph: true,
            required: true,
            max: 500,
            value: d.trial?.text,
            placeholder: ACTED_TRIAL_LINE,
          }),
        ]);
      default:
        return null;
    }
  }

  // What a button, a menu or a form does. Throws, changing nothing, for
  // what cannot be done now.
  async act(s, action, arg, i) {
    const d = s.draft;
    const field = (key) => i.fields.getTextInputValue(key);
    if (action === "cancel") {
      check(!s.registering, "登録中です。終わってから操作してください", 409);
      void this.end(s, "cancelled");
      return;
    }
    this.idle(s);
    switch (action) {
      case "captionSave":
        d.setCaption(field("caption"));
        d.fresh();
        return this.begin(s);
      case "choices":
        s.pitch = d.choices.pitch;
        s.screen = "pitch";
        return;
      case "pitch":
        check(
          VOICE_PITCHES.some((p) => p.id === arg),
          "未対応の操作です",
        );
        s.pitch = arg;
        s.screen = "timbre";
        return;
      case "timbre":
        check(s.pitch, "声の高さを選んでください");
        d.choose(s.pitch, arg);
        d.fresh();
        return this.begin(s);
      case "back":
      case "aiDiscard":
        s.screen =
          {
            pitch: "describe",
            timbre: "pitch",
            refs: "main",
            voices: "main",
            aiProposal: "describe",
          }[s.screen] ?? s.screen;
        s.proposal = null;
        return;
      case "aiSubmit":
        this.askForProposal(s, field("request"));
        return;
      case "aiApply":
        this.applyProposal(s);
        return;
      case "reroll":
        check(s.screen === "main", "未対応の操作です");
        d.reroll();
        this.make(s);
        return;
      case "prev":
        d.back();
        s.notice = `候補${d.preview.number}に戻しました。`;
        return;
      case "basicSave":
      case "advancedSave": {
        const form = action.slice(0, -4);
        const values = this.values(s, form, i);
        const random = d.voice.seedRandom;
        const changed =
          form === "basic" ? d.setBasic(values) : d.setAdvanced(values);
        if (changed || d.failed || !d.preview) this.make(s);
        else if (d.voice.seedRandom !== random)
          s.notice = `ゲームのセリフを「${SEED_CHOICES[d.voice.seedRandom ? "random" : "fixed"]}」で読みます。この画面の声は変わりません。`;
        else s.notice = "設定は変わっていません。";
        return;
      }
      case "trialSave":
        check(s.kind === "v5" && d.preview, "声ができてから押してください");
        this.tryLine(s, checkTrialLine(field("text")));
        return;
      case "refs":
      case "voices":
        s.list =
          action === "refs" ? await this.referenceList(s) : this.voiceList(s);
        s.page = 0;
        s.screen = action;
        return;
      case "page":
        check(["refs", "voices"].includes(s.screen), "未対応の操作です");
        s.page = Number(arg) || 0;
        return;
      case "pick": {
        check(["refs", "voices"].includes(s.screen), "未対応の操作です");
        const item = s.list?.[Number(i.values?.[0])];
        check(item, "声が見つかりません");
        if (s.screen === "refs") d.useReference(item.value);
        else {
          const profile = this.store.config.voiceProfiles.find(
            (v) => v.id === item.value,
          );
          check(profile, "声が見つかりません");
          d.useVoice(profile);
        }
        s.screen = "main";
        this.make(s);
        return;
      }
      case "retry":
        check(d.failed || !d.preview, "声はできています", 409);
        this.make(s);
        return;
      case "register":
        this.register(s);
        return;
      default:
        check(false, "未対応の操作です");
    }
  }
  // 説明を決める ends in the design's screen, making the first preview.
  begin(s) {
    s.screen = "main";
    this.make(s);
  }

  // The voice's references, for 参照音声から選択. v5 hears only voices it
  // can read as a reference.
  async referenceList(s) {
    try {
      const voices = await this.engine.references.list(
        s.provider,
        s.controller.signal,
      );
      return voices
        .filter(
          (v) => s.kind !== "v5" || (hasReferenceVoice(v.id) && !v.no_ref),
        )
        .map((v) => ({ label: v.id, value: v.id }));
    } catch {
      this.log("参照音声の一覧を取得できませんでした");
      return [];
    }
  }
  // The other characters' voices, by name, for キャラの声から選択. v5 hears
  // only those with a reference.
  voiceList(s) {
    const profiles = this.store.config.voiceProfiles;
    return this.store.config.characters
      .filter((c) => c.enabled && c.id !== s.characterId)
      .flatMap((c) => {
        const voice = profiles.find((v) => v.id === c.voiceProfileId);
        return voice && (s.kind !== "v5" || hasReferenceVoice(voice.voiceId))
          ? [
              {
                label: c.displayName,
                value: voice.id,
                description: voice.caption,
              },
            ]
          : [];
      })
      .sort((a, b) => collator.compare(a.label, b.label));
  }

  askForProposal(s, request) {
    check(this.ai, "LLMの提案は使えません", 409);
    request = String(request ?? "").trim();
    check(
      request && [...request].length <= 1000,
      "希望は1〜1000文字で入力してください",
    );
    const d = s.draft;
    const mode = s.screen === "main" ? "adjust" : "design";
    // A design is not given the default line: Gemma kept it as the line it
    // proposes, and its casual wording leans the voice to a boy's.
    const sample =
      mode === "adjust"
        ? (d.trial?.text ?? d.preview?.line ?? d.line())
        : d.sample === d.defaultSample
          ? undefined
          : d.sample;
    const current = {
      caption: d.voice.caption,
      style: d.voice.style ?? "",
      speed: d.voice.speed,
      ...(sample === undefined ? {} : { sample }),
    };
    s.lastAiInput = request;
    s.aiRequest = true;
    const signal = s.controller.signal;
    const work = this.aiTail.then(async () => {
      signal.throwIfAborted();
      return this.askAi({ ...this.ai, mode, request, current }, { signal });
    });
    this.aiTail = work.catch(() => {});
    void work
      .then(
        (changes) => {
          if (s.ended) return;
          s.aiRequest = false;
          // An adjustment applies at once and 前の候補 takes it back. A
          // design is shown first: it replaces a description the user may
          // have written.
          if (mode === "adjust") this.applyAdjustment(s, changes);
          else {
            s.proposal = changes;
            s.screen = "aiProposal";
          }
        },
        (error) => {
          if (s.ended) return;
          // Live lines kept the LLM busy: that, rather than a failure, is
          // what the user is told.
          const reason =
            error instanceof LlmBusyError
              ? `${error.message}。`
              : "LLMの提案を取得できませんでした。";
          s.notice =
            mode === "adjust"
              ? `${reason}［LLM修正補助］でもう一度頼むか、ほかのボタンで変えてください。`
              : `${reason}もう一度頼むか、LLMを使わずに続けてください。`;
        },
      )
      .finally(() => {
        if (s.ended) return;
        s.aiRequest = false;
        s.version++;
        return this.publish(s);
      });
  }
  // ［この条件で進む］: the description, the way of speaking, the line and
  // the speed the LLM proposed, and the first preview made from them.
  applyProposal(s) {
    const changes = s.proposal;
    check(changes, "LLMの提案がありません", 409);
    const d = s.draft;
    d.setBasic({
      caption: changes.caption,
      ...(changes.style ? { style: changes.style } : {}),
      ...(changes.sample ? { sample: changes.sample } : {}),
      ...(changes.speed === undefined ? {} : { speed: String(changes.speed) }),
    });
    d.fresh();
    s.proposal = null;
    this.begin(s);
  }
  // What the LLM was asked to change in the voice heard, applied and heard
  // at once, as the buttons it stands for would. It never registers: the
  // LLM may have read the wish wrong.
  applyAdjustment(s, changes) {
    const d = s.draft;
    const note = changes.explanation
      ? `LLM：${safe(changes.explanation, 180)}`
      : undefined;
    const tell = (text) => {
      s.notice = [...(note ? [note] : []), text].join("\n");
    };
    try {
      if (changes.action === "reseed") {
        d.reroll();
        this.make(s, { note });
        return tell("別の候補を作っています…");
      }
      if (changes.action === "undo") {
        if (!d.canGoBack()) return tell("戻せる候補はありません。");
        d.back();
        return tell(`候補${d.preview.number}に戻しました。`);
      }
      if (changes.action === "finish")
        return tell("この声でよければ、［決定］で登録します。");
      if (changes.action !== "update")
        return tell("どこを変えたいか、もう一度伝えてください。");
      const fields = {
        ...(changes.caption ? { caption: changes.caption } : {}),
        ...(changes.style ? { style: changes.style } : {}),
        ...(changes.speed === undefined
          ? {}
          : { speed: String(changes.speed) }),
      };
      const trial = changes.trialText;
      if (Object.keys(fields).length && d.setBasic(fields)) {
        const changed = [
          ...(fields.caption ? ["声の説明"] : []),
          ...(fields.style ? ["話し方"] : []),
          ...(fields.speed ? [`話す速度 ${fields.speed}`] : []),
        ];
        this.make(s, {
          note,
          after:
            trial && s.kind === "v5"
              ? () => this.tryLine(s, checkTrialLine(trial), { note })
              : undefined,
        });
        return tell(`${changed.join("・")}を変えて、作り直しています…`);
      }
      if (trial && s.kind === "v5" && d.preview) {
        this.tryLine(s, checkTrialLine(trial), { note });
        return tell("試聴を作っています…");
      }
      tell("どこを変えたいか、もう一度伝えてください。");
    } catch (error) {
      tell(error?.status ? error.message : "LLMの提案を反映できませんでした。");
    }
  }

  // The preview made again from the voice as it is now, through Engine's
  // queue: live lines go first. after runs once it is made.
  make(s, { note, after } = {}) {
    const d = s.draft;
    d.ready();
    const line = d.line();
    const voice = d.previewVoice();
    const job = { kind: "make", controller: new AbortController() };
    s.job = job;
    d.failed = false;
    Promise.resolve()
      .then(() =>
        this.engine.preview(line, voice, {
          registrationId: `designer-${s.id}`,
          fixedSeed: s.kind === "v5",
          provider: s.provider,
          signal: AbortSignal.any([s.controller.signal, job.controller.signal]),
          onStart: () => {
            job.started = true;
            if (!s.ended) void this.publish(s);
          },
        }),
      )
      .then(
        (wav) => {
          if (s.job !== job || s.ended) return;
          s.job = null;
          d.adopt(wav, line);
          s.notice = [
            ...(note ? [note] : []),
            `候補${d.preview.number}ができました。気に入ったら［決定］で登録します。`,
          ].join("\n");
          try {
            after?.();
          } catch {
            /* the line tried after it is let go */
          }
        },
        (error) => {
          if (s.job !== job || s.ended) return;
          s.job = null;
          d.failed = true;
          s.notice = `声を作れませんでした（${safe(error?.message, 100)}）。［再度生成］で、今の設定のまま作り直せます。`;
        },
      )
      .finally(() => {
        if (s.job === job) s.job = null;
        if (!s.ended) void this.publish(s);
      });
  }
  // 別のセリフ: a line read with the preview's voice, as a line in the game
  // would be. The preview itself, and so the voice registered, stays.
  tryLine(s, text, { note } = {}) {
    const d = s.draft;
    const p = d.preview;
    const job = { kind: "trial", controller: new AbortController() };
    s.job = job;
    d.trial = null;
    Promise.resolve()
      .then(() =>
        this.engine.preview(text, d.previewVoice(p.voice), {
          registrationId: `designer-${s.id}`,
          fixedSeed: true,
          // A preview made from its description is its own reference, with
          // the words it is registered with.
          ...(d.usesReference(p.voice)
            ? {}
            : {
                candidateWav: p.wav,
                candidateTranscript: referenceTranscript(p.line, true),
              }),
          provider: s.provider,
          signal: AbortSignal.any([s.controller.signal, job.controller.signal]),
          onStart: () => {
            job.started = true;
            if (!s.ended) void this.publish(s);
          },
        }),
      )
      .then(
        (wav) => {
          if (s.job !== job || s.ended || d.preview !== p) return;
          d.trial = { id: randomBytes(4).toString("hex"), text, wav };
          s.notice = [
            ...(note ? [note] : []),
            `別のセリフを試聴できます（trial.wav）。登録する声は候補${p.number}のままです。`,
          ].join("\n");
        },
        (error) => {
          if (s.job !== job || s.ended) return;
          s.notice = `試聴音声を作れませんでした（${safe(error?.message, 100)}）。`;
        },
      )
      .finally(() => {
        if (s.job === job) s.job = null;
        if (!s.ended) void this.publish(s);
      });
  }
  // The preview's WAV and settings go to the registration a chat command
  // uses: nothing is generated again, and a failure leaves the voice the
  // character had.
  register(s) {
    const d = s.draft;
    const character = this.store.config.characters.find(
      (c) => c.id === s.characterId,
    );
    check(character?.enabled, "キャラが見つかりません", 404);
    const base = d.registration();
    // A voice saved for MeanFlow takes its 4 steps and no CFG.
    const fixed = this.fixedSteps(s);
    if (fixed !== null) {
      base.steps = fixed;
      for (const key of ["cfgScaleText", "cfgScaleCaption", "cfgScaleSpeaker"])
        delete base[key];
    }
    const wav = d.preview.wav;
    const { orderId, done } = this.engine.chatVoices.design(
      character,
      {
        enabled: () => true,
        run: async (task, valid) => {
          valid();
          return wav;
        },
      },
      { base, reservation: s.id },
    );
    // The design tells its owner, and the message it was started from.
    this.discord.quietJobs?.add(orderId);
    s.registering = orderId;
    s.notice = "";
    done
      .catch(() => {})
      .then(() => {
        s.registering = false;
        const job = this.store.voiceCommands.get(orderId);
        if (s.ended) return;
        if (job?.status === "completed") void this.end(s, "registered");
        else {
          s.notice = `登録できませんでした：${safe(this.explain(String(job?.reason ?? "")), 300)} 声は前のままです。もう一度［決定］を押せます。`;
          void this.publish(s);
        }
      });
  }

  // Ends a design and lets go of what it holds: the preview being made, the
  // WAVs, the name and its place among the designs.
  end(s, reason, show = true) {
    if (s.ended) return Promise.resolve();
    s.ended = reason;
    s.controller.abort(new Error("声づくりを終了しました"));
    this.clearTimer(s.timer);
    this.sessions.delete(s.id);
    this.engine.chatVoices.release(s.characterId, s.id);
    s.job = null;
    s.draft = null;
    const told = this.tellOrigin(s, reason);
    return show ? Promise.all([this.publish(s), told]) : told;
  }
  endAll(reason) {
    return Promise.all(
      [...this.sessions.values()].map((s) => this.end(s, reason)),
    );
  }
  close() {
    this.closed = true;
    return this.endAll("closed");
  }
  // The message under a chat line, seen by everyone, says who is making the
  // voice and how it ended; the sounds stay with the one making it.
  async tellOrigin(s, state) {
    const message = s.origin?.message;
    if (!message || s.toldOrigin === "ended") return;
    if (state !== "busy" && !s.toldOrigin) return;
    const name = safe(s.name, 100);
    const content =
      state === "busy"
        ? `**${safe(s.origin.by, 50) || "誰か"}** さんが **${name}** の声づくり中です。`
        : state === "registered"
          ? `**${name}** の声を登録しました。\n${tryActing(name)}`
          : `**${name}** の声づくりをやめました。声は${s.remake ? "前のまま" : "登録していません"}です。`;
    s.toldOrigin = state === "busy" ? "busy" : "ended";
    try {
      await message.edit(plain(content, { components: [] }));
    } catch {
      this.log("声づくりのメッセージを書き換えられませんでした");
    }
  }

  // Edits are sent one at a time and drawn when sent, so the last state is
  // what stays on the screen.
  publish(s) {
    s.wanted = true;
    s.sending ??= (async () => {
      try {
        while (s.wanted) {
          s.wanted = false;
          await this.send(s);
        }
      } finally {
        s.sending = null;
      }
    })();
    return s.sending;
  }
  async send(s) {
    try {
      await s.last.editReply(await this.render(s));
    } catch {
      this.log("声づくりの画面を更新できませんでした");
    }
  }

  // The sounds of the design's screen and its lists: the preview and the
  // line last tried with it.
  sounds(s) {
    const d = s.draft;
    if (!d || !["main", "refs", "voices"].includes(s.screen)) return [];
    return [
      ...(d.preview
        ? [
            {
              key: d.preview.id,
              name: `preview-${d.preview.number}.wav`,
              wav: d.preview.wav,
            },
          ]
        : []),
      ...(d.trial
        ? [{ key: d.trial.id, name: "trial.wav", wav: d.trial.wav }]
        : []),
    ];
  }
  async uploads(sounds) {
    const total = sounds.reduce((sum, x) => sum + x.wav.length, 0);
    if (total <= UPLOAD_LIMIT)
      return sounds.map((x) => ({ attachment: x.wav, name: x.name }));
    const Opus = await loadOpus();
    if (!Opus) return [];
    return sounds.map((x) => {
      if (!opusCache.has(x.wav))
        opusCache.set(x.wav, encodeOggOpus(x.wav, Opus, 64000));
      return {
        attachment: opusCache.get(x.wav),
        name: x.name.replace(/\.wav$/, ".ogg"),
      };
    });
  }
  async render(s) {
    const { content, components } = s.ended ? this.ending(s) : this.screen(s);
    const payload = plain(content, { components });
    const sounds = s.ended ? [] : this.sounds(s);
    const key = sounds.map((x) => `${x.name}:${x.key}`).join("|");
    // Sounds are sent again only when they change.
    if (key !== s.sentAudio || s.ended) {
      payload.attachments = [];
      payload.files = await this.uploads(sounds);
      s.sentAudio = key;
    }
    return payload;
  }
  ending(s) {
    const name = safe(s.name, 100);
    const kept = `声は${s.remake ? "前のまま" : "登録していません"}です。`;
    const content = {
      registered: `**${name}** の声を登録しました。\nVTTで **${name}** として発言すると、この声で読み上げます。${tryActing(name)}`,
      cancelled: `**${name}** の声づくりをやめました。${kept}`,
      expired: `最後の操作から${Math.round(this.ttlMs / 60000)}分たったので、**${name}** の声づくりを終了しました。${kept}もう一度 \`/bridge voice\` で始められます。`,
      reconnect: `Discord Botが接続し直したため、**${name}** の声づくりを終了しました。${kept}`,
      closed: `Bridge Miniを終了するため、**${name}** の声づくりを終了しました。`,
      failed: `**${name}** の声づくりを終了しました。`,
    }[s.ended];
    return { content, components: [] };
  }
  // The screen as it is now, with the buttons it allows.
  screen(s) {
    const d = s.draft;
    const name = safe(s.name, 100);
    const id = (action, arg) =>
      `dz:${s.id}:${s.version}:${action}${arg === undefined ? "" : `:${arg}`}`;
    const busy = this.busy(s);
    const cancel = button(id("cancel"), "取消", {
      style: 4,
      disabled: !!s.registering,
    });
    const tip = s.kind === "v5" ? ["", VOICE_DESIGN_TIP] : [];
    const lines = [];
    let rows = [];
    switch (s.screen) {
      case "describe":
        lines.push(
          `**${name}の声を${s.remake ? "新しく作る" : "作る"}**`,
          `${name}はどんな声ですか？ 決めると、すぐ1案を作ります。`,
          CAPTION_EXAMPLE,
          ...(d.voice.caption ? [`今の説明：${safe(d.voice.caption)}`] : []),
          ...tip,
        );
        rows = [
          row(
            button(id("typed"), "声の説明を入力", { style: 1, disabled: busy }),
            button(id("choices"), "選択肢から作る", { disabled: busy }),
            ...(this.ai
              ? [button(id("aiInput"), "LLM補助", { disabled: busy })]
              : []),
            cancel,
          ),
        ];
        break;
      case "pitch":
        lines.push(
          `**${name}の声** — 選択肢から作る（1/2）`,
          "声の高さを選んでください。",
        );
        rows = [
          row(
            ...VOICE_PITCHES.map((p) =>
              button(id("pitch", p.id), p.label, {
                style: s.pitch === p.id ? 1 : 2,
              }),
            ),
          ),
          row(button(id("back"), "戻る"), cancel),
        ];
        break;
      case "timbre":
        lines.push(
          `**${name}の声** — 選択肢から作る（2/2）`,
          `声の高さ：${VOICE_PITCHES.find((p) => p.id === s.pitch)?.label}`,
          "響きを選んでください。選ぶと、すぐ1案を作ります。",
        );
        rows = [
          row(
            ...VOICE_TIMBRES.map((t) =>
              button(id("timbre", t.id), t.label, {
                style: d.choices.timbre === t.id ? 1 : 2,
                disabled: busy,
              }),
            ),
          ),
          row(button(id("back"), "戻る"), cancel),
        ];
        break;
      case "aiProposal": {
        const changes = s.proposal;
        const labels = {
          caption: "声の説明",
          style: "話し方",
          sample: "試聴するセリフ",
          speed: "話す速度",
        };
        lines.push("**LLM の提案**", safe(changes.explanation));
        for (const [key, label] of Object.entries(labels))
          if (changes[key] !== undefined)
            lines.push(`${label}：${safe(changes[key], 240)}`);
        rows = [
          row(
            button(id("aiApply"), "この条件で進む", {
              style: 1,
              disabled: busy,
            }),
            button(id("aiDiscard"), "戻る"),
            cancel,
          ),
        ];
        break;
      }
      case "refs":
      case "voices": {
        const list = s.list ?? [];
        const pages = Math.max(1, Math.ceil(list.length / LIST_SIZE));
        const page = Math.min(Math.max(0, s.page ?? 0), pages - 1);
        const items = list.slice(page * LIST_SIZE, (page + 1) * LIST_SIZE);
        lines.push(
          `**${name}の声づくり** — ${s.screen === "refs" ? "参照音声から選択" : "キャラの声から選択"}${pages > 1 ? `（${page + 1}/${pages}ページ）` : ""}`,
          items.length
            ? s.screen === "refs"
              ? "選ぶと、その参照音声でプレビューを作ります。"
              : "選ぶと、そのキャラの設定と参照音声でプレビューを作ります。"
            : "選べる声がありません。",
        );
        rows = [
          ...(items.length
            ? [
                row({
                  type: 3,
                  custom_id: id("pick"),
                  placeholder: "選んでください",
                  options: items.map((item, n) => ({
                    label: cut(oneLine(item.label), 100) || "声",
                    value: String(page * LIST_SIZE + n),
                    ...(oneLine(item.description)
                      ? { description: cut(oneLine(item.description), 50) }
                      : {}),
                  })),
                }),
              ]
            : []),
          row(
            ...(pages > 1
              ? [
                  button(id("page", page - 1), "前へ", {
                    disabled: page === 0,
                  }),
                  button(id("page", page + 1), "次へ", {
                    disabled: page === pages - 1,
                  }),
                ]
              : []),
            button(id("back"), "戻る"),
            cancel,
          ),
        ];
        break;
      }
      case "main":
        lines.push(...this.summary(s), ...tip);
        rows = this.buttons(s, id, busy, cancel);
        break;
    }
    const job = s.job;
    const status = s.aiRequest
      ? "⏳ LLMの提案を待っています…"
      : s.registering
        ? "⏳ 登録しています…"
        : job
          ? job.kind === "trial"
            ? job.started
              ? "⏳ 試聴音声を生成中…"
              : "⏳ 試聴音声の順番待ち…"
            : job.started
              ? "⏳ 声を生成中…"
              : "⏳ 声の生成の順番待ち…"
          : "";
    if (status) lines.push("", status);
    if (s.notice) lines.push("", s.notice);
    const expires = Math.floor(s.expires / 1000);
    lines.push(
      "",
      `-# この画面はあなただけに見えています。期限 <t:${expires}:t>（<t:${expires}:R>）、操作するたびに${Math.round(this.ttlMs / 60000)}分延びます。`,
    );
    return { content: cut(lines.join("\n"), 1990), components: rows };
  }
  // The design's screen: what the preview is made from, as it is now.
  summary(s) {
    const d = s.draft;
    const v = d.voice;
    const p = d.preview;
    const name = safe(s.name, 100);
    const reference = d.usesReference();
    const cfg = this.hasAdvanced(s)
      ? CFG_FIELDS[s.kind]
          .map(
            ([key, label]) =>
              `${label.replace(/CFG$/, "")} ${v[key] ?? "既定"}`,
          )
          .join("／")
      : null;
    const lines = [
      `**${name}の声づくり**${p ? ` — 候補${p.number}` : ""}`,
      reference
        ? `参照音声（${safe(v.voiceId, 60)}）で読んでいます。${s.kind === "v5" ? "声の説明を変えると、説明から作り直します。" : ""}`
        : "声の説明から作っています。",
      `声の説明：${v.caption ? safe(v.caption, 400) : "なし"}`,
      ...(s.kind === "v5"
        ? [`話し方：${v.style ? safe(v.style, 120) : "指定なし"}`]
        : []),
      `試聴するセリフ：${safe(d.sample, 120)}`,
      ...(s.kind === "drama3"
        ? []
        : [
            `話す速度：${v.speed}${s.kind === "v5" ? `／ゲームのseed：${SEED_CHOICES[v.seedRandom ? "random" : "fixed"]}` : ""}`,
          ]),
      ...(cfg ? [`CFG：${cfg}`] : []),
    ];
    if (s.kind === "v4" && v.emotionBoost) lines.push("感情ブースト：オン");
    if (this.fixedSteps(s) !== null)
      lines.push("Small-MF：4ステップ固定・CFGは使用しません。");
    if (s.kind === "v5" && this.untuned()) lines.push(this.untuned());
    if (s.kind === "drama3") {
      lines.push("Drama 3：速度・ステップ数・CFG・感情ブーストは使いません。");
      // Without a reference, what is heard last becomes the voice's
      // reference, whose way of speaking Drama 3 gives every line. With
      // one, the reference gives both, and the description is not used.
      lines.push(
        reference
          ? "参照音声があるので、声の説明は使いません。説明から作り直すときは［別の候補］を押してください。"
          : "決定した候補の話し方が、この声の話し方になります。抑揚のあるセリフで試聴してください。",
      );
    }
    if (p)
      lines.push(
        `▶ preview-${p.number}.wav：候補${p.number}${d.failed ? "（作り直せなかったので、前の設定のままの候補です）" : ""}`,
      );
    if (d.trial)
      lines.push(`▶ trial.wav：別のセリフ「${safe(d.trial.text, 80)}」`);
    return lines;
  }
  buttons(s, id, busy, cancel) {
    const d = s.draft;
    const decide = d.failed
      ? button(id("retry"), "再度生成", { style: 1, disabled: busy })
      : button(id("register"), "決定", {
          style: 3,
          disabled: busy || !d.preview,
        });
    const back = d.canGoBack()
      ? [button(id("prev"), "前の候補", { disabled: busy })]
      : [];
    const advanced = this.hasAdvanced(s)
      ? [button(id("advanced"), "詳細設定", { disabled: busy })]
      : [];
    if (s.kind === "v5")
      return [
        row(
          button(id("reroll"), "別の候補", { disabled: busy }),
          ...back,
          button(id("basic"), "基本設定", { disabled: busy }),
          ...advanced,
          button(id("trial"), "別のセリフ", { disabled: busy || !d.preview }),
        ),
        row(
          button(id("refs"), "参照音声から選択", { disabled: busy }),
          button(id("voices"), "キャラの声から選択", { disabled: busy }),
          ...(this.ai
            ? [button(id("aiInput"), "LLM修正補助", { disabled: busy })]
            : []),
          decide,
          cancel,
        ),
      ];
    return [
      row(
        button(id("reroll"), "別の候補", { disabled: busy }),
        ...back,
        button(id("basic"), "基本設定", { disabled: busy }),
        ...advanced,
      ),
      row(
        button(id("voices"), "キャラの声から選択", { disabled: busy }),
        button(id("refs"), "参照音声から選択", { disabled: busy }),
        decide,
        cancel,
      ),
    ];
  }
}
