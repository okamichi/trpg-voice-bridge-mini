// /bridge design: a voice made in a conversation only its owner sees. The
// description is typed or made from choices, candidates that differ only in
// their seed are heard side by side, the one chosen is tried with other lines
// and acting, and it is registered with its reading settings. Every answer,
// sound and button is an ephemeral reply to the owner's latest interaction;
// nothing goes to the shared channel. LLM proposals are opt-in.
import { randomBytes } from "node:crypto";
import { check } from "../src/contracts.mjs";
import { V5_SPEED } from "../src/irodori-v5.mjs";
import { encodeOggOpus, loadOpus } from "../src/audio-format.mjs";
import {
  ACTED_TRIAL_LINE,
  CFG_KEYS,
  CFG_LABELS,
  CandidateScheduler,
  DESIGNER,
  DesignDraft,
  NORMAL_TRIAL_LINE,
  STYLE_PRESETS,
  TRIAL_ACTS,
  VOICE_PITCHES,
  VOICE_TIMBRES,
  actedLine,
  canStepSpeed,
  checkTrialLine,
} from "../src/voice-designer.mjs";
import { ensureCharacter, findByName, normalizeName } from "./identity.mjs";
import { requestVoiceProposal } from "../src/voice-designer-ai.mjs";
import { LlmBusyError } from "../src/llm-gate.mjs";
import {
  IRODORI_V5_VOICE_CONFIRMATION,
  VOICE_DESIGN_TIP,
} from "../src/voice-defaults.mjs";

const EPHEMERAL = 64;
const row = (...components) => ({ type: 1, components });
// The first line of a form for what a voice is made from, under Discord's
// notice.
const tip = { type: 10, content: VOICE_DESIGN_TIP };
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
const safe = (value, length = 300) =>
  cut(
    String(value ?? "")
      .replace(/[\\`*_~|<>@]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
    length,
  );
const plain = (content, extra = {}) => ({
  content,
  allowedMentions: { parse: [] },
  ...extra,
});
// Discord takes about this much in one message; more is sent as Opus.
const UPLOAD_LIMIT = 8 * 1024 * 1024;
const opusCache = new WeakMap();
const STATUS = {
  waiting: "生成待ち",
  queued: "順番待ち（ほかの読み上げのあと）",
  generating: "生成中…",
  skipped: "見送り（時間の目安を超えるため）",
  stopped: "止めました",
};

export class VoiceDesigner {
  // discord is MiniDiscord: its engine, store, family, bot and checks.
  // explain turns a registration's reason into words for Discord.
  constructor({
    discord,
    explain = (reason) => reason,
    clock = {},
    limits = {},
    ai,
    askAi = requestVoiceProposal,
    log = () => {},
  }) {
    Object.assign(this, { discord, explain, log, ai, askAi });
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
    this.scheduler = new CandidateScheduler({
      run: (request, candidate, options) =>
        this.makeCandidate(request.session, candidate, options),
      budgetMs: limits.budgetMs ?? DESIGNER.budgetMs,
      now: this.now,
      setTimer: this.setTimer,
      clearTimer: this.clearTimer,
    });
  }
  count() {
    return this.sessions.size;
  }
  // What the model takes of the step count and the CFG: DeNA's PDD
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

  // From /bridge design or the button under a bare （ブリッジ声登録）: the
  // one who asked gets the conversation.
  async start(i, name) {
    check(!this.closed, "アプリ終了中です", 503);
    check(
      this.discord.family === "irodori-v5",
      "聴き比べて声を作る機能は、Irodori-TTS v5 で起動したときに使えます。今のモデルでは `/bridge voice` を使ってください",
      409,
    );
    check(this.discord.bot, "Discord Botにログインしてください", 503);
    name = String(name ?? "");
    check(
      normalizeName(name) &&
        [...name].length <= 200 &&
        !/[<>\u0000-\u001f\u007f]/.test(name),
      "キャラ名が不正です",
    );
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
      this.sessions.size + (this.discord.bot.designCount?.() ?? 0) < this.slots,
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
    const { character, created } = ensureCharacter(this.store, name);
    if (created) this.engine.notify("characters.changed");
    check(character.enabled, "キャラが無効です");
    const id = randomBytes(6).toString("hex");
    // No other registration of this name starts until the design ends.
    this.engine.chatVoices.reserve(character.id, id);
    const current = this.store.config.voiceProfiles.find(
      (v) => v.id === character.voiceProfileId,
    );
    const s = {
      id,
      userId: i.user.id,
      guildId: i.guildId,
      characterId: character.id,
      name: character.displayName,
      remake: !!current,
      provider: structuredClone(this.engine.config.provider),
      draft: new DesignDraft({ current }),
      screen: "start",
      version: 0,
      notice: "",
      controller: new AbortController(),
      last: i,
      sentAudio: "",
    };
    this.sessions.set(id, s);
    this.renew(s);
    try {
      await i.reply({ ...(await this.render(s)), flags: EPHEMERAL });
    } catch (error) {
      this.end(s, "failed", false);
      throw error;
    }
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
    return !!(s.aiRequest || s.trialRun || s.regen?.active || s.registering);
  }
  generating(s) {
    return !!s.request?.active;
  }

  async handle(i) {
    const [, id, version, action, arg] = (i.customId ?? "").split(":");
    try {
      const s = this.sessions.get(id);
      check(
        s && !s.ended,
        "この声づくりは終了しています。もう一度 `/bridge design` を実行してください",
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
          plain(
            "前の声づくりを終了しました。もう一度 `/bridge design` を実行してください。",
            { components: [] },
          ),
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
      const modal = this.modal(s, action, arg);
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
        this.act(s, action, arg, i);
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

  // The forms a button opens. null for a button that acts at once.
  modal(s, action, arg) {
    const d = s.draft;
    const title = (text) => cut(text, 45);
    const form = (save, heading, components) => ({
      custom_id: `dz:${s.id}:${s.version}:${save}`,
      title: title(heading),
      components,
    });
    switch (action) {
      case "aiInput": {
        check(this.ai, "AI声作りは無効です", 409);
        check(!this.busy(s), "処理中です。お待ちください", 409);
        const adjust = s.screen === "selected";
        return form(
          "aiSubmit",
          adjust ? "AIに希望を伝える" : "AIにキャラを説明する",
          [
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
          ],
        );
      }
      case "typed":
      case "editCaption":
        return form("captionSave", `${s.name}の声の説明`, [
          tip,
          input("caption", "声の説明", {
            paragraph: true,
            required: true,
            max: 1000,
            value: d.caption,
            placeholder: "例：透明感のある少し高めの声。柔らかく、芯がある。",
          }),
        ]);
      case "reshape":
        // A description made from choices is chosen again; one typed is edited.
        if (d.captionSource === "choices") return null;
        check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
        return form("reshapeSave", "声の説明を直して作り直す", [
          tip,
          input("caption", "声の説明（seedはそのまま）", {
            paragraph: true,
            required: true,
            max: 1000,
            value: d.selected?.caption ?? d.caption,
          }),
        ]);
      case "editTrial":
        return form("trialSave", "試聴条件を編集", [
          tip,
          input("sampleStyle", "試聴の話し方（空欄なら普段の話し方）", {
            paragraph: true,
            max: 200,
            value: d.sampleStyle,
          }),
          input("sample", "試聴するセリフ（空欄なら既定）", {
            paragraph: true,
            max: 500,
            value: d.sample,
          }),
        ]);
      case "designAdvanced":
        return form("designAdvancedSave", "詳細設定", [
          input("seed", "候補Aのseed（空欄なら自動）", {
            max: 19,
            value: d.seed ?? "",
            placeholder: "0〜9223372036854775807",
          }),
          ...(this.tuning().cfg
            ? [
                input("cfgScaleVoice", "声の説明CFG（空欄または0〜10）", {
                  max: 10,
                  value: d.cfgScaleVoice ?? "",
                }),
              ]
            : []),
        ]);
      case "trialLine":
        check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
        return form("trialLineSave", "別のセリフで試す", [
          input("text", "セリフ（演技の指定も書けます）", {
            paragraph: true,
            required: true,
            max: 500,
            value: d.trialText ?? "",
          }),
        ]);
      case "styleFree":
        check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
        return form("styleSave", "普段の話し方を入力", [
          input("style", "普段の話し方（発言全体の演技）", {
            paragraph: true,
            required: true,
            max: 200,
            value: d.settings.style ?? "",
          }),
        ]);
      case "basic":
        check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
        return form("basicSave", "基本設定", [
          input("name", "声の名前（空欄なら自動）", {
            max: 200,
            value: d.settings.name ?? "",
          }),
          input("style", "普段の話し方（空欄なら指定なし）", {
            paragraph: true,
            max: 200,
            value: d.settings.style ?? "",
          }),
          input("speed", `話す速度（${V5_SPEED.min}〜${V5_SPEED.max}）`, {
            required: true,
            max: 10,
            value: d.settings.speed,
          }),
          ...(this.tuning().steps
            ? [
                input("v5Steps", "生成ステップ数（空欄または1〜100）", {
                  max: 3,
                  value: d.settings.v5Steps ?? "",
                  placeholder: `空欄なら起動設定（${this.launchSteps(s)}）`,
                }),
              ]
            : []),
        ]);
      case "advanced":
        check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
        check(this.tuning().cfg, "このモデルでは、CFGは使いません", 409);
        return form(
          "advancedSave",
          "詳細設定（CFG）",
          CFG_KEYS.map((key) =>
            input(key, `${CFG_LABELS[key]}（空欄または0〜10）`, {
              max: 10,
              value: d.settings[key] ?? "",
              placeholder: "空欄ならTTSの既定値",
            }),
          ),
        );
      case "tryNormal":
      case "tryActed":
        check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
        return form(
          `${action}Save`,
          action === "tryNormal" ? "通常の台詞で試す" : "演技タグ付きで試す",
          [
            input("text", "セリフ", {
              paragraph: true,
              required: true,
              max: 500,
              value:
                action === "tryNormal"
                  ? (s.normalLine ?? NORMAL_TRIAL_LINE)
                  : (s.actedLine ?? ACTED_TRIAL_LINE),
            }),
          ],
        );
      default:
        return null;
    }
  }

  // What a button or a form does. Throws, changing nothing, for what cannot
  // be done now.
  act(s, action, arg, i) {
    const d = s.draft;
    const field = (key) => i.fields.getTextInputValue(key);
    const idle = () =>
      check(!this.busy(s), "生成中です。できあがるまでお待ちください", 409);
    const still = () =>
      check(
        !this.generating(s),
        "候補を生成中です。「残りの生成を止める」か、できあがるのを待ってください",
        409,
      );
    check(!s.aiRequest || action === "cancel", "AIが提案を作っています", 409);
    switch (action) {
      case "aiSubmit":
        idle();
        still();
        this.askForProposal(s, field("request"));
        return;
      case "aiApply":
        idle();
        this.applyProposal(s);
        return;
      case "aiDiscard":
        check(s.proposal, "AIの提案がありません", 409);
        s.screen = s.proposal.screen;
        s.proposal = null;
        return;
      case "cancel":
        check(!s.registering, "登録中です。終わってから操作してください", 409);
        void this.end(s, "cancelled");
        return;
      case "captionSave":
        d.setCaption(field("caption"), "typed");
        s.screen = "confirm";
        return;
      case "keep":
        check(d.caption, "声の説明を入力してください");
        s.screen = "confirm";
        return;
      case "choices":
        s.flow = "new";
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
        if (s.flow === "reshape") {
          idle();
          d.choose(s.pitch, arg);
          this.regenerate(s, "reshape");
        } else {
          d.choose(s.pitch, arg);
          s.screen = "confirm";
        }
        return;
      case "back":
        s.screen =
          {
            pitch: s.flow === "reshape" ? "adjust" : "start",
            timbre: "pitch",
            confirm: "start",
            adjust: "selected",
            style: "adjust",
            settings: "selected",
          }[s.screen] ?? s.screen;
        return;
      case "trialSave":
        d.setTrialConditions({
          sampleStyle: field("sampleStyle"),
          sample: field("sample"),
        });
        return;
      case "designAdvancedSave":
        d.setDesignAdvanced({
          seed: field("seed"),
          // A field the form leaves out keeps what it holds.
          cfgScaleVoice: this.tuning().cfg
            ? field("cfgScaleVoice")
            : String(d.cfgScaleVoice ?? ""),
        });
        return;
      case "gen": {
        idle();
        const count = Number(arg);
        this.scheduler.stop(s.request);
        const group = d.newGroup(count);
        this.queue(s, group.candidates);
        s.screen = "compare";
        return;
      }
      case "pick":
        idle();
        d.select(arg);
        // Choosing one stops the rest of the group.
        this.scheduler.stop(s.request);
        s.screen = "selected";
        s.notice = `${d.selected.title}を選びました。まだ登録していません。`;
        return;
      case "stopRest":
        this.scheduler.stop(s.request);
        s.notice = "残りの生成を止めました。";
        return;
      case "addOne":
        idle();
        still();
        this.queue(s, [d.addCandidate()]);
        return;
      case "regroup":
        idle();
        still();
        check(d.group, "候補がありません");
        this.queue(
          s,
          d.newGroup(d.group.requested, { fresh: true }).candidates,
        );
        return;
      case "conditions":
        idle();
        still();
        s.screen = "confirm";
        return;
      case "prevGroup":
        idle();
        still();
        d.swapGroups();
        s.request = null;
        return;
      case "compare":
        idle();
        check(d.group, "候補がありません");
        s.screen = "compare";
        return;
      case "adjust":
        s.screen = "adjust";
        return;
      case "trialLineSave":
        idle();
        d.trialText = checkTrialLine(field("text"));
        this.tryLine(s, d.trialText, "別のセリフ");
        return;
      case "act": {
        idle();
        const act = TRIAL_ACTS.find((a) => a.id === arg);
        check(act, "未対応の演技です");
        this.tryLine(s, actedLine(arg, d.trialBase()), act.label);
        return;
      }
      case "undo":
        idle();
        d.undo();
        s.notice = `前の状態（${d.selected.title}・話す速度 ${d.settings.speed}）に戻しました。`;
        return;
      case "settings":
        idle();
        check(d.selected, "声を選んでください");
        s.screen = "settings";
        return;
      case "speed":
        idle();
        check(["up", "down", "reset"].includes(arg), "未対応の操作です");
        if (d.setSpeed(arg))
          this.tryLine(s, d.trialBase(), `話す速度 ${d.settings.speed}`);
        return;
      case "reshape":
        // Reached only for a description made from choices.
        idle();
        s.flow = "reshape";
        s.pitch = d.choices.pitch;
        s.screen = "pitch";
        return;
      case "reshapeSave":
        idle();
        d.setCaption(field("caption"), "typed");
        this.regenerate(s, "reshape");
        return;
      case "reseed":
        idle();
        this.regenerate(s, "reseed");
        return;
      case "style":
        s.screen = "style";
        return;
      case "preset":
      case "styleNone":
      case "styleSave": {
        idle();
        const style =
          action === "preset"
            ? STYLE_PRESETS.find((p) => p.id === arg)?.style
            : action === "styleSave"
              ? field("style")
              : "";
        check(style !== undefined, "未対応の操作です");
        if (d.setStyle(style))
          this.tryLine(
            s,
            d.trialBase(),
            d.settings.style ? "話し方" : "既定の話し方",
          );
        s.screen = "adjust";
        return;
      }
      case "basicSave":
        idle();
        if (
          d.setBasic({
            name: field("name"),
            style: field("style"),
            speed: field("speed"),
            v5Steps: this.tuning().steps
              ? field("v5Steps")
              : String(d.settings.v5Steps ?? ""),
          })
        )
          s.notice = "基本設定を変えました。「通常の台詞で試す」で聴けます。";
        return;
      case "advancedSave":
        idle();
        if (
          d.setAdvanced(Object.fromEntries(CFG_KEYS.map((k) => [k, field(k)])))
        )
          s.notice = "詳細設定を変えました。「通常の台詞で試す」で聴けます。";
        return;
      case "tryNormalSave":
      case "tryActedSave": {
        idle();
        const text = checkTrialLine(field("text"));
        if (action === "tryNormalSave") s.normalLine = text;
        else s.actedLine = text;
        this.tryLine(
          s,
          text,
          action === "tryNormalSave" ? "通常の台詞" : "演技タグ付き",
        );
        return;
      }
      case "register":
        idle();
        still();
        this.register(s);
        return;
      default:
        check(false, "未対応の操作です");
    }
  }

  askForProposal(s, request) {
    check(this.ai, "AI声作りは無効です", 409);
    request = String(request ?? "").trim();
    check(
      request && [...request].length <= 1000,
      "希望は1〜1000文字で入力してください",
    );
    const d = s.draft;
    const mode = s.screen === "selected" ? "adjust" : "design";
    const screen = s.screen;
    // A design is not given the default line: Gemma kept it as the line it
    // proposes, and its casual wording leans the voice to a boy's.
    const sample =
      mode === "adjust"
        ? d.trialBase()
        : d.sample === IRODORI_V5_VOICE_CONFIRMATION
          ? undefined
          : d.sample;
    const current = {
      caption: mode === "adjust" ? d.selected.caption : d.caption,
      style: d.settings.style ?? "",
      speed: d.settings.speed,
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
          // An adjustment applies at once and "前に戻す" takes it back. A
          // design is shown first: it replaces a description the user may
          // have written, and nothing takes that back.
          if (mode === "adjust") this.applyAdjustment(s, changes);
          else {
            s.proposal = { mode, changes, screen };
            s.screen = "aiProposal";
          }
        },
        (error) => {
          if (s.ended) return;
          // From here on 調整する is offered beside 希望を伝える.
          s.aiFailed = true;
          // Live lines kept the LLM busy: that, rather than a failure, is
          // what the user is told.
          const reason =
            error instanceof LlmBusyError
              ? `${error.message}。`
              : "AIの提案を取得できませんでした。";
          s.notice =
            mode === "adjust"
              ? `${reason}「希望を伝える」で再試行するか、「調整する」から操作してください。`
              : `${reason}もう一度頼むか、AIを使わずに続けてください。`;
        },
      )
      .finally(() => {
        if (s.ended) return;
        s.aiRequest = false;
        s.version++;
        return this.publish(s);
      });
  }

  applyProposal(s) {
    const proposal = s.proposal;
    check(proposal, "AIの提案がありません", 409);
    const { mode, changes, screen } = proposal;
    s.screen = screen;
    s.proposal = null;
    if (mode !== "design") return this.applyAdjustment(s, changes);
    const d = s.draft;
    d.setCaption(changes.caption, "typed");
    d.setTrialConditions({
      sample: changes.sample ?? d.sample,
      sampleStyle: changes.sampleStyle ?? d.sampleStyle,
    });
    d.changeSettings({
      ...d.settings,
      ...(changes.style ? { style: changes.style } : {}),
      ...(changes.speed === undefined ? {} : { speed: changes.speed }),
    });
    s.screen = "confirm";
  }

  // What the AI proposed for the chosen voice, applied and heard at once.
  // The screen shows the description, speed and style as they are now, the
  // trial says what changed, and "前に戻す" takes it back.
  applyAdjustment(s, changes) {
    const d = s.draft;
    const note = changes.explanation
      ? `AI：${safe(changes.explanation, 180)}`
      : undefined;
    const tell = (text) => {
      s.notice = [...(note ? [note] : []), text].join("\n");
    };
    const reading = {
      ...(changes.style ? { style: changes.style } : {}),
      ...(changes.speed === undefined ? {} : { speed: changes.speed }),
    };
    const changed = [
      ...(changes.caption ? ["声の説明"] : []),
      ...(changes.style ? ["普段の話し方"] : []),
      ...(changes.speed === undefined ? [] : [`話す速度 ${changes.speed}`]),
    ];
    const label = changed.length
      ? `AIの提案（${changed.join("・")}）`
      : "AIの提案";
    s.screen = "selected";
    if (changes.action === "reseed") {
      this.regenerate(s, "reseed", { note });
      return tell("同じ条件で、別の声を作っています…");
    }
    if (changes.action === "undo") {
      if (!d.history.length) return tell("戻せる変更はありません。");
      d.undo();
      return tell("前の声と読み上げ設定に戻しました。");
    }
    if (changes.action === "finish") {
      s.screen = "settings";
      return tell("読み上げ設定を確かめて、登録してください。");
    }
    if (changes.action !== "update")
      return tell("どこを変えたいか、もう一度伝えてください。");
    if (changes.caption) {
      this.regenerate(s, "reshape", {
        caption: changes.caption,
        reading,
        trial: changes.trialText,
        label,
        note,
      });
      return tell(
        `声の説明を「${safe(changes.caption, 200)}」に変えて、同じseedで作り直しています…`,
      );
    }
    const settingsChanged = d.changeSettings({ ...d.settings, ...reading });
    if (changes.trialText || settingsChanged)
      this.tryLine(s, changes.trialText ?? d.trialBase(), label, { note });
    tell(
      settingsChanged
        ? `${changed.join("・")}を変えました。試聴を作っています…`
        : "試聴を作っています…",
    );
  }

  launchSteps(s) {
    return s.provider.steps ?? 40;
  }
  queue(s, candidates) {
    for (const c of candidates) c.file = `${c.label}.wav`;
    s.request = this.scheduler.add({
      session: s,
      candidates,
      signal: s.controller.signal,
      onChange: () => this.progress(s),
    });
  }
  progress(s) {
    if (!s.ended) void this.publish(s);
  }
  // A candidate is made from its description, through Engine's queue as a
  // preview: live lines go first.
  makeCandidate(s, candidate, { signal, onStart }) {
    return this.engine.preview(
      candidate.sample,
      s.draft.candidateVoice(candidate),
      {
        registrationId: `designer-${s.id}`,
        fixedSeed: true,
        provider: s.provider,
        signal,
        onStart,
      },
    );
  }
  // The chosen voice made again, from its description as it is now with its
  // seed, or from what it was made from with another seed. It takes its turn
  // with everyone's candidates.
  regenerate(s, kind, { caption, reading, trial, label, note } = {}) {
    const candidate = s.draft.derive(kind, caption);
    candidate.file = `${candidate.label}-${candidate.title.slice(2)}.wav`;
    s.screen = "selected";
    s.notice =
      kind === "reseed"
        ? "同じ条件で、別の声を作っています…"
        : "声の説明を変えて、同じseedで作り直しています…";
    s.regen = this.scheduler.add({
      session: s,
      candidates: [candidate],
      signal: s.controller.signal,
      onChange: (request) => {
        if (s.ended) return;
        if (!request.active && !request.handled) {
          request.handled = true;
          if (candidate.status === "done") {
            s.draft.adopt(candidate);
            if (caption) s.draft.setCaption(caption, "typed");
            if (reading) s.draft.settings = { ...s.draft.settings, ...reading };
            if (trial || (reading && Object.keys(reading).length))
              this.tryLine(
                s,
                trial ?? s.draft.trialBase(),
                label ?? "AIの提案",
                {
                  note,
                },
              );
            s.notice = [
              ...(note ? [note] : []),
              `${candidate.title}ができました。「前に戻す」で元の声に戻せます。`,
            ].join("\n");
          } else if (candidate.status === "failed")
            s.notice = `声を作り直せませんでした（${safe(candidate.error, 100)}）。元の声のままです。`;
        }
        void this.publish(s);
      },
    });
  }
  // A line heard with the chosen candidate as its reference and the reading
  // settings, as a line in the game: the candidate itself stays as it is.
  tryLine(s, text, label, { note } = {}) {
    const d = s.draft;
    const voice = d.trialVoice();
    const reference = d.selected.wav;
    const controller = new AbortController();
    const run = { label, text, controller, started: false };
    s.trialRun = run;
    d.trial = null;
    Promise.resolve()
      .then(() =>
        this.engine.preview(text, voice, {
          registrationId: `designer-${s.id}`,
          fixedSeed: true,
          candidateWav: reference,
          provider: s.provider,
          signal: AbortSignal.any([s.controller.signal, controller.signal]),
          onStart: () => {
            run.started = true;
            if (!s.ended) void this.publish(s);
          },
        }),
      )
      .then(
        (wav) => {
          if (s.trialRun !== run || s.ended) return;
          d.trial = { id: randomBytes(4).toString("hex"), label, text, wav };
          s.notice = [
            ...(note ? [note] : []),
            `「${label}」を試聴できます（trial.wav）。登録する声は${d.selected.title}のままです。`,
          ].join("\n");
        },
        (error) => {
          if (s.trialRun !== run || s.ended) return;
          s.notice = `試聴音声を作れませんでした（${safe(error?.message, 100)}）。`;
        },
      )
      .finally(() => {
        if (s.trialRun === run) s.trialRun = null;
        if (!s.ended) void this.publish(s);
      });
  }
  // The chosen WAV and the settings go to the registration /bridge voice
  // uses: nothing is generated again, and a failure leaves the voice the
  // character had.
  register(s) {
    const d = s.draft;
    const character = this.store.config.characters.find(
      (c) => c.id === s.characterId,
    );
    check(character?.enabled, "キャラが見つかりません", 404);
    const base = d.registration();
    const wav = d.selected.wav;
    const { orderId, done } = this.engine.chatVoices.design(
      character,
      {
        enabled: () => true,
        run: async (task, valid) => {
          valid();
          return wav;
        },
      },
      { base, mode: "reference", reservation: s.id },
    );
    this.discord.quietJobs?.add(orderId);
    s.registering = orderId;
    s.notice = "";
    done
      .catch(() => {})
      .then(() => {
        s.registering = false;
        const job = this.store.voiceCommands.get(orderId);
        if (s.ended) return;
        if (job?.status === "completed") {
          s.registeredVoice = this.store.config.voiceProfiles.find(
            (v) =>
              v.id ===
              this.store.config.characters.find((c) => c.id === s.characterId)
                ?.voiceProfileId,
          );
          void this.end(s, "registered");
        } else {
          s.notice = `登録できませんでした：${safe(this.explain(String(job?.reason ?? "")), 300)} 声は前のままです。もう一度「この声と設定を登録」を押せます。`;
          void this.publish(s);
        }
      });
  }

  // Ends a design and lets go of what it holds: candidates waiting or being
  // made, trials, the WAVs, the name and its place among the designs.
  end(s, reason, show = true) {
    if (s.ended) return Promise.resolve();
    s.ended = reason;
    this.scheduler.stop(s.request);
    this.scheduler.stop(s.regen);
    s.controller.abort(new Error("声づくりを終了しました"));
    this.clearTimer(s.timer);
    this.sessions.delete(s.id);
    this.engine.chatVoices.release(s.characterId, s.id);
    s.draft = null;
    return show ? this.publish(s) : Promise.resolve();
  }
  endAll(reason) {
    return Promise.all(
      [...this.sessions.values()].map((s) => this.end(s, reason)),
    );
  }
  close() {
    this.closed = true;
    const ended = this.endAll("closed");
    this.scheduler.close();
    return ended;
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

  // The sounds a screen offers, each named as the screen names it.
  sounds(s) {
    const d = s.draft;
    if (!d) return [];
    if (s.screen === "compare")
      return (d.group?.candidates ?? [])
        .filter((c) => c.status === "done" && c.wav)
        .map((c) => ({ key: c.id, name: c.file, wav: c.wav }));
    if (
      ["selected", "adjust", "style", "settings"].includes(s.screen) &&
      d.selected
    )
      return [
        { key: d.selected.id, name: d.selected.file, wav: d.selected.wav },
        ...(d.trial
          ? [{ key: d.trial.id, name: "trial.wav", wav: d.trial.wav }]
          : []),
      ];
    return [];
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
    const voice = s.registeredVoice;
    const content = {
      registered: `**${name}** の声を登録しました。${voice ? `（声の名前：${safe(voice.name, 80)}・話す速度 ${voice.speed}）` : ""}\nVTTで **${name}** として発言すると、この声で読み上げます。試しに \`（喜び）こんにちは！\` のように、感情を付けて発言してみてください。`,
      cancelled: `**${name}** の声づくりをやめました。声は${s.remake ? "前のまま" : "登録していません"}です。`,
      expired: `最後の操作から${Math.round(this.ttlMs / 60000)}分たったので、**${name}** の声づくりを終了しました。声は${s.remake ? "前のまま" : "登録していません"}です。もう一度 \`/bridge design\` で始められます。`,
      reconnect: `Discord Botが接続し直したため、**${name}** の声づくりを終了しました。声は${s.remake ? "前のまま" : "登録していません"}です。`,
      closed: `Bridge Miniを終了するため、**${name}** の声づくりを終了しました。`,
      failed: `**${name}** の声づくりを終了しました。`,
    }[s.ended];
    return { content, components: [] };
  }
  // The screen as it is now, with the buttons it allows.
  screen(s) {
    const d = s.draft;
    const name = safe(s.name, 100);
    const verb = s.remake ? "作り直す" : "作る";
    const id = (action, arg) =>
      `dz:${s.id}:${s.version}:${action}${arg === undefined ? "" : `:${arg}`}`;
    const busy = this.busy(s);
    const generating = this.generating(s);
    const cancel = button(id("cancel"), "取消", {
      style: 4,
      disabled: !!s.registering,
    });
    const style = d.settings.style
      ? safe(d.settings.style, 100)
      : "既定（指定なし）";
    const lines = [];
    let rows = [];
    switch (s.screen) {
      case "aiProposal": {
        const { mode, changes } = s.proposal;
        const labels = {
          caption: "声の説明",
          style: "普段の話し方",
          sample: "試聴台詞",
          sampleStyle: "試聴時の演技",
          speed: "話す速度",
          trialText: "今回だけの試聴台詞",
        };
        const actions = {
          reseed: "同じ条件で別の声を作る",
          undo: "前の声と設定に戻す",
          finish: "読み上げ設定の確認へ進む",
        };
        const fields = Object.entries(labels).filter(
          ([key]) => changes[key] !== undefined,
        );
        lines.push("**AIの提案**", safe(changes.explanation));
        if (changes.caption && mode === "adjust")
          lines.push(`変更前の声の説明：${safe(d.selected.caption, 240)}`);
        for (const [key, label] of fields)
          lines.push(`${label}：${safe(changes[key], 240)}`);
        if (actions[changes.action]) lines.push(actions[changes.action]);
        rows = [
          row(
            ...(fields.length || actions[changes.action]
              ? [
                  button(
                    id("aiApply"),
                    mode === "design" ? "この条件で進む" : "提案を反映",
                    { style: 1 },
                  ),
                ]
              : []),
            button(id("aiDiscard"), "戻る"),
            cancel,
          ),
        ];
        break;
      }
      case "start":
        lines.push(
          `**${name}の声を${verb}**`,
          `${name}はどんな声ですか？`,
          "例：透明感のある少し高めの声。柔らかく、芯がある。",
          ...(d.caption ? [`今の説明：${safe(d.caption)}`] : []),
        );
        rows = [
          row(
            button(id("typed"), "声の説明を入力", { style: 1, disabled: busy }),
            button(id("choices"), "選択肢から作る", { disabled: busy }),
            ...(this.ai
              ? [button(id("aiInput"), "AIにキャラを説明", { disabled: busy })]
              : []),
            ...(d.caption
              ? [button(id("keep"), "この説明で次へ", { disabled: busy })]
              : []),
            cancel,
          ),
        ];
        break;
      case "pitch":
        lines.push(
          `**${name}の声を${verb}** — 選択肢から作る（1/2）`,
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
          `**${name}の声を${verb}** — 選択肢から作る（2/2）`,
          `声の高さ：${VOICE_PITCHES.find((p) => p.id === s.pitch)?.label}`,
          "響きを選んでください。",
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
      case "confirm":
        lines.push(
          `**${name}の声を${verb}** — 生成前の確認`,
          `声の説明：${safe(d.caption)}`,
          `普段の話し方：${style}`,
          `試聴の話し方：${d.sampleStyle ? safe(d.sampleStyle, 100) : "なし（普段の話し方）"}`,
          `試聴台詞：${safe(d.sample, 200)}`,
          ...(d.seed || (this.tuning().cfg && d.cfgScaleVoice !== null)
            ? [
                `詳細設定：候補Aのseed ${d.seed ?? "自動"}${this.tuning().cfg ? `／声の説明CFG ${d.cfgScaleVoice ?? "既定"}` : ""}`,
              ]
            : []),
          "",
          "候補は、声の説明・試聴台詞・話し方・速度をそろえ、seedだけを変えて作ります。",
          "待ち時間を含めて約60秒を目安に、完成した分から試聴できます。時間がかかる場合は1案で終了します。",
        );
        rows = [
          row(
            button(id("gen", 2), "2案を生成（標準）", {
              style: 1,
              disabled: busy,
            }),
            button(id("gen", 1), "1案だけ", { disabled: busy }),
            button(id("gen", 3), "最大3案", { disabled: busy }),
            ...(this.ai
              ? [
                  button(id("aiInput"), "AIに条件の修正を頼む", {
                    disabled: busy,
                  }),
                ]
              : []),
          ),
          row(
            button(id("editCaption"), "声の説明を編集"),
            button(id("editTrial"), "試聴条件を編集"),
            button(id("designAdvanced"), "詳細設定"),
            button(id("back"), "戻る"),
            cancel,
          ),
        ];
        break;
      case "compare": {
        const group = d.group;
        const done = group.candidates.filter((c) => c.status === "done").length;
        const total = group.candidates.length;
        lines.push(
          generating
            ? `**${name}の声を比較中**（${done} / ${total} 完了）`
            : `**${name}の声の候補**（${done} / ${total} 完了）`,
          `声の説明：${safe(group.candidates[0].caption, 200)}`,
          ...group.candidates.map(
            (c) =>
              `${c.title}：${
                c.status === "done"
                  ? `▶ 添付の ${c.file}`
                  : c.status === "failed"
                    ? `生成できませんでした（${safe(c.error, 80)}）`
                    : STATUS[c.status]
              }`,
          ),
        );
        if (s.request?.skipped && !generating)
          lines.push(
            `${
              done
                ? `候補${group.candidates
                    .filter((c) => c.status === "done")
                    .map((c) => c.label)
                    .join("・")}が完成しました。`
                : ""
            }次の候補は時間の目安を超えそうなので、今回は${done}案で終了しました。`,
          );
        lines.push(
          generating
            ? "完成した候補から選べます。選ぶと、残りの生成を止めます。"
            : "聴き比べて、使う候補を選んでください。選んでも、まだ登録しません。",
        );
        rows = [
          row(
            ...group.candidates.map((c) =>
              button(id("pick", c.label), `${c.label}を選択`, {
                style: 1,
                disabled: c.status !== "done" || busy,
              }),
            ),
          ),
          row(
            ...(generating
              ? [button(id("stopRest"), "残りの生成を止める")]
              : [
                  ...(total < DESIGNER.maxCount
                    ? [
                        button(id("addOne"), "もう1案だけ追加", {
                          disabled: busy,
                        }),
                      ]
                    : []),
                  button(id("regroup"), "別の候補を生成", { disabled: busy }),
                  button(id("conditions"), "調整する", { disabled: busy }),
                  ...(d.previousGroup
                    ? [
                        button(id("prevGroup"), "前の組に戻す", {
                          disabled: busy,
                        }),
                      ]
                    : []),
                ]),
          ),
          row(cancel),
        ];
        break;
      }
      case "selected":
      case "adjust":
      case "style":
      case "settings": {
        const c = d.selected;
        const heard = [
          `▶ ${c.file}：${c.title}の声（試聴台詞「${safe(c.sample, 60)}」）`,
          ...(d.trial
            ? [
                `▶ trial.wav：${safe(d.trial.label, 30)}「${safe(d.trial.text, 80)}」`,
              ]
            : []),
        ];
        if (s.screen === "selected") {
          lines.push(
            `**${name}の声** — ${c.title}を選択中（まだ登録していません）`,
            `声の説明：${safe(c.caption, 200)}`,
            `話す速度：${d.settings.speed}／普段の話し方：${style}`,
            ...heard,
          );
          rows = [
            row(
              // With the AI, a wish replaces the buttons of 調整する, as in
              // the plan; they come back once the AI could not answer.
              ...(!this.ai || s.aiFailed
                ? [button(id("adjust"), "調整する", { disabled: busy })]
                : []),
              ...(this.ai
                ? [button(id("aiInput"), "希望を伝える", { disabled: busy })]
                : []),
              button(id("trialLine"), "別のセリフで試す", { disabled: busy }),
            ),
            row(
              ...TRIAL_ACTS.map((a) =>
                button(id("act", a.id), a.label, { disabled: busy }),
              ),
            ),
            row(
              button(id("undo"), "前に戻す", {
                disabled: busy || !d.history.length,
              }),
              ...(d.group
                ? [button(id("compare"), "比較に戻る", { disabled: busy })]
                : []),
              button(id("settings"), "読み上げ設定へ", {
                style: 1,
                disabled: busy,
              }),
              cancel,
            ),
          ];
        } else if (s.screen === "adjust") {
          lines.push(
            `**${name}の声** — ${c.title}を調整`,
            `話す速度：${d.settings.speed}（${V5_SPEED.min}〜${V5_SPEED.max}、0.05ずつ）`,
            `普段の話し方：${style}`,
            `声の説明：${safe(c.caption, 200)}`,
            "速さと話し方は、今の声のまま試聴します。高さ・響きを変えるか別の声にすると、声を作り直します。",
            ...heard,
          );
          rows = [
            row(
              button(id("speed", "up"), "少し速く", {
                disabled: busy || !canStepSpeed(d.settings.speed, "up"),
              }),
              button(id("speed", "down"), "少し遅く", {
                disabled: busy || !canStepSpeed(d.settings.speed, "down"),
              }),
              button(id("speed", "reset"), "標準の速さ", {
                disabled: busy || d.settings.speed === 1,
              }),
            ),
            row(
              button(id("reshape"), "声の高さ・響きを変える", {
                disabled: busy,
              }),
              button(id("style"), "話し方を変える", { disabled: busy }),
              button(id("reseed"), "同じ条件で別の声", { disabled: busy }),
            ),
            row(button(id("back"), "戻る")),
          ];
        } else if (s.screen === "style") {
          lines.push(
            `**${name}の声** — 話し方を変える`,
            `今の普段の話し方：${style}`,
            "発言の冒頭で演技を指定したときは、その発言だけ演技が優先されます。",
            ...heard,
          );
          rows = [
            row(
              ...STYLE_PRESETS.map((p) =>
                button(id("preset", p.id), p.label, {
                  style: d.settings.style === p.style ? 1 : 2,
                  disabled: busy,
                }),
              ),
            ),
            row(
              button(id("styleNone"), "既定に戻す", {
                disabled: busy || !d.settings.style,
              }),
              button(id("styleFree"), "自由に入力", { disabled: busy }),
              button(id("back"), "戻る"),
            ),
          ];
        } else {
          const cfg = CFG_KEYS.map(
            (k) =>
              `${CFG_LABELS[k].replace(/CFG$/, "")} ${d.settings[k] ?? "既定"}`,
          ).join("／");
          lines.push(
            `**読み上げ設定** — ${c.title}`,
            `声の名前：${d.settings.name ? safe(d.settings.name, 100) : "（登録するときに自動で付けます）"}`,
            `普段の話し方：${style}`,
            `話す速度：${d.settings.speed}`,
            ...(this.tuning().steps
              ? [
                  `生成ステップ数：${d.settings.v5Steps ?? `起動設定（${this.launchSteps(s)}）`}`,
                ]
              : []),
            ...(this.tuning().cfg ? [`CFG：${cfg}`] : []),
            ...(this.untuned() ? [this.untuned()] : []),
            `「この声と設定を登録」で、${c.title}の声（${c.file}）とこの設定を登録します。試した演技やセリフは登録しません。`,
            ...heard,
          );
          rows = [
            row(
              button(id("basic"), "基本設定", { disabled: busy }),
              ...(this.tuning().cfg
                ? [button(id("advanced"), "詳細設定", { disabled: busy })]
                : []),
            ),
            row(
              button(id("tryNormal"), "通常の台詞で試す", { disabled: busy }),
              button(id("tryActed"), "演技タグ付きで試す", { disabled: busy }),
            ),
            row(
              button(id("back"), "前に戻る", { disabled: busy }),
              button(id("register"), "この声と設定を登録", {
                style: 3,
                disabled: busy,
              }),
              cancel,
            ),
          ];
        }
        break;
      }
    }
    const status = s.aiRequest
      ? "⏳ AIの提案を待っています…"
      : s.registering
        ? "⏳ 登録しています…"
        : s.trialRun
          ? s.trialRun.started
            ? "⏳ 試聴音声を生成中…"
            : "⏳ 試聴音声の順番待ち…"
          : s.regen?.active
            ? `⏳ ${s.regen.candidates[0].status === "generating" ? "声を生成中…" : "声の生成の順番待ち…"}`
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
}
