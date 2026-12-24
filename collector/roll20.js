// Roll20 shows each chat line as an element with its message ID. Its class
// names say what kind of line it is; only plain public lines are taken.
(() => {
  const KNOWN = new Set(["message", "general", "you"]);
  // Kinds that are never read. Any other class is reported, and not read.
  const OTHER = [
    "whisper",
    "private",
    "system",
    "rollresult",
    "emote",
    "desc",
    "api",
    "error",
  ];
  const TAGS = new Set(["STRONG", "B", "EM", "I", "U", "S", "P", "DIV"]);
  const has = (el, name) => el.classList.contains(name);

  function inspect() {
    const root = document.querySelector("#textchat .content");
    if (location.origin !== "https://app.roll20.net" || !root)
      throw new Error("Roll20のゲーム画面を開いてから接続してください");
    let id = globalThis.campaign_id;
    if (!/^\d+$/.test(id ?? ""))
      for (const script of document.scripts) {
        id = /\bcampaign_id\s*=\s*["']?(\d+)/.exec(script.textContent)?.[1];
        if (id) break;
      }
    return { root, contextId: /^\d+$/.test(id ?? "") ? String(id) : "" };
  }

  // Message IDs made by Firebase begin with the time they were made at.
  const DIGITS =
    "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
  function timeOf(id) {
    if (!/^-[\w-]{19}$/.test(id)) return null;
    let time = 0;
    for (const c of id.slice(0, 8)) time = time * 64 + DIGITS.indexOf(c);
    // Anything else of the same shape would give a time far from now.
    return Math.abs(time - Date.now()) < 20 * 365 * 86400000 ? time : null;
  }

  const kind = (el) => {
    const names = [...el.classList];
    if (names.some((name) => OTHER.includes(name))) return { read: false };
    const unknown = names.find((name) => !KNOWN.has(name));
    if (unknown) return { read: false, unknown };
    return { read: has(el, "message") && has(el, "general") };
  };

  function nameIn(el) {
    const by = [...el.childNodes].find((n) => n.nodeType === 1 && has(n, "by"));
    return by
      ? by.textContent
          .trim()
          .replace(/[:：]$/, "")
          .trim()
      : null;
  }
  // Lines said in a row carry the name on the first only.
  function speakerOf(el) {
    for (let line = el; line; line = line.previousElementSibling) {
      if (!line.dataset?.messageid || !kind(line).read) return null;
      const name = nameIn(line);
      if (name !== null) return name;
    }
    return null;
  }
  // The text, or null when the line holds anything but plain formatting: an
  // inline roll, a roll template, a button, a picture.
  function textOf(el, top = true) {
    let text = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) text += node.nodeValue;
      else if (node.nodeType !== 1) continue;
      else if (
        top &&
        ["by", "tstamp", "avatar", "spacer"].some((name) => has(node, name))
      )
        continue;
      else if (node.tagName === "BR") text += "\n";
      else {
        const link =
          node.tagName === "A" &&
          /^https?:/.test(node.getAttribute("href") ?? "");
        if (!link && (!TAGS.has(node.tagName) || node.classList.length))
          return null;
        const inner = textOf(node, false);
        if (inner === null) return null;
        text += inner;
      }
    }
    return text;
  }
  function dialogue(el) {
    const { read, unknown } = kind(el);
    if (!read) return { unknown };
    const name = speakerOf(el),
      text = textOf(el)?.trim();
    if (!name || name.length > 200 || /^\((?:To|From) /i.test(name) || !text)
      return {};
    return {
      data: {
        speaker: { kind: "character", id: name, name },
        text,
        occurredAt: new Date(
          timeOf(el.dataset.messageid) ?? Date.now(),
        ).toISOString(),
        channel: "main",
      },
    };
  }
  globalThis.__trpgRoll20 = { inspect, timeOf, dialogue };
})();
