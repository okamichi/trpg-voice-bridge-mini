// Serves the page on this machine with the headers WebAssembly threads need
// (COOP/COEP). node designer-web/serve.mjs [--port 8080] [--host 127.0.0.1] [folder]
// The folder is designer-web itself unless given (e.g. dist/designer-web).
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: {
    port: { type: "string", default: "8080" },
    host: { type: "string", default: "127.0.0.1" },
  },
  allowPositionals: true,
});
const root = resolve(positionals[0] ?? import.meta.dirname);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};
export const HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-cache",
};

const server = createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD")
    return res.writeHead(405, HEADERS).end();
  let path;
  try {
    path = join(
      root,
      decodeURIComponent(new URL(req.url, "http://x").pathname),
    );
  } catch {
    return res.writeHead(400, HEADERS).end();
  }
  if (path !== root && !path.startsWith(root + sep))
    return res.writeHead(403, HEADERS).end();
  let st;
  try {
    st = statSync(path);
    if (st.isDirectory()) {
      path = join(path, "index.html");
      st = statSync(path);
    }
  } catch {
    return res.writeHead(404, HEADERS).end("Not found");
  }
  res.writeHead(200, {
    ...HEADERS,
    "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
    "Content-Length": st.size,
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(path).pipe(res);
});
server.listen(Number(values.port), values.host, () =>
  console.log(`声づくりのページ: http://${values.host}:${values.port}/`),
);
