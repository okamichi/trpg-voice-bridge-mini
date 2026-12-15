// The voice designer's rules, apart from Discord: how a description is made
// from choices, how a reading setting is changed and checked, what a
// candidate and the voice registered from it hold, and in what order the
// candidates of everyone designing at once are generated. Nothing here asks
// an LLM: the guided mode works with the TTS alone.
import { randomUUID } from "node:crypto";
import { check, sampleText, voiceSchema } from "./contracts.mjs";
import { V5_SPEED, v5Speed } from "./irodori-v5.mjs";
import {
  IRODORI_V5_VOICE_CONFIRMATION,
  NEW_VOICE_DEFAULTS,
  V5_SAMPLE_STYLE,
  newVoiceSeed,
  remakeVoice,
} from "./voice-defaults.mjs";

export const DESIGNER = Object.freeze({
  // Designs open at once in one Mini, the forms of /bridge voice included.
  slots: 8,
  // A design ends this long after its owner's last accepted operation.
  ttlMs: 10 * 60000,
  // N: a request's candidates after the first start only within this time.
  budgetMs: 60000,
  defaultCount: 2,
  maxCount: 3,
  speedStep: 0.05,
  // Earlier states kept for 前に戻す.
  historyKept: 10,
});
export const LABELS = ["A", "B", "C"];

// 選択肢から作る: a pitch, then a timbre, make the same sentence each time.
export const VOICE_PITCHES = Object.freeze([
  { id: "low", label: "低め", words: "低めの" },
  { id: "mid", label: "中くらい", words: "中くらいの高さの" },
  { id: "high", label: "高め", words: "高めの" },
]);
export const VOICE_TIMBRES = Object.freeze([
  { id: "clear", label: "透明感のある" },
  { id: "soft", label: "柔らかい" },
  { id: "husky", label: "ハスキーな" },
  { id: "strong", label: "力強い" },
]);
export function composeCaption(pitch, timbre) {
  const p = VOICE_PITCHES.find((x) => x.id === pitch);
  const t = VOICE_TIMBRES.find((x) => x.id === timbre);
  check(p && t, "声の高さと響きを選んでください");
  return `${t.label}${p.words}声。`;
}

// 話し方を変える offers these for the voice's usual delivery (style).
export const STYLE_PRESETS = Object.freeze([
  { id: "calm", label: "落ち着いた", style: "落ち着いた自然な話し方。" },
  { id: "bright", label: "明るく元気", style: "明るく元気な話し方。" },
  { id: "gentle", label: "穏やかで優しい", style: "穏やかで優しい話し方。" },
  { id: "flat", label: "淡々と", style: "淡々とした話し方。" },
]);
// The acting buttons put the v5 dictionary's cue before the line, for that
// trial only.
export const TRIAL_ACTS = Object.freeze([
  { id: "joy", label: "喜び", cue: "（喜び）" },
  { id: "anger", label: "怒り", cue: "（怒り）" },
  { id: "sadness", label: "悲しみ", cue: "（悲しみ）" },
  { id: "whisper", label: "囁き", cue: "（囁き）" },
]);
export function actedLine(act, line) {
  const found = TRIAL_ACTS.find((a) => a.id === act);
  check(found, "未対応の演技です");
  return `${found.cue}${line}`;
}
// The lines 読み上げ設定 offers to try, before they are edited.
export const NORMAL_TRIAL_LINE = "ようこそ。今日はどんなご用件でしょうか？";
export const ACTED_TRIAL_LINE =
  "門は閉まりました。（囁き）裏口へ。（通常）明朝またお越しください。";

// The same limits as the description of /bridge voice and its form.
export function checkCaption(text) {
  const caption = String(text ?? "").trim();
  check(caption, "声の説明を入力してください");
  check(
    caption.length <= 1000 && !/[<>\u0000]/.test(caption),
    "声の説明が不正です（1000文字以内、< と > は使えません）",
  );
  return caption;
}
export function checkTrialLine(text) {
  const line = String(text ?? "").trim();
  check(sampleText(line, true), "試聴のセリフは1〜500文字です");
  return line;
}

// Numbers typed in a form: full-width digits and points are read too.
export function parseNumber(text) {
  const value = String(text ?? "")
    .normalize("NFKC")
    .trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  return Number(value);
}
export const CFG_KEYS = Object.freeze([
  "cfgScaleText",
  "cfgScaleSpeaker",
  "cfgScaleStyle",
  "cfgScaleTag",
]);
export const CFG_LABELS = Object.freeze({
  cfgScaleText: "本文CFG",
  cfgScaleSpeaker: "参照音声CFG",
  cfgScaleStyle: "発言全体の演技CFG",
  cfgScaleTag: "文中のタグCFG",
  cfgScaleVoice: "声の説明CFG",
});
// What 読み上げ設定 shows and saves. A key left out takes the default: the
// launch setting for the steps, the TTS's own for a CFG.
export const READING_KEYS = Object.freeze([
  "name",
  "style",
  "speed",
  "v5Steps",
  ...CFG_KEYS,
]);
const blank = (value) => value === undefined || value === null;
// A CFG: blank (the TTS's default) or 0 to 10. 0 is a value, not blank.
export function parseCfg(text, label) {
  if (!String(text ?? "").trim()) return null;
  const value = parseNumber(text);
  check(
    value !== null && value >= 0 && value <= 10,
    `${label}は空欄または0〜10で指定してください`,
  );
  return value;
}

// Speed moves in steps of 0.05 within v5's range; a step past either end
// is refused.
export function stepSpeed(speed, direction) {
  if (direction === "reset") return 1;
  const from = v5Speed(speed);
  const next =
    Math.round(
      (from + (direction === "up" ? 1 : -1) * DESIGNER.speedStep) * 100,
    ) / 100;
  check(
    next >= V5_SPEED.min && next <= V5_SPEED.max,
    `話す速度は${V5_SPEED.min}〜${V5_SPEED.max}です。これ以上は変えられません`,
  );
  return next;
}
export const canStepSpeed = (speed, direction) => {
  try {
    stepSpeed(speed, direction);
    return true;
  } catch {
    return false;
  }
};

// The reading settings a design starts from: a voice made again keeps its
// own, a new one has Mini's defaults.
export function readingSettings(current) {
  const settings = {
    speed: v5Speed(current?.speed ?? NEW_VOICE_DEFAULTS.speed),
  };
  for (const key of READING_KEYS)
    if (key !== "speed" && !blank(current?.[key])) settings[key] = current[key];
  return settings;
}
// 基本設定: the name, the usual delivery, the speed and the steps. Throws,
// leaving the settings as they were, for a value out of range.
export function readBasic(settings, { name, style, speed, v5Steps }) {
  const next = structuredClone(settings);
  name = String(name ?? "").trim();
  if (!name) delete next.name;
  else {
    check(
      name.length <= 200 && !/[\u0000-\u001f\u007f]/.test(name),
      "声の名前は200文字以内です",
    );
    next.name = name;
  }
  style = String(style ?? "").trim();
  if (!style) delete next.style;
  else {
    check([...style].length <= 200, "普段の話し方は200文字以内です");
    next.style = style;
  }
  const rate = parseNumber(speed);
  check(
    rate !== null && rate >= V5_SPEED.min && rate <= V5_SPEED.max,
    `話す速度は${V5_SPEED.min}〜${V5_SPEED.max}で指定してください`,
  );
  next.speed = rate;
  if (!String(v5Steps ?? "").trim()) delete next.v5Steps;
  else {
    const steps = parseNumber(v5Steps);
    check(
      Number.isInteger(steps) && steps >= 1 && steps <= 100,
      "生成ステップ数は空欄または1〜100の整数で指定してください",
    );
    next.v5Steps = steps;
  }
  return next;
}
// 詳細設定 of 読み上げ設定: the four CFG scales.
export function readAdvanced(settings, fields) {
  const next = structuredClone(settings);
  for (const key of CFG_KEYS) {
    const value = parseCfg(fields[key], CFG_LABELS[key]);
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}
// 詳細設定 of the design: the seed of candidate A and the description's CFG.
export function readDesignAdvanced({ seed, cfgScaleVoice }) {
  const digits = String(seed ?? "")
    .normalize("NFKC")
    .trim();
  check(
    !digits ||
      (/^\d{1,19}$/.test(digits) && BigInt(digits) <= 9223372036854775807n),
    "seedは空欄または0〜9223372036854775807の整数で指定してください",
  );
  return {
    seed: digits ? String(BigInt(digits)) : null,
    cfgScaleVoice: parseCfg(cfgScaleVoice, CFG_LABELS.cfgScaleVoice),
  };
}
const sameSettings = (a, b) =>
  READING_KEYS.every((key) => (a[key] ?? null) === (b[key] ?? null));

// The preview's voice ID: a voice heard only in the design, never saved.
const PREVIEW_ID = "voice-designer";

// One person's design: what candidates are made from, the groups made, the
// candidate chosen with its reading settings and the states before them.
// A candidate holds what it was made from and, once made, its WAV: the voice
// registered is that WAV, with these words, never generated again.
export class DesignDraft {
  constructor({ current = null } = {}) {
    // A voice made again keeps every setting it has, less its reference.
    this.carried = current ? remakeVoice(current) : null;
    if (this.carried) delete this.carried.id;
    this.caption = current?.caption?.trim() ?? "";
    // How the description was written: "choices" can be chosen again, the
    // others are edited as text.
    this.captionSource = this.caption ? "current" : null;
    this.choices = { pitch: null, timbre: null };
    this.sampleStyle = V5_SAMPLE_STYLE;
    this.sample = IRODORI_V5_VOICE_CONFIRMATION;
    this.seed = null;
    this.cfgScaleVoice = blank(current?.cfgScaleVoice)
      ? null
      : current.cfgScaleVoice;
    this.settings = readingSettings(current);
    this.group = null;
    this.previousGroup = null;
    this.selected = null;
    this.history = [];
    this.trial = null;
    this.trialText = null;
    this.made = 0;
  }
  setCaption(text, source = "typed") {
    this.caption = checkCaption(text);
    this.captionSource = source;
  }
  choose(pitch, timbre) {
    this.setCaption(composeCaption(pitch, timbre), "choices");
    this.choices = { pitch, timbre };
  }
  setTrialConditions({ sampleStyle, sample }) {
    const style = String(sampleStyle ?? "").trim();
    check([...style].length <= 200, "試聴の話し方は200文字以内です");
    const line = String(sample ?? "").trim() || IRODORI_V5_VOICE_CONFIRMATION;
    this.sample = checkTrialLine(line);
    this.sampleStyle = style;
  }
  setDesignAdvanced(fields) {
    const { seed, cfgScaleVoice } = readDesignAdvanced(fields);
    this.seed = seed;
    this.cfgScaleVoice = cfgScaleVoice;
  }
  candidate(label, seed, from = this) {
    return {
      id: randomUUID(),
      label,
      title: `候補${label}`,
      seed,
      caption: from.caption,
      sampleStyle: from.sampleStyle,
      sample: from.sample,
      cfgScaleVoice: from.cfgScaleVoice,
      status: "waiting",
      wav: null,
    };
  }
  // A group compares candidates made from the same description, line,
  // delivery and speed: only the seed differs. A's is the one the design's
  // 詳細設定 names, if any. The group before stays, to go back to.
  newGroup(count, { fresh = false } = {}) {
    check(
      Number.isInteger(count) && count >= 1 && count <= DESIGNER.maxCount,
      `候補は1〜${DESIGNER.maxCount}案です`,
    );
    check(this.caption, "声の説明を入力してください");
    const group = { id: randomUUID(), requested: count, candidates: [] };
    for (let n = 0; n < count; n++)
      group.candidates.push(
        this.candidate(
          LABELS[n],
          n === 0 && !fresh && this.seed ? this.seed : newVoiceSeed(),
          this.group && fresh ? this.group.candidates[0] : this,
        ),
      );
    if (this.group) this.previousGroup = this.group;
    this.group = group;
    return group;
  }
  // もう1案だけ追加: one more of the shown group's kind, up to three.
  addCandidate() {
    const group = this.group;
    check(group, "候補がありません");
    check(
      group.candidates.length < DESIGNER.maxCount,
      `候補は${DESIGNER.maxCount}案までです`,
    );
    const candidate = this.candidate(
      LABELS[group.candidates.length],
      newVoiceSeed(),
      group.candidates[0],
    );
    group.candidates.push(candidate);
    return candidate;
  }
  swapGroups() {
    check(this.previousGroup, "前の組はありません");
    [this.group, this.previousGroup] = [this.previousGroup, this.group];
  }
  remember() {
    if (!this.selected) return;
    this.history.push({
      selected: this.selected,
      settings: structuredClone(this.settings),
    });
    this.history = this.history.slice(-DESIGNER.historyKept);
  }
  // Choosing a candidate does not register it.
  select(label) {
    const candidate = this.group?.candidates.find(
      (c) => c.label === label && c.status === "done" && c.wav,
    );
    check(candidate, "この候補はまだ選べません");
    if (candidate !== this.selected) this.remember();
    this.selected = candidate;
    this.trial = null;
  }
  // A candidate made again from the chosen one: "reseed" keeps what it is
  // made from and changes the seed, "reshape" keeps the seed and takes the
  // description as it is now.
  derive(kind, caption = this.caption) {
    const from = this.selected;
    check(from, "声を選んでください");
    return {
      ...this.candidate(
        from.label,
        kind === "reseed" ? newVoiceSeed() : from.seed,
        kind === "reshape" ? { ...from, caption: checkCaption(caption) } : from,
      ),
      title: `調整${++this.made}`,
    };
  }
  adopt(candidate) {
    check(candidate.status === "done" && candidate.wav, "声ができていません");
    this.remember();
    this.selected = candidate;
    this.trial = null;
  }
  undo() {
    const last = this.history.pop();
    check(last, "戻せる変更はありません");
    this.selected = last.selected;
    this.settings = last.settings;
    this.trial = null;
  }
  // Each reading setting changed is kept as a state to go back to; a form
  // sent without a change leaves the history as it is. Returns whether
  // anything changed.
  changeSettings(next) {
    if (sameSettings(next, this.settings)) return false;
    this.remember();
    this.settings = next;
    this.trial = null;
    return true;
  }
  setSpeed(direction) {
    return this.changeSettings({
      ...this.settings,
      speed: stepSpeed(this.settings.speed, direction),
    });
  }
  setStyle(style) {
    const next = structuredClone(this.settings);
    style = String(style ?? "").trim();
    if (!style) delete next.style;
    else {
      check([...style].length <= 200, "普段の話し方は200文字以内です");
      next.style = style;
    }
    return this.changeSettings(next);
  }
  setBasic(fields) {
    return this.changeSettings(readBasic(this.settings, fields));
  }
  setAdvanced(fields) {
    return this.changeSettings(readAdvanced(this.settings, fields));
  }
  // The voice a candidate makes with the reading settings now: a voice made
  // again keeps what 読み上げ設定 does not show.
  voiceFor(c) {
    const voice = { ...NEW_VOICE_DEFAULTS, ...structuredClone(this.carried) };
    for (const key of READING_KEYS)
      if (blank(this.settings[key])) delete voice[key];
      else voice[key] = this.settings[key];
    Object.assign(voice, {
      provider: "irodori-local",
      voiceId: "none",
      caption: c.caption,
      seed: c.seed,
      sampleStyle: c.sampleStyle,
      sample: c.sample,
    });
    if (blank(c.cfgScaleVoice)) delete voice.cfgScaleVoice;
    else voice.cfgScaleVoice = c.cfgScaleVoice;
    return voice;
  }
  // The voice for the registration: the chosen candidate, its words and the
  // settings as they are now. A name left blank is given by Mini.
  registration() {
    check(this.selected?.wav, "声を選んでください");
    const voice = this.voiceFor(this.selected);
    voiceSchema({ ...voice, id: PREVIEW_ID, name: voice.name ?? "試聴" });
    return voice;
  }
  preview(voice) {
    const shown = { ...voice, id: PREVIEW_ID, name: voice.name ?? "試聴" };
    delete shown.sample;
    return shown;
  }
  // A candidate is made from its description, heard with the delivery of
  // the line it is made with, as the form of /bridge voice makes one.
  candidateVoice(c) {
    const voice = this.preview(this.voiceFor(c));
    if (c.sampleStyle) voice.style = c.sampleStyle;
    return voice;
  }
  // A trial reads with the chosen candidate's WAV as its reference and the
  // reading settings, as a line in the game is read.
  trialVoice() {
    check(this.selected?.wav, "声を選んでください");
    return this.preview(this.voiceFor(this.selected));
  }
  // The line the acting buttons and the speed act on: the line last tried,
  // or the candidate's own.
  trialBase() {
    return this.trialText ?? this.selected?.sample ?? this.sample;
  }
}

// Candidates of everyone designing at once go to the TTS one at a time,
// in turns: a request's next candidate waits at the end of the line, so
// every A comes before any B. Live lines go first in Engine's own queue.
// A request's first candidate is always tried; another starts only while
// the time since the request, and that plus the longest synthesis the
// request has seen, are within the budget. This is checked when the one
// before is done, when the next is about to be made, and at the budget.
// run(request, candidate, { signal, onStart }) gives the WAV; onStart is
// called when the synthesis itself starts, and throws to skip it.
export class CandidateScheduler {
  constructor({
    run,
    budgetMs = DESIGNER.budgetMs,
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  }) {
    Object.assign(this, { run, budgetMs, now, setTimer, clearTimer });
    this.line = [];
    this.current = null;
    this.closed = false;
  }
  // request: { candidates, onChange(request), signal?, ...anything else }.
  add(request) {
    check(!this.closed, "アプリ終了中です", 503);
    request.started = this.now();
    request.active = true;
    request.skipped = false;
    for (const c of request.candidates) c.status = "waiting";
    request.timer = this.setTimer(() => this.expire(request), this.budgetMs);
    request.timer?.unref?.();
    this.line.push(request);
    this.changed(request);
    this.pump();
    return request;
  }
  changed(request) {
    try {
      request.onChange?.(request);
    } catch {
      /* a display that fails does not stop the line */
    }
  }
  allowed(request, candidate) {
    if (request.candidates.indexOf(candidate) === 0) return true;
    const elapsed = this.now() - request.started;
    const estimate = Math.max(
      0,
      ...request.candidates
        .filter((c) => c.status === "done")
        .map((c) => c.ms ?? 0),
    );
    return elapsed < this.budgetMs && elapsed + estimate <= this.budgetMs;
  }
  // The request's candidates not yet started are dropped for time.
  skipWaiting(request) {
    for (const c of request.candidates)
      if (c.status === "waiting") {
        c.status = "skipped";
        request.skipped = true;
      }
  }
  pump() {
    while (!this.current && !this.closed && this.line.length) {
      const request = this.line.shift();
      const candidate = request.candidates.find((c) => c.status === "waiting");
      if (!request.active || !candidate) continue;
      if (!this.allowed(request, candidate)) {
        this.skipWaiting(request);
        this.settle(request);
        continue;
      }
      this.start(request, candidate);
    }
  }
  start(request, candidate) {
    const controller = new AbortController();
    candidate.status = "queued";
    candidate.controller = controller;
    this.current = { request, candidate };
    const signal = request.signal
      ? AbortSignal.any([request.signal, controller.signal])
      : controller.signal;
    let began = null;
    const onStart = () => {
      if (candidate.status !== "queued")
        throw new Error("候補の生成を止めました");
      if (!this.allowed(request, candidate)) {
        candidate.status = "skipped";
        request.skipped = true;
        throw new Error("時間の目安を超えるため、候補の生成を見送りました");
      }
      candidate.status = "generating";
      began = this.now();
      this.changed(request);
    };
    Promise.resolve()
      .then(() => this.run(request, candidate, { signal, onStart }))
      .then(
        (wav) => {
          // A result that comes after the candidate was stopped is dropped.
          if (candidate.status !== "generating") return;
          candidate.status = "done";
          candidate.wav = wav;
          candidate.ms = this.now() - began;
        },
        (error) => {
          if (["queued", "generating"].includes(candidate.status)) {
            candidate.status = "failed";
            candidate.error = String(error?.message ?? error).slice(0, 200);
          }
        },
      )
      .finally(() => {
        candidate.controller = null;
        if (this.current?.candidate === candidate) this.current = null;
        if (request.active) {
          const next = request.candidates.find((c) => c.status === "waiting");
          if (next && this.allowed(request, next)) this.line.push(request);
          else this.skipWaiting(request);
          this.settle(request);
        }
        this.pump();
      });
  }
  // A request with nothing waiting or being made is over.
  settle(request) {
    if (
      request.active &&
      !request.candidates.some((c) =>
        ["waiting", "queued", "generating"].includes(c.status),
      )
    ) {
      request.active = false;
      this.clearTimer(request.timer);
    }
    this.changed(request);
  }
  // At the budget, what has not started is dropped; the first candidate and
  // one being made are kept.
  expire(request) {
    if (!request.active) return;
    request.candidates.forEach((c, index) => {
      if (index === 0) return;
      if (c.status === "waiting") {
        c.status = "skipped";
        request.skipped = true;
      } else if (c.status === "queued") {
        c.status = "skipped";
        request.skipped = true;
        c.controller?.abort(new Error("時間の目安を超えました"));
      }
    });
    this.line = this.line.filter(
      (r) => r !== request || r.candidates.some((c) => c.status === "waiting"),
    );
    this.settle(request);
  }
  // 残りの生成を止める, choosing, a new condition, cancelling and expiry: what
  // is not done stops, and one being made is aborted.
  stop(request) {
    if (!request?.active) return;
    request.active = false;
    this.clearTimer(request.timer);
    this.line = this.line.filter((r) => r !== request);
    for (const c of request.candidates)
      if (["waiting", "queued", "generating"].includes(c.status)) {
        c.status = "stopped";
        c.controller?.abort(new Error("候補の生成を止めました"));
      }
    this.changed(request);
  }
  close() {
    this.closed = true;
    for (const request of [...this.line, this.current?.request])
      if (request) this.stop(request);
  }
}
