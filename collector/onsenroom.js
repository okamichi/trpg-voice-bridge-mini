// OnsenRoom keeps the lines it shows in a page variable, rebuilt every second
// from the room's data. Read that; its chat element joins name and text.
(() => {
  const CHANNELS = [
    { id: "1", name: "メイン" },
    { id: "2", name: "雑談" },
  ];
  function inspect() {
    const contextId = document.getElementById("id_room_id")?.value;
    const rows = globalThis.text_chat_array;
    if (
      typeof contextId !== "string" ||
      !contextId ||
      contextId.length > 200 ||
      !document.getElementById("comment_space") ||
      !Array.isArray(rows)
    )
      throw new Error("オンセンルームの部屋に入ってから接続してください");
    // A room always holds a line, if only the one saying it was made.
    if (!rows.length)
      throw new Error(
        "オンセンルームのチャットの読み込みが終わってから接続してください",
      );
    return { contextId, rows };
  }
  // The room's clock, which the times of the lines follow.
  const now = () => Date.now() + (Number(globalThis.time_revised_value) || 0);

  const ENTITIES = { quot: '"', "#039": "'", amp: "&", lt: "<", gt: ">" };
  const decode = (text) =>
    text.replace(/&(quot|#039|amp|lt|gt);/g, (_, name) => ENTITIES[name]);

  // An ID is five characters and comes round again in a long session.
  const key = (row) =>
    Array.isArray(row) && /^[a-zA-Z0-9_]{1,20}$/.test(row[4])
      ? `${row[4]}-${row[0]}`
      : null;

  // The page has already turned the private kinds into these openings. The
  // raw markers are refused too, for one it did not recognize.
  const PRIVATE =
    /^(?:\(秘\) |（プロット）|（シークレットダイス）|\(ウィスパー|\(公開:#|@[^\s&]*&|[ps]d&)/;

  function dialogue(row, channel, since, v5 = false) {
    const [date, , author, text, , flag, type] = row;
    const time = Number(date) * 1000;
    if (
      String(type) !== channel ||
      flag !== 0 ||
      !Number.isSafeInteger(time) ||
      time <= 0 ||
      time < since ||
      typeof author !== "string" ||
      typeof text !== "string" ||
      PRIVATE.test(text)
    )
      return null;
    const name = decode(author).trim();
    // Dice results, comings and goings are all said by システム.
    if (!name || name === "システム" || name.length > 200) return null;
    const source = text.replace(
      /<a href="[^"]*" target="_blank">([^<]*)<\/a>/g,
      "$1",
    );
    // Typed brackets are still escaped here; bare ones are the page's markup.
    if (/[<>]/.test(source)) return null;
    const line = decode(source).trim();
    if (!line || (v5 ? /\u0000/u : /[<>\u0000]/u).test(line)) return null;
    return {
      speaker: { kind: "character", id: name, name },
      text: line,
      occurredAt: new Date(time).toISOString(),
      channel: "main",
    };
  }
  globalThis.__trpgOnsenroom = { CHANNELS, inspect, now, key, dialogue };
})();
