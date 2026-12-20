import { currentVoiceConstraints } from "../src/voice-constraints.mjs";
import { check, hash, sampleText, voiceSchema } from "../src/contracts.mjs";
import { AUDIO_LIMIT, hasReferenceVoice } from "../src/provider.mjs";
import {
  newVoiceSeed,
  V5_SAMPLE_STYLE,
  VOICE_DESIGN_TIP,
  voiceConfirmation,
} from "../src/voice-defaults.mjs";
import { V5_SPEED, withoutLineStyle } from "../src/irodori-v5.mjs";
import { encodeOggOpus, loadOpus } from "../src/audio-format.mjs";

const row = (...components) => ({ type: 1, components });
const button = (custom_id, label, disabled = false, style = 2) => ({
  type: 2,
  custom_id,
  label,
  disabled,
  style,
});
const nameField = ["name", "声の名前", 200];
const captionField = ["caption", "声の説明", 1000];
const speedField = ["speed", "話す速度（0.5〜2）", 10];
const sampleField = ["sample", "試聴するセリフ", 500];
const seedField = ["seed", "seed（0〜9223372036854775807）", 19];
const basic = [nameField, captionField, speedField, sampleField];
// v5 has two forms of design. One makes the voice's reference: what it is
// made from is asked for, and the line heard last becomes the reference.
// The other keeps the reference and changes how lines are read with it.
const v5Forms = {
  reference: {
    source: [captionField, ["sampleStyle", "試聴の話し方", 200], sampleField],
    advanced: [
      seedField,
      ["cfgScaleVoice", "声の説明CFG（空欄または0〜10）", 10],
    ],
    trial: [["trialText", "別のセリフ", 500]],
  },
  settings: {
    basic: [
      nameField,
      ["style", "普段の話し方（発言全体の演技）", 200],
      ["speed", `話す速度（${V5_SPEED.min}〜${V5_SPEED.max}）`, 10],
      ["v5Steps", "生成ステップ数（1〜100）", 3],
    ],
    advanced: [
      ["cfgScaleText", "本文CFG（空欄または0〜10）", 10],
      ["cfgScaleSpeaker", "参照音声CFG（空欄または0〜10）", 10],
      ["cfgScaleStyle", "発言全体の演技CFG（空欄または0〜10）", 10],
      ["cfgScaleTag", "文中のタグCFG（空欄または0〜10）", 10],
    ],
  },
};
const advanced = [
  seedField,
  ["steps", "生成ステップ数（1〜100）", 3],
  ["cfgScaleText", "テキストCFG（空欄または0〜10）", 10],
  ["cfgScaleCaption", "説明CFG（空欄または0〜10）", 10],
  ["cfgScaleSpeaker", "参照音声CFG（空欄または0〜10）", 10],
  // A choice of off and on, not a text field.
  ["emotionBoost", "感情ブースト", 0],
];
const safe = (value) =>
  String(value)
    .replace(/[\\`*_~|<>@]/g, "")
    .slice(0, 1000);
const DEFAULT_SAMPLE = "これからこの声でお話しします。";
// Drama 3 takes a voice, a seed and the text, the description at its head.
const drama = (s) => s.constraints?.family === "drama3";
const v5 = (s) => Boolean(s.task.provider?.irodoriV5);
// Whether a v5 field is one the model takes: DeNA's PDD distillations take
// neither the step count nor the guidance's scales. Until the model is read,
// every field is offered.
const tunable =
  (s) =>
  ([key]) =>
    !(key === "v5Steps" && s.constraints?.steps === false) &&
    !(key.startsWith("cfgScale") && s.constraints?.cfg === false);
// What a v5 model leaves out, for the message, or "" when it takes both.
function untuned(s) {
  const out = [
    ...(s.constraints?.steps === false ? ["生成ステップ数"] : []),
    ...(s.constraints?.cfg === false ? ["効き具合（CFG）"] : []),
  ];
  return out.length ? `このモデルでは、${out.join("と")}は使いません。` : "";
}

// The bot and Engine live in the same process. Only Discord UI events cross
// the network; neither a public Bridge URL nor an interaction webhook is used.
export class VoiceDesign {
  constructor({
    client,
    engine,
    settings,
    report = () => {},
    ttl = 600000,
    // When given, only these advanced settings are offered (Bridge Mini).
    advancedKeys,
    // Designs open at once. others() counts designs made elsewhere that
    // share the limit (Bridge Mini's /bridge design).
    limit = 4,
    others = () => 0,
  }) {
    Object.assign(this, {
      client,
      engine,
      settings,
      report,
      ttl,
      advancedKeys,
      limit,
      others,
    });
    this.sessions = new Map();
    this.closed = false;
    this.listener = (interaction) => {
      if (interaction.customId?.startsWith("vd:"))
        void this.handle(interaction);
    };
    client.on("interactionCreate", this.listener);
  }
  id(s, action) {
    return `vd:${s.task.job.id}:${s.version}:${action}`;
  }
  validate(s) {
    check(
      !this.closed && this.sessions.get(s.task.job.id) === s,
      "このフォームは期限切れです",
      409,
    );
    s.valid();
    const current = this.settings();
    check(
      current.enabled &&
        current.guildId === s.guildId &&
        current.channelId === s.channelId,
      "声デザイン設定が変更されました",
      409,
    );
  }
  // What the message says first and its first row of buttons: v5's two forms
  // each say what their confirmation does.
  heading(s, disabled) {
    const name = safe(s.task.character.displayName);
    if (s.mode === "settings")
      return {
        content: `**${name}の声の設定** — 候補 ${s.candidate}\n声はそのままです。保存しても声は替わりません。\n${safe(s.notice)}\n声の名前：${safe(s.voice.name)}`,
        buttons: [
          button(this.id(s, "basic"), "基本設定", disabled),
          ...(s.constraints?.cfg === false
            ? []
            : [button(this.id(s, "advanced"), "効き具合（CFG）", disabled)]),
        ],
        confirm: "この設定で保存",
      };
    if (s.mode === "reference") {
      const remake = this.engine.config.voiceProfiles.some(
        (v) => v.id === s.task.character.voiceProfileId,
      );
      // A saved reference picked here is used as it is.
      const picked = hasReferenceVoice(s.voice.voiceId);
      return {
        content: `**${name}の声を${remake ? "作り直す" : "作る"}** — 候補 ${s.candidate}\n${picked ? `保存済みの声（${safe(s.voice.voiceId)}）で試聴しています。決めると、この声を使います。` : `「この声に決める」で、この候補が${name}の声になります。`}\n${safe(s.notice)}\n声の名前：${safe(s.voice.name)}${picked ? "" : `\n説明：${safe(s.voice.caption).slice(0, 700)}`}`,
        buttons: [
          button(this.id(s, "source"), "入力を編集", disabled),
          button(this.id(s, "advanced"), "詳細設定", disabled),
          button(this.id(s, "reroll"), "別の候補を聴く", disabled),
          button(this.id(s, "refs0"), "保存済みの声から選ぶ", disabled),
          button(this.id(s, "voices0"), "ほかのキャラの声を使う", disabled),
        ],
        confirm: "この声に決める",
      };
    }
    return {
      content: `**${name}の声づくり** — 候補 ${s.candidate}\n${safe(s.notice)}\n声の名前：${safe(s.voice.name)}\n説明：${safe(s.voice.caption).slice(0, 700)}`,
      buttons: [
        button(this.id(s, "basic"), "基本設定", disabled),
        button(this.id(s, "advanced"), "詳細設定", disabled),
        button(this.id(s, "voices0"), "既存の声", disabled),
        button(this.id(s, "refs0"), "参照音声", disabled),
      ],
      confirm: "この声に決定",
    };
  }
  payload(s, replaceAudio = false) {
    const disabled = s.busy || s.done;
    const heading = this.heading(s, disabled);
    const data = {
      content: heading.content,
      allowedMentions: { parse: [] },
      components: s.done
        ? []
        : [
            row(...heading.buttons),
            ...(s.mode === "reference"
              ? [
                  row(
                    button(
                      this.id(s, "trial"),
                      "別のセリフで試す",
                      disabled || !s.wav,
                    ),
                  ),
                ]
              : []),
            row(
              // Saving a setting regenerates at once; this shows only when
              // that generation failed, to try it again.
              ...(s.dirty && !disabled
                ? [button(this.id(s, "generate"), "もう一度生成", false, 1)]
                : []),
              button(
                this.id(s, "confirm"),
                heading.confirm,
                disabled || !s.wav || s.dirty,
                3,
              ),
              button(this.id(s, "cancel"), "取消", s.done, 4),
            ),
          ],
    };
    if (s.voice.emotionBoost && !drama(s) && !v5(s))
      data.content += "\n感情ブースト：オン";
    if (s.constraints?.fixedSteps != null)
      data.content += "\nSmall-MF：4ステップ固定・CFGは使用しません。";
    if (v5(s) && untuned(s)) data.content += `\n${untuned(s)}`;
    if (drama(s))
      data.content +=
        "\nDrama 3：速度・ステップ数・CFG・感情ブーストは使いません。";
    // Without a reference, what is heard last becomes the voice's reference,
    // whose way of speaking Drama 3 gives every line.
    if (drama(s) && !hasReferenceVoice(s.voice.voiceId))
      data.content +=
        "\n最後に試聴した話し方が、この声の話し方になります。抑揚のあるセリフで試聴してください。";
    // With one, the reference gives the voice and the way of speaking, and
    // Drama 3 is not given the description.
    else if (drama(s))
      data.content +=
        "\n参照音声があるので、声の説明は使いません。説明から作り直すときは「新しく作る」を使ってください。";
    if (!s.done && s.audioStatus)
      data.content += `\n\n**${s.audioStatus}**\n受付：<t:${Math.floor(s.audioStarted / 1000)}:R>`;
    if (replaceAudio || s.done) {
      data.attachments = [];
      if (replaceAudio && s.upload && !s.done)
        data.files = [
          { attachment: s.upload, name: `preview-${s.candidate}.${s.format}` },
        ];
    }
    return data;
  }
  async publish(s, replaceAudio = false) {
    if (!s.message) return;
    // A cancellation may arrive while an upload is in flight. Serialize edits
    // and render at send time so the final disabled message always wins.
    const work = (s.publishTail ?? Promise.resolve())
      .catch(() => {})
      .then(() => s.message.edit(this.payload(s, replaceAudio)));
    s.publishTail = work;
    await work;
  }
  async open(task, valid) {
    check(
      !this.closed && this.client.isReady(),
      "Discord Botに接続してください",
      503,
    );
    check(
      this.sessions.size + this.others() < this.limit,
      `声づくりは同時に${this.limit}件までです`,
      429,
    );
    const config = this.settings();
    check(
      config.enabled && config.channelId,
      "声デザイン用チャンネルを設定してください",
      409,
    );
    // A voice remade from one saved before starts from the line it was heard
    // with; the line is the form's own until the voice is confirmed.
    const { sample, ...voice } = structuredClone(task.voice);
    const s = {
      task,
      valid,
      guildId: config.guildId,
      channelId: config.channelId,
      voice,
      // v5's form: the settings form only for a voice with a reference.
      mode: task.provider?.irodoriV5
        ? task.designMode === "settings" && hasReferenceVoice(voice.voiceId)
          ? "settings"
          : "reference"
        : null,
      // The words of the voice's reference, kept by the settings form.
      savedSample: sample,
      sample: sample ?? DEFAULT_SAMPLE,
      // A voice without a saved line starts from the model's, chosen once the
      // model is known, until the line is edited.
      defaultSample: sample == null,
      version: 0,
      candidate: 0,
      busy: true,
      dirty: true,
      notice: "試聴音声を準備しています…",
      audioStatus: "⏳ 音声の生成準備中…",
      audioStarted: Date.now(),
      wav: null,
      upload: null,
    };
    if (s.mode === "reference") {
      s.sample = voiceConfirmation("irodori-v5");
      s.voice.sampleStyle = V5_SAMPLE_STYLE;
      s.defaultSample = false;
    }
    this.sessions.set(task.job.id, s);
    // Attach a rejection handler immediately, even while the first post is pending.
    const result = new Promise((resolve, reject) => {
      s.resolve = resolve;
      s.reject = reject;
    });
    result.catch(() => {});
    s.abort = () => {
      s.done = true;
      s.reject(new Error("声づくりを中断しました"));
    };
    task.controller.signal.addEventListener("abort", s.abort, { once: true });
    s.timer = setTimeout(
      () => task.controller.abort(new Error("声づくりの期限が切れました")),
      this.ttl,
    );
    s.timer.unref();
    task.designFinish = async (job) => {
      s.done = true;
      clearTimeout(s.timer);
      task.controller.signal.removeEventListener("abort", s.abort);
      this.sessions.delete(task.job.id);
      s.wav = s.upload = null;
      s.notice =
        job?.status === "completed"
          ? s.mode === "settings"
            ? "この設定を保存しました。"
            : "この声を登録しました。"
          : "声づくりを終了しました。必要ならVTTから再度登録してください。";
      try {
        await this.publish(s);
      } catch {
        this.report("声づくりの終了表示を更新できませんでした");
      }
    };
    try {
      this.validate(s);
      const channel = await this.client.channels.fetch(s.channelId);
      check(
        channel?.guildId === s.guildId && channel.type === 0,
        "専用テキストチャンネルが見つかりません",
        409,
      );
      this.validate(s);
      s.message = await channel.send(this.payload(s));
      this.validate(s);
      s.operating = true;
      try {
        s.referenceChoices = (
          await this.engine.references.list(
            task.provider,
            task.controller.signal,
          )
        )
          .filter((v) => !s.mode || (hasReferenceVoice(v.id) && !v.no_ref))
          .map((v) => ({ label: v.id, value: v.id }));
      } catch {
        s.referenceChoices = [];
        this.report("参照音声一覧を取得できませんでした");
      }
      this.validate(s);
      await this.generate(s);
      s.operating = false;
      return await result;
    } catch (error) {
      s.reject(error);
      throw error;
    }
  }
  async generate(s) {
    this.validate(s);
    s.busy = true;
    s.dirty = true;
    s.published = false;
    s.version++;
    if (!s.trialText) s.wav = null;
    s.upload = null;
    s.notice = "音声ができるまでお待ちください。";
    s.audioStatus = "⏳ 生成待ち…";
    s.audioStarted = Date.now();
    this.engine.store.voiceCommands.update(s.task.job.id, {
      status: "generating",
    });
    this.engine.notify("characters.changed");
    try {
      await this.refreshConstraints(s);
      if (s.defaultSample)
        s.sample =
          s.constraints?.family === "irodori-v5" || drama(s)
            ? voiceConfirmation(s.constraints.family)
            : DEFAULT_SAMPLE;

      await this.publish(s, true);
      this.validate(s);
      const previewVoice = structuredClone(s.voice);
      const designing =
        s.mode === "reference" &&
        !hasReferenceVoice(previewVoice.voiceId) &&
        !s.trialText;
      if (designing && previewVoice.sampleStyle)
        previewVoice.style = previewVoice.sampleStyle;
      const wav = await this.engine.preview(
        s.trialText || this.previewLine(s),
        previewVoice,
        {
          registrationId: s.task.job.id,
          fixedSeed: Boolean(s.mode),
          candidateWav:
            s.trialText && !hasReferenceVoice(s.voice.voiceId)
              ? s.wav
              : undefined,
          provider: s.task.provider,
          signal: s.task.controller.signal,
          onStart: () => {
            this.validate(s);
            s.audioStatus = "⚙️ 音声を生成中…";
            void this.publish(s).catch(() =>
              this.report("生成中の表示を更新できませんでした"),
            );
          },
        },
      );
      this.validate(s);
      check(wav.length <= AUDIO_LIMIT, "試聴音声が大きすぎます", 413);
      let upload = wav,
        format = "wav";
      if (wav.length > 8 * 1024 * 1024) {
        const Opus = await loadOpus();
        check(Opus, "音声を短くして再試行してください", 413);
        upload = encodeOggOpus(wav, Opus, 64000);
        format = "ogg";
      }
      this.validate(s);
      if (!s.trialText) s.wav = wav;
      s.upload = upload;
      s.format = format;
      if (!s.trialText) s.candidate++;
      s.audioStatus = null;
      s.notice = s.trialText
        ? "別のセリフの確認用音声です。確定すると元の候補を登録します。"
        : "試聴できます。";
      s.busy = false;
      s.dirty = false;
      await this.publish(s, true);
      s.published = true;
    } catch (error) {
      if (!s.trialText) s.wav = null;
      s.upload = null;
      s.dirty = true;
      s.busy = false;
      s.audioStatus = "⚠️ 生成・配信に失敗しました。再試行できます。";
      s.notice =
        "生成・配信できませんでした。TTSとBotの権限を確認して、［もう一度生成］を押してください。";
      this.report(s.notice);
      this.validate(s);
      await this.publish(s, true);
    }
    this.validate(s);
    this.engine.store.voiceCommands.update(s.task.job.id, {
      status: "designing",
    });
    this.engine.notify("characters.changed");
  }
  // The settings form is heard with the words of the voice's reference, less
  // a delivery for the whole line, which would hide the voice's usual one.
  previewLine(s) {
    if (s.mode !== "settings") return s.sample;
    return (
      withoutLineStyle(s.sample) ||
      withoutLineStyle(voiceConfirmation("irodori-v5"))
    );
  }
  async refreshConstraints(s) {
    s.constraints = await currentVoiceConstraints(
      s.task.provider,
      this.engine.options.fetchImpl,
    );
  }
  basicFields(s) {
    return drama(s) ? basic.filter(([key]) => key !== "speed") : basic;
  }
  advancedFields(s) {
    const fields =
      s.constraints?.fixedSteps != null || drama(s)
        ? advanced.slice(0, 1)
        : advanced;
    // A form holds five fields at most: the boost shows only where the keys
    // shown are chosen, as Mini chooses them without the step count.
    return this.advancedKeys
      ? fields.filter(([key]) => this.advancedKeys.includes(key))
      : fields.filter(([key]) => key !== "emotionBoost");
  }
  fields(s, kind) {
    const forms = s.mode
      ? Object.fromEntries(
          Object.entries(v5Forms[s.mode])
            .map(([name, fields]) => [name, fields.filter(tunable(s))])
            .filter(([, fields]) => fields.length),
        )
      : { basic: this.basicFields(s), advanced: this.advancedFields(s) };
    check(Object.hasOwn(forms, kind), "未対応の操作です");
    return forms[kind];
  }
  modal(s, kind) {
    return {
      custom_id: this.id(s, `${kind}Save`),
      title: {
        basic: s.mode ? "基本設定" : "声の基本設定",
        advanced: s.mode === "settings" ? "効き具合（CFG）" : "詳細設定",
        source: "入力を編集",
        trial: "別のセリフで試す",
      }[kind],
      components: [
        // What a voice is made from: the tip goes first, under Discord's notice.
        ...(kind === "source" ? [{ type: 10, content: VOICE_DESIGN_TIP }] : []),
        ...this.fields(s, kind).map(([key, label, max_length]) =>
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
                    { label: "オフ", value: "off", default: !s.voice[key] },
                    { label: "オン", value: "on", default: !!s.voice[key] },
                  ],
                },
              }
            : row({
                type: 4,
                custom_id: key,
                label,
                style:
                  ["caption", "style", "sampleStyle", "trialText"].includes(
                    key,
                  ) ||
                  (s.mode && key === "sample")
                    ? 2
                    : 1,
                // A voice made from its description needs one.
                required:
                  !key.startsWith("cfg") &&
                  key !== "style" &&
                  key !== "sampleStyle" &&
                  !(s.mode && key === "sample") &&
                  (key !== "caption" || s.mode === "reference"),
                max_length,
                value: String(
                  key === "trialText"
                    ? (s.trialText ?? "")
                    : key === "sample"
                      ? s.sample
                      : (s.voice[key] ??
                        (key === "v5Steps"
                          ? (s.task.provider.steps ?? 40)
                          : "")),
                ),
              }),
        ),
      ],
    };
  }
  edit(s, interaction, kind) {
    const voice = structuredClone(s.voice);
    let sample = s.sample;
    for (const [key] of this.fields(s, kind)) {
      if (key === "emotionBoost") {
        // Off is no key at all, as a voice made without the boost has none.
        if (interaction.fields.getStringSelectValues(key)[0] === "on")
          voice.emotionBoost = true;
        else delete voice.emotionBoost;
        continue;
      }
      const value = interaction.fields.getTextInputValue(key).trim();
      if (key === "sample")
        sample = value || (s.mode ? voiceConfirmation("irodori-v5") : "");
      else if ((key.startsWith("cfg") || key === "style") && !value)
        delete voice[key];
      else if (
        ["speed", "steps", "v5Steps"].includes(key) ||
        key.startsWith("cfg")
      ) {
        check(value !== "", "数値を入力してください");
        voice[key] = Number(value);
        if (key === "speed" && s.mode)
          check(
            voice.speed >= V5_SPEED.min && voice.speed <= V5_SPEED.max,
            `話す速度は${V5_SPEED.min}〜${V5_SPEED.max}で指定してください（速すぎるとセリフの最後が切れます）`,
          );
      } else voice[key] = value;
    }
    // What the voice is made from is heard again from the description, even
    // after a saved reference was picked.
    if (s.mode === "reference") {
      check(voice.caption, "声の説明を入力してください");
      voice.voiceId = "none";
    }
    voiceSchema(voice);
    check(sampleText(sample, Boolean(s.mode)), "試聴セリフが不正です");
    if (hash(voice) === hash(s.voice) && sample === s.sample) return;
    if (sample !== s.sample) s.defaultSample = false;
    s.voice = voice;
    s.sample = sample;
    this.dirty(s);
  }
  dirty(s) {
    s.trialText = null;
    s.version++;
    s.audioStatus = null;
    s.dirty = true;
    s.published = false;
    s.wav = s.upload = null;
    s.notice = "設定変更済み・未生成";
  }
  voiceChoices(s) {
    const profiles = this.engine.config.voiceProfiles;
    if (!s.mode) return profiles.map((v) => ({ label: v.name, value: v.id }));
    return this.engine.config.characters
      .filter((c) => c.id !== s.task.character.id)
      .flatMap((c) => {
        const voice = profiles.find((v) => v.id === c.voiceProfileId);
        return voice && hasReferenceVoice(voice.voiceId)
          ? [{ label: c.displayName, value: voice.id }]
          : [];
      });
  }
  selectionModal(s, kind, page) {
    const list =
      kind === "voices" ? this.voiceChoices(s) : (s.referenceChoices ?? []);
    const size = 23;
    check(
      Number.isInteger(page) &&
        page >= 0 &&
        page < Math.max(1, Math.ceil(list.length / size)),
      "ページが不正です",
    );
    const options = list.slice(page * size, (page + 1) * size).map((v) => ({
      label: safe(v.label).slice(0, 100) || "声",
      value: hash(v.value),
    }));
    if (page > 0)
      options.push({ label: "前の候補を見る", value: `page-${page - 1}` });
    if ((page + 1) * size < list.length)
      options.push({ label: "次の候補を見る", value: `page-${page + 1}` });
    if (!options.length)
      options.push({
        label: "候補がありません（変更せず閉じる）",
        value: "none",
      });
    return {
      custom_id: this.id(s, `${kind}Select`),
      title: `${kind === "voices" ? "既存の声" : "参照音声"}を選ぶ（${page + 1}ページ）`,
      components: [
        {
          type: 18,
          label: "声を選び、送信すると設定に反映します",
          description: "閉じる・キャンセルでは設定も試聴音声も変わりません。",
          component: {
            type: 3,
            custom_id: "choice",
            placeholder: "選んでください",
            options,
          },
        },
      ],
    };
  }
  async handle(i) {
    try {
      const [, id, version, action] = i.customId.split(":");
      // Closing a paging prompt must also work after the draft expires.
      if (action === "closePicker") {
        await i.deferUpdate();
        await i.deleteReply();
        return;
      }
      const s = this.sessions.get(id);
      check(s, "このフォームは期限切れです。VTTから再度登録してください", 409);
      this.validate(s);
      check(
        i.guildId === s.guildId && i.channelId === s.channelId && i.user?.id,
        "このチャンネルでは操作できません",
        403,
      );
      if (
        [
          "basic",
          "advanced",
          "generate",
          "confirm",
          "cancel",
          "source",
          "sourceSave",
          "reroll",
          "trial",
          "trialSave",
          "basicSave",
          "advancedSave",
        ].includes(action)
      )
        check(
          i.message?.id === s.message?.id,
          "元の声づくりメッセージから操作してください",
          403,
        );
      check(
        String(s.version) === version && !s.done,
        "古いフォームです。元のメッセージから操作し直してください",
        409,
      );
      check(
        (!s.busy && !s.operating) || action === "cancel",
        "処理中です。完了をお待ちください",
        409,
      );
      if (["basic", "advanced", "source", "trial"].includes(action)) {
        await this.refreshConstraints(s);
        await i.showModal(this.modal(s, action));
        return;
      }
      // v5's settings form keeps the voice's reference.
      if (/^(voices|refs)(\d+|Select)$/.test(action))
        check(s.mode !== "settings", "未対応の操作です");
      if (/^(voices|refs)\d+$/.test(action)) {
        const [, kind, page] = /^(voices|refs)(\d+)$/.exec(action);
        await i.showModal(this.selectionModal(s, kind, Number(page)));
        return;
      }
      // Lock before the first await: simultaneous clicks must not both proceed.
      s.busy = true;
      s.operating = true;
      try {
        await i.deferReply({ flags: 64 });
        this.validate(s);
        check(String(s.version) === version, "別の操作で更新されました", 409);
        if (action === "cancel") {
          s.task.controller.abort(new Error("参加者が取り消しました"));
        } else if (action === "confirm") {
          check(
            s.wav && !s.dirty && s.published,
            "音声ができてから押してください",
            409,
          );
          s.task.voice = structuredClone(s.voice);
          // The voice keeps the line it was heard with: a voice made from a
          // description registers this recording, whose words these are.
          // The settings form leaves the reference, and so its words.
          if (s.mode !== "settings") s.task.voice.sample = s.sample;
          else if (s.savedSample != null) s.task.voice.sample = s.savedSample;
          if (s.constraints?.fixedSteps != null) {
            s.task.voice.steps = 4;
            for (const key of [
              "cfgScaleText",
              "cfgScaleCaption",
              "cfgScaleSpeaker",
            ])
              delete s.task.voice[key];
          }
          s.notice = "この候補を登録中です…";
          await this.publish(s);
          this.validate(s);
          s.done = true;
          s.resolve(s.wav);
        } else if (action === "reroll") {
          check(
            s.mode === "reference" && s.voice.caption.trim(),
            "声の説明を入力してください",
          );
          s.voice.seed = newVoiceSeed();
          s.voice.voiceId = "none";
          this.dirty(s);
          await this.generate(s);
        } else if (action === "trialSave") {
          check(s.mode === "reference" && s.wav, "候補を生成してください");
          const text = i.fields.getTextInputValue("trialText").trim();
          check(sampleText(text, true), "試聴は500文字以内です");
          s.trialText = text;
          await this.generate(s);
        } else if (action === "generate") {
          check(
            s.dirty,
            "設定は変更されていません。聴き直す場合は音声の再生ボタンを押してください",
            409,
          );
          await this.generate(s);
        } else if (
          ["basicSave", "advancedSave", "sourceSave"].includes(action)
        ) {
          const previous = s.constraints;
          await this.refreshConstraints(s);
          check(
            previous?.fixedSteps === s.constraints.fixedSteps &&
              previous?.family === s.constraints.family,
            "TTSモデルが変更されました。設定フォームを開き直してください",
            409,
          );
          this.edit(s, i, action.slice(0, -4));
          // A changed setting is heard at once; an unchanged one leaves the
          // published candidate as it is.
          if (s.dirty) await this.generate(s);
        } else if (action === "voicesSelect" || action === "refsSelect") {
          const value = i.fields.getStringSelectValues("choice")[0];
          if (value === "none") {
            await i.deleteReply();
            return;
          }
          if (/^page-\d+$/.test(value)) {
            const kind = action === "voicesSelect" ? "voices" : "refs";
            const page = Number(value.slice(5));
            // Discord does not allow opening another modal from a modal submit.
            // A dismissible button opens the next page without changing the draft.
            this.selectionModal(s, kind, page);
            await i.editReply({
              content: "設定はまだ変わっていません。続きの候補を開けます。",
              components: [
                row(
                  button(this.id(s, `${kind}${page}`), "候補の続きを開く"),
                  button(this.id(s, "closePicker"), "閉じる"),
                ),
              ],
              allowedMentions: { parse: [] },
            });
            return;
          }
          if (action === "voicesSelect") {
            const voice = this.engine.config.voiceProfiles.find(
              (v) => hash(v.id) === value,
            );
            check(voice, "声が見つかりません");
            s.voice = { ...structuredClone(voice), id: s.task.voice.id };
            // v5 keeps the words of the reference picked with it.
            if (s.mode) {
              delete s.voice.sample;
              s.sample = voice.sample ?? voiceConfirmation("irodori-v5");
              s.defaultSample = false;
            }
          } else {
            const voices = await this.engine.references.list(
              s.task.provider,
              s.task.controller.signal,
            );
            this.validate(s);
            const selected = voices.find((v) => hash(v.id) === value);
            check(selected, "参照音声が見つかりません");
            s.voice = { ...s.voice, voiceId: selected.id };
          }
          voiceSchema(s.voice);
          this.dirty(s);
          await this.generate(s);
        } else check(false, "未対応の操作です");
        await i.editReply({
          content: "受け付けました。元の声づくりメッセージをご確認ください。",
          components: [],
          allowedMentions: { parse: [] },
        });
      } finally {
        s.operating = false;
        if (!s.done) s.busy = false;
      }
    } catch (error) {
      const content = error.status
        ? error.message
        : "操作できませんでした。元のメッセージから再試行してください。";
      try {
        if (i.deferred || i.replied)
          await i.editReply({
            content,
            components: [],
            allowedMentions: { parse: [] },
          });
        else
          await i.reply({ content, flags: 64, allowedMentions: { parse: [] } });
      } catch {
        this.report("声づくりの操作結果を返信できませんでした");
      }
    }
  }
  cancel() {
    for (const s of this.sessions.values())
      s.task.controller.abort(new Error("Discord設定変更または終了"));
  }
  close() {
    this.closed = true;
    this.client.off("interactionCreate", this.listener);
    this.cancel();
  }
}
