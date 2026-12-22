// On a host that cannot send COOP/COEP (GitHub Pages), coi-sw.js adds them to
// what this page loads; the page reloads once, when the service worker first
// takes it, to become cross-origin isolated as WebAssembly threads need.
if (
  !self.crossOriginIsolated &&
  self.isSecureContext &&
  "serviceWorker" in navigator
) {
  const KEY = "coi-reloaded";
  navigator.serviceWorker
    .register(new URL("coi-sw.js", document.baseURI))
    .then((reg) => {
      const reload = () => {
        if (sessionStorage.getItem(KEY)) return;
        sessionStorage.setItem(KEY, "1");
        location.reload();
      };
      if (navigator.serviceWorker.controller) reload();
      else
        navigator.serviceWorker.addEventListener("controllerchange", reload, {
          once: true,
        });
      reg.update().catch(() => {});
    })
    .catch(() => {});
} else if (self.crossOriginIsolated) {
  try {
    sessionStorage.removeItem("coi-reloaded");
  } catch {}
}
