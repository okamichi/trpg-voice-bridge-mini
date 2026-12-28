// The page: prepares the model, makes candidates from the description, tries
// the chosen one with other lines, and saves it as a .tvoice.
import {
  DECODER_LABELS,
  DEFAULT_MODEL,
  ENGINE,
  MODELS,
  PRECISION,
  modelById,
  modelForSize,
} from "./model.js";
import { ModelStore } from "./model-store.js";
import { LoadRecord } from "./load-record.js";
import { Engine, defaultThreads, engineBlockers } from "./engine.js";
import { pcmToWav } from "./wav.js";
import { buildTvoice, checkVoiceInput } from "./tvoice.js";
import {
  DEFAULT_CANDIDATES,
  TIME_BUDGET_SECONDS,
  nextSeed,
  parseSeed,
  planNext,
  randomSeed,
} from "./candidates.js";
import { SAMPLES, hasOwnInput, sampleFields } from "./samples.js";
import { APP_VERSION } from "./version.js";

const $ = (id) => document.getElementById(id);
const FORM_KEY = "tvb-designer-web-form";
const DEFAULT_LINE = "はじめまして。今日はよろしくお願いします。";
const DEFAULT_TRIAL = "ありがとう。また会えるのを楽しみにしているよ。";

const store = new ModelStore();
const engine = new Engine();
const record = new LoadRecord();
const blockers = engineBlockers();
let candidates = [];
let selectedId = null;
let busy = false;
let stopped = false;
let nextCandidate = 1;
let voiceNameEdited = false;
let keptId = null; // the id of the checked model the browser holds
let partialId = null; // the id of a model whose download was cut short
let storeSupported = true;
let modelTask = false; // a download or a file check is running
let loading = false; // the engine is reading a model: its file must stay
let storeChecked = false; // the browser's storage has been looked at
let loadedSource = ""; // where the open model came from, for the page

// ---- the form, kept across reloads ----

const fields = {
  characterName: $("character-name"),
  voiceName: $("voice-name"),
  caption: $("caption"),
  line: $("line"),
  style: $("style"),
  count: $("count"),
  seed: $("seed"),
  threads: $("threads"),
  trialLine: $("trial-line"),
  trialStyle: $("trial-style"),
  keepFile: $("keep-file"),
  model: $("model"),
  decoder: $("decoder"),
};

function saveForm() {
  const data = { voiceNameEdited };
  for (const [k, el] of Object.entries(fields))
    data[k] = el.type === "checkbox" ? el.checked : el.value;
  try {
    localStorage.setItem(FORM_KEY, JSON.stringify(data));
  } catch {}
}

function restoreForm() {
  let data = {};
  try {
    data = JSON.parse(localStorage.getItem(FORM_KEY) ?? "{}") ?? {};
  } catch {}
  fields.line.value = DEFAULT_LINE;
  fields.trialLine.value = DEFAULT_TRIAL;
  fields.count.value = String(DEFAULT_CANDIDATES);
  fields.threads.value = String(defaultThreads());
  for (const [k, el] of Object.entries(fields)) {
    if (!(k in data)) continue;
    if (el.type === "checkbox") el.checked = data[k] === true;
    else if (typeof data[k] === "string") el.value = data[k];
  }
  // A form saved when there were two ways of speaking: the one lines were
  // read with is kept, as Mini does, or else the one candidates were made with.
  if (!fields.style.value && typeof data.sampleStyle === "string")
    fields.style.value = data.sampleStyle;
  // A choice the page no longer offers falls back to the first.
  if (!modelById(fields.model.value)) fields.model.value = DEFAULT_MODEL.id;
  if (!(fields.decoder.value in DECODER_LABELS))
    fields.decoder.value = "original";
  voiceNameEdited = data.voiceNameEdited === true;
}

const value = (k) => fields[k].value.trim();
// The line Mini keeps for the reference is one line: newlines become spaces.
const oneLine = (s) => s.replace(/\s*[\r\n]+\s*/g, " ").trim();

function showFieldErrors(errors, keys) {
  for (const el of document.querySelectorAll(".field-error")) {
    const key = el.dataset.for;
    if (!keys.includes(key)) continue;
    el.textContent = errors[key] ?? "";
  }
  const first = keys.find((k) => errors[k]);
  if (first) fields[first].focus();
  return !first;
}

// ---- model ----

const selectedModel = () => modelById(fields.model.value) ?? DEFAULT_MODEL;

function setModelStatus(text) {
  $("model-status").textContent = text;
}

function showModelError(text) {
  const el = $("model-error");
  el.textContent = text ?? "";
  el.hidden = !text;
}

const GB = (n) => (n / 1e9).toFixed(2);
const PHASES = {
  download: "ダウンロードして確かめています",
  copy: "確かめてブラウザに保存しています",
  verify: "ファイルを確かめています",
};

function showProgress(text, done, total, abortable) {
  $("model-progress").hidden = false;
  $("model-bar").value = total ? done / total : 0;
  $("model-progress-text").textContent = total
    ? `${text}… ${GB(done)} / ${GB(total)} GB`
    : `${text}…`;
  $("model-abort").hidden = !abortable;
}

const hideProgress = () => ($("model-progress").hidden = true);

store.onProgress = (p) =>
  showProgress(PHASES[p.phase] ?? p.phase, p.done, p.total, true);
engine.onProgress = (p) =>
  showProgress("モデルを読み込んでいます", p.loaded, p.total, false);

function fillModelOptions() {
  fields.model.replaceChildren(
    ...MODELS.map((m, i) => {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = `${i + 1}. ${m.label}（${m.steps} ステップ・${GB(m.bytes)} GB）`;
      return o;
    }),
  );
  fields.model.value = DEFAULT_MODEL.id;
  fields.decoder.replaceChildren(
    ...Object.entries(DECODER_LABELS).map(([id, label]) => {
      const o = document.createElement("option");
      o.value = id;
      o.textContent = label;
      return o;
    }),
  );
  fields.decoder.value = "original";
}

function setModelButtons() {
  const on = !modelTask && !loading && !blockers.length;
  // The kept model is downloaded again only after 保存済みモデルを削除: a
  // download that fails would take it away.
  $("download").disabled =
    !on || keptId === selectedModel().id || !storeSupported;
  $("model-file").disabled = !on;
  $("load-kept").hidden =
    keptId !== selectedModel().id || engineReady() || loading;
  $("load-kept").disabled = !on || busy;
  document
    .querySelector('label[for="model-file"]')
    .classList.toggle("disabled", !on);
  fields.model.disabled = modelTask || loading || busy;
  $("remove-model").disabled = modelTask || loading || !(keptId || partialId);
}

// The model part of the page from what is known: the chosen model, the one
// the browser keeps, and the one the engine has open. note: added at the end.
function renderModel(note = "") {
  const m = selectedModel();
  const kept = modelById(keptId);
  const open = engine.model;
  $("model-note").textContent = m.note;
  $("download").textContent = `モデルをダウンロード（約 ${GB(m.bytes)} GB）`;
  fields.decoder.disabled = m.decoders.length < 2;
  let text;
  if (open?.id === m.id && engineReady())
    text = `読み込み済み：${loadedSource}（${m.label}、Q8_0、${engine.threads} スレッド）`;
  else if (loading) text = "モデルを読み込んでいます…";
  else if (!storeChecked) text = "モデルの状態を確かめています…";
  else if (!storeSupported)
    text =
      "このブラウザにはモデルを保存できません。手元の GGUF を選んで使ってください。";
  else if (kept?.id === m.id)
    text =
      record.state(m.id) === "trying"
        ? "前回、モデルの読み込み中か音声の作成中にページが終わったため、自動の読み込みを止めています。もう一度試すなら「保存済みモデルを読み込む」を、やめるなら詳細設定の「保存済みモデルを削除」を押してください。"
        : "ブラウザに保存済みのモデルがあります。「保存済みモデルを読み込む」を押すと使えます。";
  else {
    text =
      partialId === m.id
        ? "前回のダウンロードが途中で終わっています。もう一度ダウンロードしてください。途中までのファイルは、詳細設定の「保存済みモデルを削除」で消せます。"
        : `${m.label}（${m.file}、${GB(m.bytes)} GB）はまだありません。ダウンロードするか、手元の GGUF を選んでください。`;
    if (kept)
      text += `ブラウザに保存済みの ${kept.label} は、別のモデルを保存すると消えます。`;
  }
  if (open && open.id !== m.id && engineOpen())
    text += `今読み込んでいるのは ${open.label} です。`;
  setModelStatus(note ? `${text}${note}` : text);
  setModelButtons();
  $("about").textContent =
    `合成：${ENGINE.name}（${ENGINE.commit.slice(0, 7)}、${ENGINE.runtime}）／モデル：${m.repository} の ${m.revision.slice(0, 7)}、${m.file}／ページ：${APP_VERSION}`;
}

function threadsWanted() {
  const n = Math.round(Number(fields.threads.value));
  return Number.isFinite(n) && n >= 1 && n <= 12 ? n : defaultThreads();
}

async function openModel(file, model, label) {
  showModelError(null);
  showProgress("モデルを読み込んでいます", 0, 0, false);
  loading = true;
  renderModel();
  record.begin(model.id);
  try {
    await engine.load(file, model, threadsWanted());
    record.done(model.id);
    loadedSource = label;
  } catch (e) {
    record.forget(model.id);
    showModelError(
      `${model.label} を読み込めませんでした（${e.message}）。もう一度試すか、手元の GGUF を選んでください。メモリが足りないときは、ほかのタブやアプリを閉じてください。`,
    );
  } finally {
    loading = false;
    hideProgress();
    renderModel();
    updateButtons();
  }
}

async function refreshStore() {
  let st;
  try {
    st = await store.status();
  } catch (e) {
    st = { supported: false };
  }
  storeSupported = st.supported === true;
  storeChecked = true;
  keptId = st.kept ?? null;
  partialId = st.partial ?? null;
  renderModel();
  return st;
}

async function loadKept() {
  const model = modelById(keptId);
  if (!model) return;
  try {
    const file = await store.keptFile(model);
    await openModel(file, model, "ブラウザに保存したモデル");
  } catch (e) {
    showModelError(`保存したモデルを開けませんでした（${e.message}）`);
  }
}

// Opens the kept model without being asked, when it is the chosen one and
// this browser has got through opening it before.
function autoLoadKept() {
  const { id } = selectedModel();
  if (keptId === id && !blockers.length && record.state(id) === "ok")
    loadKept();
}

$("load-kept").addEventListener("click", loadKept);

async function withModelTask(task) {
  modelTask = true;
  setModelButtons();
  showModelError(null);
  try {
    await task();
  } catch (e) {
    if (e.code !== "aborted") showModelError(e.message);
    else showModelError("中止しました。");
    await refreshStore();
  } finally {
    hideProgress();
    modelTask = false;
    setModelButtons();
  }
}

// Keeping `model` takes away the one the browser holds: ask first.
function replaceKept(model, what) {
  const kept = modelById(keptId);
  if (!kept || kept.id === model.id) return true;
  return confirm(
    `ブラウザに保存できるモデルは 1 つだけです。保存済みの ${kept.label}（約 ${GB(kept.bytes)} GB）を削除して、${what}`,
  );
}

fields.model.addEventListener("change", () => {
  saveForm();
  showModelError(null);
  renderModel();
  updateButtons();
  const m = selectedModel();
  if (engine.model?.id !== m.id) autoLoadKept();
});

$("download").addEventListener("click", () => {
  const m = selectedModel();
  if (
    !replaceKept(
      m,
      `${m.label}（約 ${GB(m.bytes)} GB）をダウンロードして保存します。`,
    )
  )
    return;
  withModelTask(async () => {
    showProgress(PHASES.download, 0, m.bytes, true);
    await store.download(m, modelOverride(m) ?? undefined);
    await refreshStore();
    await loadKept();
  });
});

$("model-file").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  const m = modelForSize(file.size);
  if (!m) {
    showModelError(
      `このファイルは、選べるモデル（${MODELS.map((x) => x.file).join("、")}）のどれでもありません。`,
    );
    return;
  }
  if (m.id !== fields.model.value) {
    fields.model.value = m.id;
    saveForm();
    renderModel();
    updateButtons();
  }
  // A model the browser holds already is opened from the file as it is.
  const keep = fields.keepFile.checked && storeSupported && keptId !== m.id;
  if (keep && !replaceKept(m, `選んだ ${m.label} を保存します。`)) return;
  withModelTask(async () => {
    showProgress(keep ? PHASES.copy : PHASES.verify, 0, file.size, true);
    await store.importFile(file, m, keep);
    if (keep) {
      await refreshStore();
      await loadKept();
    } else await openModel(file, m, file.name);
  });
});

$("model-abort").addEventListener("click", () => store.abort());

$("remove-model").addEventListener("click", async () => {
  const kept = modelById(keptId);
  const model = kept ?? modelById(partialId);
  if (
    !model ||
    !confirm(
      kept
        ? `ブラウザに保存した ${kept.label}（約 ${GB(kept.bytes)} GB）を削除します。次に使うときは、もう一度ダウンロードするか、手元の GGUF を選びます。`
        : `ダウンロードが途中で終わった ${model.label} のファイルを削除します。`,
    )
  )
    return;
  showModelError(null);
  try {
    await store.remove();
    record.forget(model.id);
  } catch (e) {
    showModelError(e.message);
  }
  await refreshStore();
  if (keptId || partialId)
    showModelError(
      "削除できませんでした。ほかのタブでこのページを開いていたら、閉じてからやり直してください。",
    );
  else if (kept && engine.loaded && engine.model?.id === kept.id)
    renderModel(
      "保存したモデルは削除しました。読み込み済みのモデルは、このページを閉じるまで使えます。",
    );
});

// For trying the download without Hugging Face: ?model-base=<folder URL>,
// on this machine only; the model's file name is added to it.
function modelOverride(model) {
  const base = new URLSearchParams(location.search).get("model-base");
  if (!base) return null;
  return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    ? new URL(model.file, new URL(base, location.href)).href
    : null;
}

// ---- candidates ----

function makeStatus(text) {
  $("make-status").textContent = text;
}

function generationInput() {
  const input = {
    caption: value("caption"),
    line: oneLine(fields.line.value),
    style: value("style"),
  };
  const errors = checkVoiceInput({
    characterName: "-",
    voiceName: "-",
    ...input,
  });
  return showFieldErrors(errors, ["caption", "line", "style"]) ? input : null;
}

async function makeOne({ caption, line, style, seed }) {
  const r = await engine.synthesize({
    text: line,
    caption,
    style,
    seed,
    decoder: fields.decoder.value,
  });
  const wav = pcmToWav(r.pcm, r.sampleRate);
  const c = {
    id: `c${nextCandidate}`,
    number: nextCandidate++,
    model: r.model,
    decoder: r.decoder,
    seed,
    caption,
    line,
    style,
    wav,
    seconds: r.pcm.length / r.sampleRate,
    took: r.took,
    url: URL.createObjectURL(new Blob([wav], { type: "audio/wav" })),
  };
  candidates.push(c);
  if (!selectedId) selectedId = c.id;
  renderCandidates();
  return c;
}

async function runEngine(task) {
  const { id } = engine.model;
  busy = true;
  stopped = false;
  updateButtons();
  record.begin(id);
  try {
    if (!engine.loaded) {
      makeStatus("モデルを読み込み直しています…");
      await engine.ensureLoaded();
      hideProgress();
    }
    await task();
  } catch (e) {
    if (!e.stopped && !stopped) makeStatus(`作れませんでした：${e.message}`);
  } finally {
    record.done(id);
    busy = false;
    hideProgress();
    updateButtons();
  }
}

// Shows the seconds gone by while work runs. Stopping has its own words.
async function timed(show, work) {
  const started = performance.now();
  const tick = () => {
    if (!stopped)
      show(`（${Math.round((performance.now() - started) / 1000)} 秒）`);
  };
  tick();
  const timer = setInterval(tick, 500);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

$("generate").addEventListener("click", () => {
  const input = generationInput();
  if (!input) return;
  saveForm();
  const wanted = Number(fields.count.value) || DEFAULT_CANDIDATES;
  const first = parseSeed(fields.seed.value) ?? randomSeed();
  runEngine(async () => {
    const started = performance.now();
    const made = [];
    const timer = setInterval(() => {
      if (!stopped)
        makeStatus(
          `${made.length + 1} 案目を作っています…（${Math.round((performance.now() - started) / 1000)} 秒）`,
        );
    }, 500);
    try {
      while (
        !stopped &&
        planNext({
          made,
          wanted,
          elapsed: (performance.now() - started) / 1000,
        })
      ) {
        const c = await makeOne({
          ...input,
          seed: nextSeed(first, made.length),
        });
        made.push(c.took);
      }
    } finally {
      clearInterval(timer);
    }
    const total = Math.round((performance.now() - started) / 1000);
    if (stopped) return;
    if (made.length < wanted)
      makeStatus(
        `${made.length} 案を作りました（${total} 秒）。目安の ${TIME_BUDGET_SECONDS} 秒を超えそうなので、ここで止めました。もう一度「候補を作る」で続きを作れます。`,
      );
    else makeStatus(`${made.length} 案を作りました（${total} 秒）。`);
  });
});

$("stop").addEventListener("click", () => {
  stopped = true;
  engine.stop();
  makeStatus(
    "止めました。作り終えた候補と入力はそのまま残っています。次に作るときは、モデルを読み込み直します。",
  );
});

$("remake").addEventListener("click", () => {
  const sel = selected();
  const input = generationInput();
  if (!sel || !input) return;
  saveForm();
  runEngine(async () => {
    const c = await timed(
      (time) => makeStatus(`seed ${sel.seed} で作り直しています…${time}`),
      () => makeOne({ ...input, seed: sel.seed }),
    );
    makeStatus(`候補 ${c.number} を作りました（${c.took.toFixed(1)} 秒）。`);
  });
});

const selected = () => candidates.find((c) => c.id === selectedId) ?? null;

function renderCandidates() {
  const list = $("candidates");
  list.replaceChildren(
    ...candidates.map((c) => {
      const li = document.createElement("li");
      li.className = c.id === selectedId ? "selected" : "";
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "candidate";
      radio.value = c.id;
      radio.checked = c.id === selectedId;
      radio.addEventListener("change", () => {
        selectedId = c.id;
        renderCandidates();
        updateButtons();
      });
      const title = document.createElement("strong");
      title.textContent = `候補 ${c.number}`;
      const meta = document.createElement("span");
      meta.className = "muted";
      meta.textContent = ` ${modelText(c)}・seed ${c.seed}・${c.seconds.toFixed(1)} 秒の音声・作成 ${c.took.toFixed(1)} 秒`;
      label.append(radio, title, meta);
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = c.url;
      const detail = document.createElement("p");
      detail.className = "hint";
      detail.textContent = `声の説明：${c.caption}／台詞：${c.line}${c.style ? `／話し方：${c.style}` : ""}`;
      li.append(label, audio, detail);
      return li;
    }),
  );
}

// The model a candidate was made with, and its decoder when not the model's
// own.
const modelText = (c) =>
  c.decoder === "original" ? c.model.label : `${c.model.label}（${c.decoder}）`;

// ---- trying the chosen voice ----

$("try").addEventListener("click", () => {
  const sel = selected();
  const text = oneLine(fields.trialLine.value);
  if (!sel || !text) return;
  saveForm();
  runEngine(async () => {
    try {
      const r = await timed(
        (time) =>
          ($("trial-status").textContent =
            `候補 ${sel.number} の声で読んでいます…${time}`),
        () =>
          engine.synthesize({
            text,
            // Mini reads with the voice's own way of speaking.
            style: value("trialStyle") || sel.style,
            seed: sel.seed,
            reference: { key: sel.id, wav: sel.wav },
            decoder: fields.decoder.value,
          }),
      );
      const audio = $("trial-audio");
      if (audio.src) URL.revokeObjectURL(audio.src);
      audio.src = URL.createObjectURL(
        new Blob([pcmToWav(r.pcm, r.sampleRate)], { type: "audio/wav" }),
      );
      audio.hidden = false;
      $("trial-status").textContent =
        `候補 ${sel.number} の声・${modelText(r)}（${r.took.toFixed(1)} 秒）`;
    } catch (e) {
      $("trial-status").textContent = e.stopped
        ? ""
        : `読めませんでした：${e.message}`;
    }
  });
});

// ---- export ----

// The generator names the model and decoder the chosen candidate was made
// with, whichever is open now.
function exportInput() {
  const sel = selected();
  const model = sel?.model ?? selectedModel();
  return {
    characterName: value("characterName"),
    voiceName: value("voiceName") || value("characterName"),
    candidate: sel,
    generator: {
      app: "trpg-voice-bridge-mini designer-web",
      version: APP_VERSION,
      engine: ENGINE,
      model: {
        name: model.name,
        repository: model.repository,
        revision: model.revision,
        file: model.file,
        sha256: model.sha256,
      },
      precision: PRECISION,
      steps: model.steps,
      codecDecoder: sel?.decoder ?? "original",
      createdAt: new Date().toISOString(),
    },
  };
}

$("review").addEventListener("click", () => {
  const input = exportInput();
  if (!input.candidate) return;
  const errors = checkVoiceInput({
    characterName: input.characterName,
    voiceName: input.voiceName,
    caption: input.candidate.caption,
    line: input.candidate.line,
    style: input.candidate.style,
  });
  if (!showFieldErrors(errors, ["characterName", "voiceName"])) return;
  saveForm();
  const rows = [
    ["キャラ名", input.characterName],
    ["声の名前", input.voiceName],
    [
      "採用した候補",
      `候補 ${input.candidate.number}（seed ${input.candidate.seed}）`,
    ],
    ["作ったモデル", modelText(input.candidate)],
    ["参照音声の台詞", input.candidate.line],
    ["声の説明", input.candidate.caption],
    ["話し方", input.candidate.style || "（なし）"],
  ];
  $("confirm-list").replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      return [dt, dd];
    }),
  );
  $("export-error").hidden = true;
  $("saved").hidden = true;
  $("confirm").hidden = false;
  $("confirm").scrollIntoView({ block: "nearest" });
});

$("back").addEventListener("click", () => ($("confirm").hidden = true));

$("save").addEventListener("click", () => {
  try {
    const { bytes, fileName } = buildTvoice(exportInput());
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/zip" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $("confirm").hidden = true;
    $("saved-name").textContent = fileName;
    $("saved").hidden = false;
  } catch (e) {
    $("export-error").textContent = e.message;
    $("export-error").hidden = false;
  }
});

// ---- samples ----

// Fills the form with a sample. Candidates already made stay in the list but
// none is chosen, so that the next one made is the one tried and exported.
function applySample(sample) {
  const next = sampleFields(sample);
  const now = Object.fromEntries(
    Object.keys(next).map((k) => [k, fields[k].value]),
  );
  if (
    hasOwnInput(now, DEFAULT_LINE) &&
    !confirm(
      `入力した内容を「${sample.characterName}」のサンプルで上書きします。よろしいですか？`,
    )
  )
    return;
  for (const [k, v] of Object.entries(next)) fields[k].value = v;
  voiceNameEdited = false;
  saveForm();
  for (const el of document.querySelectorAll(".field-error"))
    if (el.dataset.for in next) el.textContent = "";
  selectedId = null;
  $("confirm").hidden = true;
  $("saved").hidden = true;
  renderCandidates();
  updateButtons();
  $("voice").scrollIntoView();
  fields.characterName.focus({ preventScroll: true });
}

function renderSamples() {
  $("sample-list").replaceChildren(
    ...SAMPLES.map((s) => {
      const li = document.createElement("li");
      const h = document.createElement("h3");
      h.textContent = s.characterName;
      const dl = document.createElement("dl");
      for (const [k, v] of [
        ["声の説明", s.caption],
        ["試聴する台詞", s.line],
        ["話し方", s.style],
        ["seed", s.seed],
      ]) {
        if (!v) continue;
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        dl.append(dt, dd);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = "このサンプルを使う";
      button.setAttribute(
        "aria-label",
        `${s.characterName}：このサンプルを使う`,
      );
      button.addEventListener("click", () => applySample(s));
      const row = document.createElement("div");
      row.className = "sample-head";
      row.append(h, button);
      li.append(row, dl);
      return li;
    }),
  );
}

// ---- the whole page ----

function updateButtons() {
  const ready = engineReady();
  $("generate").disabled = busy || !ready;
  $("stop").hidden = !busy;
  $("adjust").hidden = !selected();
  $("remake").disabled = busy || !selected() || !ready;
  $("trial").hidden = !selected();
  $("try").disabled = busy || !selected() || !ready;
  $("review").disabled = !selected();
  fields.count.disabled = busy;
  for (const b of $("sample-list").querySelectorAll("button"))
    b.disabled = busy;
  setModelButtons();
}

// The engine has a model: it is open, or it was and can be opened again
// after 止める.
const engineOpen = () => engine.loaded || engine.threads > 0;
// ... and it is the model chosen on the page.
const engineReady = () =>
  engineOpen() && engine.model?.id === selectedModel().id;

// What keeps the page from making voices. While coi.js is about to reload the
// page, that is not an error yet.
function renderBlockers() {
  const now = engineBlockers();
  const waiting = globalThis.coi === "pending";
  const ul = $("blockers");
  ul.replaceChildren(
    ...now.map((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      return li;
    }),
  );
  ul.hidden = !now.length;
  ul.classList.toggle("error", !(waiting && now.length === 1));
  $("thread-status").textContent = globalThis.crossOriginIsolated
    ? `マルチスレッドで動きます（この PC の論理コア ${navigator.hardwareConcurrency || "?"}、使うスレッド ${threadsWanted()}）。`
    : waiting
      ? ""
      : "マルチスレッドで動けません。";
}

function init() {
  fillModelOptions();
  renderSamples();
  restoreForm();
  if (!voiceNameEdited && !fields.voiceName.value)
    fields.voiceName.value = fields.characterName.value;
  for (const el of Object.values(fields))
    el.addEventListener("change", saveForm);
  fields.characterName.addEventListener("input", () => {
    if (!voiceNameEdited) fields.voiceName.value = fields.characterName.value;
    saveForm();
  });
  fields.voiceName.addEventListener("input", () => {
    voiceNameEdited = fields.voiceName.value !== fields.characterName.value;
    saveForm();
  });

  renderBlockers();
  addEventListener("coi", renderBlockers);
  if (navigator.deviceMemory && navigator.deviceMemory < 8)
    $("thread-status").textContent +=
      " メモリが少ない PC では動かないことがあります（16 GB 以上を推奨）。";

  updateButtons();
  renderModel();
  addEventListener("pagehide", () => record.settle());
  refreshStore().then(() => {
    // The button that removes the model is in there.
    if (record.state(keptId) === "trying") $("advanced").open = true;
    autoLoadKept();
  });
}

init();
