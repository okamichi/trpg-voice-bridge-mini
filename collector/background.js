let active = null,
  outbox = [],
  sending = false;
const status = (diagnostic) => chrome.storage.session.set({ diagnostic });
async function restore() {
  if (!active) {
    const d = await chrome.storage.session.get("active");
    active ??= d.active ?? null;
  }
  return active;
}
async function request(path, body, connection = active) {
  const s = connection.settings;
  const r = await fetch(s.bridge + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${s.token}`,
      "X-Collector-Id": connection.collectorId,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const data = await r.json();
  if (!r.ok)
    throw Object.assign(new Error(data.error ?? `HTTP ${r.status}`), {
      status: r.status,
    });
  return data;
}
function source(connection = active) {
  const s = connection.settings;
  return {
    adapter: s.adapter,
    instanceId: s.instanceId,
    contextId: s.contextId,
  };
}
async function heartbeat() {
  await restore();
  if (!active || active.initializing) return;
  const connection = active;
  const state = await request("/api/v1/collectors/heartbeat", {
    source: source(),
    collectorId: active.collectorId,
    diagnostic: active.diagnostic ?? "接続中",
  });
  if (active !== connection) return;
  if (state.sessionId !== active.sessionId) {
    await stop();
    await status("卓が終了しました。再接続してください");
    return;
  }
  active.accepting = state.accepting;
  await chrome.storage.session.set({ active });
  await flush();
}
async function stop() {
  await restore();
  // Nothing the page still sends belongs to a connection from here on.
  const old = active;
  active = null;
  outbox = [];
  await chrome.storage.session.remove("active");
  if (old) {
    try {
      await (isGeneric(old)
        ? inDocument(old.settings, old.tabId, () =>
            globalThis.__trpgGeneric?.stop(),
          )
        : chrome.scripting.executeScript({
            target: { tabId: old.tabId },
            world: "MAIN",
            func: () => globalThis.__trpgCollectorStop?.(),
          }));
    } catch {}
    try {
      await request(
        "/api/v1/collectors/disconnect",
        { source: source(old), collectorId: old.collectorId },
        old,
      );
    } catch {}
  }
  await chrome.alarms.clear("trpg-heartbeat");
}
// 汎用ツール（クリック選択）: generic.js, in the extension's own world of the
// document the chat was chosen in.
const isGeneric = (connection) => connection?.settings.adapter === "generic";
async function inDocument({ documentId }, tabId, func, args = []) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] },
    func,
    args,
  });
  return result.result;
}
async function detectGeneric(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["fitted.js", "generic.js"],
  });
  const [{ result, documentId }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => globalThis.__trpgGeneric.state(),
  });
  // Which document and choice a connection is for. What was chosen stays in
  // the page.
  await chrome.storage.session.set({
    selection: { tabId, documentId, selectionId: result.selectionId },
  });
  return {
    adapter: "generic",
    contextId: "",
    channel: "main",
    instanceId: await instanceOf(result.origin),
    selection: result.state,
    selectionId: result.selectionId,
    documentId,
  };
}
async function startGeneric(settings, tabId, irodoriV5) {
  const result = await inDocument(
    settings,
    tabId,
    (options) => globalThis.__trpgGeneric.start(options),
    [
      {
        selectionId: settings.selectionId,
        connectionId: active.collectorId,
        contextId: settings.contextId,
        irodoriV5,
      },
    ],
  );
  if (!result?.ok) throw new Error(result?.error ?? "取得処理を開始できません");
  active.diagnostic = "汎用ツール / 「；」か「;」で始まる新しい公開発言のみ";
  await status(active.diagnostic);
}
async function endGeneric(connection, reason) {
  if (active !== connection) return;
  await stop();
  await status(reason);
}
async function instanceOf(site) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(site),
  );
  return (
    "vtt-" +
    [...new Uint8Array(digest)]
      .slice(0, 12)
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}
async function connect(settings, tabId) {
  if (settings.adapter === "generic") {
    const { selection } = await chrome.storage.session.get("selection");
    if (
      !settings.selectionId ||
      selection?.tabId !== tabId ||
      selection.documentId !== settings.documentId ||
      selection.selectionId !== settings.selectionId
    )
      throw new Error("チャット欄を選んでください");
  }
  await stop();
  const url = new URL(settings.bridge);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error(
      "Bridge URLは http://127.0.0.1:ポート の形式にしてください",
    );
  settings.bridge = url.origin;
  active = {
    settings,
    tabId,
    collectorId: crypto.randomUUID(),
    initializing: true,
  };
  const connection = active;
  try {
    await begin(settings, tabId);
  } catch (e) {
    if (active === connection) await stop();
    throw e;
  }
}
async function begin(settings, tabId) {
  const state = await request("/api/v1/collectors/connect", {
    source: source(),
    collectorId: active.collectorId,
    diagnostic: "アダプター初期化中",
  });
  Object.assign(active, {
    sessionId: state.sessionId,
    roomId: state.roomId,
    accepting: state.accepting,
  });
  await chrome.storage.session.set({ settings, active });
  if (isGeneric(active))
    await startGeneric(settings, tabId, state.irodoriV5 === true);
  else await startPage(settings, tabId, state);
  active.initializing = false;
  await heartbeat();
  await chrome.alarms.create("trpg-heartbeat", { periodInMinutes: 0.5 });
}
async function startPage(settings, tabId, state) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["relay.js"],
    world: "ISOLATED",
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: (s) => {
      globalThis.__trpgCollectorSettings = s;
    },
    args: [
      {
        adapter: settings.adapter,
        irodoriV5: state.irodoriV5 === true,
        variant: settings.variant,
        contextId: settings.contextId,
        channel: settings.channel,
      },
    ],
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["fly.js"],
    world: "MAIN",
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [
      "ccfolia.js",
      "kagaribi.js",
      "onsenroom.js",
      "roll20.js",
      "tekey.js",
      "dodontof2.js",
    ],
    world: "MAIN",
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["fitted.js", "page.js"],
    world: "MAIN",
  });
  const [initialized] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: () => globalThis.__trpgCollectorReady,
  });
  if (!initialized.result?.ok)
    throw new Error(initialized.result?.error ?? "取得処理を開始できません");
}
async function flush() {
  if (sending || !active) return;
  sending = true;
  try {
    while (outbox.length && active) {
      const item = outbox[0];
      if (Date.now() - item.time > 10000) {
        outbox.shift();
        await status("通信中断で期限切れの発言を破棄しました");
        continue;
      }
      try {
        await request("/api/v1/events", item.event);
        if (outbox[0] === item) outbox.shift();
      } catch (e) {
        // Stopped meanwhile: the line went with its connection.
        if (outbox[0] !== item) continue;
        await status(e.message);
        if (e.status && e.status !== 429 && e.status < 500) {
          if (outbox[0] === item) outbox.shift();
          continue;
        }
        setTimeout(() => flush(), 1000);
        break;
      }
    }
  } finally {
    sending = false;
  }
}
chrome.runtime.onMessage.addListener((m, sender, respond) => {
  (async () => {
    if (m.type === "detect") {
      if (sender.url !== chrome.runtime.getURL("popup.html"))
        throw new Error("ポップアップから操作してください");
      if (
        ![
          "auto",
          "generic",
          "fvtt",
          "udonarium",
          "fly",
          "axe",
          "lily",
          "ccfolia",
          "kagaribi",
          "onsenroom",
          "roll20",
          "tekey",
          "dodontof2",
        ].includes(m.mode ?? "auto")
      )
        throw new Error("取得方式が不正です");
      if (m.mode === "generic") return detectGeneric(m.tabId);
      await chrome.scripting.executeScript({
        target: { tabId: m.tabId },
        files: ["fly.js"],
        world: "MAIN",
      });
      await chrome.scripting.executeScript({
        target: { tabId: m.tabId },
        files: [
          "ccfolia.js",
          "kagaribi.js",
          "onsenroom.js",
          "roll20.js",
          "tekey.js",
          "dodontof2.js",
        ],
        world: "MAIN",
      });
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: m.tabId },
        world: "MAIN",
        args: [m.mode ?? "auto"],
        func: async (mode) => {
          if (
            mode === "kagaribi" ||
            (mode === "auto" && location.hostname === "kagaribi.pages.dev")
          ) {
            try {
              const { contextId } = globalThis.__trpgKagaribi.inspect();
              return {
                adapter: "kagaribi",
                contextId,
                channel: "main",
                channels: [
                  { id: "main", name: "メイン" },
                  { id: "talk", name: "雑談" },
                ],
                site: location.origin + "/rooms/" + contextId,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          if (
            mode === "ccfolia" ||
            (mode === "auto" && location.hostname === "ccfolia.com")
          ) {
            try {
              const { contextId, channels } =
                globalThis.__trpgCcfolia.inspect();
              return {
                adapter: "ccfolia",
                contextId,
                channel: "main",
                channels,
                site: location.origin + "/rooms/" + contextId,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          if (
            mode === "roll20" ||
            (mode === "auto" && location.hostname === "app.roll20.net")
          ) {
            try {
              const { contextId } = globalThis.__trpgRoll20.inspect();
              return {
                adapter: "roll20",
                contextId,
                channel: "main",
                site: location.origin + "/editor/" + contextId,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          if (
            mode === "tekey" ||
            (mode === "auto" && location.hostname === "tekey.jp")
          ) {
            try {
              const { contextId, channel, channels } =
                globalThis.__trpgTekey.inspect();
              return {
                adapter: "tekey",
                contextId,
                channel,
                channels,
                site: location.origin + "/game/" + contextId,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          if (
            mode === "dodontof2" ||
            (mode === "auto" &&
              /^\/DodontoF2(?:\/|$)/.test(location.pathname) &&
              document.getElementById("windows"))
          ) {
            try {
              const { contextId, channel, channels } =
                globalThis.__trpgDodontof2.inspect();
              return {
                adapter: "dodontof2",
                contextId,
                channel,
                channels,
                site: location.origin + "/DodontoF2/room/" + contextId,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          if (
            mode === "onsenroom" ||
            (mode === "auto" &&
              document.getElementById("id_room_id") &&
              document.getElementById("comment_space"))
          ) {
            try {
              const { contextId } = globalThis.__trpgOnsenroom.inspect();
              return {
                adapter: "onsenroom",
                contextId,
                channel: "1",
                channels: globalThis.__trpgOnsenroom.CHANNELS,
                site: location.origin + "/rooms/" + contextId,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          if (
            (mode === "auto" || mode === "fvtt") &&
            globalThis.game?.ready &&
            typeof game.world?.id === "string"
          )
            return {
              adapter: "fvtt",
              contextId: game.world.id,
              channel: "main",
              site: location.origin + location.pathname,
            };
          if (mode === "fvtt")
            return { error: "FVTTのワールドを開いてください" };
          const axe =
            mode === "axe" ||
            (mode === "auto" && /^Udonarium Axe\b/i.test(document.title));
          const lily =
            mode === "lily" ||
            (mode === "auto" && /^UdonariumLily\b/i.test(document.title));
          if (
            axe ||
            lily ||
            mode === "fly" ||
            (mode === "auto" && /^Udonarium with Fly\b/i.test(document.title))
          ) {
            const variant = axe ? "axe" : lily ? "lily" : "fly";
            try {
              const { tab, list } = await globalThis.__trpgFly.capture(
                "",
                variant,
              );
              return {
                adapter: "udonarium",
                variant,
                contextId: "",
                channel: tab.identifier,
                channels: list.chatTabs
                  .filter((t) => !axe || globalThis.__trpgFly.publicAxeTab(t))
                  .map((t) => ({
                    id: t.identifier,
                    name: t.name,
                  })),
                site: location.origin + location.pathname,
              };
            } catch (e) {
              return { error: e.message };
            }
          }
          const roots = [...document.querySelectorAll("chat-tab")].filter(
            (e) => e.getClientRects().length,
          );
          if (roots.length !== 1)
            return {
              error:
                "FVTTのワールド、またはユドナリウムの公開チャットを一つ開いてください",
            };
          let tab;
          try {
            tab = globalThis.ng?.getComponent(roots[0])?.chatTab;
          } catch {}
          return {
            adapter: "udonarium",
            contextId: "",
            channel: tab?.identifier ?? "",
            site: location.origin + location.pathname,
          };
        },
      });
      const d = result.result;
      if (!d || d.error) throw new Error(d?.error ?? "VTTを検出できません");
      return {
        adapter: d.adapter,
        variant: d.variant,
        contextId: d.contextId,
        channel: d.channel,
        channels: d.channels,
        instanceId: await instanceOf(d.site),
      };
    }
    if (m.type === "pick") {
      if (sender.url !== chrome.runtime.getURL("popup.html"))
        throw new Error("ポップアップから操作してください");
      const { documentId } = await detectGeneric(m.tabId);
      const result = await inDocument({ documentId }, m.tabId, () =>
        globalThis.__trpgGeneric.pick(),
      );
      if (!result?.ok) throw new Error(result?.error ?? "選択を開始できません");
      return { ok: true };
    }
    if (m.type === "connect") {
      if (sender.url !== chrome.runtime.getURL("popup.html"))
        throw new Error("ポップアップから接続してください");
      await connect(m.settings, m.tabId);
      return { ok: true };
    }
    if (m.type === "stop") {
      if (sender.url !== chrome.runtime.getURL("popup.html"))
        throw new Error("ポップアップから停止してください");
      await stop();
      // A choice being made in this tab, which has no connection yet.
      if (m.tabId)
        await chrome.scripting
          .executeScript({
            target: { tabId: m.tabId },
            func: () => globalThis.__trpgGeneric?.stop(),
          })
          .catch(() => {});
      return { ok: true };
    }
    await restore();
    if (!active || sender.tab?.id !== active.tabId || sender.frameId !== 0)
      return {};
    // Each way of collecting has its own path; nothing left over from the
    // other, or from an earlier connection, is taken.
    const generic = m.type.startsWith("generic-");
    if (
      generic !== isGeneric(active) ||
      (generic &&
        (m.connectionId !== active.collectorId ||
          sender.documentId !== active.settings.documentId))
    )
      return {};
    if (m.type === "generic-ended") {
      await endGeneric(active, String(m.reason).slice(0, 300));
      return {};
    }
    if (m.type === "diagnostic") {
      const connection = active;
      connection.diagnostic = String(m.payload).slice(0, 300);
      await status(connection.diagnostic);
      if (active !== connection) return {};
      await chrome.storage.session.set({ active: connection });
      // Initialization failures are followed by disconnect. A heartbeat here
      // could race that disconnect and replace the useful adapter error with
      // a generic lease error in the popup.
      if (active === connection && !connection.initializing) await heartbeat();
    }
    if (m.type === "event" || m.type === "generic-event") {
      const p = m.payload;
      if (
        !p ||
        typeof p.text !== "string" ||
        !p.text.trim() ||
        [...p.text].length > 500 ||
        typeof p.messageId !== "string" ||
        typeof p.speaker?.name !== "string" ||
        p.contextId !== active.settings.contextId ||
        p.channel !== "main"
      )
        return {};
      if (outbox.length >= 30) {
        await status("送信待ちが満杯です");
        return {};
      }
      const e = {
        schemaVersion: 1,
        eventId: crypto.randomUUID(),
        roomId: active.roomId,
        sessionId: active.sessionId,
        source: { ...source(), messageId: p.messageId, revision: 0 },
        speaker: p.speaker,
        channel: "main",
        visibility: "public",
        // A line too long to read carries its first characters only.
        kind: p.tooLong === true ? "too_long" : "dialogue",
        text: p.text,
        occurredAt: p.occurredAt,
      };
      outbox.push({ event: e, time: Date.now() });
      await flush();
    }
    return { ok: true };
  })().then(respond, (e) => {
    status(e.message);
    respond({ error: e.message });
  });
  return true;
});
// A page that went away without a word leaves no connection behind.
const GONE =
  "ページが閉じたか、読み込み直されました。もう一度チャット欄を選んでください";
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await restore();
  if (isGeneric(active) && active.tabId === tabId)
    await endGeneric(active, GONE);
});
chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  if (change.status !== "complete") return;
  await restore();
  const connection = active;
  if (!isGeneric(connection) || connection.tabId !== tabId) return;
  try {
    await inDocument(connection.settings, tabId, () => true);
  } catch {
    await endGeneric(connection, GONE);
  }
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "trpg-heartbeat")
    heartbeat().catch((e) => status(e.message));
});
