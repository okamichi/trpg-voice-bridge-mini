// The page's side of model-worker.js, and the file the engine opens.
import { MODEL, modelUrl } from "./model.js";

export class ModelStore {
  #worker = new Worker(new URL("./model-worker.js", import.meta.url), {
    type: "module",
    name: "model-store",
  });
  #next = 1;
  #pending = new Map();
  onProgress = null;

  constructor(model = MODEL) {
    this.model = model;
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
      this.#worker.postMessage({ ...msg, id, model: this.model });
    });
  }

  status() {
    return this.#call({ type: "status" });
  }

  async download(url = modelUrl(this.model)) {
    // Ask the browser not to clear the model when space runs short; it may
    // say no, and the model is kept all the same.
    try {
      await navigator.storage?.persist?.();
    } catch {}
    return this.#call({ type: "download", url });
  }

  // keep: copy the file into the browser's storage as it is checked.
  async importFile(file, keep) {
    if (keep)
      try {
        await navigator.storage?.persist?.();
      } catch {}
    return this.#call({ type: "import", file, keep });
  }

  abort() {
    this.#worker.postMessage({ type: "abort" });
  }

  remove() {
    return this.#call({ type: "remove" });
  }

  // The kept model as a File the engine reads in pieces.
  async keptFile() {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("models");
    return (await dir.getFileHandle(this.model.file)).getFile();
  }
}
