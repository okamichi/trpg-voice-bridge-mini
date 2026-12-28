// Remembers, for each model, whether this browser got through opening it. A
// browser short of memory ends the page without any event, so the note
// "trying" is written before the engine works and "ok" once the page has
// outlived it. The page opens a kept model by itself only after "ok":
// otherwise a model that ends the page would do so at every visit, before
// the player can remove it.
const KEY = "tvb-designer-web-load";
// The page can still be ended shortly after the engine is done.
const SETTLE_MS = 10000;

export class LoadRecord {
  #storage;
  #settling = null; // { id, timer }

  // storage: () => the localStorage to use; reading it may throw.
  constructor(storage = () => globalThis.localStorage) {
    this.#storage = storage;
  }

  #read() {
    try {
      const all = JSON.parse(this.#storage().getItem(KEY) ?? "{}");
      return all && typeof all === "object" ? all : {};
    } catch {
      return {};
    }
  }

  #write(id, state) {
    try {
      const all = this.#read();
      if (state) all[id] = state;
      else delete all[id];
      this.#storage().setItem(KEY, JSON.stringify(all));
    } catch {}
  }

  #cancel() {
    clearTimeout(this.#settling?.timer);
    this.#settling = null;
  }

  // "ok", "trying" (the page ended before the work did) or null (not known).
  state(id) {
    const s = this.#read()[id];
    return s === "ok" || s === "trying" ? s : null;
  }

  // The engine is about to open the model, or to speak with it.
  begin(id) {
    this.#cancel();
    this.#write(id, "trying");
  }

  // The engine is done and the page is still here.
  done(id) {
    this.#cancel();
    const timer = setTimeout(() => this.settle(), SETTLE_MS);
    timer.unref?.(); // Node, in tests
    this.#settling = { id, timer };
  }

  // Writes "ok" now for what is done: the wait is over, or the player is
  // leaving the page.
  settle() {
    const id = this.#settling?.id;
    this.#cancel();
    if (id) this.#write(id, "ok");
  }

  // The model could not be opened, or was removed.
  forget(id) {
    this.#cancel();
    this.#write(id, null);
  }
}
