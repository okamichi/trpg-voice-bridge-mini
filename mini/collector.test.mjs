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
