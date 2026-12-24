import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Runs the Collector's page script in a stand-in FVTT world and returns what
// it hands to the extension for each chat message.
function fvtt() {
  const sent = [];
  let hook;
  const context = {
    window: { postMessage: (message) => sent.push(message) },
    location: { origin: "https://vtt.example" },
    game: { version: "13.345", ready: true, world: { id: "world-1" } },
    Hooks: {
      on: (name, f) => {
        hook = f;
        return 1;
      },
      off() {},
    },
    CONST: { CHAT_MESSAGE_STYLES: { IC: 2 } },
    DOMParser: class {
      parseFromString(html) {
        return {
          querySelector: () => null,
          querySelectorAll: () => [],
          body: { querySelectorAll: () => [], textContent: html },
        };
      }
    },
    Intl,
    __trpgCollectorSettings: { adapter: "fvtt", contextId: "world-1" },
  };
  vm.runInNewContext(
    readFileSync(new URL("../collector/page.js", import.meta.url), "utf8"),
    context,
  );
  let n = 0;
  return (content) => {
    hook({
      whisper: [],
      blind: false,
      rolls: [],
      style: 2,
      speaker: { actor: "actor-1", alias: "メリッサ" },
      id: `m${++n}`,
      content,
      timestamp: Date.now(),
    });
    return sent.filter((m) => m.type === "event").at(-1)?.payload;
  };
}

test("a line up to 500 characters goes whole; a longer one goes as its start, marked", () => {
  const say = fvtt();
  const full = "あ".repeat(500);
  assert.deepEqual([say(full).text, say(full).tooLong], [full, undefined]);
  const long = `巨大な足音と、近づいてくる低い唸り声を描写すること。${"い".repeat(480)}`;
  const sent = say(long);
  assert.equal(sent.tooLong, true);
  assert.equal(sent.text, "巨大な足音と、近づいてくる低い唸…");
  assert.equal(sent.speaker.name, "メリッサ");
});

test("the start of a long line is cut between whole characters, without markup or line breaks", () => {
  const say = fvtt();
  const family = "👨‍👩‍👧";
  const sent = say(`${family.repeat(15)}<b>\n😮‍💨${"x".repeat(500)}`);
  assert.equal(sent.text, `${family.repeat(15)}b…`);
  const flags = say(`\n  ${"🇯🇵".repeat(20)}${"x".repeat(500)}`);
  assert.equal(flags.text, `${"🇯🇵".repeat(16)}…`);
});

test("AXE captures the public tab and forwards only new public character lines", async () => {
  const posted = [];
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    MouseEvent: class {},
    location: { origin: "https://axe.example" },
    window: { postMessage: (message) => posted.push(message) },
    __trpgCollectorSettings: {
      adapter: "udonarium",
      variant: "axe",
      contextId: "axe-test",
      channel: "public-tab",
    },
  });
  const setup = vm.runInContext(
    `(() => {
      const oldGet = Map.prototype.get;
      const publicTab = {
        aliasName: "chat-tab", identifier: "public-tab", name: "メインタブ",
        plCanView: true, guestCanView: true, isSystemTab: false,
        chatMessages: [{ identifier: "history" }], onChildAdded() {},
      };
      const privateTab = { ...publicTab, identifier: "private-tab", guestCanView: false };
      const character = { aliasName: "character", identifier: "character-1" };
      const list = {
        aliasName: "chat-tab-list", identifier: "ChatTabList", chatTabs: [privateTab, publicTab],
      };
      const registry = new Map([publicTab, privateTab, character, list].map(o => [o.identifier, o]));
      globalThis.document = {
        querySelectorAll: () => [],
        querySelector: () => ({ dispatchEvent: () => registry.get("ChatTabList") }),
      };
      return {
        publicTab, privateTab,
        originalGetRestored: () => Map.prototype.get === oldGet,
        deliver(identifier, changes = {}) {
          publicTab.onChildAdded({
            aliasName: "chat", identifier, timestamp: Date.now(),
            tabIdentifier: publicTab.identifier, sendFrom: character.identifier,
            name: "キャラ", sendTo: [], text: "こんばんは。",
            isDirect: false, isSecret: false, isSystem: false, isDicebot: false,
            isSystemMessage: false, isOutOfStory: false, isPseudoDeleted: false,
            isAfterWhisper: false, ...changes,
          });
        },
      };
    })()`,
    context,
  );
  for (const name of ["fly", "page"])
    vm.runInContext(
      readFileSync(new URL(`../collector/${name}.js`, import.meta.url), "utf8"),
      context,
    );
  try {
    assert.equal((await context.__trpgCollectorReady).ok, true);
    assert.equal(setup.originalGetRestored(), true);
    setup.deliver("history");
    setup.deliver("secret", { isSecret: true });
    setup.deliver("secret");
    setup.deliver("whisper", { sendTo: ["player"] });
    setup.deliver("ooc", { isOutOfStory: true });
    setup.deliver("quote", { quoteOf: "secret" });
    setup.deliver("player", { sendFrom: "player" });
    setup.deliver("new");
    setup.deliver("new");
    setup.publicTab.guestCanView = false;
    setup.deliver("after-lock");
    assert.deepEqual(
      posted.filter((m) => m.type === "event").map((m) => m.payload.messageId),
      ["new"],
    );
  } finally {
    context.__trpgCollectorStop();
  }
});

test("Kagaribi forwards only new public lines of the chosen tab", async () => {
  const posted = [];
  let observer;
  const chat = {
    observe: (f) => (observer = f),
    unobserve: (f) => {
      if (observer === f) observer = null;
    },
  };
  const api = {
    R: { room: "abcd2345" },
    doc: { share: new Map([["chat", chat]]) },
    maskNames: () => (text) => text.replaceAll("伏兵", "？？？"),
  };
  const context = vm.createContext({
    Intl,
    location: { origin: "https://kagaribi.pages.dev" },
    window: { postMessage: (message) => posted.push(message) },
    __kgr: api,
    __trpgCollectorSettings: {
      adapter: "kagaribi",
      contextId: "abcd2345",
      channel: "main",
    },
  });
  for (const name of ["kagaribi", "page"])
    vm.runInContext(
      readFileSync(new URL(`../collector/${name}.js`, import.meta.url), "utf8"),
      context,
    );
  assert.equal((await context.__trpgCollectorReady).ok, true);
  const line = (n, changes = {}) => ({
    id: `message${String(n).padStart(3, "a")}`,
    t: Date.now() + 1000,
    cid: "abcdefgh2345",
    role: "pl",
    user: "プレイヤー",
    name: "メリッサ",
    tab: "main",
    kind: "text",
    text: "こんばんは。",
    secret: false,
    ...changes,
  });
  const deliver = (...insert) =>
    observer({ changes: { delta: [{ retain: 3 }, { insert }] } });
  deliver(
    line(1, { t: Date.now() - 60000 }),
    line(2, { secret: true }),
    line(3, { secret: undefined }),
    line(4, { tab: "talk" }),
    line(5, { tab: "spec", role: "spec" }),
    line(6, { kind: "roll" }),
    line(7, { kind: "sys" }),
    line(8),
  );
  deliver(line(8), line(9, { name: "伏兵", text: "伏兵だ！" }));
  observer({ changes: { delta: [{ delete: 2 }] } });
  const events = posted.filter((m) => m.type === "event").map((m) => m.payload);
  assert.deepEqual(
    events.map((e) => [e.messageId, e.speaker.name, e.text]),
    [
      ["messageaa8", "メリッサ", "こんばんは。"],
      ["messageaa9", "？？？", "？？？だ！"],
    ],
  );
  assert.equal(events[0].contextId, "abcd2345");
  assert.equal(events[0].channel, "main");
  api.R = { room: "other234" };
  deliver(line(10));
  assert.equal(posted.filter((m) => m.type === "event").length, 2);
  assert.match(posted.at(-1).payload, /部屋が変わりました/);
  assert.equal(observer, null);
});

const run = (context, ...names) => {
  for (const name of names)
    vm.runInContext(
      readFileSync(new URL(`../collector/${name}.js`, import.meta.url), "utf8"),
      context,
    );
};
const spoken = (posted) =>
  posted
    .filter((m) => m.type === "event")
    .map((m) => [m.payload.speaker.name, m.payload.text]);
const base = (posted, settings) => ({
  Intl,
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval() {},
  window: { postMessage: (message) => posted.push(message) },
  __trpgCollectorSettings: settings,
});

test("Lily forwards public character lines, not votes, records or commands", async () => {
  const posted = [];
  const context = vm.createContext({
    ...base(posted, {
      adapter: "udonarium",
      variant: "lily",
      contextId: "lily-test",
      channel: "sub",
    }),
    MouseEvent: class {},
    location: { origin: "https://lily.example" },
  });
  // The tab on screen is not the one chosen; Lily's tabs say nothing of who
  // may see them.
  const deliver = vm.runInContext(
    `(() => {
      const tab = (identifier) => ({
        aliasName: "chat-tab", identifier, name: identifier,
        chatMessages: [], onChildAdded() {},
      });
      const main = tab("main"), sub = tab("sub");
      const list = {
        aliasName: "chat-tab-list", identifier: "ChatTabList", chatTabs: [main, sub],
      };
      const registry = new Map([
        main, sub, list,
        { aliasName: "character", identifier: "c1" },
        { aliasName: "PeerCursor", identifier: "p1" },
      ].map((o) => [o.identifier, o]));
      globalThis.document = {
        querySelectorAll: () => [],
        querySelector: () => ({ dispatchEvent: () => registry.get("main") }),
      };
      let n = 0;
      return (text, changes = {}) => sub.onChildAdded({
        aliasName: "chat", identifier: "m" + ++n, timestamp: Date.now(),
        tabIdentifier: "sub", sendFrom: "c1", name: "キャラ", sendTo: [], text,
        tags: ["DiceBot"], isDirect: false, isSecret: false, isSystem: false,
        isDicebot: false, isSystemToPL: false, ...changes,
      });
    })()`,
    context,
  );
  run(context, "fly", "page");
  assert.equal((await context.__trpgCollectorReady).ok, true);
  deliver("投票を開始します", { tags: [] });
  deliver("バフを付与 毒/3R > [ゴブリン]");
  deliver("バフのRを減少 [ゴブリン]");
  deliver("0R以下のバフを消去 [ゴブリン]");
  deliver("[HP]変更[-5]＞[ゴブリン 10>5]");
  deliver(":HP-5");
  deliver("ｔ＆毒");
  deliver("秘話", { isDirect: true, sendTo: ["p2"] });
  deliver("S2d6", { isSecret: true });
  deliver("プレイヤー", { sendFrom: "p1" });
  deliver("|漆黒《しっこく》の剣だ");
  assert.deepEqual(spoken(posted), [["キャラ", "しっこくの剣だ"]]);
  deliver("形が違う", { tags: undefined });
  assert.match(posted.at(-1).payload, /公開範囲を確認できません/);
});

test("OnsenRoom forwards public lines, telling apart two that share an ID", async () => {
  const posted = [];
  let scan;
  const now = Math.floor(Date.now() / 1000);
  const row = (id, text, changes = {}) => {
    const r = { date: now, author: "メリッサ", flag: 0, type: "1", ...changes };
    return [r.date, "#000000", r.author, text, id, r.flag, r.type];
  };
  const room = { value: "room1" };
  const context = vm.createContext({
    ...base(posted, {
      adapter: "onsenroom",
      contextId: "room1",
      channel: "1",
      irodoriV5: true,
    }),
    setInterval: (f) => ((scan = f), 1),
    location: { origin: "https://onsen.example" },
    document: { getElementById: (id) => (id === "id_room_id" ? room : {}) },
    text_chat_array: [row("aaaaa", "履歴")],
  });
  run(context, "onsenroom", "page");
  assert.equal((await context.__trpgCollectorReady).ok, true);
  // The page puts the newest first.
  context.text_chat_array = [
    row("aaaaa", "同じID", { date: now + 1 }),
    row("bbbb1", "さんのロール(2d6)", { author: "システム" }),
    row("bbbb2", "(秘) 罠だ", { flag: 1 }),
    row("bbbb3", "（シークレットダイス）"),
    row("bbbb4", "(ウィスパー受信:abc) ひそひそ"),
    row("bbbb5", "(公開:#abcde 発言者ID:x) 秘密"),
    row("bbbb6", "@x& ひそひそ"),
    row("bbbb7", "雑談", { type: "2" }),
    row("bbbb8", "古い", { date: now - 60 }),
    row(
      "bbbb9",
      '&quot;見て&quot; <a href="https://a.example/" target="_blank">https://a.example/</a>',
    ),
    row("bbbc1", "&lt;炎の剣&gt;を抜く"),
    row("aaaaa", "履歴"),
  ];
  scan();
  scan();
  assert.deepEqual(spoken(posted), [
    ["メリッサ", "<炎の剣>を抜く"],
    ["メリッサ", '"見て" https://a.example/'],
    ["メリッサ", "同じID"],
  ]);
  room.value = "room2";
  scan();
  assert.match(posted.at(-1).payload, /部屋が変わりました/);
});

test("OnsenRoom reads typed angle brackets with Irodori v5 only", () => {
  const context = vm.createContext({});
  run(context, "onsenroom");
  const now = Math.floor(Date.now() / 1000);
  const read = (text, v5) =>
    context.__trpgOnsenroom.dialogue(
      [now, "#000000", "メリッサ", text, "aaaaa", 0, "1"],
      "1",
      0,
      v5,
    )?.text ?? null;
  assert.equal(read("&lt;炎の剣&gt;を抜く", true), "<炎の剣>を抜く");
  assert.equal(read("&lt;炎の剣&gt;を抜く", false), null);
  assert.equal(read("&lt;炎の剣&gt;を抜く"), null);
  assert.equal(read("＜炎の剣＞を抜く", false), "＜炎の剣＞を抜く");
  // Markup of the page's own, and hidden lines, are read with neither.
  for (const text of [
    "<b>太字</b>",
    "(秘) &lt;罠&gt;だ",
    "（プロット）",
    "（シークレットダイス）",
    "(公開:#abcde 発言者ID:x) &lt;罠&gt;だ",
  ])
    assert.equal(read(text, true), null, text);
});

test("Tekey forwards lines open to everyone from the chosen tab", async () => {
  const posted = [];
  const store = (state) => ({
    getState: () => state,
    subscribe: (f) => ((state.changed = f), () => (state.changed = null)),
  });
  const chatState = {
    isInitial: false,
    activeTabs: { main: "t2" },
    tabsLog: { t1: [{ chatID: "old" }] },
  };
  const roomState = {
    roomID: "room1",
    chatTabs: [
      { tabID: "t2", name: "秘密", scope: ["u1"], order: 0 },
      { tabID: "t1", name: "メイン", scope: [], order: 1 },
    ],
  };
  const hook = (value) => ({
    memoizedState: { memoizedState: null, next: { memoizedState: value } },
  });
  const chatArea = {
    __reactFiber$x: {
      memoizedState: null,
      return: {
        ...hook([() => {}, [store(chatState), () => {}]]),
        return: hook([() => {}, [store(roomState), () => {}]]),
      },
    },
  };
  const context = vm.createContext({
    ...base(posted, { adapter: "tekey", contextId: "room1", channel: "t1" }),
    location: { origin: "https://tekey.jp" },
    document: { getElementById: () => chatArea },
  });
  run(context, "tekey");
  const found = context.__trpgTekey.inspect();
  assert.equal(found.channel, "t1");
  assert.deepEqual(
    [...found.channels].map((c) => c.name),
    ["メイン"],
  );
  run(context, "page");
  assert.equal((await context.__trpgCollectorReady).ok, true);
  let n = 0;
  const say = (text, changes = {}) => {
    chatState.tabsLog = {
      ...chatState.tabsLog,
      t1: [
        ...chatState.tabsLog.t1,
        {
          chatID: `c${++n}`,
          tabID: "t1",
          uid: "u1",
          name: "メリッサ",
          text,
          scope: [],
          timestamp: Date.now(),
          ...changes,
        },
      ],
    };
    chatState.changed?.();
  };
  say("秘話", { scope: ["u1", "u2"] });
  say("範囲不明", { scope: undefined });
  say("2d6 → 7", { dicerollIndex: 3 });
  say("ログインしました", { uid: "tekey-system" });
  say("メリッサのHPを-5 (10 → 5)");
  say("古い", { timestamp: Date.now() - 60000 });
  say("|漆黒《しっこく》の**剣**だ");
  assert.deepEqual(spoken(posted), [["メリッサ", "しっこくの剣だ"]]);
  // A whisper opened to all later is not a new line.
  chatState.tabsLog = {
    t1: chatState.tabsLog.t1.map((m) => ({ ...m, scope: [] })),
  };
  chatState.changed();
  assert.equal(spoken(posted).length, 1);
  roomState.chatTabs = [{ tabID: "t1", name: "メイン", scope: ["u1"] }];
  say("閉じたあと");
  assert.equal(spoken(posted).length, 1);
  assert.match(posted.at(-1).payload, /公開/);
  assert.equal(chatState.changed, null);
});

// As much of an element as the Roll20 adapter reads.
const element = (tagName, classes, children = [], changes = {}) => {
  const el = {
    nodeType: 1,
    tagName,
    classList: Object.assign(classes.split(" ").filter(Boolean), {
      contains: (name) => classes.split(" ").includes(name),
    }),
    childNodes: children.map((c) =>
      typeof c === "string" ? { nodeType: 3, nodeValue: c, textContent: c } : c,
    ),
    getAttribute: (name) => changes[name] ?? null,
    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    },
    dataset: {},
    ...changes,
  };
  el.textContent = el.childNodes.map((c) => c.textContent).join("");
  return el;
};

test("Roll20 forwards plain public lines, naming those said in a row", async () => {
  const posted = [];
  const lines = [];
  let observer;
  const root = { isConnected: true, querySelectorAll: () => lines };
  const context = vm.createContext({
    ...base(posted, { adapter: "roll20", contextId: "123", channel: "main" }),
    MutationObserver: class {
      constructor(f) {
        observer = f;
      }
      observe() {}
      disconnect() {}
    },
    campaign_id: 123,
    location: { origin: "https://app.roll20.net" },
    document: { querySelector: () => root, scripts: [] },
  });
  let n = 0;
  const line = (classes, children, index = lines.length) => {
    const el = element("DIV", `message ${classes}`, children, {
      dataset: { messageid: `m${++n}` },
      parentNode: root,
    });
    lines.splice(index, 0, el);
    lines.forEach((l, i) => {
      l.previousElementSibling = lines[i - 1] ?? null;
      l.nextElementSibling = lines[i + 1] ?? null;
    });
    observer?.([{ addedNodes: [el] }]);
  };
  const by = (name) => element("SPAN", "by", [`${name}:`]);
  line("general", [by("メリッサ"), "履歴"]);
  run(context, "roll20", "page");
  assert.equal((await context.__trpgCollectorReady).ok, true);
  line("general", ["続きの", element("STRONG", "", ["発言"])]);
  line("general", [by("メリッサ"), "さかのぼった履歴"], 0);
  line("general whisper", [by("(From GM)"), "ひそひそ"]);
  line("general", ["名前が分からない"]);
  line("general private", [by("GM"), "秘密"]);
  line("emote", [by("GM"), "手を振る"]);
  line("rollresult", [by("GM"), "7"]);
  line("general", [
    by("GM"),
    "攻撃 ",
    element("SPAN", "inlinerollresult", ["15"]),
  ]);
  line("general newkind", [by("GM"), "新しい種類"]);
  assert.match(posted.at(-1).payload, /newkind$/);
  line("general you", [
    element("DIV", "avatar"),
    element("SPAN", "tstamp", ["10:00"]),
    by("ゴブリン"),
    "ぎゃあ",
  ]);
  assert.deepEqual(spoken(posted), [
    ["メリッサ", "続きの発言"],
    ["ゴブリン", "ぎゃあ"],
  ]);
});

test("DodontoF2 forwards plain public lines of the chosen tab", async () => {
  const posted = [];
  const lines = [];
  let scan;
  let open = true;
  const root = {
    get children() {
      return lines;
    },
  };
  let tabs = ["メイン/0", "雑談/12"];
  const context = vm.createContext({
    ...base(posted, {
      adapter: "dodontof2",
      contextId: "158",
      channel: "メイン",
    }),
    MutationObserver: class {
      constructor(f) {
        scan = f;
      }
      observe() {}
      disconnect() {}
    },
    location: { pathname: "/DodontoF2/room/158" },
    document: {
      querySelector: () => (open ? root : null),
      querySelectorAll: () =>
        tabs.map((t, i) => element("BUTTON", i ? "tab active" : "tab", [t])),
    },
  });
  const clock = (ms = 0) => {
    const d = new Date(Date.now() - ms);
    return [d.getHours(), d.getMinutes()]
      .map((v) => String(v).padStart(2, "0"))
      .join(":");
  };
  const span = (name, text) => element("SPAN", name, [text]);
  let seq = 10;
  const line = (text, { cls = "", more = [], at, tab = "メイン", n } = {}) => {
    lines.push(
      element(
        "DIV",
        `line ${cls}`,
        [
          span("time", `${at ?? clock()} `),
          span("tabmark", `[${tab}]`),
          span("name", "戦士："),
          ...(text === null ? [] : [span("text", text)]),
          ...more,
        ],
        { dataset: { tab, seq: String(n ?? ++seq) } },
      ),
    );
    scan?.();
  };
  line("履歴");
  run(context, "dodontof2");
  const found = context.__trpgDodontof2.inspect();
  assert.equal(found.channel, "雑談");
  assert.deepEqual(
    [...found.channels].map((c) => c.id),
    ["メイン", "雑談"],
  );
  run(context, "page");
  assert.equal((await context.__trpgCollectorReady).ok, true);
  line("こんばんは！");
  line("2d6", { more: [span("dice success", "(2D6) ＞ 11")] });
  line("S3d6", {
    more: [span("dice", "(3D6) ＞ 11"), span("secret", "（シークレット）")],
  });
  line(null, { more: [span("secret", "シークレットダイス")] });
  line("秘話テスト", { cls: "whisper" });
  line("カードを引いた", { cls: "cardlog" });
  line("知らない部品", { more: [element("BUTTON", "newkind", ["押す"])] });
  line("点呼開始！");
  line("[アラーム発生：全員]:");
  line("雑談です", { tab: "雑談" });
  line("さかのぼった履歴", { n: 3 });
  line("ロードした記録", { n: "undefined" });
  line("切断中の発言", { at: clock(30 * 60000) });
  line("<罠>だ");
  // The log is drawn again whole, and a line said before is edited.
  lines.splice(0, lines.length, ...lines);
  line("書き直し", { n: 12, more: [span("edited", "（編集済み）")] });
  line("行くぞ");
  assert.deepEqual(spoken(posted), [
    ["戦士", "こんばんは！"],
    ["戦士", "行くぞ"],
  ]);
  tabs = ["雑談/0"];
  scan();
  assert.match(posted.at(-1).payload, /対象タブがなくなりました/);
  open = false;
  assert.throws(() => context.__trpgDodontof2.inspect(), /チャットウィンドウ/);
});

test("Roll20 message IDs give the time they were made", () => {
  const context = vm.createContext({});
  run(context, "roll20");
  const digits =
    "-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
  const now = Date.now();
  let id = "";
  for (let t = now, i = 0; i < 8; i++, t = Math.floor(t / 64))
    id = digits[t % 64] + id;
  assert.equal(context.__trpgRoll20.timeOf(`${id}abcdefghijkl`), now);
  assert.equal(context.__trpgRoll20.timeOf("m1"), null);
});
