import test from "node:test";
import assert from "node:assert/strict";
import { LlmBusyError, LlmGate, llmGate } from "./llm-gate.mjs";

function deferred() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}
// A slow request that answers when told to, or fails when its signal ends.
function slowTask(log) {
  const answers = [];
  const task = (signal) => {
    const answer = deferred();
    answers.push(answer);
    log.push(`slow ${answers.length}`);
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      answer.promise.then(resolve);
    });
  };
  return { task, answers };
}
const settle = () => new Promise((done) => setImmediate(done));

test("a line stops a slower request, which starts again after the line", async () => {
  const gate = new LlmGate();
  const log = [];
  const { task, answers } = slowTask(log);
  const proposal = gate.slow(task);
  await settle();
  const line = deferred();
  const tagged = gate.urgent(async () => {
    log.push("line");
    return line.promise;
  });
  await settle();
  // The first attempt was stopped; the second waits for the line.
  assert.deepEqual(log, ["slow 1", "line"]);
  line.resolve("tagged");
  assert.equal(await tagged, "tagged");
  await settle();
  assert.deepEqual(log, ["slow 1", "line", "slow 2"]);
  answers[1].resolve("proposal");
  assert.equal(await proposal, "proposal");
});

test("a slower request waits while a line is tagged", async () => {
  const gate = new LlmGate();
  const line = deferred();
  const tagged = gate.urgent(() => line.promise);
  let started = false;
  const proposal = gate.slow(async () => {
    started = true;
    return "proposal";
  });
  await settle();
  assert.equal(started, false);
  line.resolve();
  await tagged;
  assert.equal(await proposal, "proposal");
});

test("a deadline that lines kept a request from meeting says the LLM was busy", async () => {
  const gate = new LlmGate();
  const line = deferred();
  const tagged = gate.urgent(() => line.promise);
  await assert.rejects(
    gate.slow(async () => "proposal", AbortSignal.timeout(20)),
    LlmBusyError,
  );
  line.resolve();
  await tagged;
});

test("a request the user cancels, or one that fails, is not tried again", async () => {
  const gate = new LlmGate();
  const line = deferred();
  const tagged = gate.urgent(() => line.promise);
  const controller = new AbortController();
  const cancelled = gate.slow(async () => "proposal", controller.signal);
  controller.abort(new Error("取消"));
  await assert.rejects(cancelled, /取消/);
  line.resolve();
  await tagged;
  let attempts = 0;
  await assert.rejects(
    gate.slow(async () => {
      attempts++;
      throw Error("壊れた応答");
    }),
    /壊れた応答/,
  );
  assert.equal(attempts, 1);
  // A deadline met without lines in the way is the request's own failure.
  await assert.rejects(
    gate.slow(
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
      AbortSignal.timeout(20),
    ),
    { name: "TimeoutError" },
  );
});

test("one gate serves each server", () => {
  assert.equal(
    llmGate("http://127.0.0.1:1234/v1"),
    llmGate("http://127.0.0.1:1234/v1/"),
  );
  assert.notEqual(
    llmGate("http://127.0.0.1:1234/v1"),
    llmGate("http://127.0.0.1:1235/v1"),
  );
});
