// Copies the page into a folder any static host can serve (files already
// there are overwritten, none removed):
// node designer-web/build.mjs [out]   (default dist/designer-web)
// The page needs COOP/COEP; _headers sends them where the host reads that
// file, and coi-sw.js adds them where it cannot (GitHub Pages).
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const here = import.meta.dirname;
const out = resolve(
  process.argv[2] ?? join(here, "..", "dist", "designer-web"),
);
const { version } = JSON.parse(
  readFileSync(join(here, "..", "package.json"), "utf8"),
);

mkdirSync(join(out, "src"), { recursive: true });
for (const f of [
  "index.html",
  "style.css",
  "coi.js",
  "coi-sw.js",
  "trpgvoicedesigner_ogp.png",
])
  cpSync(join(here, f), join(out, f));
for (const f of readdirSync(join(here, "src")))
  if (f.endsWith(".js") && !f.endsWith(".test.js"))
    cpSync(join(here, "src", f), join(out, "src", f));
writeFileSync(
  join(out, "src", "version.js"),
  `export const APP_VERSION = ${JSON.stringify(version)};\n`,
);
cpSync(join(here, "vendor"), join(out, "vendor"), { recursive: true });
writeFileSync(
  join(out, "_headers"),
  "/*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  Cross-Origin-Resource-Policy: same-origin\n",
);
writeFileSync(join(out, ".nojekyll"), "");
console.log(`${out} に書き出しました（${version}）`);
