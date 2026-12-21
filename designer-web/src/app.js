// The page: prepares the model, makes candidates from the description, tries
// the chosen one with other lines, and saves it as a .tvoice.
import { ENGINE, MODEL } from "./model.js";
import { ModelStore } from "./model-store.js";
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
import { APP_VERSION } from "./version.js";

const $ = (id) => document.getElementById(id);
const FORM_KEY = "tvb-designer-web-form";
const DEFAULT_LINE = "はじめまして。今日はよろしくお願いします。";
const DEFAULT_TRIAL = "ありがとう。また会えるのを楽しみにしているよ。";

const store = new ModelStore();
const engine = new Engine();
const blockers = engineBlockers();
let candidates = [];
let selectedId = null;
let busy = false;
let stopped = false;
let nextCandidate = 1;
let voiceNameEdited = false;
let modelKept = false; // the browser holds the checked model
let storeSupported = true;
let modelTask = false; // a download or a file check is running

// ---- the form, kept across reloads ----

const fields = {
  characterName: $("character-name"),
  voiceName: $("voice-name"),
  caption: $("caption"),
  line: $("line"),
  sampleStyle: $("sample-style"),
  style: $("style"),
  count: $("count"),
  seed: $("seed"),
  threads: $("threads"),
  trialLine: $("trial-line"),
  trialStyle: $("trial-style"),
  keepFile: $("keep-file"),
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

function setModelButtons() {
  const on = !modelTask && !blockers.length;
  // A kept model is replaced only after 保存済みモデルを削除: a download that
  // fails would take it away.
  $("download").disabled = !on || modelKept || !storeSupported;
  $("model-file").disabled = !on;
  document
    .querySelector('label[for="model-file"]')
    .classList.toggle("disabled", !on);
}

function threadsWanted() {
  const n = Math.round(Number(fields.threads.value));
  return Number.isFinite(n) && n >= 1 && n <= 12 ? n : defaultThreads();
}

async function openModel(file, label) {
  showModelError(null);
  showProgress("モデルを読み込んでいます", 0, 0, false);
  try {
    await engine.load(file, threadsWanted());
    setModelStatus(
      `読み込み済み：${label}（${MODEL.name} Q8_0、${engine.threads} スレッド）`,
    );
  } catch (e) {
    setModelStatus("モデルを読み込めませんでした。");
    showModelError(
      `${e.message}。もう一度試すか、手元の GGUF を選んでください。メモリが足りないときは、ほかのタブやアプリを閉じてください。`,
    );
  } finally {
    hideProgress();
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
  modelKept = st.kept === true;
  setModelButtons();
  if (!st.supported) {
    setModelStatus(
      "このブラウザにはモデルを保存できません。手元の GGUF を選んで使ってください。",
    );
    return st;
  }
  if (st.kept) setModelStatus("ブラウザに保存済みのモデルがあります。");
  else if (st.partial)
    setModelStatus(
      "前回のダウンロードが途中で終わっています。もう一度ダウンロードしてください。",
    );
  else
    setModelStatus(
      `モデル（${MODEL.file}、${GB(MODEL.bytes)} GB）がまだありません。ダウンロードするか、手元の GGUF を選んでください。`,
    );
  return st;
}

async function loadKept() {
  try {
    const file = await store.keptFile();
    await openModel(file, "ブラウザに保存したモデル");
  } catch (e) {
    showModelError(`保存したモデルを開けませんでした（${e.message}）`);
  }
}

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

$("download").addEventListener("click", () =>
  withModelTask(async () => {
    showProgress(PHASES.download, 0, MODEL.bytes, true);
    await store.download(modelOverride() ?? undefined);
    await refreshStore();
    await loadKept();
  }),
);

$("model-file").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  const keep = fields.keepFile.checked;
  withModelTask(async () => {
    showProgress(keep ? PHASES.copy : PHASES.verify, 0, file.size, true);
    await store.importFile(file, keep);
    if (keep) {
      await refreshStore();
      await loadKept();
    } else await openModel(file, file.name);
  });
});

$("model-abort").addEventListener("click", () => store.abort());

$("remove-model").addEventListener("click", async () => {
  if (
    !confirm(
      "ブラウザに保存したモデル（約 1.66 GB）を削除します。次に使うときは、もう一度ダウンロードするか、手元の GGUF を選びます。",
    )
  )
    return;
  try {
    await store.remove();
  } catch (e) {
    showModelError(e.message);
  }
  await refreshStore();
  if (engine.loaded)
    setModelStatus(
      "保存したモデルを削除しました。読み込み済みのモデルは、このページを閉じるまで使えます。",
    );
});

// For trying the download without Hugging Face: ?model=<url>, on this
// machine only.
function modelOverride() {
  const url = new URLSearchParams(location.search).get("model");
  if (!url) return null;
  return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    ? new URL(url, location.href).href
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
    sampleStyle: value("sampleStyle"),
  };
  const errors = checkVoiceInput({
    characterName: "-",
    voiceName: "-",
    ...input,
    style: value("style"),
  });
  return showFieldErrors(errors, ["caption", "line", "sampleStyle", "style"])
    ? input
    : null;
}

async function makeOne({ caption, line, sampleStyle, seed }) {
  const r = await engine.synthesize({
    text: line,
    caption,
    style: sampleStyle,
    seed,
  });
  const wav = pcmToWav(r.pcm, r.sampleRate);
  const c = {
    id: `c${nextCandidate}`,
    number: nextCandidate++,
    seed,
    caption,
    line,
    sampleStyle,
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
  busy = true;
  stopped = false;
  updateButtons();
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
    busy = false;
    hideProgress();
    updateButtons();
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
    makeStatus(`seed ${sel.seed} で作り直しています…`);
    const c = await makeOne({ ...input, seed: sel.seed });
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
      meta.textContent = ` seed ${c.seed}・${c.seconds.toFixed(1)} 秒の音声・作成 ${c.took.toFixed(1)} 秒`;
      label.append(radio, title, meta);
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = c.url;
      const detail = document.createElement("p");
      detail.className = "hint";
      detail.textContent = `声の説明：${c.caption}／台詞：${c.line}${c.sampleStyle ? `／話し方：${c.sampleStyle}` : ""}`;
      li.append(label, audio, detail);
      return li;
    }),
  );
}

// ---- trying the chosen voice ----

$("try").addEventListener("click", () => {
  const sel = selected();
  const text = oneLine(fields.trialLine.value);
  if (!sel || !text) return;
  saveForm();
  runEngine(async () => {
    $("trial-status").textContent = `候補 ${sel.number} の声で読んでいます…`;
    try {
      const r = await engine.synthesize({
        text,
        style: value("trialStyle"),
        seed: sel.seed,
        reference: { key: sel.id, wav: sel.wav },
      });
      const audio = $("trial-audio");
      if (audio.src) URL.revokeObjectURL(audio.src);
      audio.src = URL.createObjectURL(
        new Blob([pcmToWav(r.pcm, r.sampleRate)], { type: "audio/wav" }),
      );
      audio.hidden = false;
      $("trial-status").textContent =
        `候補 ${sel.number} の声（${r.took.toFixed(1)} 秒）`;
    } catch (e) {
      $("trial-status").textContent = e.stopped
        ? ""
        : `読めませんでした：${e.message}`;
    }
  });
});

// ---- export ----

function exportInput() {
  const sel = selected();
  return {
    characterName: value("characterName"),
    voiceName: value("voiceName") || value("characterName"),
    style: value("style"),
    candidate: sel,
    generator: {
      app: "trpg-voice-bridge-mini designer-web",
      version: APP_VERSION,
      engine: ENGINE,
      model: {
        name: MODEL.name,
        repository: MODEL.repository,
        revision: MODEL.revision,
        file: MODEL.file,
        sha256: MODEL.sha256,
      },
      precision: MODEL.precision,
      steps: MODEL.steps,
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
    sampleStyle: input.candidate.sampleStyle,
    style: input.style,
  });
  if (!showFieldErrors(errors, ["characterName", "voiceName", "style"])) return;
  saveForm();
  const rows = [
    ["キャラ名", input.characterName],
    ["声の名前", input.voiceName],
    [
      "採用した候補",
      `候補 ${input.candidate.number}（seed ${input.candidate.seed}）`,
    ],
    ["参照音声の台詞", input.candidate.line],
    ["声の説明", input.candidate.caption],
    ["試聴時の話し方", input.candidate.sampleStyle || "（なし）"],
    ["普段の話し方", input.style || "（なし）"],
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
}

// The engine can make a candidate: it is open, or it was and can be opened
// again after 止める.
const engineReady = () => engine.loaded || engine.threads > 0;

function init() {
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

  if (blockers.length) {
    const ul = $("blockers");
    ul.replaceChildren(
      ...blockers.map((t) => {
        const li = document.createElement("li");
        li.textContent = t;
        return li;
      }),
    );
    ul.hidden = false;
  }
  $("thread-status").textContent = globalThis.crossOriginIsolated
    ? `マルチスレッドで動きます（この PC の論理コア ${navigator.hardwareConcurrency || "?"}、使うスレッド ${threadsWanted()}）。`
    : "マルチスレッドで動けません。";
  if (navigator.deviceMemory && navigator.deviceMemory < 8)
    $("thread-status").textContent +=
      " メモリが少ない PC では動かないことがあります（16 GB 以上を推奨）。";
  $("about").textContent =
    `合成：${ENGINE.name}（${ENGINE.commit.slice(0, 7)}、${ENGINE.runtime}）／モデル：${MODEL.repository} の ${MODEL.revision.slice(0, 7)}、${MODEL.file}／ページ：${APP_VERSION}`;

  updateButtons();
  setModelButtons();
  refreshStore().then((st) => {
    if (st.kept && !blockers.length) loadKept();
  });
}

init();
