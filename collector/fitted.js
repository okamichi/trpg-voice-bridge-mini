// Bridge reads up to 500 characters. A longer line is sent as its first
// characters only, marked, so the reader can be told which line was not
// read; the rest of it never leaves the page.
(() => {
  const LIMIT = 500,
    HEAD = 16;
  const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
  globalThis.__trpgFitted = (text) => {
    if ([...text].length <= LIMIT) return { text };
    const head = [
      ...graphemes.segment(
        text
          .replace(/[<>\u0000]/gu, "")
          .replace(/\s+/gu, " ")
          .trim(),
      ),
    ]
      .slice(0, HEAD)
      .map((g) => g.segment)
      .join("");
    return { text: `${head}…`, tooLong: true };
  };
})();
