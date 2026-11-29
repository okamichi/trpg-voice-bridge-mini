// A stand-in for `speech voice MODEL REFERENCE.wav --transcript T OUT.gguf`,
// run as `node voice-speech.cjs LOG MODE voice ...`: it logs the arguments
// after MODE to LOG and writes a voice file that names what it was given.
// MODE fail fails as speech does, and hang never ends.
const fs = require("node:fs");
const [log, mode, ...args] = process.argv.slice(2);
fs.appendFileSync(log, JSON.stringify(args) + "\n");
if (mode === "hang") setInterval(() => {}, 1000);
else if (mode === "fail") {
  console.error(`${args[2]}: not a WAVE file\nspeech: invalid_argument (path)`);
  process.exit(1);
} else {
  const [, model, wav, , transcript, out] = args;
  fs.writeFileSync(
    out,
    "GGUF" +
      JSON.stringify({
        model,
        transcript,
        bytes: fs.readFileSync(wav).length,
      }),
  );
}
