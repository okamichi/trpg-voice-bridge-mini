// Tekey keeps the lines and tabs this player may see in two stores its chat
// is drawn from. Find them from the chat on screen, through the hooks React
// holds for it, and only read them.
(() => {
  // A store hook of the page holds the store itself: [callback, [store, …]].
  function* storesAbove(el) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    for (
      let fiber = el[key], n = 0;
      fiber && n < 200;
      fiber = fiber.return, n++
    )
      for (
        let hook = fiber.memoizedState, i = 0;
        hook && typeof hook === "object" && i < 200;
        hook = hook.next, i++
      ) {
        const store = Array.isArray(hook.memoizedState)
          ? hook.memoizedState[1]?.[0]
          : null;
        if (
          typeof store?.getState === "function" &&
          typeof store.subscribe === "function"
        )
          yield store;
      }
  }
  function find() {
    const el = document.getElementById("chatArea");
    let chat, room;
    if (location.origin === "https://tekey.jp" && el)
      for (const store of storesAbove(el)) {
        const state = store.getState();
        if (state?.tabsLog && state.activeTabs) chat ??= store;
        if (Array.isArray(state?.chatTabs) && "roomID" in state) room ??= store;
        if (chat && room) return { chat, room };
      }
    throw new Error(
      "Tekeyのルームに入り、チャットを表示してから接続してください",
    );
  }
  // An empty scope is what Tekey calls open to everyone.
  const open = (scope) => Array.isArray(scope) && scope.length === 0;

  function inspect(stores = find()) {
    const { roomID, chatTabs } = stores.room.getState();
    const { tabsLog, activeTabs, isInitial } = stores.chat.getState();
    if (typeof roomID !== "string" || !roomID || roomID.length > 200)
      throw new Error("Tekeyのルームに入ってから接続してください");
    if (isInitial !== false || !tabsLog || typeof tabsLog !== "object")
      throw new Error(
        "Tekeyのチャットの読み込みが終わってから接続してください",
      );
    const channels = chatTabs
      .filter((t) => typeof t?.tabID === "string" && open(t.scope))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((t) => ({ id: t.tabID, name: String(t.name ?? "") }));
    if (!channels.length)
      throw new Error("Tekeyに全員公開のチャットタブがありません");
    return {
      stores,
      contextId: roomID,
      channels,
      channel:
        channels.find((c) => c.id === activeTabs?.main)?.id ?? channels[0].id,
      lines: (id) => tabsLog[id] ?? [],
    };
  }

  function dialogue(m, channel, since) {
    if (
      m.tabID !== channel ||
      !open(m.scope) ||
      typeof m.uid !== "string" ||
      ["none", "tekey-system", "offline-system-message"].includes(m.uid) ||
      !Number.isFinite(m.timestamp) ||
      m.timestamp < since ||
      // A dice result, open or secret.
      (m.dicerollIndex !== undefined && m.dicerollIndex !== null) ||
      typeof m.name !== "string" ||
      typeof m.text !== "string"
    )
      return null;
    const name = m.name.trim();
    // A status changed by a line such as :HP-5 is said by the character.
    if (
      !name ||
      name.length > 200 ||
      /^Error: /.test(m.text) ||
      /\(\S+ → \S+\)/.test(m.text)
    )
      return null;
    const text = m.text
      .replace(/\|[^|《\r\n]+《([^》\r\n]+)》/g, "$1")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/~~(.+?)~~/g, "$1")
      .trim();
    if (!text) return null;
    return {
      speaker: { kind: "character", id: name, name },
      text,
      occurredAt: new Date(m.timestamp).toISOString(),
      channel: "main",
    };
  }
  globalThis.__trpgTekey = { inspect, dialogue };
})();
