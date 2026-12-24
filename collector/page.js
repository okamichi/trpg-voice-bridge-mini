// Injected on explicit tab selection. No credentials or bridge addresses in this world.
(() => {
  globalThis.__trpgCollectorStop?.();
  let stopped = false,
    cleanup = () => {},
    seen = new Set();
  const connectedAt = Date.now(),
    settings = globalThis.__trpgCollectorSettings;
  let finish;
  globalThis.__trpgCollectorReady = new Promise((resolve) => {
    finish = resolve;
  });
  const emit = (type, payload) =>
    window.postMessage(
      { channel: "trpg-voice-collector-v1", type, payload },
      location.origin,
    );
  const fail = (reason) => {
    if (stopped) return;
    stopped = true;
    cleanup();
    emit("diagnostic", reason);
    finish({ error: reason });
  };
  const ready = (reason) => {
    emit("diagnostic", reason);
    finish({ ok: true });
  };
  globalThis.__trpgCollectorStop = () => {
    stopped = true;
    cleanup();
    finish({ error: "取得を停止しました" });
  };
  // Bridge reads up to 500 characters. A longer line is sent as its first
  // characters only, marked, so the reader can be told which line was not
  // read; the rest of it never leaves the page.
  const LIMIT = 500,
    HEAD = 16;
  const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
  function fitted(text) {
    if ([...text].length <= LIMIT) return { text };
    const head = [
      ...graphemes.segment(
        text
          .replace(/[<>\u0000]/gu, "")
          .replace(/\s+/gu, " ")
          .trim(),
      ),
    ]
      .slice(0, HEAD)
      .map((g) => g.segment)
      .join("");
    return { text: `${head}…`, tooLong: true };
  }
  function send(data) {
    if (stopped || seen.has(data.messageId)) return;
    seen.add(data.messageId);
    if (seen.size > 20000)
      return fail("発言数の上限に達しました。再接続してください");
    emit("event", { ...data, ...fitted(data.text) });
  }
  function plain(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    if (
      doc.querySelector(
        ".secret,[data-visibility],.whisper,.blind,script,iframe,object,embed,form,style,.dice-roll,.chat-card,.item-card",
      )
    )
      return null;
    // Text formatting and links only. Unknown system cards fail closed.
    if (
      [...doc.body.querySelectorAll("*")].some(
        (el) =>
          ![
            "P",
            "DIV",
            "SPAN",
            "BR",
            "STRONG",
            "B",
            "I",
            "EM",
            "U",
            "S",
            "A",
            "BLOCKQUOTE",
          ].includes(el.tagName),
      )
    )
      return null;
    for (const br of doc.querySelectorAll("br")) br.replaceWith("\n");
    return doc.body.textContent
      .replace(/\[\[[\s\S]*?\]\]/g, "")
      .replace(/@(?:UUID|Actor|Item)\[[^\]]*\](?:\{([^}]*)\})?/g, "$1")
      .trim();
  }
  if (settings.adapter === "fvtt") {
    const major = Number(String(globalThis.game?.version ?? "").split(".")[0]);
    if (
      ![12, 13, 14].includes(major) ||
      !globalThis.Hooks?.on ||
      !globalThis.game?.ready
    )
      return fail(
        "FVTT 12/13/14のワールドを開き、ロードが終わってから接続してください",
      );
    if (game.world?.id !== settings.contextId)
      return fail("ワールドが変わりました。拡張から再接続してください");
    const ic = globalThis.CONST?.CHAT_MESSAGE_STYLES?.IC;
    if (typeof ic !== "number") return fail("FVTTのIC発言種別を確認できません");
    const hook = Hooks.on("createChatMessage", (m) => {
      if (stopped) return;
      if (
        !Array.isArray(m.whisper) ||
        typeof m.blind !== "boolean" ||
        !Array.isArray(m.rolls)
      )
        return fail("FVTTの公開範囲の形式が変わりました。取得を停止しました");
      if (
        m.whisper.length ||
        m.blind ||
        m.rolls.length ||
        m.isRoll ||
        m.style !== ic ||
        !m.speaker?.actor
      )
        return;
      if (
        typeof m.id !== "string" ||
        typeof m.content !== "string" ||
        typeof m.timestamp !== "number"
      )
        return fail("FVTTの発言形式を確認できません");
      const text = plain(m.content);
      if (!text) return;
      send({
        messageId: m.id,
        contextId: game.world.id,
        speaker: {
          kind: "character",
          id: m.speaker.actor,
          name: m.alias ?? m.speaker.alias ?? m.speaker.actor,
          tokenId: m.speaker.token ?? undefined,
          sceneId: m.speaker.scene ?? undefined,
        },
        text,
        occurredAt: new Date(m.timestamp).toISOString(),
        channel: "main",
      });
    });
    cleanup = () => Hooks.off("createChatMessage", hook);
    ready(
      `FVTT ${game.version} / system ${game.system?.id} ${game.system?.version} / adapter 0.1 / 新規IC公開発言のみ`,
    );
  } else if (
    settings.adapter === "udonarium" &&
    ["fly", "axe", "lily"].includes(settings.variant)
  ) {
    const axe = settings.variant === "axe";
    const lily = settings.variant === "lily";
    const label = axe ? "AXE" : lily ? "リリィ" : "Fly";
    cleanup = () => globalThis.__trpgFly?.cancel();
    (async () => {
      try {
        const { tab, get } = await globalThis.__trpgFly.capture(
          settings.channel,
          settings.variant,
        );
        if (stopped) return;
        const tabId = tab.identifier;
        const publicTab = () =>
          tab.aliasName === "chat-tab" &&
          get(tabId) === tab &&
          (axe
            ? globalThis.__trpgFly.publicAxeTab(tab)
            : tab.plCanView !== false &&
              tab.guestCanView !== false &&
              tab.isSystemTab !== true);
        if (!publicTab())
          return fail(`${label}の対象チャットが公開ではありません`);
        const start = Date.now();
        const extraFlags = axe
          ? [
              "isSystemMessage",
              "isOutOfStory",
              "isPseudoDeleted",
              "isAfterWhisper",
            ]
          : lily
            ? ["isSystemToPL"]
            : ["isOperationLog"];
        for (const m of tab.chatMessages) {
          if (typeof m.identifier !== "string")
            return fail(`${label}の発言IDを確認できません`);
          seen.add(m.identifier);
        }
        const receive = (m) => {
          if (stopped) return;
          try {
            if (!publicTab())
              return fail(
                `${label}の対象チャットが変更されました。再接続してください`,
              );
            if (
              m.aliasName !== "chat" ||
              typeof m.identifier !== "string" ||
              !Number.isFinite(m.timestamp)
            )
              return fail(`${label}の発言IDまたは時刻を確認できません`);
            if (seen.has(m.identifier)) return;
            if (m.tabIdentifier !== tabId)
              return fail(`${label}の対象チャットを確認できません`);
            if (
              ![
                m.isDirect,
                m.isSecret,
                m.isSystem,
                m.isDicebot,
                ...extraFlags.map((key) => m[key]),
              ].every((v) => typeof v === "boolean") ||
              !Array.isArray(m.sendTo) ||
              (lily && !Array.isArray(m.tags))
            )
              return fail(`${label}の発言の公開範囲を確認できません`);
            // Remember excluded IDs before inspecting any speech text. Revealing
            // a secret later must not turn it into a new public event.
            if (seen.size >= 20000)
              return fail("発言数の上限に達しました。再接続してください");
            if (
              m.timestamp < start ||
              m.isDirect ||
              m.isSecret ||
              m.isSystem ||
              m.isDicebot ||
              extraFlags.some((key) => m[key]) ||
              (axe && (m.disclosedAt || m.replyTo || m.quoteOf)) ||
              // Lily says votes and alarms as the last character to speak,
              // without the dice system every typed line is tagged with.
              (lily && !m.tags.length) ||
              m.sendTo.length
            ) {
              seen.add(m.identifier);
              return;
            }
            const speakerId = axe || lily ? m.sendFrom : m.characterIdentifier;
            if (typeof speakerId !== "string" || !speakerId) {
              seen.add(m.identifier);
              return;
            }
            const sender = get(speakerId);
            if (sender?.aliasName !== "character") {
              seen.add(m.identifier);
              return;
            }
            if (typeof m.text !== "string" || typeof m.name !== "string")
              return fail(`${label}の本文または話者を確認できません`);
            // AXE supports inline formatting that may hide part of the source.
            // Collect plain lines and leave marked-up lines in the tabletop.
            const text = lily ? globalThis.__trpgFly.lilyText(m.text) : m.text;
            if (!text.trim() || (axe && /[<>{}^|`]/u.test(text))) {
              seen.add(m.identifier);
              return;
            }
            send({
              messageId: m.identifier,
              contextId: settings.contextId,
              speaker: {
                kind: "character",
                id: speakerId,
                name: m.name,
              },
              text,
              occurredAt: new Date(m.timestamp).toISOString(),
              channel: "main",
            });
          } catch {
            fail(`${label}の発言形式が変わりました。取得を停止しました`);
          }
        };
        // Observe the model's arrival callback synchronously, so a private
        // message cannot slip through if it is disclosed between polling ticks.
        const own = Object.getOwnPropertyDescriptor(tab, "onChildAdded"),
          original = tab.onChildAdded;
        if (typeof original !== "function")
          return fail(`${label}の新着発言を確認できません`);
        function onAdded(child) {
          const result = original.apply(this, arguments);
          if (this === tab && child?.aliasName === "chat") receive(child);
          return result;
        }
        Object.defineProperty(tab, "onChildAdded", {
          value: onAdded,
          configurable: true,
          writable: true,
        });
        const timer = setInterval(() => {
          if (!publicTab() || tab.onChildAdded !== onAdded)
            return fail(
              `${label}の対象チャットが変更されました。再接続してください`,
            );
        }, 1000);
        cleanup = () => {
          clearInterval(timer);
          if (tab.onChildAdded === onAdded) {
            if (own) Object.defineProperty(tab, "onChildAdded", own);
            else delete tab.onChildAdded;
          }
        };
        ready(`${label} / ${tab.name} (${tabId}) / 新規公開キャラ発言のみ`);
      } catch (e) {
        fail(e.message);
      }
    })();
  } else if (settings.adapter === "udonarium") {
    // The official DOM has only minute-resolution timestamps and virtualized rows.
    // Never invent stable IDs from text. A readable Angular component is required.
    const component = (el) => {
      if (globalThis.ng?.getComponent) {
        try {
          return ng.getComponent(el);
        } catch {}
      }
      return null;
    };
    const roots = [...document.querySelectorAll("chat-tab")].filter(
      (el) => el.getClientRects().length,
    );
    if (roots.length !== 1)
      return fail("表示中のユドナリウムのチャットタブを一つにしてください");
    const root = roots[0],
      rows = [...root.querySelectorAll("chat-message")];
    if (
      !rows.length ||
      !rows.every((el) => component(el)?.chatMessage?.identifier)
    )
      return fail(
        "このユドナリウムでは発言IDを安全に取得できません。DOMは仮想化され、履歴との識別が未解決のため取得を停止しました",
      );
    const tab = component(root)?.chatTab;
    if (
      typeof tab?.identifier !== "string" ||
      typeof tab.plCanView !== "boolean" ||
      typeof tab.guestCanView !== "boolean" ||
      typeof tab.isSystemTab !== "boolean"
    )
      return fail("対象タブの公開範囲を確認できません");
    if (!tab.plCanView || !tab.guestCanView || tab.isSystemTab)
      return fail("対象タブが全員公開ではありません。取得を停止しました");
    const tabId = tab.identifier;
    if (settings.channel !== tabId)
      return fail(
        `対象チャット欄にはtabIdentifierを指定してください: ${tabId}`,
      );
    for (const el of rows) seen.add(component(el).chatMessage.identifier);
    const scan = () => {
      if (!root.isConnected || !root.getClientRects().length)
        return fail("タブが切り替わりました。対象を確認して再接続してください");
      if (
        component(root)?.chatTab !== tab ||
        !tab.plCanView ||
        !tab.guestCanView ||
        tab.isSystemTab
      )
        return fail("対象タブが全員公開ではありません。取得を停止しました");
      for (const el of root.querySelectorAll("chat-message")) {
        const m = component(el)?.chatMessage;
        if (
          !m ||
          typeof m.identifier !== "string" ||
          typeof m.timestamp !== "number"
        )
          return fail("発言IDまたは時刻の判定に失敗しました");
        if (seen.has(m.identifier) || m.timestamp <= connectedAt) continue;
        if (m.tabIdentifier !== tabId)
          return fail("対象タブの判定に失敗しました");
        if (
          typeof m.isDirect !== "boolean" ||
          typeof m.isSecret !== "boolean" ||
          typeof m.isSystem !== "boolean" ||
          typeof m.isDicebot !== "boolean" ||
          typeof m.isOutOfStory !== "boolean"
        )
          return fail("公開範囲の判定に失敗しました");
        if (
          m.isDirect ||
          m.isSecret ||
          m.isSystem ||
          m.isDicebot ||
          m.isOutOfStory ||
          m.isSystemMessage ||
          m.isSystemToPL
        ) {
          seen.add(m.identifier);
          continue;
        }
        if (typeof m.text !== "string" || typeof m.name !== "string")
          return fail("本文または話者を抽出できません");
        const sender = component(el)?.objectStore?.get(m.sendFrom);
        if (!sender || typeof sender.aliasName !== "string")
          return fail("話者種別を確認できません");
        if (sender.aliasName !== "character") {
          seen.add(m.identifier);
          continue;
        }
        send({
          messageId: m.identifier,
          contextId: settings.contextId,
          speaker: { kind: "character", id: m.sendFrom, name: m.name },
          text: m.text,
          occurredAt: new Date(m.timestamp).toISOString(),
          channel: "main",
        });
      }
    };
    const observer = new MutationObserver(() => queueMicrotask(scan));
    observer.observe(root, { childList: true, subtree: true });
    const timer = setInterval(scan, 1000);
    cleanup = () => {
      observer.disconnect();
      clearInterval(timer);
    };
    ready("ユドナリウム / 全員公開タブの新規キャラ発言のみ");
  } else if (settings.adapter === "kagaribi") {
    try {
      const bridge = globalThis.__trpgKagaribi;
      const { chat, contextId, api } = bridge.inspect();
      const target = settings.channel;
      if (
        contextId !== settings.contextId ||
        !["main", "talk"].includes(target)
      )
        throw new Error("篝火の部屋と公開タブを確認してください");
      // Observe insertions only. Delayed sync can include old messages.
      const observe = (event) => {
        try {
          const current = bridge.inspect();
          if (current.chat !== chat || current.contextId !== contextId)
            return fail("篝火の部屋が変わりました。再接続してください");
          for (const { insert } of event.changes.delta) {
            if (!Array.isArray(insert)) continue;
            for (const m of insert) {
              if (stopped) return;
              if (m?.tab !== target) continue;
              const data = bridge.dialogue(
                m,
                connectedAt,
                settings.irodoriV5,
                api,
              );
              if (data) send({ ...data, contextId });
            }
          }
        } catch (e) {
          fail(e.message);
        }
      };
      chat.observe(observe);
      cleanup = () => chat.unobserve(observe);
      ready(
        `篝火 / ${target === "main" ? "メイン" : "雑談"} / 新規公開発言のみ`,
      );
    } catch (e) {
      fail(e.message);
    }
  } else if (settings.adapter === "ccfolia") {
    try {
      const api = globalThis.__trpgCcfolia;
      if (!api)
        throw new Error(
          "ココフォリアの取得処理を読み込めません。拡張を再読み込みしてください",
        );
      const initial = api.inspect();
      const target = settings.channel || "main";
      if (
        initial.contextId !== settings.contextId ||
        !initial.channels.some((c) => c.id === target)
      )
        throw new Error(
          "ココフォリアの対象の部屋または公開タブを確認できません",
        );
      let previous = initial.messages;
      for (const id of Object.keys(initial.messages)) seen.add(id);
      if (seen.size > 20000)
        throw new Error("発言数の上限に達しました。再接続してください");
      const scan = () => {
        if (stopped) return;
        try {
          if (api.store() !== initial.store)
            throw new Error(
              "ココフォリアの画面が変わりました。再接続してください",
            );
          const current = api.inspect(initial.store);
          if (
            current.contextId !== settings.contextId ||
            !current.channels.some((c) => c.id === target)
          )
            throw new Error(
              "ココフォリアの対象タブが公開ではありません。取得を停止しました",
            );
          if (previous === current.messages) return;
          if (Object.keys(current.messages).length > 20000)
            throw new Error("発言数の上限に達しました。再接続してください");
          previous = current.messages;
          for (const [id, message] of Object.entries(current.messages)) {
            if (seen.has(id)) continue;
            if (message?._id !== id || typeof message.channel !== "string")
              throw new Error("ココフォリアの発言IDまたはタブを確認できません");
            if (message.channel !== target) continue;
            const time = api.timestamp(message.createdAt);
            if (time === null) continue;
            const data =
              time > connectedAt
                ? api.dialogue(message, settings.irodoriV5)
                : null;
            if (!data) {
              seen.add(id);
              if (seen.size > 20000)
                throw new Error("発言数の上限に達しました。再接続してください");
              continue;
            }
            send({
              ...data,
              messageId: id,
              contextId: settings.contextId,
              occurredAt: new Date(time).toISOString(),
              channel: "main",
            });
            if (stopped) return;
          }
        } catch (e) {
          fail(e.message);
        }
      };
      const unsubscribe = initial.store.subscribe(scan);
      const timer = setInterval(scan, 1000);
      cleanup = () => {
        unsubscribe();
        clearInterval(timer);
      };
      ready(
        `ココフォリア / ${initial.channels.find((c) => c.id === target).name} / 新規公開発言のみ / ダイス結果は読みません`,
      );
      scan();
    } catch (e) {
      fail(e.message);
    }
  } else if (settings.adapter === "onsenroom") {
    try {
      const api = globalThis.__trpgOnsenroom;
      const initial = api.inspect();
      const target = settings.channel;
      if (
        initial.contextId !== settings.contextId ||
        !api.CHANNELS.some((c) => c.id === target)
      )
        throw new Error("オンセンルームの部屋と公開タブを確認してください");
      const since = api.now() - 10000;
      let previous = initial.rows;
      const keyOf = (row) => {
        const key = api.key(row);
        if (!key) throw new Error("オンセンルームの発言IDを確認できません");
        return key;
      };
      for (const row of previous) seen.add(keyOf(row));
      const scan = () => {
        if (stopped) return;
        try {
          const { contextId, rows } = api.inspect();
          if (contextId !== settings.contextId)
            throw new Error(
              "オンセンルームの部屋が変わりました。再接続してください",
            );
          if (rows === previous) return;
          previous = rows;
          // Newest first on the page.
          for (const row of [...rows].reverse()) {
            const messageId = keyOf(row);
            if (seen.has(messageId)) continue;
            const data = api.dialogue(row, target, since, settings.irodoriV5);
            if (data) send({ ...data, messageId, contextId });
            else seen.add(messageId);
            if (stopped) return;
          }
        } catch (e) {
          fail(e.message);
        }
      };
      const timer = setInterval(scan, 500);
      cleanup = () => clearInterval(timer);
      ready(
        `オンセンルーム / ${api.CHANNELS.find((c) => c.id === target).name} / 新規公開発言のみ`,
      );
    } catch (e) {
      fail(e.message);
    }
  } else if (settings.adapter === "tekey") {
    try {
      const api = globalThis.__trpgTekey;
      const initial = api.inspect();
      const target = settings.channel;
      const tab = initial.channels.find((c) => c.id === target);
      if (initial.contextId !== settings.contextId || !tab)
        throw new Error("Tekeyのルームと公開タブを確認してください");
      let previous = initial.lines(target);
      for (const m of previous) seen.add(m.chatID);
      const scan = () => {
        if (stopped) return;
        try {
          const current = api.inspect(initial.stores);
          if (
            current.contextId !== settings.contextId ||
            !current.channels.some((c) => c.id === target)
          )
            throw new Error(
              "Tekeyの対象タブが公開ではありません。取得を停止しました",
            );
          const lines = current.lines(target);
          if (lines === previous) return;
          previous = lines;
          for (const m of lines) {
            const messageId = m?.chatID;
            if (typeof messageId !== "string" || !messageId)
              throw new Error("Tekeyの発言IDを確認できません");
            if (seen.has(messageId)) continue;
            const data = api.dialogue(m, target, connectedAt - 10000);
            if (data)
              send({ ...data, messageId, contextId: settings.contextId });
            else seen.add(messageId);
            if (stopped) return;
          }
        } catch (e) {
          fail(e.message);
        }
      };
      const unsubscribe = initial.stores.chat.subscribe(scan);
      const timer = setInterval(scan, 1000);
      cleanup = () => {
        unsubscribe();
        clearInterval(timer);
      };
      ready(`Tekey / ${tab.name} / 新規公開発言のみ / ダイス結果は読みません`);
    } catch (e) {
      fail(e.message);
    }
  } else if (settings.adapter === "roll20") {
    try {
      const api = globalThis.__trpgRoll20;
      const { root, contextId } = api.inspect();
      if (contextId && contextId !== settings.contextId)
        throw new Error("Roll20のゲームが変わりました。再接続してください");
      const lines = () => root.querySelectorAll("[data-messageid]");
      for (const el of lines()) seen.add(el.dataset.messageid);
      const reported = new Set();
      const receive = (el) => {
        const messageId = el.dataset?.messageid;
        if (stopped || !messageId || seen.has(messageId)) return;
        // Older lines are put in above the ones already here.
        let next = el.nextElementSibling;
        while (next && !seen.has(next.dataset?.messageid))
          next = next.nextElementSibling;
        const older = !!next;
        const time = api.timeOf(messageId);
        const { data, unknown } =
          older || (time !== null && time < connectedAt - 10000)
            ? {}
            : api.dialogue(el);
        if (data)
          return send({ ...data, messageId, contextId: settings.contextId });
        seen.add(messageId);
        if (unknown && !reported.has(unknown)) {
          reported.add(unknown);
          emit(
            "diagnostic",
            `Roll20 / 接続中 / 知らない種類の発言は読みません: ${unknown}`,
          );
        }
      };
      const observer = new MutationObserver((changes) => {
        try {
          const added = changes.flatMap((change) => [...change.addedNodes]);
          for (const el of added) if (el.parentNode === root) receive(el);
        } catch (e) {
          fail(e.message);
        }
      });
      observer.observe(root, { childList: true });
      const timer = setInterval(() => {
        if (
          !root.isConnected ||
          document.querySelector("#textchat .content") !== root
        )
          fail("Roll20のチャット欄が変わりました。再接続してください");
      }, 1000);
      cleanup = () => {
        observer.disconnect();
        clearInterval(timer);
      };
      ready("Roll20 / 新規公開発言のみ / ダイス結果は読みません");
    } catch (e) {
      fail(e.message);
    }
  } else if (settings.adapter === "dodontof2") {
    try {
      const api = globalThis.__trpgDodontof2;
      const { root, contextId, channels } = api.inspect();
      const target = settings.channel;
      if (
        contextId !== settings.contextId ||
        !channels.some((c) => c.id === target)
      )
        throw new Error("どどんとふ２の部屋とチャットタブを確認してください");
      // Numbers only go up, so older lines read in later stay below this.
      const last = Math.max(0, ...[...root.children].map(api.numberOf));
      const scan = () => {
        if (stopped) return;
        try {
          const current = api.inspect();
          if (current.root !== root || current.contextId !== contextId)
            throw new Error(
              "どどんとふ２のチャットウィンドウが変わりました。再接続してください",
            );
          if (!current.channels.some((c) => c.id === target))
            throw new Error(
              "どどんとふ２の対象タブがなくなりました。再接続してください",
            );
          for (const line of root.children) {
            const number = api.numberOf(line);
            if (number === null || number <= last) continue;
            const messageId = String(number);
            if (seen.has(messageId)) continue;
            const data = api.dialogue(line, target, settings.irodoriV5);
            if (data) send({ ...data, messageId, contextId });
            else seen.add(messageId);
            if (stopped) return;
          }
        } catch (e) {
          fail(e.message);
        }
      };
      const observer = new MutationObserver(scan);
      observer.observe(root, { childList: true });
      const timer = setInterval(scan, 1000);
      cleanup = () => {
        observer.disconnect();
        clearInterval(timer);
      };
      ready(
        `どどんとふ２ / ${target} / 新規公開発言のみ / ダイス結果は読みません`,
      );
    } catch (e) {
      fail(e.message);
    }
  } else fail("未対応のツールです");
})();
