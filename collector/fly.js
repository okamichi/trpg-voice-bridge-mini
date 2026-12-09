// Fly's production build keeps its ObjectStore, but removes Angular debug APIs.
// Observe one normal lookup briefly to obtain the original, stable model IDs.
// Never inspect the contents of other tabs or enumerate the object registry.
(() => {
  if (globalThis.__trpgFly?.version === 2) return;
  let cancel, axeRegistry;
  const publicAxeTab = (tab) =>
    tab?.aliasName === "chat-tab" &&
    tab.plCanView === true &&
    tab.guestCanView === true &&
    tab.isSystemTab === false;
  globalThis.__trpgFly = {
    version: 2,
    publicAxeTab,
    cancel: () => cancel?.(),
    capture(channel = "", axe = false) {
      cancel?.();
      return new Promise((resolve, reject) => {
        const descriptor = Object.getOwnPropertyDescriptor(
            Map.prototype,
            "get",
          ),
          original = descriptor.value;
        const axeRadios = axe
          ? [
              ...document.querySelectorAll(
                "chat-window chat-tab-strip input[type=radio]",
              ),
            ].filter((input) => input.parentElement?.getClientRects().length)
          : [];
        const selected = axeRadios.find((input) => input.checked);
        let finished = false,
          timer;
        const restore = () => {
          finished = true;
          clearTimeout(timer);
          if (Map.prototype.get === tap)
            Object.defineProperty(Map.prototype, "get", descriptor);
          if (cancel === abort) cancel = null;
        };
        const abort = () => {
          restore();
          reject(new Error("Flyの取得を中断しました"));
        };
        function findAxeTab(registry) {
          const get = (id) => original.call(registry, id);
          const list = get("ChatTabList");
          if (
            list?.aliasName !== "chat-tab-list" ||
            !Array.isArray(list.chatTabs)
          )
            return;
          const tab = channel
            ? get(channel)
            : (list.chatTabs.find(
                (tab) =>
                  tab.identifier === selected?.value && publicAxeTab(tab),
              ) ?? list.chatTabs.find(publicAxeTab));
          if (
            !publicAxeTab(tab) ||
            !list.chatTabs.includes(tab) ||
            get(tab.identifier) !== tab ||
            !Array.isArray(tab.chatMessages)
          )
            return;
          axeRegistry = registry;
          restore();
          resolve({ tab, list, get });
        }
        if (axe && axeRegistry) {
          findAxeTab(axeRegistry);
          if (finished) return;
        }
        function tap(key) {
          const value = original.call(this, key);
          if (!finished && typeof key === "string") {
            try {
              if (axe) {
                if (
                  value?.identifier === key &&
                  typeof value.aliasName === "string"
                )
                  findAxeTab(this);
              } else if (
                value?.aliasName === "chat-tab" &&
                value.identifier === key &&
                (!channel || key === channel)
              ) {
                const list = original.call(this, "ChatTabList");
                if (
                  list?.aliasName === "chat-tab-list" &&
                  Array.isArray(list.chatTabs) &&
                  list.chatTabs.includes(value) &&
                  Array.isArray(value.chatMessages)
                ) {
                  const registry = this;
                  restore();
                  resolve({
                    tab: value,
                    list,
                    get: (id) => original.call(registry, id),
                  });
                }
              }
            } catch {
              /* A foreign Map lookup must keep its original behavior. */
            }
          }
          return value;
        }
        cancel = abort;
        Object.defineProperty(Map.prototype, "get", {
          ...descriptor,
          value: tap,
        });
        timer = setTimeout(
          () => {
            restore();
            reject(
              new Error(
                axe
                  ? "AXEの公開チャットを取得できません。チャットタブを切り替えてから、もう一度お試しください"
                  : channel
                    ? `Flyの対象チャット「${channel}」を開いて、もう一度接続してください`
                    : "Flyのチャット画面を開いて、もう一度確認してください",
              ),
            );
          },
          axe ? 8000 : 3000,
        );
        // A mouse move requests Fly's normal view update without sending a chat,
        // changing tabs, focus, scroll position, or game data.
        const root =
          document.querySelector("chat-window") ??
          document.querySelector("chat-tab");
        root?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
        // AXE 1.85 caches the selected tab in an Angular signal. Changing
        // the radio requests a fresh lookup, then restores the open tab.
        const alternate = axeRadios.find(
          (input) => input !== selected && input.name === selected?.name,
        );
        if (!finished && selected && alternate) {
          alternate.click();
          requestAnimationFrame(() => {
            if (alternate.checked && selected.isConnected) selected.click();
          });
        }
      });
    },
  };
})();
