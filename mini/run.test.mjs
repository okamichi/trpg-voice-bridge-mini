import test from "node:test";
import assert from "node:assert/strict";
import { assistOption } from "./run.mjs";

test("--assist-llm-endpoint is for v5 and takes a URL and a timeout", () => {
  assert.equal(assistOption(undefined, undefined, true), undefined);
  assert.deepEqual(assistOption("http://127.0.0.1:1234/v1/", undefined, true), {
    endpoint: "http://127.0.0.1:1234/v1",
    timeoutMs: 1500,
  });
  assert.deepEqual(assistOption("http://127.0.0.1:1234/v1", "800", true), {
    endpoint: "http://127.0.0.1:1234/v1",
    timeoutMs: 800,
  });
  assert.throws(
    () => assistOption("http://127.0.0.1:1234/v1", undefined, false),
    /Irodori-TTS v5/,
  );
  assert.throws(() => assistOption("127.0.0.1:1234", undefined, true), /URL/);
  assert.throws(
    () => assistOption("ftp://127.0.0.1/v1", undefined, true),
    /URL/,
  );
  assert.throws(
    () => assistOption("http://127.0.0.1:1234/v1", "50", true),
    /100～60000/,
  );
  assert.throws(
    () => assistOption("http://127.0.0.1:1234/v1", "1.5", true),
    /100～60000/,
  );
  assert.throws(() => assistOption(undefined, "1500", true), /一緒に/);
});
