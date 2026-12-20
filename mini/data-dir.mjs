// Where a start keeps its voices and settings. Each kind of model has its own
// directory beside the program, since a voice made for one kind is not one of
// another: data for v5, the kind of the model Mini carries, data-v4 for the
// Irodori v4 models and data-drama3 for Drama 3. A directory records its kind
// in model-kind.json when a start first uses it, and is refused to another.
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { exposed } from "../src/runtime/settings.mjs";
import { checkDataDir } from "../src/runtime/startup.mjs";

export const DATA_DIRS = Object.freeze({
  v5: "data",
  v4: "data-v4",
  drama3: "data-drama3",
});
export const KIND_FILE = "model-kind.json";
const LABELS = {
  v5: "Irodori-TTS v5",
  v4: "Irodori-TTS v4",
  drama3: "Drama 3",
};
// What a directory a start has used holds.
const USED = [
  "bridge.sqlite",
  "reference-voices.json",
  "voices",
  "discord.json",
];

const used = (dir) => USED.some((name) => existsSync(join(dir, name)));

// The kind dir has recorded, or null when it has recorded none.
function recorded(dir) {
  const path = join(dir, KIND_FILE);
  if (!existsSync(path)) return null;
  let kind;
  try {
    ({ kind } = JSON.parse(readFileSync(path, "utf8")));
  } catch {
    /* Reported below. */
  }
  if (typeof kind === "string" && Object.hasOwn(LABELS, kind)) return kind;
  throw exposed(`保存先の ${KIND_FILE} を読めません（${dir}）`);
}

// Before v5 was the model Mini carries, data held the Irodori v4 voices and
// data-v5 those of v5, and neither recorded a kind.
const earlier = (dir) => existsSync(dir) && used(dir) && recorded(dir) === null;

// Stops a start that would open the data or data-v5 of an earlier version
// under its new meaning, and says how to rename them. An unrecorded data is
// v4's while data-v5 is still there. Once data-v4 is there too, data is
// taken to be data-v5 renamed. With neither, it is taken to be v4's unless
// --data-dir names it for v5.
function checkEarlier({ kind, option, dir, root }) {
  const data = resolve(root, DATA_DIRS.v5);
  const v5 = earlier(resolve(root, "data-v5"));
  const v4 =
    existsSync(resolve(root, DATA_DIRS.v4)) &&
    used(resolve(root, DATA_DIRS.v4));
  const both =
    "v5が既定のモデルになったため、data の名前を data-v4 に、data-v5 の名前を data に変えてから起動してください。";
  if (kind === "v5" && dir === data) {
    if (earlier(data)) {
      if (v5)
        throw exposed(`以前の版の保存先 data と data-v5 があります。${both}`);
      if (!v4 && option === undefined)
        throw exposed(
          `${data} に、以前の版のIrodori-TTS v4の声があります。v5が既定のモデルになったため、このフォルダの名前を data から data-v4 に変えてから起動してください。このフォルダが、以前にv5で使っていた data-v5 の名前を変えたものなら、--data-dir data を付けて一度起動してください（次からは付けなくても使えます）。`,
        );
    } else if (v5 && !(existsSync(dir) && used(dir)))
      throw exposed(
        `以前の版のIrodori-TTS v5の保存先（${resolve(root, "data-v5")}）があります。v5の保存先は data になったため、data-v5 の名前を data に変えてから起動してください。`,
      );
  }
  if (kind === "v4" && option === undefined && !v4 && earlier(data))
    throw exposed(
      v5
        ? `以前の版の保存先 data と data-v5 があります。${both}`
        : `${data} に、以前の版のIrodori-TTS v4の声があります。v5が既定のモデルになったため、このフォルダの名前を data から data-v4 に変えてから起動してください。`,
    );
}

// The directory for a start with a model of kind: option is --data-dir, and
// root the folder beside the program. It is made if it is missing, checked
// and given its kind.
export function openDataDir({ kind, option, root }) {
  const dir = resolve(option ?? join(root, DATA_DIRS[kind]));
  checkEarlier({ kind, option, dir, root });
  const kindHere = existsSync(dir) ? recorded(dir) : null;
  if (kindHere && kindHere !== kind)
    throw exposed(
      `保存先（${dir}）には、${LABELS[kindHere]}の声と設定が保存されています。${LABELS[kind]}のモデルでは使えません。そのモデルで起動するか、--data-dir で別の保存先を指定してください。`,
    );
  if (
    kind === "v5" &&
    lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()
  )
    throw exposed(
      `Irodori-TTS v5 の保存先には通常のディレクトリを使ってください（${dir}）`,
    );
  checkDataDir(dir);
  if (!kindHere)
    try {
      writeFileSync(
        join(dir, KIND_FILE),
        `${JSON.stringify({ version: 1, kind })}\n`,
      );
    } catch {
      throw exposed(`保存先に書き込めません（${dir}）`);
    }
  return dir;
}
