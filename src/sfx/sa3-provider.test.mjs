import test from "node:test";
import assert from "node:assert/strict";
import { mockWav, inspectWav } from "../provider.mjs";
import { Sa3SfxProvider, sfxBaseUrl } from "./sa3-provider.mjs";
import { scaleWav } from "./audio.mjs";

const BASE = "http://127.0.0.1:8006";

// A fake sa3-server: each poll answers with the next status of `polls`.
function server({ generate, polls = [], health } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const { pathname, search } = new URL(url);
    calls.push({ path: pathname, search, init });
    if (init.signal?.aborted) throw init.signal.reason;
    if (pathname === "/health")
      return Response.json(
        health ?? {
          status: "ok",
          model: "small-sfx",
          encoding: "q8_0",
          loaded: true,
        },
      );
    if (pathname === "/load")
      return Response.json({
        success: true,
        status: "loaded",
        load_seconds: 0.3,
      });
    if (pathname === "/generate")
      return generate
        ? generate(init)
        : Response.json({ success: true, session_id: "abc", seed: 7 });
    if (pathname.startsWith("/poll_status/")) {
      const next = polls.shift() ?? { status: "generating" };
      return next instanceof Response ? next : Response.json(next);
    }
    return new Response("{}", { status: 404 });
  };
  return {
    calls,
    provider: new Sa3SfxProvider({
      baseUrl: BASE,
      fetchImpl,
      pollMs: 1,
    }),
  };
}

const completed = (wav = mockWav(0.5)) => ({
  success: true,
  status: "completed",
  audio_data: wav.toString("base64"),
  meta: { seed: 42 },
});

test("sfxBaseUrl takes http(s) addresses only", () => {
  assert.equal(sfxBaseUrl("http://127.0.0.1:8006/"), BASE);
  assert.equal(
    sfxBaseUrl(" https://example.test:9000 "),
    "https://example.test:9000",
  );
  for (const bad of [
    "127.0.0.1:8006",
    "ftp://127.0.0.1",
    "http://user:pw@127.0.0.1",
    "http://127.0.0.1?x=1",
    "not a url",
  ])
    assert.equal(sfxBaseUrl(bad), null, bad);
});

test("generate posts the request, polls with consume=1 and returns the WAV", async () => {
  const { calls, provider } = server({
    polls: [
      { success: true, status: "queued" },
      { success: true, status: "generating", progress: 50 },
      completed(),
    ],
  });
  const result = await provider.generate({
    prompt: "powerful roar of dragon",
    durationSeconds: 5,
    steps: 8,
  });
  const body = JSON.parse(calls.find((c) => c.path === "/generate").init.body);
  assert.deepEqual(body, {
    prompt: "powerful roar of dragon",
    duration: 5,
    steps: 8,
    seed: -1,
    keep_models: true,
  });
  const polls = calls.filter((c) => c.path === "/poll_status/abc");
  assert.equal(polls.length, 3);
  assert.ok(polls.every((c) => c.search === "?consume=1"));
  assert.equal(result.seed, 42);
  assert.ok(Math.abs(result.durationSeconds - 0.5) < 0.01);
  inspectWav(result.wav);
});

test("a failed job, a busy server and a bad WAV are errors", async () => {
  await assert.rejects(
    server({
      polls: [{ success: false, status: "failed", error: "boom" }],
    }).provider.generate({ prompt: "x", durationSeconds: 1 }),
    /効果音を生成できませんでした：boom/,
  );
  await assert.rejects(
    server({
      generate: () => Response.json({ error: "busy" }, { status: 409 }),
    }).provider.generate({ prompt: "x", durationSeconds: 1 }),
    (e) => e.status === 409,
  );
  await assert.rejects(
    server({
      polls: [
        {
          status: "completed",
          audio_data: Buffer.from("not a wav").toString("base64"),
        },
      ],
    }).provider.generate({ prompt: "x", durationSeconds: 1 }),
    /WAV/,
  );
  await assert.rejects(
    server({
      polls: [new Response("{}", { status: 404 })],
    }).provider.generate({ prompt: "x", durationSeconds: 1 }),
    /生成結果を失いました/,
  );
  const down = new Sa3SfxProvider({
    baseUrl: BASE,
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    down.generate({ prompt: "x", durationSeconds: 1 }),
    /接続できません/,
  );
  assert.deepEqual(await down.health(), { available: false, loaded: false });
});

test("an abort stops polling", async () => {
  const { provider } = server();
  const controller = new AbortController();
  const job = provider.generate(
    { prompt: "x", durationSeconds: 1 },
    controller.signal,
  );
  setTimeout(() => controller.abort(new Error("stopped")), 10);
  await assert.rejects(job, /stopped/);
});

test("health reports the model and whether it is loaded", async () => {
  const health = await server().provider.health();
  assert.equal(health.available, true);
  assert.equal(health.loaded, true);
  assert.equal(health.model, "small-sfx");
  assert.equal(health.encoding, "q8_0");
});

test("scaleWav lowers the level and keeps rate and channels", () => {
  const wav = mockWav(0.2);
  const half = scaleWav(wav, 0.5);
  const a = inspectWav(wav),
    b = inspectWav(half);
  assert.equal(b.sampleRateHz, a.sampleRateHz);
  assert.equal(b.channels, a.channels);
  assert.ok(Math.abs(b.durationMs - a.durationMs) < 1);
  let peakA = 0,
    peakB = 0;
  for (let i = 44; i < wav.length; i += 2)
    peakA = Math.max(peakA, Math.abs(wav.readInt16LE(i)));
  for (let i = 44; i < half.length; i += 2)
    peakB = Math.max(peakB, Math.abs(half.readInt16LE(i)));
  assert.ok(peakA > 0);
  assert.ok(Math.abs(peakB - peakA / 2) <= 1);
});
