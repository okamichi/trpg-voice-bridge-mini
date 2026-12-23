// Kagaribi exposes the room's existing Yjs document in the page world.
(() => {
  function inspect() {
    const api = globalThis.__kgr;
    const room = api?.R?.room;
    const chat = api?.doc?.share?.get("chat");
    if (
      location.origin !== "https://kagaribi.pages.dev" ||
      typeof room !== "string" ||
      !/^[a-z0-9]{4,16}$/i.test(room) ||
      typeof chat?.observe !== "function" ||
      typeof chat.unobserve !== "function" ||
      typeof api.maskNames !== "function"
    )
      throw new Error("篝火の部屋に入ってから接続してください");
    return { contextId: room, chat, api };
  }

  function dialogue(m, connectedAt, v5, api) {
    if (
      m?.kind !== "text" ||
      m.secret !== false ||
      !["main", "talk"].includes(m.tab) ||
      !["dm", "pl"].includes(m.role) ||
      !Number.isSafeInteger(m.t) ||
      m.t <= connectedAt ||
      m.t > 8640000000000000 ||
      typeof m.id !== "string" ||
      !/^[a-z0-9]{10}$/.test(m.id) ||
      typeof m.cid !== "string" ||
      !/^[a-z0-9]{12}$/.test(m.cid) ||
      typeof m.name !== "string" ||
      !m.name.trim() ||
      typeof m.text !== "string"
    )
      return null;
    const mask = api.maskNames();
    const name = mask(m.name).trim(),
      text = mask(m.text).trim();
    const id = JSON.stringify([m.cid, name]);
    if (
      !name ||
      id.length > 200 ||
      !text ||
      (v5 ? /\u0000/u : /[<>\u0000]/u).test(text)
    )
      return null;
    return {
      speaker: { kind: "character", id, name },
      text,
      messageId: m.id,
      occurredAt: new Date(m.t).toISOString(),
      channel: "main",
    };
  }
  globalThis.__trpgKagaribi = { inspect, dialogue };
})();
