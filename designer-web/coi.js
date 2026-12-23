// On a host that cannot send COOP/COEP (GitHub Pages), coi-sw.js adds them to
// what this page loads; the page reloads once, when the service worker is
// ready, to become cross-origin isolated as WebAssembly threads need. That is
// on the first visit, and after a forced reload, which goes past the worker.
// self.coi tells the page how it went, with a "coi" event when it changes:
// "isolated", "pending" (about to reload), "insecure" (not HTTPS) or "failed".
(() => {
  const KEY = "coi-reloaded";
  const set = (state) => {
    self.coi = state;
    self.dispatchEvent(new Event("coi"));
  };
  // The mark is the time of the reload: a load that began right after it is
  // that reload, and is not followed by another. Taking the mark off is not
  // enough, as Chrome can bring it back when a page gets or loses isolation.
  let reloaded = false;
  try {
    const at = Number(sessionStorage.getItem(KEY));
    reloaded = at > 0 && performance.timeOrigin - at < 3000;
    sessionStorage.removeItem(KEY);
  } catch {}
  if (self.crossOriginIsolated) return set("isolated");
  if (!self.isSecureContext) return set("insecure");
  if (reloaded || !("serviceWorker" in navigator)) return set("failed");
  set("pending");
  const timer = setTimeout(() => set("failed"), 15000);
  navigator.serviceWorker
    .register(new URL("coi-sw.js", document.baseURI))
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      sessionStorage.setItem(KEY, String(Date.now()));
      location.reload();
    })
    .catch(() => {
      clearTimeout(timer);
      set("failed");
    });
})();
