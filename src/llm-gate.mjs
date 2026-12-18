// One llama-server answers both the acting tags of live lines and the slower
// requests made while a voice is designed. Started with one slot (-np 1, as
// irodori-v5.md has it), it answers them one at a time: a proposal of up to
// 30 s would leave every line in between to the 1.5 s the tagging waits, and
// so to the dictionary. A line goes first: its request stops a slower one
// under way, which starts again once no line is being tagged.

export class LlmBusyError extends Error {
  constructor() {
    super("LLM がチャットの読み上げに使われていて、提案を作れませんでした");
    this.name = "LlmBusyError";
  }
}

export class LlmGate {
  #urgent = 0;
  // The controllers of the slower requests under way.
  #slow = new Set();
  // Wakes the slower requests that wait for the last line to be tagged.
  #waiting = new Set();

  // A live line's request: it never waits for a slower one.
  async urgent(task) {
    this.#urgent++;
    for (const controller of this.#slow) controller.abort();
    try {
      return await task();
    } finally {
      if (--this.#urgent === 0) {
        for (const wake of this.#waiting) wake();
        this.#waiting.clear();
      }
    }
  }

  // A slower request: task(signal) runs while no line is being tagged, and
  // again from the start when a line stops it. The caller's signal ends the
  // wait too, so that its deadline counts the time spent waiting; a deadline
  // that lines kept it from meeting says so with LlmBusyError.
  async slow(task, signal) {
    let delayed = false;
    for (;;) {
      let controller;
      try {
        while (this.#urgent > 0) {
          delayed = true;
          await this.#idle(signal);
        }
        signal?.throwIfAborted();
        controller = new AbortController();
        this.#slow.add(controller);
        return await task(
          signal
            ? AbortSignal.any([signal, controller.signal])
            : controller.signal,
        );
      } catch (error) {
        if (controller?.signal.aborted && !signal?.aborted) {
          delayed = true;
          continue;
        }
        throw delayed && signal?.reason?.name === "TimeoutError"
          ? new LlmBusyError()
          : error;
      } finally {
        this.#slow.delete(controller);
      }
    }
  }

  #idle(signal) {
    return new Promise((resolve, reject) => {
      const stop = () => {
        this.#waiting.delete(wake);
        reject(signal.reason);
      };
      const wake = () => {
        signal?.removeEventListener("abort", stop);
        resolve();
      };
      if (signal?.aborted) return reject(signal.reason);
      this.#waiting.add(wake);
      signal?.addEventListener("abort", stop, { once: true });
    });
  }
}

// The tagging and the designer name the same server by the same
// --assist-llm-endpoint: one gate for each server.
const gates = new Map();
export function llmGate(endpoint) {
  const key = new URL(endpoint).origin;
  let gate = gates.get(key);
  if (!gate) gates.set(key, (gate = new LlmGate()));
  return gate;
}
