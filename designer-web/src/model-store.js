// The page's side of model-worker.js, and the file the engine opens. Models
// are passed by their id (src/model.js).
import { modelUrl } from "./model.js";

export class ModelStore {
  #worker = new Worker(new URL("./model-worker.js", import.meta.url), {
    type: "module",
    name: "model-store",
  });
  #next = 1;
  #pending = new Map();
  onProgress = null;

  constructor() {
    this.#worker.onmessage = ({ data }) => {
      if (data.type === "progress") return this.onProgress?.(data);
      const p = this.#pending.get(data.id);
      if (!p) return;
      this.#pending.delete(data.id);
      if (data.type === "error")
        p.reject(Object.assign(new Error(data.message), { code: data.code }));
      else p.resolve(data.value);
    };
  }

  #call(msg) {
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ ...msg, id });
    });
  }

  // { supported, kept, partial, held, quota, usage }: kept and partial are
  // model ids or null.
  status() {
    return this.#call({ type: "status" });
  }

  // Keeping the model takes away the one the browser held.
  async download(model, url = modelUrl(model)) {
    // Ask the browser not to clear the model when space runs short; it may
    // say no, and the model is kept all the same.
    try {
      await navigator.storage?.persist?.();
    } catch {}
    return this.#call({ type: "download", url, model: model.id });
  }

  // keep: copy the file into the browser's storage as it is checked, in
  // place of the model it held.
  async importFile(file, model, keep) {
    if (keep)
      try {
        await navigator.storage?.persist?.();
      } catch {}
    return this.#call({ type: "import", file, model: model.id, keep });
  }

  abort() {
    this.#worker.postMessage({ type: "abort" });
  }

  // Takes away the model the browser holds.
  remove() {
    return this.#call({ type: "remove" });
  }

  // The kept model as a File the engine reads in pieces.
  async keptFile(model) {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("models");
    return (await dir.getFileHandle(model.file)).getFile();
  }
}
