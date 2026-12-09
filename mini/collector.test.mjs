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
