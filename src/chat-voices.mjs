import { randomUUID } from "node:crypto";
import {
  canonical,
  check,
  resolveCharacter,
  voiceSchema,
} from "./contracts.mjs";
import { AUDIO_LIMIT, hasReferenceVoice } from "./provider.mjs";
import { currentVoiceConstraints } from "./voice-constraints.mjs";
import {
  NEW_VOICE_DEFAULTS,
  V5_SAMPLE_STYLE,
  newVoiceSeed,
  remakeVoice,
  voiceConfirmation,
} from "./voice-defaults.mjs";

export function voiceCommand(text) {
  const trimmed = text.trim();
  for (const [prefix, kind] of [
    ["（ブリッジ声登録）", "register"],
    ["（ブリッジ声削除）", "delete"],
    ["（ブリッジ声解除）", "delete"],
  ]) {
    if (trimmed.startsWith(prefix))
      return { kind, caption: trimmed.slice(prefix.length).trim() };
  }
  return null;
}
const running = (job) =>
  job &&
  ["queued", "generating", "designing", "registering"].includes(job.status);

// The words a reference registered says: the line it was heard with. Drama 3
// reads them beside the recording; v5 is not given what it would read as a
// tag or a break.
export function referenceTranscript(sample, irodoriV5) {
  return irodoriV5
    ? sample?.replace(
        /[<>\r\n\t]/g,
        (c) => ({ "<": "「", ">": "」" })[c] ?? " ",
      )
    : sample;
}

export class ChatVoices {
  constructor(engine) {
    this.engine = engine;
    this.store = engine.store;
    this.records = this.store.voiceCommands;
    this.tasks = new Map();
    this.closed = false;
    // Names someone is designing a voice for in Bridge Mini's conversation,
    // by character ID: no other registration starts for them meanwhile.
    this.reservations = new Map();
    // speakingStyle(caption, line, signal), when Bridge Mini has an LLM for
    // it, gives the way of speaking a v5 voice registered from a chat
    // command is made with, or nothing for the default.
    this.speakingStyle = null;
  }
  reserve(characterId, holder) {
    check(
      !this.reservations.has(characterId),
      "このキャラは、ほかの人が声づくりの最中です。終わってからもう一度実行してください",
      409,
    );
    this.records.assertIdle(characterId);
    this.reservations.set(characterId, holder);
  }
  release(characterId, holder) {
    if (this.reservations.get(characterId) === holder)
      this.reservations.delete(characterId);
  }
  changed() {
    this.engine.notify("characters.changed");
  }
  accept(event, key, fingerprint, command) {
    check(!this.closed, "アプリ終了中です", 503);
    const { engine, store, records } = this;
    const job = {
      id: randomUUID(),
      kind: command.kind,
      status: "queued",
      created: Date.now(),
    };
    let character, voice;
    const targeted =
      event.kind === "dialogue" &&
      engine.config.allowedChannels.includes(event.channel) &&
      engine.config.allowedKinds.includes(event.kind);
    if (!targeted || !engine.config.chatVoiceRegistrationEnabled) {
      job.status = "ignored";
      job.reason = targeted
        ? "チャットによる声登録・削除は無効です"
        : "対象外チャネル・種別です";
    } else {
      character = resolveCharacter(store.config, event);
      if (!character && command.kind === "register") {
        try {
          character = store.discover(event).character;
        } catch (error) {
          if (!error.status) throw error;
          job.status = "failed";
          job.reason =
            "キャラを登録できません。登録上限と設定を管理画面で確認してください。";
          job.detail = error.message;
        }
      }
      job.characterId = character?.id;
      if (job.status !== "failed") {
        if (
          !character &&
          command.kind === "delete" &&
          (event.speaker.id || (event.speaker.tokenId && event.speaker.sceneId))
        ) {
          job.status = command.caption ? "failed" : "completed";
          job.reason = command.caption
            ? "声削除コマンドの後には文字を付けないでください"
            : "声は未設定です";
        } else if (!character) {
          job.status = "failed";
          job.reason = "発言キャラを特定できません";
        } else if (
          command.kind === "register" &&
          (records.busy(character.id) || this.reservations.has(character.id))
        ) {
          job.status = "rejected";
          job.reason = "処理中のため追加の登録は受け付けませんでした";
        } else {
          try {
            if (command.kind === "delete") {
              check(
                !command.caption,
                "声削除コマンドの後には文字を付けないでください",
              );
              job.status = "completed";
            } else {
              check(
                command.caption,
                "声の説明を入力してもう一度登録してください",
              );
              check(
                character.enabled,
                "キャラが無効です。Playerで有効にしてください",
              );
              check(
                engine.config.provider.type !== "mock",
                "モックでは参照音声を登録できません",
              );
              check(
                !engine.degraded,
                "TTSが不調です。管理画面で確認してください",
              );
              check(
                store.config.voiceProfiles.length < 500,
                "登録上限です。管理画面で確認してください",
              );
              check(
                engine.pendingMessages() < 30,
                "生成キューが満杯です。少し待って再試行してください",
              );
              check(
                engine.audioBytes() +
                  (engine.pendingMessages() + 1) * AUDIO_LIMIT <=
                  engine.maxAudioBytes,
                "音声保管容量が不足しています。少し待って再試行してください",
              );
              const stamp = new Date().toISOString();
              // v5 makes a character's voice again from the description
              // with the seed and the settings it has.
              const current =
                engine.config.provider.irodoriV5 &&
                store.config.voiceProfiles.find(
                  (v) => v.id === character.voiceProfileId,
                );
              voice = {
                ...NEW_VOICE_DEFAULTS,
                seed: newVoiceSeed(),
                ...(current ? remakeVoice(current) : {}),
                id: randomUUID(),
                name:
                  current?.name ??
                  `${character.displayName.slice(0, 150)}の声 ${stamp} ${job.id.slice(0, 8)}`,
                caption: command.caption,
              };
              // A v5 voice is made and read with one way of speaking: the
              // one it has, or the default. One registered at once has it
              // written for its description instead (run()).
              if (engine.config.provider.irodoriV5) {
                voice.style ??= voice.sampleStyle ?? V5_SAMPLE_STYLE;
                delete voice.sampleStyle;
              }
              voiceSchema(voice);
            }
          } catch (error) {
            if (!error.status) throw error;
            job.status = "failed";
            job.reason = error.message;
          }
        }
      }
    }
    let seq;
    store.change((config) => {
      seq = store.recordInside(key, fingerprint, job.id, job.status);
      if (job.kind === "delete" && job.status === "completed" && character) {
        records.cancel(character.id, "声削除により中断しました", false);
        config.characters.find((c) => c.id === character.id).voiceProfileId =
          null;
      }
      const existing = character && records.states()[character.id];
      const keepRunning =
        existing &&
        records.busy(character.id) &&
        job.status !== "queued" &&
        job.status !== "completed";
      records.write(job, job.status !== "ignored" && !keepRunning);
      if (keepRunning) {
        const current = records.get(existing.operationId);
        if (running(current)) records.write({ ...current, note: job.reason });
      }
    });
    if (job.status !== "ignored") this.changed();
    if (job.kind === "delete" && job.status === "completed" && character) {
      this.reconcile();
      for (const order of engine.orders.values())
        if (
          order.characterId === character.id &&
          ["queued", "synthesizing", "ready"].includes(order.status)
        )
          engine.skip(order);
    }
    if (job.status === "queued") {
      const task = {
        job,
        character: structuredClone(character),
        voice,
        provider: structuredClone(engine.config.provider),
        controller: new AbortController(),
        designer: this.designer?.enabled() ? this.designer : null,
      };
      this.tasks.set(job.id, task);
      task.promise = this.run(task).finally(() => this.tasks.delete(job.id));
      // Shutdown also waits for rejected tasks before closing SQLite.
      task.promise.catch((error) => {
        engine.lastError = error.message;
      });
    }
    return {
      http: job.status === "queued" ? 202 : 200,
      orderId: job.id,
      orderSeq: seq,
      status: job.status,
      ...(job.reason ? { reason: job.reason } : {}),
    };
  }
  // Starts a voice design that no chat command asked for: Bridge Mini
  // registers what its design heard. The caller's designer is used whether
  // or not designs for chat commands are enabled. Throws when it cannot start.
  // mode is the form Bridge's design opens with, for v5. reservation is the
  // holder that reserved the name, if one did. imported registers a voice
  // from a file (mini/voice-import.mjs): it names the reference and its
  // words, records the import with the job, checks it is still wanted at
  // each step, and saves the character it is for. done settles when the
  // registration has ended, however it ended.
  design(
    character,
    designer,
    { caption = "", base, mode, reservation, imported } = {},
  ) {
    const { engine, store, records } = this;
    check(!this.closed, "アプリ終了中です", 503);
    check(designer, "声づくりを開始できません", 503);
    check(character?.enabled, "キャラが無効です");
    check(caption || base, "声の説明を入力してください");
    check(
      engine.config.chatVoiceRegistrationEnabled,
      "チャットによる声登録・削除は無効です",
      409,
    );
    check(
      engine.config.provider.type !== "mock",
      "モックでは参照音声を登録できません",
    );
    check(!engine.degraded, "TTSが不調です", 503);
    check(store.config.voiceProfiles.length < 500, "登録上限です", 409);
    check(engine.pendingMessages() < 30, "生成キューが満杯です", 429);
    check(
      !this.reservations.has(character.id) ||
        this.reservations.get(character.id) === reservation,
      "このキャラは、ほかの人が声づくりの最中です。終わってからもう一度実行してください",
      409,
    );
    records.assertIdle(character.id);
    const job = {
      id: randomUUID(),
      kind: "register",
      status: "queued",
      created: Date.now(),
      characterId: character.id,
    };
    // Remaking a voice from its current settings keeps its seed.
    const voice = {
      ...NEW_VOICE_DEFAULTS,
      seed: newVoiceSeed(),
      ...structuredClone(base ?? {}),
      id: randomUUID(),
      name:
        (engine.config.provider.irodoriV5 && base?.name) ||
        `${character.displayName.slice(0, 150)}の声 ${new Date().toISOString()} ${job.id.slice(0, 8)}`,
      ...(caption ? { caption } : {}),
    };
    voiceSchema(voice);
    store.transaction(() => {
      imported?.begin();
      records.write(job);
    });
    this.changed();
    const task = {
      job,
      character: structuredClone(character),
      voice,
      provider: structuredClone(engine.config.provider),
      controller: new AbortController(),
      designer,
      designMode: mode,
      imported,
    };
    this.tasks.set(job.id, task);
    task.promise = this.run(task).finally(() => this.tasks.delete(job.id));
    task.promise.catch((error) => {
      engine.lastError = error.message;
    });
    return { orderId: job.id, done: task.promise };
  }
  valid(task) {
    task.imported?.verify();
    task.controller.signal.throwIfAborted();
    check(
      !this.closed && running(this.records.get(task.job.id)),
      "登録を中断しました",
      409,
    );
    check(
      this.store.config.chatVoiceRegistrationEnabled &&
        canonical(this.engine.config.provider) === canonical(task.provider),
      "設定変更で中断しました",
      409,
    );
  }
  async run(task) {
    const { engine, records, store } = this;
    let stage = "generate";
    const waitTimer = setTimeout(() => {
      if (records.get(task.job.id)?.status === "queued") {
        records.update(task.job.id, {
          status: "failed",
          reason: "生成待機の期限が切れました。もう一度登録してください。",
        });
        task.controller.abort(new Error("生成待機の期限切れ"));
        this.changed();
      }
    }, 180000);
    waitTimer.unref();
    try {
      // A voice registered without the form is heard with the confirmation of
      // the model it is made for; the form saves the line it was last heard
      // with.
      if (!task.designer)
        task.voice.sample = voiceConfirmation(
          (
            await currentVoiceConstraints(
              task.provider,
              engine.options.fetchImpl ?? fetch,
            )
          ).family,
        );
      // A v5 voice registered at once is made with the way of speaking it is
      // read with, written for its description: the one it had may name
      // another voice's age or sex. Without one from the LLM, the default.
      if (!task.designer && task.provider.irodoriV5) {
        this.valid(task);
        task.voice.style =
          (await this.speakingStyle?.(
            task.voice.caption,
            task.voice.sample,
            task.controller.signal,
          )) || V5_SAMPLE_STYLE;
      }
      this.valid(task);
      const wav = task.designer
        ? await task.designer.run(task, () => this.valid(task))
        : await engine.preview(task.voice.sample, task.voice, {
            registrationId: task.job.id,
            provider: task.provider,
            signal: task.controller.signal,
            onStart: () => {
              clearTimeout(waitTimer);
              this.valid(task);
              records.update(task.job.id, { status: "generating" });
              this.changed();
            },
          });
      this.valid(task);
      const audio = task.designer ? null : engine.saveAudio(wav);
      // A design heard with a reference, the voice it started from or one
      // picked for it, keeps that reference: the voice then speaks as it was
      // heard, and only its settings are saved. Registering what was heard as
      // a new reference would make each remake a copy of a copy. A voice
      // without one, made from a description, registers what was heard.
      if (!task.designer || !hasReferenceVoice(task.voice.voiceId)) {
        stage = "register";
        task.referenceId = task.imported?.referenceId ?? `chat-${task.job.id}`;
        records.update(task.job.id, {
          status: "registering",
          referenceId: task.referenceId,
        });
        this.changed();
        await engine.references.register({
          provider: task.provider,
          voiceId: task.referenceId,
          wav,
          // An imported voice is registered with the words its file says
          // its reference speaks.
          transcript:
            task.imported?.transcript ??
            referenceTranscript(task.voice.sample, task.provider.irodoriV5),
          wait: true,
          signal: task.controller.signal,
          before: () => {
            this.valid(task);
            check(store.config.voiceProfiles.length < 500, "登録上限です", 409);
          },
        });
        this.valid(task);
        task.voice.voiceId = task.referenceId;
      }
      stage = "save";
      store.change((config) => {
        this.valid(task);
        // An import adds the character it names, if new, in this change.
        task.imported?.save(config, task.voice);
        const current = config.characters.find(
          (c) => c.id === task.character.id,
        );
        check(
          current && current.enabled,
          "キャラが無効または削除済みです",
          409,
        );
        store.compare(current, task.character);
        check(config.voiceProfiles.length < 500, "登録上限です", 409);
        config.voiceProfiles.push(task.voice);
        current.voiceProfileId = task.voice.id;
        records.write({
          ...records.get(task.job.id),
          status: "completed",
          reason: "",
          note: "",
          unplayed: !task.designer && !engine.accepting,
        });
      });
      this.changed();
      stage = "play";
      if (
        !task.designer &&
        !this.closed &&
        engine.accepting &&
        records.get(task.job.id)?.status === "completed"
      )
        engine.publishVoiceConfirmation(
          task.character,
          audio,
          task.voice.sample,
        );
    } catch (error) {
      const detail = String(error.message).slice(0, 1000);
      if (stage === "play")
        engine.lastError = `声は登録済みですが確認音声を配信できませんでした: ${detail}`;
      else {
        const reason =
          stage === "generate"
            ? task.designer
              ? "Discordでの声づくりを終了しました。Botの接続・権限・TTSを確認し、必要ならVTTから再度登録してください。"
              : "音声を生成できませんでした。TTSの状態を確認して再試行してください。"
            : stage === "register"
              ? "参照音声を登録できませんでした。管理画面で確認してください。"
              : "声の設定を保存できませんでした。管理画面で確認してください。";
        const job = records.update(task.job.id, {
          status: "failed",
          reason,
          detail,
          ...(task.referenceId ? { referenceId: task.referenceId } : {}),
        });
        if (!job && task.referenceId) {
          store.transaction(() => {
            const old = records.get(task.job.id);
            if (old)
              records.write(
                { ...old, referenceId: task.referenceId, detail },
                false,
              );
          });
        }
        this.changed();
      }
    } finally {
      clearTimeout(waitTimer);
      await task.designFinish?.(records.get(task.job.id));
    }
  }
  reconcile() {
    for (const task of this.tasks.values()) {
      if (!running(this.records.get(task.job.id)))
        task.controller.abort(new Error("登録を中断しました"));
    }
  }
  cancel(reason) {
    this.store.transaction(() => this.records.cancel(null, reason));
    this.reconcile();
    this.changed();
  }
  shutdown() {
    this.closed = true;
    this.cancel("アプリ終了で中断しました。もう一度登録してください。");
  }
  async drain() {
    await Promise.allSettled([...this.tasks.values()].map((t) => t.promise));
  }
}
