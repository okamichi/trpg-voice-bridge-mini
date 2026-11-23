// A chat line that starts with (SFX:5) or （効果音：5） asks for a sound effect
// instead of speech. The command is matched after NFKC, so full-width
// brackets, colons, digits and letters count as their half-width forms.
export const SFX_DEFAULT_SECONDS = 5;
export const SFX_MAX_SECONDS = 15;
export const SFX_MAX_PROMPT = 200;

const COMMAND = /^\(\s*(効果音|sfx)\s*(?::([^)\r\n]*))?\)\s*([\s\S]*)$/iu;
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

// null for an ordinary line. Otherwise { prompt, durationSeconds, japanese }
// or { error }: a malformed command is still a command, so it is refused
// rather than read aloud.
export function parseSfx(text) {
  if (typeof text !== "string") return null;
  const m = COMMAND.exec(text.normalize("NFKC").trim());
  if (!m) return null;
  let durationSeconds = SFX_DEFAULT_SECONDS;
  if (m[2] !== undefined) {
    if (!/^\s*\d+\s*$/.test(m[2]))
      return {
        error: `秒数は${SFX_MAX_SECONDS}以下の整数で指定してください（例：(SFX:5)）`,
      };
    durationSeconds = Number(m[2]);
    if (durationSeconds < 1 || durationSeconds > SFX_MAX_SECONDS)
      return { error: `秒数は1～${SFX_MAX_SECONDS}秒で指定してください` };
  }
  const prompt = m[3].replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  if (!prompt)
    return {
      error: "効果音の説明がありません。例：(SFX:5)powerful roar of dragon",
    };
  if ([...prompt].length > SFX_MAX_PROMPT)
    return { error: `効果音の説明は${SFX_MAX_PROMPT}文字以内にしてください` };
  return { prompt, durationSeconds, japanese: JAPANESE.test(prompt) };
}
