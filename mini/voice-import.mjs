// Registering a voice made outside Mini: a .tvoice (Voice Package v1, from
// the browser designer) attached to /bridge import or to a post that
// mentions the bot. Both ways check the file the same way, show the one who
// ran /bridge join the reference, and register it only when they confirm.
import { randomUUID } from "node:crypto";
import { check } from "../src/contracts.mjs";
import { readLimited } from "../src/provider.mjs";
import {
  JSON_LIMIT,
  PACKAGE_EXTENSIONS,
  PACKAGE_LIMIT,
  parseVoicePackage,
  unpack,
} from "../src/voice-package.mjs";
import { normalizeName } from "./identity.mjs";

// An attachment is fetched from the URL Discord gave for it, and from
// nowhere else: no redirect is followed, and no more than the limit is read.
async function download(file, limit, fetchImpl) {
  check(file.size > 0 && file.size <= limit, "添付ファイルのサイズが不正です");
  let url;
  try {
    url = new URL(file.url);
  } catch {
    check(false, "Discordの添付ファイルを指定してください");
  }
  check(
    url.origin === "https://cdn.discordapp.com" &&
      url.pathname.startsWith("/attachments/") &&
      !url.username &&
      !url.password,
    "Discordの添付ファイルを指定してください",
  );
  try {
    const response = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return await readLimited(response, limit);
  } catch {}
  check(
    false,
    "添付を取得できませんでした。サイズと有効期限を確認し、もう一度添付してください",
  );
}

// /bridge import: a .tvoice in file, or, as before, voice.json in file and
// its WAV in wav.
export async function receive(options, fetchImpl = fetch) {
  return receiveFiles(
    options.getAttachment("file", true),
    options.getAttachment("wav"),
    fetchImpl,
  );
}

export async function receiveFiles(file, wav, fetchImpl = fetch) {
  check(
    wav || PACKAGE_EXTENSIONS.test(file.name ?? ""),
    "`.tvoice` ファイルを添付してください",
  );
  const bytes = await download(
    file,
    wav ? JSON_LIMIT : PACKAGE_LIMIT,
    fetchImpl,
  );
  const pair = wav
    ? [bytes, await download(wav, PACKAGE_LIMIT, fetchImpl)]
    : await unpack(bytes);
  return parseVoicePackage(...pair);
}

function target(config, name) {
  const matches = config.characters.filter(
    (c) => normalizeName(c.displayName) === name,
  );
  check(
    matches.length <= 1,
    "同名のキャラが複数います。名前を確認してください",
  );
  const character = matches[0] ?? null;
  check(!character || character.enabled, "キャラが無効です");
  return {
    character,
    voice:
      config.voiceProfiles.find((v) => v.id === character?.voiceProfileId) ??
      null,
  };
}

// The record of each import outlives the short-lived log of chat commands.
// A row without a voice profile is one to recover from, never proof that an
// import succeeded.
export class VoiceImports {
  constructor(engine, log) {
    this.engine = engine;
    this.log = log;
    const db = (this.db = engine.store.db);
    db.exec(`CREATE TABLE IF NOT EXISTS voice_imports (
 referenceId TEXT PRIMARY KEY, packageId TEXT NOT NULL, digest TEXT NOT NULL,
 sha256 TEXT NOT NULL, characterId TEXT NOT NULL, profileId TEXT
 )`);
    for (const row of db
      .prepare("SELECT * FROM voice_imports WHERE profileId IS NULL")
      .all())
      this.recover(row);
  }
  // A reference saved for an import that never reached a voice is hidden
  // and taken out of the store; the voice the character had stays.
  recover(row) {
    const { references, store } = this.engine;
    if (store.config.voiceProfiles.some((v) => v.voiceId === row.referenceId))
      return;
    references.hidden.add(row.referenceId);
    try {
      const entry = references.store?.entries()[row.referenceId];
      if (entry) {
        references.store.wav(row.referenceId, row.sha256);
        references.store.forget(row.referenceId, row.sha256);
      }
    } catch {
      this.log(
        "未完了の参照音声を隔離しました。voices フォルダを確認してください",
      );
    }
  }
  // What a confirmation shows: the character the voice goes to (by the
  // file's name unless another is given), and what that character has now.
  preview(pkg, override) {
    const name = normalizeName(override || pkg.name);
    check(
      name && name.length <= 200 && !/[<>\x00-\x1f\x7f]/.test(name),
      "キャラ名が不正です",
    );
    const snapshot = structuredClone(target(this.engine.store.config, name));
    const provider = structuredClone(this.engine.config.provider);
    return { pkg, name, snapshot, provider };
  }
  // Whether this file's voice is the one the character has now. A packageId
  // seen with other contents is refused.
  registered(pkg, character) {
    const rows = this.db
      .prepare("SELECT * FROM voice_imports WHERE packageId=?")
      .all(pkg.packageId);
    check(
      rows.every((r) => r.digest === pkg.digest),
      "同じ packageId で中身が違うファイルです。ブラウザで書き出し直してください",
    );
    return (
      !!character &&
      rows.some(
        (r) =>
          r.profileId &&
          r.characterId === character.id &&
          r.profileId === character.voiceProfileId,
      )
    );
  }
  // Registers a confirmed preview. authorize() throws when the one who
  // confirmed may no longer; it is asked again before every step, with the
  // character and the connection as they were shown. onOrder hears the
  // registration's job ID as soon as there is one.
  async commit({ pkg, name, snapshot, provider }, authorize, onOrder) {
    const { store, chatVoices, references } = this.engine;
    const verify = () => {
      authorize();
      store.compare(this.engine.config.provider, provider);
      store.compare(target(store.config, name), snapshot);
    };
    verify();
    check(
      snapshot.character || store.config.characters.length < 500,
      "キャラの登録上限です",
      409,
    );
    const character = snapshot.character ?? {
      id: randomUUID(),
      displayName: name,
      enabled: true,
      voiceProfileId: null,
      bindings: [],
    };
    if (this.registered(pkg, character)) return "この声は登録済みです";
    const referenceId = "import-" + randomUUID();
    const imported = {
      referenceId,
      transcript: pkg.transcript,
      verify,
      begin: () => {
        this.db
          .prepare("INSERT INTO voice_imports VALUES (?,?,?,?,?,NULL)")
          .run(
            referenceId,
            pkg.packageId,
            pkg.digest,
            pkg.sha256,
            character.id,
          );
      },
      save: (config, voice) => {
        if (!snapshot.character) config.characters.push(character);
        this.db
          .prepare("UPDATE voice_imports SET profileId=? WHERE referenceId=?")
          .run(voice.id, referenceId);
      },
    };
    const { orderId, done } = chatVoices.design(
      character,
      { run: () => pkg.wav },
      { base: pkg.base, imported },
    );
    onOrder?.(orderId);
    references.hidden.add(referenceId);
    try {
      await done;
      const job = store.voiceCommands.get(orderId);
      check(
        job?.status === "completed",
        "登録できませんでした。接続とキャラの設定を確かめて、もう一度取り込んでください",
        409,
      );
      return "声を登録しました";
    } finally {
      const row = this.db
        .prepare("SELECT * FROM voice_imports WHERE referenceId=?")
        .get(referenceId);
      if (row?.profileId) references.hidden.delete(referenceId);
      else if (row) this.recover(row);
    }
  }
}
