import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KIND_FILE, openDataDir } from "./data-dir.mjs";

// A folder beside the program, removed after the test.
function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "mini-data-dir-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
// A directory as an earlier start left it: voices, no kind recorded.
function startedBefore(dir) {
  mkdirSync(join(dir, "voices"), { recursive: true });
  writeFileSync(join(dir, "bridge.sqlite"), "");
}
const kindOf = (dir) =>
  JSON.parse(readFileSync(join(dir, KIND_FILE), "utf8")).kind;

test("each kind has its own directory beside the program, given its kind", (t) => {
  const root = folder(t);
  for (const [kind, name] of [
    ["v5", "data"],
    ["v4", "data-v4"],
    ["drama3", "data-drama3"],
  ]) {
    const dir = openDataDir({ kind, root });
    assert.equal(dir, join(root, name));
    assert.equal(kindOf(dir), kind);
    // A later start with the same kind opens it again.
    assert.equal(openDataDir({ kind, root }), dir);
  }
});

test("--data-dir is taken for every kind, and a directory without a kind is given the start's", (t) => {
  const root = folder(t);
  const chosen = join(root, "elsewhere");
  startedBefore(chosen);
  assert.equal(openDataDir({ kind: "v5", option: chosen, root }), chosen);
  assert.equal(kindOf(chosen), "v5");
  // Drama 3 voices kept with --data-dir before stay where they are.
  const drama = join(root, "data-drama3");
  startedBefore(drama);
  assert.equal(openDataDir({ kind: "drama3", root }), drama);
  assert.equal(kindOf(drama), "drama3");
});

test("a directory is refused to a model of another kind", (t) => {
  const root = folder(t);
  const dir = openDataDir({ kind: "v4", root });
  assert.throws(
    () => openDataDir({ kind: "v5", option: dir, root }),
    (error) =>
      error.expose &&
      /Irodori-TTS v4の声と設定が保存されています。Irodori-TTS v5のモデルでは使えません/.test(
        error.message,
      ),
  );
  assert.equal(kindOf(dir), "v4");
  writeFileSync(join(dir, KIND_FILE), "{");
  assert.throws(() => openDataDir({ kind: "v4", root }), /を読めません/);
});

test("the v4 voices of an earlier version in data stop a start until data is renamed", (t) => {
  const root = folder(t);
  const data = join(root, "data");
  startedBefore(data);
  assert.throws(
    () => openDataDir({ kind: "v5", root }),
    /以前の版のIrodori-TTS v4の声があります。.*data から data-v4 に変えて.*--data-dir data を付けて一度起動/,
  );
  // A v4 model, before data-v4 exists, is told the same.
  assert.throws(
    () => openDataDir({ kind: "v4", root }),
    /以前の版のIrodori-TTS v4の声があります。.*data から data-v4 に変えてから起動してください。$/,
  );
  assert.ok(!existsSync(join(data, KIND_FILE)), "data is left as it was");
  assert.ok(!existsSync(join(root, "data-v4")));
  // Other directories are still open.
  assert.equal(
    openDataDir({ kind: "drama3", root }),
    join(root, "data-drama3"),
  );
  assert.equal(
    openDataDir({ kind: "v4", option: join(root, "mine"), root }),
    join(root, "mine"),
  );
});

test("data and data-v5 of an earlier version are renamed together", (t) => {
  const root = folder(t);
  startedBefore(join(root, "data"));
  startedBefore(join(root, "data-v5"));
  // While data-v5 is there, data holds v4's voices, even when named.
  for (const start of [
    { kind: "v5" },
    { kind: "v5", option: join(root, "data") },
    { kind: "v4" },
  ])
    assert.throws(
      () => openDataDir({ ...start, root }),
      /data の名前を data-v4 に、data-v5 の名前を data に変えて/,
    );
  // Renamed, data-v4 is v4's and data, data-v5 as it was, v5's.
  renameSync(join(root, "data"), join(root, "data-v4"));
  renameSync(join(root, "data-v5"), join(root, "data"));
  assert.equal(openDataDir({ kind: "v5", root }), join(root, "data"));
  assert.equal(kindOf(join(root, "data")), "v5");
  assert.equal(openDataDir({ kind: "v4", root }), join(root, "data-v4"));
  assert.equal(kindOf(join(root, "data-v4")), "v4");
});

test("data renamed from data-v5 with no v4 voices beside it is opened for v5 by --data-dir data once", (t) => {
  const root = folder(t);
  const data = join(root, "data");
  startedBefore(data);
  assert.throws(() => openDataDir({ kind: "v5", root }), /--data-dir data/);
  assert.equal(openDataDir({ kind: "v5", option: data, root }), data);
  assert.equal(kindOf(data), "v5");
  assert.equal(openDataDir({ kind: "v5", root }), data);
});

test("the data-v5 of an earlier version stops a v5 start until it is renamed data", (t) => {
  const root = folder(t);
  const old = join(root, "data-v5");
  startedBefore(old);
  assert.throws(
    () => openDataDir({ kind: "v5", root }),
    /以前の版のIrodori-TTS v5の保存先.*data-v5 の名前を data に変えて/,
  );
  assert.ok(!existsSync(join(root, "data")));
  // It can still be opened where it is, and is then a v5 directory.
  assert.equal(openDataDir({ kind: "v5", option: old, root }), old);
  assert.equal(openDataDir({ kind: "v5", root }), join(root, "data"));
});

test("a v5 directory is not a symbolic link", (t) => {
  const root = folder(t);
  const real = join(root, "real");
  mkdirSync(real);
  // A junction on Windows needs no privilege, and Node reports it as a link.
  symlinkSync(
    real,
    join(root, "data"),
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.throws(
    () => openDataDir({ kind: "v5", root }),
    /通常のディレクトリを使ってください/,
  );
});
