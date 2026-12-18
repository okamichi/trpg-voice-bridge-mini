import test from "node:test";
import assert from "node:assert/strict";
import {
  CandidateScheduler,
  DesignDraft,
  VOICE_PITCHES,
  VOICE_TIMBRES,
  actedLine,
  canStepSpeed,
  checkCaption,
  composeCaption,
  readAdvanced,
  readBasic,
  readDesignAdvanced,
  stepSpeed,
} from "./voice-designer.mjs";
import {
  IRODORI_V5_VOICE_CONFIRMATION,
  V5_SAMPLE_STYLE,
} from "./voice-defaults.mjs";
import { irodoriV5Delivery } from "./irodori-v5.mjs";

const flush = () => new Promise((resolve) => setImmediate(resolve));

// A clock the test moves: timers fire as it passes them.
function fakeClock() {
  const clock = { t: 0, timers: new Set() };
  clock.now = () => clock.t;
  clock.setTimer = (fn, ms) => {
    const timer = { at: clock.t + ms, fn };
    clock.timers.add(timer);
    return timer;
  };
  clock.clearTimer = (timer) => clock.timers.delete(timer);
  clock.advance = (ms) => {
    const end = clock.t + ms;
    for (;;) {
      const [next] = [...clock.timers]
        .filter((x) => x.at <= end)
        .sort((a, b) => a.at - b.at);
      if (!next) break;
      clock.t = next.at;
      clock.timers.delete(next);
      next.fn();
    }
    clock.t = end;
  };
  return clock;
}
// A TTS the test drives: each job is started and finished by hand.
function fakeTts(clock, options = {}) {
  const jobs = [];
  const scheduler = new CandidateScheduler({
    budgetMs: 60000,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    ...options,
    run: (request, candidate, { signal, onStart }) =>
      new Promise((resolve, reject) => {
        const job = { request, candidate, signal, onStart, resolve, reject };
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
        jobs.push(job);
      }),
  });
  // Starts the next job, lets ms pass and finishes it.
  const take = async (ms) => {
    await flush();
    const job = jobs.shift();
    assert.ok(job, "a candidate is waiting for the TTS");
    job.onStart();
    clock.advance(ms);
    job.resolve(Buffer.from(`${job.request.owner}-${job.candidate.label}`));
    await flush();
    return job;
  };
  return { scheduler, jobs, take };
}
const request = (owner, labels, extra = {}) => ({
  owner,
  candidates: labels.map((label) => ({ label })),
  ...extra,
});
const statuses = (r) => r.candidates.map((c) => c.status);

test("the same choices make the same description; every pair makes its own", () => {
  const all = new Set();
  for (const p of VOICE_PITCHES)
    for (const t of VOICE_TIMBRES) {
      const caption = composeCaption(p.id, t.id);
      assert.equal(caption, composeCaption(p.id, t.id));
      assert.match(caption, /声。$/);
      all.add(caption);
    }
  assert.equal(all.size, VOICE_PITCHES.length * VOICE_TIMBRES.length);
  assert.equal(composeCaption("high", "clear"), "透明感のある高めの声。");
  assert.throws(() => composeCaption("high", "loud"), /選んでください/);
});

test("a typed description is checked as /bridge voice checks it and used as written", () => {
  const typed = "透明感のある少し高めの声。柔らかく、芯がある。";
  assert.equal(checkCaption(`  ${typed}\n`), typed);
  assert.throws(() => checkCaption("   "), /入力してください/);
  assert.throws(() => checkCaption("声<b>"), /不正/);
  assert.throws(() => checkCaption("あ".repeat(1001)), /1000文字/);
  assert.equal(checkCaption("あ".repeat(1000)).length, 1000);
  const draft = new DesignDraft();
  draft.setCaption(typed);
  assert.equal(draft.captionSource, "typed");
  const [a] = draft.newGroup(1).candidates;
  assert.equal(draft.candidateVoice(a).caption, typed);
});

test("the speed moves by 0.05 within 0.8 to 1.2, and back to 1", () => {
  assert.equal(stepSpeed(1, "up"), 1.05);
  assert.equal(stepSpeed(1.15, "up"), 1.2);
  assert.equal(stepSpeed(0.85, "down"), 0.8);
  assert.equal(stepSpeed(1.2, "reset"), 1);
  assert.throws(() => stepSpeed(1.2, "up"), /0.8〜1.2/);
  assert.throws(() => stepSpeed(0.8, "down"), /0.8〜1.2/);
  assert.equal(canStepSpeed(1.2, "up"), false);
  assert.equal(canStepSpeed(1.2, "down"), true);
  let speed = 1;
  for (let n = 0; n < 4; n++) speed = stepSpeed(speed, "up");
  assert.equal(speed, 1.2, "no drift after several steps");
});

test("reading settings: blank and 0 differ, and a value out of range changes nothing", () => {
  const settings = { speed: 1, cfgScaleText: 3 };
  assert.deepEqual(
    readAdvanced(settings, {
      cfgScaleText: "",
      cfgScaleSpeaker: "0",
      cfgScaleStyle: "２．５",
      cfgScaleTag: "10",
    }),
    { speed: 1, cfgScaleSpeaker: 0, cfgScaleStyle: 2.5, cfgScaleTag: 10 },
  );
  assert.throws(
    () => readAdvanced(settings, { cfgScaleText: "11" }),
    /本文CFGは空欄または0〜10/,
  );
  assert.throws(() => readAdvanced(settings, { cfgScaleTag: "-1" }), /0〜10/);
  assert.deepEqual(
    readBasic(settings, {
      name: " メリッサの声 ",
      style: "",
      speed: "1.1",
      v5Steps: "32",
    }),
    { speed: 1.1, cfgScaleText: 3, name: "メリッサの声", v5Steps: 32 },
  );
  for (const [fields, message] of [
    [{ speed: "1.5" }, /話す速度は0.8〜1.2/],
    [{ speed: "" }, /話す速度/],
    [{ speed: "1", v5Steps: "0" }, /ステップ数/],
    [{ speed: "1", v5Steps: "2.5" }, /ステップ数/],
    [{ speed: "1", style: "あ".repeat(201) }, /200文字/],
  ])
    assert.throws(() => readBasic(settings, fields), message);
  const draft = new DesignDraft({
    current: {
      id: "v",
      name: "前の名前",
      provider: "irodori-local",
      voiceId: "chat-old",
      caption: "低い声。",
      seed: "7",
      speed: 1.1,
      steps: 20,
      cfgScaleText: 3,
    },
  });
  const before = structuredClone(draft.settings);
  assert.throws(() => draft.setBasic({ name: "x", speed: "2" }));
  assert.throws(() => draft.setAdvanced({ cfgScaleText: "abc" }));
  assert.deepEqual(draft.settings, before);
  assert.deepEqual(readDesignAdvanced({ seed: "", cfgScaleVoice: "" }), {
    seed: null,
    cfgScaleVoice: null,
  });
  assert.equal(readDesignAdvanced({ seed: "０42" }).seed, "42");
  assert.throws(
    () => readDesignAdvanced({ seed: "9223372036854775808" }),
    /seed/,
  );
});

test("a group differs only in its seed; a seed named in the advanced settings goes to A", () => {
  const draft = new DesignDraft();
  draft.choose("high", "soft");
  const group = draft.newGroup(3);
  const [a, b, c] = group.candidates;
  assert.deepEqual(
    group.candidates.map((x) => x.label),
    ["A", "B", "C"],
  );
  assert.equal(new Set([a.seed, b.seed, c.seed]).size, 3);
  for (const x of [b, c]) {
    assert.equal(x.caption, a.caption);
    assert.equal(x.sample, IRODORI_V5_VOICE_CONFIRMATION);
    assert.equal(x.sampleStyle, V5_SAMPLE_STYLE);
  }
  // A candidate is heard with the delivery of the line it is made with.
  const voice = draft.candidateVoice(a);
  assert.equal(voice.style, V5_SAMPLE_STYLE);
  assert.equal(voice.voiceId, "none");
  assert.equal(voice.sample, undefined);
  draft.setDesignAdvanced({ seed: "12345", cfgScaleVoice: "0" });
  const next = draft.newGroup(2);
  assert.equal(next.candidates[0].seed, "12345");
  assert.notEqual(next.candidates[1].seed, "12345");
  assert.equal(draft.candidateVoice(next.candidates[0]).cfgScaleVoice, 0);
  assert.equal(draft.previousGroup, group, "the group before is kept");
  draft.swapGroups();
  assert.equal(draft.group, group);
  // One more, up to three.
  const single = new DesignDraft();
  single.setCaption("低い声。");
  single.newGroup(1);
  single.addCandidate();
  single.addCandidate();
  assert.throws(() => single.addCandidate(), /3案まで/);
});

test("choosing, changing and going back keep each candidate's WAV and words", () => {
  const draft = new DesignDraft();
  draft.setCaption("低く落ち着いた声。");
  const [a, b] = draft.newGroup(2).candidates;
  assert.throws(() => draft.select("A"), /まだ選べません/);
  Object.assign(a, { status: "done", wav: Buffer.from("A") });
  Object.assign(b, { status: "done", wav: Buffer.from("B") });
  draft.select("B");
  assert.equal(draft.history.length, 0);
  assert.equal(draft.setSpeed("up"), true);
  assert.equal(draft.settings.speed, 1.05);
  draft.setStyle("穏やかで優しい話し方。");
  // A trial reads with the reading settings, not the line's delivery.
  assert.equal(draft.trialVoice().style, "穏やかで優しい話し方。");
  assert.equal(draft.trialVoice().speed, 1.05);
  // The same conditions with another seed; the description now with this seed.
  const other = draft.derive("reseed");
  assert.notEqual(other.seed, b.seed);
  assert.equal(other.caption, b.caption);
  draft.setCaption("高く明るい声。");
  const reshaped = draft.derive("reshape");
  assert.equal(reshaped.seed, b.seed);
  assert.equal(reshaped.caption, "高く明るい声。");
  Object.assign(reshaped, { status: "done", wav: Buffer.from("B2") });
  draft.adopt(reshaped);
  assert.equal(draft.registration().caption, "高く明るい声。");
  draft.undo();
  assert.equal(draft.selected, b);
  assert.equal(draft.settings.style, "穏やかで優しい話し方。");
  draft.undo();
  draft.undo();
  assert.equal(draft.settings.speed, 1);
  assert.equal(draft.settings.style, undefined);
  assert.throws(() => draft.undo(), /戻せる変更はありません/);
  // The acting buttons act on the line last tried, or the candidate's own.
  assert.equal(draft.trialBase(), IRODORI_V5_VOICE_CONFIRMATION);
  draft.trialText = "今日はここまで。";
  assert.equal(
    actedLine("anger", draft.trialBase()),
    "（怒り）今日はここまで。",
  );
  for (const act of ["joy", "anger", "sadness", "whisper"])
    assert.doesNotThrow(() =>
      irodoriV5Delivery(actedLine(act, "行きましょう。")),
    );
  assert.match(
    irodoriV5Delivery(actedLine("anger", "行きましょう。")).input,
    /^\[angry\]/,
  );
});

test("a voice made again keeps its settings; the registration holds the chosen words", () => {
  const current = {
    id: "old",
    name: "メリッサの声",
    provider: "irodori-local",
    voiceId: "chat-old",
    caption: "低い声。",
    seed: "7",
    speed: 1.1,
    steps: 20,
    v5Steps: 30,
    style: "淡々とした話し方。",
    cfgScaleText: 0,
    cfgScaleCaption: 2,
    sample: "前のセリフ。",
    sampleStyle: "前の話し方。",
  };
  const draft = new DesignDraft({ current });
  assert.equal(draft.caption, "低い声。");
  assert.deepEqual(draft.settings, {
    speed: 1.1,
    name: "メリッサの声",
    style: "淡々とした話し方。",
    v5Steps: 30,
    cfgScaleText: 0,
  });
  // A remake starts from v5's line, not the one saved.
  assert.equal(draft.sample, IRODORI_V5_VOICE_CONFIRMATION);
  const [a] = draft.newGroup(1).candidates;
  Object.assign(a, { status: "done", wav: Buffer.from("A") });
  draft.select("A");
  draft.setBasic({
    name: "メリッサの声",
    style: "",
    speed: "1.1",
    v5Steps: "",
  });
  const voice = draft.registration();
  assert.equal(voice.voiceId, "none");
  assert.equal(voice.seed, a.seed);
  assert.equal(voice.sample, IRODORI_V5_VOICE_CONFIRMATION);
  assert.equal(voice.sampleStyle, V5_SAMPLE_STYLE);
  assert.equal(voice.style, undefined, "a cleared style is not carried");
  assert.equal(voice.v5Steps, undefined);
  assert.equal(voice.cfgScaleText, 0, "0 is kept as a value");
  assert.equal(voice.cfgScaleCaption, 2, "what the screen does not show stays");
  assert.equal(voice.id, undefined);
});

test("everyone's A comes before any B, and B stops at the budget (8 people, 5 s each)", async () => {
  const clock = fakeClock();
  const { scheduler, take } = fakeTts(clock);
  const requests = [];
  for (let n = 1; n <= 8; n++)
    requests.push(scheduler.add(request(`PL${n}`, ["A", "B"])));
  const order = [];
  for (let n = 0; n < 12; n++) {
    const job = await take(5000);
    order.push(`${job.request.owner}-${job.candidate.label}`);
  }
  await flush();
  assert.deepEqual(order, [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `PL${n}-A`),
    ...[1, 2, 3, 4].map((n) => `PL${n}-B`),
  ]);
  for (const r of requests.slice(0, 4))
    assert.deepEqual(statuses(r), ["done", "done"]);
  for (const r of requests.slice(4)) {
    assert.deepEqual(statuses(r), ["done", "skipped"]);
    assert.equal(r.skipped, true);
    assert.equal(r.active, false);
  }
});

test("B starts after an A of 30 s, not after one of 35 s; an A past the budget is kept", async () => {
  for (const [ms, expected] of [
    [30000, ["done", "done"]],
    [35000, ["done", "skipped"]],
    [70000, ["done", "skipped"]],
  ]) {
    const clock = fakeClock();
    const { scheduler, take, jobs } = fakeTts(clock);
    const r = scheduler.add(request("PL1", ["A", "B"]));
    await take(ms);
    if (expected[1] === "done") await take(30000);
    await flush();
    assert.deepEqual(statuses(r), expected, `A took ${ms} ms`);
    assert.equal(jobs.length, 0);
  }
});

test("the estimate follows the wait: B waiting for others, and B waiting at the budget", async () => {
  // A is done in 10 s, but another's A runs until 55 s: 55 + 10 > 60.
  let clock = fakeClock();
  let tts = fakeTts(clock);
  let mine = tts.scheduler.add(request("PL1", ["A", "B"]));
  const other = tts.scheduler.add(request("PL2", ["A"]));
  await tts.take(10000);
  await tts.take(45000);
  await flush();
  assert.deepEqual(statuses(mine), ["done", "skipped"]);
  assert.deepEqual(statuses(other), ["done"]);
  // B still waits in the line when the budget passes.
  clock = fakeClock();
  tts = fakeTts(clock);
  mine = tts.scheduler.add(request("PL1", ["A", "B"]));
  tts.scheduler.add(request("PL2", ["A"]));
  await tts.take(10000);
  await flush();
  const long = tts.jobs.shift();
  long.onStart();
  clock.advance(55000);
  assert.deepEqual(statuses(mine), ["done", "skipped"]);
  long.resolve(Buffer.from("x"));
  await flush();
  assert.equal(tts.jobs.length, 0, "B was never sent");
  // B handed to the TTS but held behind live lines until the estimate no
  // longer fits: it is skipped when its synthesis would start.
  clock = fakeClock();
  tts = fakeTts(clock);
  mine = tts.scheduler.add(request("PL1", ["A", "B"]));
  await tts.take(20000);
  await flush();
  const held = tts.jobs.shift();
  clock.advance(25000);
  assert.throws(() => held.onStart(), /見送り/);
  held.reject(new Error("skipped"));
  await flush();
  assert.deepEqual(statuses(mine), ["done", "skipped"]);
});

test("a B started in time is kept past the budget; only C is skipped", async () => {
  const clock = fakeClock();
  const { scheduler, take, jobs } = fakeTts(clock);
  const r = scheduler.add(request("PL1", ["A", "B", "C"]));
  await take(10000);
  await take(55000);
  await flush();
  assert.deepEqual(statuses(r), ["done", "done", "skipped"]);
  assert.equal(jobs.length, 0);
});

test("one candidate asked is one made; another asked later is a request of its own", async () => {
  const clock = fakeClock();
  const { scheduler, take, jobs } = fakeTts(clock);
  const first = scheduler.add(request("PL1", ["A"]));
  const a = (await take(70000)).candidate;
  await flush();
  assert.equal(jobs.length, 0, "nothing more without asking");
  assert.equal(first.active, false);
  // Asked after the budget, the added one is still made: it is its request's
  // first.
  const added = scheduler.add(request("PL1", ["B"]));
  await take(40000);
  await flush();
  assert.deepEqual(statuses(added), ["done"]);
  assert.equal(a.status, "done", "the first candidate stays");
  assert.ok(a.wav);
});

test("stopping keeps what is done, aborts the one being made and drops its late result; others go on", async () => {
  const clock = fakeClock();
  const { scheduler, take, jobs } = fakeTts(clock);
  const mine = scheduler.add(request("PL1", ["A", "B", "C"]));
  const other = scheduler.add(request("PL2", ["A", "B"]));
  await take(5000);
  await take(5000);
  await flush();
  // PL1's B is being made when PL1 chooses A.
  const b = jobs.shift();
  b.onStart();
  scheduler.stop(mine);
  assert.equal(b.signal.aborted, true);
  b.resolve(Buffer.from("late"));
  await flush();
  assert.deepEqual(statuses(mine), ["done", "stopped", "stopped"]);
  assert.equal(mine.candidates[1].wav, undefined, "the late WAV is dropped");
  await take(5000);
  await flush();
  assert.deepEqual(statuses(other), ["done", "done"]);
  assert.equal(jobs.length, 0, "C never started");
});
