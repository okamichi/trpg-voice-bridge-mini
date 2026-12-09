import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Changes made to the pinned speech.cpp source (speech-lock.json) before it is
// built. Each replaces text that must occur exactly once in its file, so a new
// pin that changes the place, or fixes it upstream, stops the build until the
// patch is reviewed or removed.
export const SPEECH_PATCHES = Object.freeze([
  {
    // 0.15.0 raised the irodori-tts layout to 4, so a file of layout 3 now goes
    // through upgrade(). It sets the text backbone and the tokenizer that only
    // layouts 1 and 2 leave out, over the values a layout 3 file holds:
    // Irodori-TTS-v4-Large's t5gemma2 and bpe became modernbert and unigram,
    // and the file was refused for lacking irodori-tts.text.window.
    name: "irodori-tts-layout3-backbone",
    file: "src/families/irodori-tts/layout.cpp",
    before: `    m.upgrade_str(p + "text.backbone", "modernbert");
    m.upgrade_str(p + "tokenizer.model", "unigram");
`,
    after: `    if (m.layout_version() < 3) {
        m.upgrade_str(p + "text.backbone", "modernbert");
        m.upgrade_str(p + "tokenizer.model", "unigram");
    }
`,
  },
]);

// What build.json records of the patches: each one's name and the SHA-256 of
// its file, before and after.
export function speechPatchRecord(patches = SPEECH_PATCHES) {
  return patches.map(({ name, file, before, after }) => ({
    name,
    sha256: createHash("sha256")
      .update(JSON.stringify([file, before, after]))
      .digest("hex"),
  }));
}

// Applies the patches to the extracted source tree at source.
export function applySpeechPatches(source, patches = SPEECH_PATCHES) {
  for (const { name, file, before, after } of patches) {
    const path = join(source, file);
    const text = readFileSync(path, "utf8");
    const count = text.split(before).length - 1;
    if (count !== 1)
      throw Error(
        `speech.cpp patch ${name} expects its text once in ${file}, found ${count}: review packaging/speech-patches.mjs against the pinned source`,
      );
    writeFileSync(
      path,
      text.replace(before, () => after),
    );
  }
}
