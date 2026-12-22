// Keeps a model in the origin private file system (OPFS): downloads it, or
// copies a file the player chose, checking its size and SHA-256 against the
// pinned model as the bytes go by. A model counts as kept only once its
// marker (<file>.ok, holding the SHA-256) is written after the check, so a
// download cut short is never taken for the model. The browser keeps one
// model at a time: keeping another takes away what the folder held.
import { Sha256 } from "./sha256.js";
import { MODELS, modelById } from "./model.js";

const DIR = "models";
const PROGRESS_STEP = 16 * 1024 * 1024;
let abort = null;

const post = (msg) => self.postMessage(msg);
const fail = (code, message) => Object.assign(new Error(message), { code });

async function dir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create: true });
}

async function readMarker(d, model) {
  try {
    const f = await (await d.getFileHandle(`${model.file}.ok`)).getFile();
    return JSON.parse(await f.text());
  } catch {
    return null;
  }
}

async function fileSize(d, name) {
  try {
    return (await (await d.getFileHandle(name)).getFile()).size;
  } catch {
    return 0;
  }
}

// kept: the id of the checked model the folder holds; partial: the id of a
// model whose file is there but not checked (a download cut short); held:
// the bytes of every file in the folder.
async function status() {
  if (!navigator.storage?.getDirectory)
    return { supported: false, kept: null, partial: null };
  const d = await dir();
  let kept = null,
    partial = null;
  for (const m of MODELS) {
    const size = await fileSize(d, m.file);
    if (!size) continue;
    const marker = await readMarker(d, m);
    if (
      size === m.bytes &&
      marker?.sha256 === m.sha256 &&
      marker?.bytes === m.bytes
    )
      kept ??= m.id;
    else partial ??= m.id;
  }
  let held = 0;
  for await (const h of d.values())
    if (h.kind === "file") held += (await h.getFile()).size;
  let estimate = null;
  try {
    estimate = await navigator.storage.estimate();
  } catch {}
  return {
    supported: true,
    kept,
    partial,
    held,
    quota: estimate?.quota ?? null,
    usage: estimate?.usage ?? null,
  };
}

async function removeModel(d, model) {
  for (const name of [`${model.file}.ok`, model.file])
    try {
      await d.removeEntry(name);
    } catch {}
}

// Empties the folder: every model, its marker, and what a cut download left.
async function removeAll(d) {
  const names = [];
  for await (const name of d.keys()) names.push(name);
  for (const name of names)
    try {
      await d.removeEntry(name, { recursive: true });
    } catch {}
}

async function writeMarker(d, model) {
  const h = await d.getFileHandle(`${model.file}.ok`, { create: true });
  const a = await h.createSyncAccessHandle();
  try {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        sha256: model.sha256,
        bytes: model.bytes,
        revision: model.revision,
        savedAt: new Date().toISOString(),
      }),
    );
    a.truncate(0);
    a.write(bytes, { at: 0 });
    a.flush();
  } finally {
    a.close();
  }
}

// Takes the bytes of a reader, hashes them, and writes them to the model's
// file when keep is true. Throws unless they are the pinned model.
async function take(reader, model, keep, phase, signal) {
  const d = keep ? await dir() : null;
  let handle = null;
  if (keep) {
    const st = await status();
    if (st.quota !== null && st.usage !== null) {
      // What the folder holds is given back before the model is written.
      const free = st.quota - st.usage + st.held;
      if (free < model.bytes + 64 * 1024 * 1024)
        throw fail(
          "storage",
          `ブラウザの保存領域が足りません（空き ${(free / 1e9).toFixed(2)} GB、必要 ${(model.bytes / 1e9).toFixed(2)} GB）。保存せずに手元の GGUF を選ぶこともできます`,
        );
    }
    await removeAll(d);
    const fh = await d.getFileHandle(model.file, { create: true });
    try {
      handle = await fh.createSyncAccessHandle();
    } catch {
      throw fail(
        "locked",
        "別のタブがモデルを使っています。ほかのタブを閉じてからやり直してください",
      );
    }
  }
  const hash = new Sha256();
  let done = 0,
    reported = 0;
  try {
    for (;;) {
      if (signal.aborted) throw fail("aborted", "中止しました");
      const { value, done: end } = await reader.read();
      if (end) break;
      if (done + value.length > model.bytes)
        throw fail("checksum", "ファイルの大きさがモデルと違います");
      hash.update(value);
      if (handle) handle.write(value, { at: done });
      done += value.length;
      if (done - reported >= PROGRESS_STEP) {
        reported = done;
        post({ type: "progress", phase, done, total: model.bytes });
      }
    }
    post({ type: "progress", phase, done, total: model.bytes });
    if (done !== model.bytes)
      throw fail("checksum", "ファイルの大きさがモデルと違います");
    if (hash.hex() !== model.sha256)
      throw fail(
        "checksum",
        "ファイルの中身がモデルと違います（SHA-256 が一致しません）",
      );
    if (handle) {
      handle.flush();
      handle.close();
      handle = null;
      await writeMarker(d, model);
    }
  } catch (e) {
    if (handle) {
      // Give the space back: a model that failed its check is no use.
      try {
        handle.truncate(0);
        handle.close();
      } catch {}
      handle = null;
    }
    if (keep) await removeModel(d, model);
    throw e;
  } finally {
    try {
      handle?.close();
    } catch {}
  }
}

async function download({ url, model }) {
  model = modelById(model);
  const controller = new AbortController();
  abort = controller;
  let res;
  try {
    res = await fetch(url, { signal: controller.signal, cache: "no-store" });
  } catch (e) {
    if (controller.signal.aborted) throw fail("aborted", "中止しました");
    throw fail(
      "network",
      `モデルを取得できませんでした（${e.message}）。回線を確かめてやり直すか、手元の GGUF を選んでください`,
    );
  }
  if (!res.ok || !res.body)
    throw fail("network", `モデルを取得できませんでした（HTTP ${res.status}）`);
  await take(res.body.getReader(), model, true, "download", controller.signal);
}

async function importFile({ file, model, keep }) {
  model = modelById(model);
  if (file.size !== model.bytes)
    throw fail(
      "checksum",
      `このファイルは ${model.file}（${model.bytes} バイト）ではありません`,
    );
  const controller = new AbortController();
  abort = controller;
  await take(
    file.stream().getReader(),
    model,
    keep,
    keep ? "copy" : "verify",
    controller.signal,
  );
}

self.onmessage = async ({ data }) => {
  if (data.type === "abort") {
    abort?.abort();
    return;
  }
  try {
    let value;
    if (data.type === "status") value = await status();
    else if (data.type === "download") value = await download(data);
    else if (data.type === "import") value = await importFile(data);
    else if (data.type === "remove") value = await removeAll(await dir());
    post({ type: "result", id: data.id, value: value ?? null });
  } catch (e) {
    post({
      type: "error",
      id: data.id,
      code: e.code ?? "error",
      message: e.message ?? String(e),
    });
  } finally {
    abort = null;
  }
};
