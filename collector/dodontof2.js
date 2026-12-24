// DodontoF2 (its classic screen) draws every tab's lines into one chat log,
// each with its tab, its number in the room, and marks for what is private.
(() => {
  // What a plain line is made of. A line with anything more (a dice result, a
  // secret, a button) is not read.
  const PLAIN = ["time", "tabmark", "name", "text", "edited"];
  const has = (el, name) => el.classList.contains(name);

  function inspect() {
    const contextId = /^\/DodontoF2\/room\/(\d+)\/?$/.exec(
      location.pathname,
    )?.[1];
    const root = document.querySelector(".chat .chatlog");
    if (!contextId || !root)
      throw new Error(
        "どどんとふ２の部屋に入り、チャットウィンドウを開いてから接続してください",
      );
    // A tab button reads "name/unread".
    const tabs = [...document.querySelectorAll(".chat .tabs .tab")].map(
      (el) => ({
        name: el.textContent.replace(/\/\d+$/, ""),
        active: has(el, "active"),
      }),
    );
    if (!tabs.length || tabs.some((tab) => !tab.name))
      throw new Error("どどんとふ２のチャットタブを確認できません");
    return {
      root,
      contextId,
      channels: tabs.map(({ name }) => ({ id: name, name })),
      channel: (tabs.find((tab) => tab.active) ?? tabs[0]).name,
    };
  }

  // Lines from a loaded log have no number, and are never new.
  const numberOf = (line) =>
    /^\d{1,15}$/.test(line.dataset?.seq ?? "")
      ? Number(line.dataset.seq)
      : null;

  // The line shows only hours and minutes. Enough to tell what was missed
  // while the page was offline from what was just said.
  function recent(shown, now) {
    const [, h, m] = /^(\d\d):(\d\d)\s*$/.exec(shown ?? "") ?? [];
    if (h === undefined) return false;
    const apart = Math.abs(
      h * 60 + +m - now.getHours() * 60 - now.getMinutes(),
    );
    return Math.min(apart, 1440 - apart) <= 5;
  }

  function dialogue(line, channel, v5 = false, now = new Date()) {
    const parts = {};
    if (!has(line, "line") || line.dataset.tab !== channel) return null;
    if (["whisper", "cardlog", "system"].some((name) => has(line, name)))
      return null;
    for (const el of line.children) {
      const kind = PLAIN.find((name) => has(el, name));
      if (!kind || parts[kind] !== undefined) return null;
      parts[kind] = el.textContent;
    }
    if (parts.name === undefined || parts.text === undefined) return null;
    if (!recent(parts.time, now)) return null;
    const name = parts.name.replace(/：$/, "").trim(),
      text = parts.text.trim();
    if (!name || name.length > 200 || !text) return null;
    // Roll calls and alarms are said by whoever starts them, with no mark.
    if (text === "点呼開始！" || text.startsWith("[アラーム発生："))
      return null;
    if ((v5 ? /\u0000/u : /[<>\u0000]/u).test(text)) return null;
    return {
      speaker: { kind: "character", id: name, name },
      text,
      occurredAt: now.toISOString(),
      channel: "main",
    };
  }
  globalThis.__trpgDodontof2 = { inspect, numberOf, dialogue };
})();
