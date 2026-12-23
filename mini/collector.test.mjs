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
