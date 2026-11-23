import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../http.mjs";
import { initialConfig } from "../store.mjs";
import { mockWav } from "../provider.mjs";
import { SFX_DISABLED, SFX_SPEAKER } from "../engine.mjs";

const source = { adapter: "fixture", instanceId: "test", contextId: "room" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await sleep(5);
  }
  assert.ok(fn(), "condition did not settle");
}
function gate() {
  let release;
  const promise = new Promise((r) => (release = r));
  return { promise, release };
}

// A fake SfxProvider: each generate() waits for its own gate when `hold` is set.
function fakeSfx({ hold = false, fail } = {}) {
  const requests = [],
    gates = [];
  return {
    requests,
    gates,
    provider: {
      async generate(request, signal) {
        requests.push(request);
        if (fail) throw fail;
        if (hold) {
          const g = gate();
          gates.push(g);
          await new Promise((resolve, reject) => {
            g.promise.then(resolve);
            signal?.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          });
        }
        return { wav: mockWav(0.3), durationSeconds: 0.3 };
      },
    },
  };
}

function setup(t, sfx) {
  const config = initialConfig({
    alice: {
      name: "Alice",
      voice: "none",
      caption: "落ち着いた声",
      seed: "1",
      steps: 8,
      speed: 1,
    },
  });
  config.provider = {
    type: "mock",
    baseUrl: "http://127.0.0.1:1",
    model: "irodori-tts",
  };
  config.sources = [source];
  config.characters[0].bindings = [{ ...source, speakerId: "alice" }];
  const app = createApp({
    dataDir: mkdtempSync(join(tmpdir(), "engine-sfx-")),
    initial: config,
    localOrigin: "http://127.0.0.1:0",
    providerOptions: sfx ? { sfx: { provider: sfx.provider, steps: 8 } } : {},
  });
  t.after(() => app.close());
  app.engine.connect({ source, collectorId: "collector" });
  app.engine.accepting = true;
  const notifications = [];
  app.engine.on("notification", (n) => notifications.push(n));
  let sequence = 0;
  const event = (text, actor = "alice") => ({
    schemaVersion: 1,
    eventId: `e${++sequence}`,
    roomId: config.roomId,
    sessionId: app.engine.sessionId,
    source: { ...source, messageId: `m${sequence}`, revision: 0 },
    speaker: { kind: "character", id: actor, name: actor },
    channel: "main",
    kind: "dialogue",
    visibility: "public",
    text,
    occurredAt: new Date().toISOString(),
  });
  const send = (e) => app.engine.ingress(e, "collector");
  const ready = () => notifications.filter((n) => n.type === "audio.ready");
  return { ...app, event, send, notifications, ready };
}

test("without --sfx-url a command is refused and not read aloud", async (t) => {
  const a = setup(t);
  const result = a.send(a.event("(SFX:5)powerful roar of dragon"));
  assert.equal(result.status, "ignored");
  assert.equal(result.reason, SFX_DISABLED);
  await sleep(20);
  assert.equal(a.ready().length, 0);
  assert.ok(
    a.notifications.some(
      (n) => n.type === "sfx.notice" && n.notice === "disabled",
    ),
  );
  // An ordinary line still speaks.
  a.send(a.event("こんにちは"));
  await until(() => a.ready().length === 1);
});

test("a sound effect plays for a speaker without a voice, once per event", async (t) => {
  const sfx = fakeSfx();
  const a = setup(t, sfx);
  const e = a.event("（効果音：3）heavy wooden door creaking", "gm");
  assert.equal(a.send(e).status, "queued");
  assert.equal(a.send(e).duplicate, true);
  await until(() => a.ready().length === 1);
  const [n] = a.ready();
  assert.equal(n.kind, "sfx");
  assert.equal(n.characterId, null);
  assert.equal(n.speakerName, SFX_SPEAKER);
  assert.deepEqual(sfx.requests, [
    { prompt: "heavy wooden door creaking", durationSeconds: 3, steps: 8 },
  ]);
  // No character is made for the speaker of a sound effect.
  assert.equal(a.store.config.characters.length, 1);
  // The same text in a new post is a new sound.
  a.send(a.event("（効果音：3）heavy wooden door creaking", "gm"));
  await until(() => a.ready().length === 2);
  assert.equal(sfx.requests.length, 2);
});

test("malformed commands are refused without speech", async (t) => {
  const sfx = fakeSfx();
  const a = setup(t, sfx);
  for (const text of [
    "(SFX:0)roar",
    "(SFX:16)roar",
    "(SFX:abc)roar",
    "(SFX:5)",
  ]) {
    const result = a.send(a.event(text));
    assert.equal(result.status, "ignored", text);
  }
  await sleep(20);
  assert.equal(a.ready().length, 0);
  assert.equal(sfx.requests.length, 0);
  assert.equal(
    a.notifications.filter(
      (n) => n.type === "sfx.notice" && n.notice === "invalid",
    ).length,
    4,
  );
});

test("a Japanese description is generated, with a hint", async (t) => {
  const sfx = fakeSfx();
  const a = setup(t, sfx);
  a.send(a.event("（効果音：5）ドラゴンの咆哮"));
  await until(() => a.ready().length === 1);
  assert.equal(sfx.requests[0].prompt, "ドラゴンの咆哮");
  assert.ok(
    a.notifications.some(
      (n) => n.type === "sfx.notice" && n.notice === "japanese",
    ),
  );
});

test("a line posted after a slow sound effect waits for it", async (t) => {
  const sfx = fakeSfx({ hold: true });
  const a = setup(t, sfx);
  a.send(a.event("(SFX:5)thunder"));
  a.send(a.event("きゃっ"));
  await until(() => sfx.gates.length === 1);
  // The line is made, but not announced ahead of the sound.
  await until(() =>
    [...a.engine.orders.values()].some((o) => !o.kind && o.status === "ready"),
  );
  assert.equal(a.ready().length, 0);
  sfx.gates[0].release();
  await until(() => a.ready().length === 2);
  assert.deepEqual(
    a.ready().map((n) => n.kind ?? "speech"),
    ["sfx", "speech"],
  );
  assert.ok(a.ready()[0].orderSeq < a.ready()[1].orderSeq);
});

test("a failed sound effect is skipped and speech carries on", async (t) => {
  const sfx = fakeSfx({ fail: new Error("効果音サーバーに接続できません") });
  const a = setup(t, sfx);
  a.send(a.event("(SFX:5)explosion"));
  a.send(a.event("うわっ"));
  await until(() => a.ready().length === 1);
  assert.equal(a.ready()[0].kind, undefined);
  const skipped = a.notifications.find((n) => n.type === "order.skipped");
  assert.equal(skipped.kind, "sfx");
  assert.equal(skipped.status, "failed");
  assert.match(skipped.reason, /接続できません/);
  assert.equal(a.engine.degraded, false);
});

test("stopping playback drops a sound effect still being made", async (t) => {
  const sfx = fakeSfx({ hold: true });
  const a = setup(t, sfx);
  a.send(a.event("(SFX:5)thunder"));
  a.send(a.event("(SFX:5)rain"));
  await until(() => sfx.gates.length === 1);
  a.engine.reset();
  sfx.gates[0].release();
  await sleep(30);
  assert.equal(a.ready().length, 0);
  assert.equal(sfx.requests.length, 1);
  // Reading again, a new sound effect is made.
  a.engine.accepting = true;
  a.send(a.event("(SFX:2)door"));
  await until(() => sfx.gates.length === 2);
  sfx.gates[1].release();
  await until(() => a.ready().length === 1);
});
