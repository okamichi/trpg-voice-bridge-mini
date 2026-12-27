// 汎用ツール（クリック選択）: the user clicks the frame that holds the chat log,
// and new lines added at its end that begin with ； or ; are read. Runs in the
// extension's own world of the tab's top frame. Only what is on the screen is
// looked at, and whatever cannot be told for a plain public line is dropped.
(() => {
  const alive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };
  // Injected again each time the popup opens: what was chosen must stay.
  if (globalThis.__trpgGeneric?.alive()) return;
  globalThis.__trpgGeneric?.dispose();

  const SEEN_MAX = 20000,
    SETTLE = 120,
    GIVE_UP = 1500;
  let selection = null,
    watch = null,
    ui = null;

  // ---- reading the page ----

  const attr = (el, name) => el.getAttribute(name) ?? "";
  const tagOf = (el) => el.tagName.toUpperCase();
  const visible = (el) =>
    el.checkVisibility({ visibilityProperty: true }) ||
    getComputedStyle(el).display === "contents";
  const kids = (el) => [...el.children].filter(visible);
  const classes = (el) => attr(el, "class").split(/\s+/).filter(Boolean);
  const tokens = (s) =>
    s
      .replace(/([a-z\d])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  const buttonLike = (el) =>
    ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(tagOf(el)) ||
    ["button", "menu", "toolbar"].includes(attr(el, "role"));

  // Class and data names that say a line is not a plain public one.
  const MARK_PART =
    /whisper|secret|private|bcdice|rollresult|inlineroll|gmonly|秘話|秘密|秘匿|内緒|密談|ささやき|ウィスパー|シークレット|非公開/i;
  const MARK_TOKEN =
    /^(?:dice.*|.*dice|rolls?|dm|pm|system|sys|notice|notification|blind|spoiler|locked|lock|tell|deleted|removed)$/;
  const marks = (s) =>
    MARK_PART.test(s) || tokens(s).some((t) => MARK_TOKEN.test(t));
  // The same said in words, in the parts of a line beside name and text.
  const MARK_TEXT =
    /秘話|秘密|秘匿|内緒|密談|ささやき|ウィスパー|シークレット|非公開|限定|宛|ダイス|システム|→|⇒|➡|≫|»|\b(?:whisper|secret|private|only)\b/i;
  const OFF = ["false", "0", "", "none", "null", "undefined", "off", "no"];
  function marked(el) {
    if (classes(el).some(marks)) return true;
    for (const { name, value } of el.attributes) {
      if (!name.startsWith("data-")) continue;
      if (marks(name.slice(5)) && !OFF.includes(value.toLowerCase()))
        return true;
      // A value may be a copy of the words said: only a plain word is a mark.
      if (value.length <= 40 && /^[\w.:-]+$/.test(value) && marks(value))
        return true;
    }
    return false;
  }
  const saysMark = (el) =>
    ["aria-label", "title", "alt"].some((n) => MARK_TEXT.test(attr(el, n)));

  // Classes that differ between plain lines: whose it is, where it is, and
  // the ones a build tool makes up.
  const NEUTRAL = new Set(
    "self own mine me my you your other others left right odd even first last new old latest active selected current hover hovered focus focused read unread enter entering entered leave appear done animate animated animation fade in out show shown visible highlight highlighted is has start end top bottom continued consecutive grouped".split(
      " ",
    ),
  );
  const steady = (el) =>
    classes(el).filter(
      (c) => !/\d/.test(c) && !/^(?:_|(?:css|sc|jss|svelte|astro|ng)-)/.test(c),
    );
  const words = (el) => steady(el).flatMap(tokens);
  const foreign = (el, known) =>
    words(el).some((t) => !NEUTRAL.has(t) && !known.has(t));
  // Attributes of a line that say its kind or who it is for.
  const KIND =
    /^data-(?:.*-)?(?:type|kind|visibility|scope|audience|to|target|recipients?|channel|tab|mode|public|direct)(?:-.*)?$/;
  const kindOf = (row) =>
    [...row.attributes]
      .filter((a) => KIND.test(a.name))
      .map((a) => `${a.name}=${a.value}`)
      .sort()
      .join("\n");

  const SKIP = new Set(
    "IMG PICTURE SVG BLOCKQUOTE Q SCRIPT STYLE TEMPLATE NOSCRIPT RT RP".split(
      " ",
    ),
  );
  const BLOCK = new Set(["P", "DIV", "PRE"]);
  const FORMAT = new Set(
    "P DIV PRE SPAN STRONG B I EM U S A MARK SMALL FONT CODE RUBY RB SUB SUP DEL INS WBR BDI BDO".split(
      " ",
    ),
  );
  // The words on the screen in el, from after `after` when given. null: it
  // holds something that is neither words nor plain formatting.
  function textOf(el, after = null, omit = () => false) {
    let out = "",
      on = !after,
      plain = true;
    const line = () => {
      if (out && !out.endsWith("\n")) out += "\n";
    };
    const walk = (parent) => {
      for (const node of parent.childNodes) {
        if (node.nodeType === 3) {
          if (!on) continue;
          const kept = /^(?:pre|break-spaces)/.test(
            getComputedStyle(parent).whiteSpace,
          );
          out += kept ? node.nodeValue : node.nodeValue.replace(/\s+/g, " ");
        } else if (node.nodeType !== 1) continue;
        else if (node === after) on = true;
        else if (tagOf(node) === "BR") out += on ? "\n" : "";
        else if (
          SKIP.has(tagOf(node)) ||
          buttonLike(node) ||
          !visible(node) ||
          omit(node)
        )
          continue;
        else {
          if (on && !FORMAT.has(tagOf(node))) plain = false;
          const block = on && BLOCK.has(tagOf(node));
          if (block) line();
          walk(node);
          if (block) line();
        }
      }
    };
    walk(el);
    if (!plain) return null;
    out = out
      .replace(/[\u200b\ufeff]/g, "")
      .replace(/[^\S\n]*\n[^\S\n]*/g, "\n")
      .trim();
    return after ? out.replace(/^[:：]\s*/, "") : out;
  }

  // Where an element is in a line, by tags and classes. The place among its
  // siblings counts only while there are as many of them as in the example.
  function pathOf(from, el) {
    const path = [];
    for (let at = el; at !== from; at = at.parentElement) {
      const same = kids(at.parentElement).filter((k) => tagOf(k) === tagOf(at));
      path.unshift({
        tag: tagOf(at),
        cls: steady(at),
        nth: same.indexOf(at),
        count: same.length,
      });
    }
    return path;
  }
  function locate(from, path) {
    let at = from;
    for (const { tag, cls, nth, count } of path) {
      const same = kids(at).filter((k) => tagOf(k) === tag);
      const hit = cls.length
        ? same.filter((k) => cls.every((c) => classes(k).includes(c)))
        : [];
      at = hit.length === 1 ? hit[0] : same.length === count ? same[nth] : null;
      if (!at) return null;
    }
    return at;
  }

  // Every element that stands where the example line does, in page order.
  const rowsOf = (root, chain) =>
    chain.reduce(
      (at, tag) =>
        at.flatMap((el) => [...el.children].filter((k) => tagOf(k) === tag)),
      [root],
    );

  // What a line holds beside its name and text: the elements, and loose words.
  function besides(row, name, text) {
    const extras = [],
      holders = [];
    let loose = "",
      ended = false;
    const walk = (parent, path, extra = false) => {
      for (const node of parent.childNodes) {
        if (ended) return;
        if (node.nodeType === 3 && !extra) loose += node.nodeValue;
        if (node.nodeType !== 1 || !visible(node)) continue;
        // In "<b>name</b>：text" all that follows the name is the text.
        if (node === name && text.contains(name)) {
          ended = true;
          return;
        }
        if (node === name) continue;
        if (node === text && !(name && text.contains(name))) continue;
        const here = path ? `${path}>${tagOf(node)}` : tagOf(node);
        if (node.contains(text) || (name && node.contains(name))) {
          holders.push(node);
          walk(node, here);
          // Only the text's own rest is left out, not what is after it.
          if (node === text) ended = false;
        } else {
          extras.push({ el: node, path: here, button: buttonLike(node) });
          if (!buttonLike(node)) walk(node, here, true);
        }
      }
    };
    // A line that is one text has nothing beside it.
    if (row !== text || name) walk(row, "");
    return { extras, holders, loose };
  }
  const tally = (extras) => {
    const n = new Map();
    for (const { path } of extras) n.set(path, (n.get(path) ?? 0) + 1);
    return n;
  };

  const TIME =
    /^[\s[(（]*(?:\d{4}[/.年-])?(?:\d{1,2}[/.月-]\d{1,2}日?\s*)?(?:(?:午前|午後|AM|PM)\s*)?\d{1,2}[:：時]\d{2}(?:[:：]\d{2})?分?\s*(?:AM|PM)?[\s\])）]*$/i;
  // An element that is only a date or time: "12:00", " - 今日 7:25", "2026/12/20".
  const stamp = (el) => {
    const s = el.textContent;
    return (
      s.length <= 40 &&
      /\d/.test(s) &&
      /^[\s\-–—・|,()（）[\]]*$/.test(
        s
          .replace(/\d{1,2}[:：時]\d{2}(?:[:：]\d{2})?分?/g, "")
          .replace(/(?:\d{4}[/.年-])?\d{1,2}[/.月-]\d{1,2}日?/g, "")
          .replace(/一昨日|昨日|今日|明日|今週|先週|翌週の?/g, "")
          .replace(/[日月火水木金土]曜日?|午前|午後|AM|PM/gi, ""),
      )
    );
  };
  // A name that carries a time or an addressee is not a name.
  const nameOk = (name) =>
    name.length > 0 &&
    name.length <= 200 &&
    !/[\n\u0000]/.test(name) &&
    !/\d{1,2}[:：]\d{2}/.test(name) &&
    !/→|⇒|➡|≫|»|>>|宛て?\s*[)）\]]?$/.test(name) &&
    !/^\(?(?:to|from)\s/i.test(name);

  // One line as { name, text }; { skip } when it must not be read, { wait }
  // when it may still be being drawn.
  function read(row, spec, root) {
    if (!visible(row)) return { wait: "行が表示されていません" };
    const OTHER = "公開の通常発言かどうかを確かめられません",
      SHAPE = "見本と形が違います";
    for (let at = row; at !== root; at = at.parentElement) {
      if (!at) return { skip: SHAPE };
      if (marked(at)) return { skip: OTHER };
      if (spec.known && foreign(at, spec.known)) return { skip: SHAPE };
    }
    if (spec.kind !== undefined && kindOf(row) !== spec.kind)
      return { skip: SHAPE };
    const text = locate(row, spec.text),
      nameEl = spec.name && locate(row, spec.name);
    if (!text || (spec.name && !nameEl))
      return { wait: "キャラ名か本文が見つかりません" };
    const { extras, holders, loose } = besides(row, nameEl, text);
    for (const part of [text, nameEl]) {
      if (!part) continue;
      if ([part, ...part.querySelectorAll("*")].some(marked))
        return { skip: OTHER };
      if (spec.known && foreign(part, spec.known)) return { skip: SHAPE };
    }
    if (holders.some(marked) || MARK_TEXT.test(loose)) return { skip: OTHER };
    if (spec.known && holders.some((el) => foreign(el, spec.known)))
      return { skip: SHAPE };
    const found = tally(extras);
    for (const { el, path, button } of extras) {
      const usual = found.get(path) <= (spec.extras?.get(path) ?? 0);
      // Buttons come and go (one's own lines can be edited), unless they
      // speak of secrets where the example's do not.
      if (button) {
        if (!usual && (marked(el) || saysMark(el))) return { skip: OTHER };
        continue;
      }
      if (marked(el) || saysMark(el)) return { skip: OTHER };
      if (el.textContent.length <= 40 && MARK_TEXT.test(el.textContent))
        return { skip: OTHER };
      if (spec.extras && (!usual || foreign(el, spec.known)))
        return { skip: SHAPE };
    }
    let body = textOf(text, nameEl && text.contains(nameEl) ? nameEl : null),
      name;
    if (body === null) return { skip: "本文に文字以外の部品があります" };
    if (nameEl) {
      // Some pages put the time in an element inside the name's.
      name = textOf(nameEl, null, stamp);
      if (name === null) return { skip: SHAPE };
      name = name.replace(/\s*[:：]$/, "").trim();
      if (!name) return { wait: "キャラ名が空です" };
    } else {
      const m = /^([^:：\n]+)[:：]\s*([\s\S]*)$/.exec(body);
      if (!m) return { wait: "「名前：本文」の形ではありません" };
      name = m[1].trim();
      body = m[2].trim();
      // A clock or a tab's name before the speaker's.
      if (/^[[(（【]|^\d+$/.test(name))
        return { skip: "キャラ名に時刻や宛先が混ざっています" };
    }
    if (!nameOk(name)) return { skip: "キャラ名に時刻や宛先が混ざっています" };
    if (!body) return { wait: "本文が空です" };
    return { name, text: body };
  }

  // The words to read of a line that asks for it, or null.
  function called(text) {
    const m = /^[；;]([\s\S]*)$/.exec(text.trim());
    const said = m?.[1].trim();
    return !said || /^[；;\s]+$/.test(said) ? null : said;
  }

  // ---- what was chosen ----

  const randomId = () =>
    [...crypto.getRandomValues(new Uint8Array(12))]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("");

  // How to read the log in root, from one example line. name is left out for
  // lines written as 名前：本文 in one element.
  function describe(root, { row, name = null, text }) {
    if (row === root || !root.contains(row))
      throw new Error("発言は、選んだ枠の中から選んでください");
    if (!row.contains(text) || (name && !row.contains(name)))
      throw new Error("キャラ名と本文は、同じ発言の中から選んでください");
    if (name && (name === row || (name !== text && name.contains(text))))
      throw new Error("キャラ名だけの部分を選んでください");
    if (name === text) name = null;
    const chain = [];
    for (let at = row; at !== root; at = at.parentElement)
      chain.unshift(tagOf(at));
    const spec = {
      chain,
      name: name && pathOf(row, name),
      text: pathOf(row, text),
    };
    const sample = read(row, spec, root);
    if (!sample.name)
      throw new Error(
        `この発言は見本にできません（${sample.skip ?? sample.wait}）。公開の通常発言を選んでください`,
      );
    const { extras, holders } = besides(row, name, text);
    const known = [text, ...holders, ...extras.map((e) => e.el)];
    if (name) known.push(name);
    for (let at = row; at !== root; at = at.parentElement) known.push(at);
    spec.known = new Set(known.flatMap(words));
    spec.extras = tally(extras);
    spec.kind = kindOf(row);
    return spec;
  }

  const hasText = (el) => /\S/.test(el.textContent);
  // The outermost elements of a line that hold words of their own.
  function blocks(row) {
    const found = [];
    const walk = (el) => {
      if (
        !visible(el) ||
        buttonLike(el) ||
        SKIP.has(tagOf(el)) ||
        tagOf(el) === "TIME" ||
        TIME.test(el.textContent) ||
        stamp(el)
      )
        return;
      if (
        [...el.childNodes].some(
          (n) => n.nodeType === 3 && /\S/.test(n.nodeValue),
        )
      )
        found.push(el);
      else for (const k of el.children) walk(k);
    };
    walk(row);
    return found;
  }
  const NAME_HINT = /^(?:name|username|speaker|author|sender|character|by)$/,
    TEXT_HINT = /^(?:text|body|content|message|comment)$/;
  const hinted = (els, hint) => {
    const hit = els.filter((el) =>
      classes(el)
        .flatMap(tokens)
        .some((t) => hint.test(t)),
    );
    return hit.length === 1 ? hit[0] : null;
  };
  // A guess at the name and text of one line, or null.
  function guess(row) {
    const found = blocks(row);
    if (found.length === 1) {
      const [text] = found;
      const first = kids(text).find(
        (k) => hasText(k) && !TIME.test(k.textContent) && !buttonLike(k),
      );
      if (first) {
        let rest = "";
        for (let n = first.nextSibling; n; n = n.nextSibling)
          rest += n.nodeType === 8 ? "" : n.textContent;
        if (
          hinted([first], NAME_HINT) ||
          /^\s*[:：]/.test(rest) ||
          /[:：]\s*$/.test(first.textContent)
        )
          return { row, name: first, text };
      }
      return /^[^:：\n]{1,40}[:：]/.test(textOf(text) ?? "")
        ? { row, text }
        : null;
    }
    const name = hinted(found, NAME_HINT),
      text = hinted(
        found.filter((el) => el !== name),
        TEXT_HINT,
      );
    if (name && text) return { row, name, text };
    return found.length === 2 ? { row, name: found[0], text: found[1] } : null;
  }
  // Looks for lines of one shape in root, from the outside in. Needs two or
  // more; a log with one line is pointed out by the user.
  function infer(root) {
    const queue = [root];
    for (let i = 0; i < queue.length && i < 500; i++) {
      const groups = new Map();
      for (const k of kids(queue[i]).filter(hasText))
        groups.set(tagOf(k), [...(groups.get(tagOf(k)) ?? []), k]);
      for (const group of groups.values()) {
        const tried = group.slice(-30).reverse(),
          good = [];
        for (const row of tried) {
          const parts = group.length > 1 && guess(row);
          if (!parts) continue;
          try {
            good.push({ parts, spec: describe(root, parts) });
          } catch {}
        }
        if (good.length < 2 || good.length < tried.length / 2) continue;
        // The barest line is the example: one with something more may be
        // for someone only.
        const weight = ({ spec }) =>
          [...spec.extras.values()].reduce((a, b) => a + b, 0) * 100 +
          spec.known.size;
        return good.reduce((a, b) => (weight(b) < weight(a) ? b : a));
      }
      queue.push(...kids(queue[i]));
    }
    return null;
  }

  // The log around something clicked in one of its lines, or null. All that
  // scrolls with the lines is taken, as they may be in groups.
  function around(el) {
    const reads = (root) => {
      const found = infer(root);
      return found &&
        rowsOf(root, found.spec.chain).some((row) => row.contains(el))
        ? { root, spec: found.spec }
        : null;
    };
    const inPage = (at) =>
      at && at !== document.body && at !== document.documentElement;
    for (let at = el; inPage(at); at = at.parentElement) {
      const found = reads(at);
      if (!found) continue;
      const scroller = scrollerOf(at);
      return (inPage(scroller) && scroller !== at && reads(scroller)) || found;
    }
    return null;
  }

  // Keeps a choice for the connection to come. The picker and tests use it.
  function choose(root, spec) {
    selection = { id: randomId(), root, spec, href: location.href };
    return selection.id;
  }

  // ---- watching ----

  const ID_NAMES = [
    "data-message-id",
    "data-messageid",
    "data-msg-id",
    "data-id",
    "data-key",
    "id",
  ];
  function tell(message) {
    if (!alive()) return dispose();
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      dispose();
    }
  }
  function stopWatch() {
    if (!watch) return;
    watch.observer.disconnect();
    clearInterval(watch.timer);
    clearTimeout(watch.pump);
    watch.queue = [];
    watch = null;
  }
  // The frame is no longer the one chosen: it has to be chosen again.
  function fail(reason) {
    const id = watch?.connectionId;
    stopWatch();
    selection = null;
    if (id) tell({ type: "generic-ended", connectionId: id, reason });
  }
  const CHANGED = "チャット欄が変わりました。もう一度選んでください";
  const intact = ({ root, href }) =>
    root.isConnected && visible(root) && location.href === href;

  // What scrolls the log, when there is more of it than fits.
  function scrollerOf(row) {
    for (let at = row; at; at = at.parentElement)
      if (
        /^(?:auto|scroll|overlay)$/.test(getComputedStyle(at).overflowY) &&
        at.scrollHeight > at.clientHeight + 2
      )
        return at;
    return null;
  }
  const atEnd = (el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 40;
  // A log that draws only the lines near what is shown.
  function partly(row, root) {
    for (let at = row; at && at !== root; at = at.parentElement)
      if (
        ["data-index", "data-item-index", "aria-posinset"].some((n) =>
          at.hasAttribute(n),
        ) ||
        getComputedStyle(at).position === "absolute"
      )
        return true;
    return false;
  }

  function start({ selectionId, connectionId, contextId, irodoriV5 }) {
    if (watch) stopWatch();
    if (!selection || selection.id !== selectionId)
      return { error: "チャット欄を選んでください" };
    if (!intact(selection)) {
      selection = null;
      return { error: CHANGED };
    }
    closeUi();
    const { root, spec } = selection;
    const located = (row) =>
      visible(row) &&
      locate(row, spec.text) &&
      (!spec.name || locate(row, spec.name));
    const rows = rowsOf(root, spec.chain),
      lines = rows.filter(located);
    if (!rows.some((row) => read(row, spec, root).name))
      return {
        error:
          "選んだ枠に、見本と同じ形の発言がありません。発言を表示してから、もう一度選んでください",
      };
    const scroller = partly(lines.at(-1), root) && scrollerOf(lines.at(-1));
    if (scroller && !atEnd(scroller))
      return {
        error:
          "チャット欄をいちばん下までスクロールしてから、もう一度接続してください",
      };
    if (rows.length > SEEN_MAX)
      return { error: "発言数の上限に達しました。ログを減らしてください" };
    const idName =
      ID_NAMES.find((n) => {
        const ids = lines.map((row) => attr(row, n));
        return (
          ids.every(Boolean) &&
          new Set(ids).size === ids.length &&
          (ids.length > 1 || /\d/.test(ids[0]))
        );
      }) ?? null;
    const tail = lines.at(-1);
    const w = {
      connectionId,
      contextId,
      irodoriV5,
      root,
      spec,
      href: selection.href,
      located,
      idName,
      // Everything on the page now is history.
      known: new WeakSet(rows),
      seen: new Set(idName ? rows.map((row) => attr(row, idName)) : []),
      count: rows.length,
      // The last line. New ones come after it.
      tail,
      tailId: idName && attr(tail, idName),
      // A mark the page keeps at the end to scroll to is not a line.
      fixed: new WeakSet(rows.slice(rows.indexOf(tail) + 1)),
      // The last few lines as read, to know the log again after scrolling.
      last: [],
      away: null,
      queue: [],
      pump: 0,
      nonce: randomId(),
      sent: 0,
    };
    watch = w;
    check(w);
    w.observer = new MutationObserver(() => guard(scan));
    w.observer.observe(root, { childList: true, subtree: true });
    w.timer = setInterval(() => guard(check), 1000);
    return { ok: true };
  }
  function guard(work) {
    if (!watch) return;
    if (!alive()) return dispose();
    try {
      work(watch);
    } catch {
      fail("チャット欄を読めなくなりました。もう一度選んでください");
    }
  }
  // Whether the frame and its last line are still there.
  function check(w) {
    if (!intact(w)) return void fail(CHANGED);
    const rows = rowsOf(w.root, w.spec.chain).filter((r) => !w.fixed.has(r));
    let end = rows.indexOf(w.tail);
    if (end >= 0 && w.idName && attr(w.tail, w.idName) !== w.tailId) {
      // IDs that change on a line in place tell nothing.
      w.idName = null;
      w.seen.clear();
    }
    if (end < 0 && w.idName) {
      // The same line drawn again.
      end = rows.findLastIndex((r) => attr(r, w.idName) === w.tailId);
      if (end >= 0) w.tail = rows[end];
    }
    if (end < 0) end = back(w, rows);
    if (end < 0) return;
    w.away = null;
    w.last = rows.slice(Math.max(0, end - 4), end + 1).map((r) => mark(w, r));
    return { rows, end };
  }
  const same = (r) => (r.name ? JSON.stringify([r.name, r.text]) : null);
  const mark = (w, row) => same(read(row, w.spec, w.root)) ?? row.textContent;
  // The last line is gone. Scrolled up in a log that draws only what is shown,
  // reading rests until the end is shown again and is of the same log; what
  // came meanwhile is not read. Another log in the frame, such as another
  // tab's, ends it. Returns the place of the last line, or -1.
  function back(w, rows) {
    const scroller =
      rows.length && partly(rows[0], w.root) && scrollerOf(rows[0]);
    if (!scroller) {
      fail(CHANGED);
      return -1;
    }
    w.queue = [];
    w.away ??= { since: 0 };
    if (!atEnd(scroller)) {
      w.away.since = 0;
      return -1;
    }
    // The page draws the end in steps.
    w.away.since ||= Date.now();
    if (Date.now() - w.away.since < 800) return -1;
    const marks = rows.map((r) => mark(w, r));
    const found = marks.some((_, i) =>
      w.last.every((line, k) => marks[i + k] === line),
    );
    const end = rows.findLastIndex(w.located);
    if (!found || end < 0) {
      fail(CHANGED);
      return -1;
    }
    for (const row of rows) {
      w.known.add(row);
      if (w.idName) w.seen.add(attr(row, w.idName));
    }
    w.tail = rows[end];
    w.tailId = w.idName && attr(w.tail, w.idName);
    return end;
  }
  function scan(w) {
    const now = check(w);
    if (!now) return;
    now.rows.forEach((row, i) => {
      if (w.known.has(row)) return;
      w.known.add(row);
      w.count++;
      const id = w.idName && attr(row, w.idName);
      if (id && w.seen.has(id)) return;
      if (id) w.seen.add(id);
      // Above the last line: history read in later.
      if (i <= now.end) return;
      const first = read(row, w.spec, w.root);
      w.queue.push({
        row,
        at: Date.now(),
        last: same(first),
        skip: first.skip,
      });
    });
    if (w.count > SEEN_MAX)
      return fail("発言数の上限に達しました。もう一度選んで接続してください");
    if (w.queue.length && !w.pump)
      w.pump = setTimeout(() => guard(pump), SETTLE);
  }
  // Lines are drawn in pieces: one is taken when it reads the same twice.
  function pump(w) {
    w.pump = 0;
    while (w.queue.length) {
      if (!check(w)) return;
      const item = w.queue[0];
      const gone = !item.row.isConnected || !w.root.contains(item.row);
      const now =
        gone || item.skip ? { skip: true } : read(item.row, w.spec, w.root);
      if (!now.skip && Date.now() - item.at < GIVE_UP) {
        const text = same(now);
        if (!text || text !== item.last) {
          item.last = text;
          break;
        }
      }
      w.queue.shift();
      if (
        !gone &&
        w.located(item.row) &&
        w.tail.compareDocumentPosition(item.row) & 4
      ) {
        w.tail = item.row;
        w.tailId = w.idName && attr(item.row, w.idName);
      }
      if (now.name && same(now) === item.last) say(w, now, item.at);
    }
    if (w.queue.length) w.pump = setTimeout(() => guard(pump), SETTLE);
  }
  function say(w, { name, text }, at) {
    const said = called(text);
    if (!said || (w.irodoriV5 ? /\u0000/ : /[<>\u0000]/).test(said)) return;
    tell({
      type: "generic-event",
      connectionId: w.connectionId,
      payload: {
        messageId: `${w.nonce}:${++w.sent}`,
        contextId: w.contextId,
        speaker: { kind: "character", id: name, name },
        occurredAt: new Date(at).toISOString(),
        channel: "main",
        ...globalThis.__trpgFitted(said),
      },
    });
  }

  // ---- choosing on the page ----

  const STYLE = `
    :host { all: initial; }
    .frame { position: fixed; z-index: 1; pointer-events: none; box-sizing: border-box;
      border: 2px dashed #8ce0cf; background: rgba(140, 224, 207, .12); }
    .frame.fixed { border: 3px solid #ffb84d; background: rgba(255, 184, 77, .12); }
    .panel { position: fixed; z-index: 2; top: 12px; left: 12px; width: 320px; max-height: 80vh;
      overflow: auto; box-sizing: border-box; padding: 14px; border-radius: 8px;
      background: #102033; color: #edf5fa; font: 13px/1.6 system-ui, sans-serif;
      box-shadow: 0 4px 20px rgba(0, 0, 0, .5); }
    .panel.right { left: auto; right: 12px; }
    h2 { margin: 0 0 6px; font-size: 15px; }
    p { margin: 0 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .error { color: #ffc9a8; }
    .sample { padding: 6px 8px; background: #20364a; border-radius: 4px; }
    button { margin: 0 6px 6px 0; padding: 7px 10px; border: 0; border-radius: 4px;
      background: #8ce0cf; color: #102033; font: inherit; cursor: pointer; }
    button.sub { background: #527080; color: #fff; }
    button:disabled { opacity: .45; cursor: default; }
    [hidden] { display: none !important; }`;
  const STEPS = {
    root: [
      "チャット欄を選ぶ",
      "VTTの画面上のチャット欄をクリックして選択します。公開チャットのログの枠か、その中の発言をクリックしてください。発言をクリックしたときは、ログ全体の枠を自動で探します。親を選ぶで親の要素を再帰的に選ぶこともできます。",
      "この枠を使う",
    ],
    row: [
      "発言1件を選ぶ",
      "公開の通常発言を1件クリックし、名前と本文の両方が入る範囲にしてください。",
      "これが発言1件",
    ],
    name: [
      "キャラ名を選ぶ",
      "いま選んだ発言の、キャラ名をクリックしてください。名前と本文が分かれていないときは、その全体を選びます。",
      "これがキャラ名",
    ],
    text: [
      "本文を選ぶ",
      "同じ発言の、本文をクリックしてください。",
      "これが本文",
    ],
    confirm: ["読み取り方を確かめる", "", "この範囲に決定"],
  };
  const EVENTS =
    "pointerdown pointerup mousedown mouseup click dblclick auxclick contextmenu touchstart touchend".split(
      " ",
    );

  function rootError(el) {
    if (el === document.documentElement || el === document.body)
      return "ページ全体は選べません";
    if (
      ["INPUT", "TEXTAREA", "SELECT"].includes(tagOf(el)) ||
      el.isContentEditable
    )
      return "入力欄は選べません";
    if (["IFRAME", "CANVAS", "VIDEO"].includes(tagOf(el)))
      return "この部分は選べません";
    return "";
  }

  function closeUi() {
    if (!ui) return;
    const { host, off } = ui;
    ui = null;
    off();
    host.remove();
  }
  function pick() {
    if (watch)
      return { error: "先に「取得を停止」を押してから選び直してください" };
    closeUi();
    const make = (tag, cls = "", text = "") => {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const host = document.createElement("trpg-collector-picker");
    const shadow = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    shadow.adoptedStyleSheets = [sheet];
    host.style.cssText =
      "position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647";
    const hoverBox = make("div", "frame"),
      box = make("div", "frame fixed"),
      panel = make("div", "panel");
    const title = make("h2"),
      help = make("p"),
      error = make("p", "error"),
      samples = make("div");
    const button = (label, cls, act) => {
      const b = make("button", cls, label);
      b.type = "button";
      b.addEventListener("click", act);
      return b;
    };
    let step = "root",
      hover = null,
      target = null,
      trail = [],
      chosen = {},
      spec = null;
    const ok = button("", "", next),
      parent = button("親を選ぶ", "sub", () => {
        const up = target?.parentElement;
        if (!up || !within(up)) return;
        trail.push(target);
        target = up;
        draw();
      }),
      back = button("戻る", "sub", () => {
        if (trail.length) target = trail.pop();
        else go("root", chosen.root);
        draw();
      }),
      manual = button("位置を指定し直す", "sub", () => {
        go("row");
        draw();
      }),
      // The log may be under the panel.
      aside = button("パネルを反対側へ", "sub", () =>
        panel.classList.toggle("right"),
      ),
      cancel = button("中止", "sub", () => closeUi());
    panel.append(
      title,
      help,
      samples,
      error,
      ok,
      parent,
      back,
      manual,
      aside,
      cancel,
    );
    shadow.append(hoverBox, box, panel);

    // What each step may choose from.
    function within(el) {
      if (step === "root")
        return el !== document.body && el !== document.documentElement;
      if (step === "row") return el !== chosen.root && chosen.root.contains(el);
      return chosen.row?.contains(el);
    }
    function go(to, at = null) {
      step = to;
      target = at;
      trail = [];
      hover = null;
      if (to === "root") chosen = {};
      if (to === "row") chosen = { root: chosen.root };
      spec = null;
      error.textContent = "";
    }
    function confirmWith(found) {
      go("confirm", chosen.root);
      spec = found;
      const rows = rowsOf(chosen.root, spec.chain).filter(
        (r) => visible(r) && hasText(r),
      );
      const lines = rows
        .map((row) => read(row, spec, chosen.root))
        .filter((r) => r.name);
      const cut = (s) =>
        [...s].length > 60 ? `${[...s].slice(0, 60).join("")}…` : s;
      samples.replaceChildren(
        ...lines
          .slice(-3)
          .map((r) => make("p", "sample", `${cut(r.name)} → ${cut(r.text)}`)),
      );
      help.textContent = `${spec.name ? "" : "1行を「名前：本文」として、最初の「：」で分けます。\n"}「キャラ名 → 本文」が正しいか確かめてください。いま枠にある ${rows.length} 件のうち ${lines.length} 件を読み取れます。残りは見本と形が違うか、公開の通常発言と確かめられないので読みません。`;
    }
    function next() {
      error.textContent = "";
      try {
        if (step === "confirm") {
          if (!chosen.root.isConnected) throw new Error(CHANGED);
          choose(chosen.root, spec);
          return done();
        }
        if (!target) throw new Error("ページの上でクリックして選んでください");
        if (step === "root") {
          const reason = rootError(target);
          if (reason) throw new Error(reason);
          const whole = infer(target);
          const found = whole
            ? { root: target, spec: whole.spec }
            : around(target);
          if (!found && !target.children.length)
            throw new Error("発言が並ぶ枠まで「親を選ぶ」で広げてください");
          chosen = { root: found?.root ?? target };
          if (found) confirmWith(found.spec);
          else {
            go("row");
            error.textContent =
              "名前と本文の位置を自動で見分けられませんでした。順にクリックしてください。";
          }
        } else if (step === "row") {
          chosen.row = target;
          go("name");
        } else {
          chosen[step] = target;
          const whole =
            step === "name" &&
            /^[^:：\n]{1,40}[:：]\s*\S/.test(textOf(target) ?? "");
          if (step === "name" && !whole) go("text");
          else
            confirmWith(
              describe(
                chosen.root,
                whole ? { row: chosen.row, text: target } : chosen,
              ),
            );
        }
      } catch (e) {
        error.textContent = e.message;
      }
      draw();
    }
    function done() {
      hoverBox.hidden = box.hidden = true;
      off();
      title.textContent = "チャット欄を選びました";
      help.textContent =
        "Collectorをもう一度開き、部屋の識別名を入れて「このタブを接続」を押してください。";
      panel.replaceChildren(
        title,
        help,
        button("閉じる", "", () => closeUi()),
      );
      const mine = ui;
      mine.done = true;
      setTimeout(() => ui === mine && closeUi(), 6000);
    }
    function draw() {
      const [heading, text, label] = STEPS[step];
      title.textContent = heading;
      if (text) help.textContent = text;
      if (step !== "confirm") samples.replaceChildren();
      ok.textContent = label;
      ok.disabled = step !== "confirm" && !target;
      parent.hidden = step === "confirm";
      parent.disabled = !target?.parentElement || !within(target.parentElement);
      back.hidden = step === "root" && !trail.length;
      manual.hidden = step !== "confirm";
      if (target) {
        const r = target.getBoundingClientRect();
        panel.classList.toggle("right", r.left + r.width / 2 < innerWidth / 2);
      }
    }
    let frame = 0;
    const put = (el, on) => {
      el.hidden = !on?.isConnected;
      if (el.hidden) return;
      const r = on.getBoundingClientRect();
      Object.assign(el.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    };
    const follow = () => {
      put(hoverBox, hover);
      put(box, target ?? chosen.row ?? chosen.root);
      frame = requestAnimationFrame(follow);
    };
    const over = (e) => {
      hover =
        e.target !== host &&
        e.target.nodeType === 1 &&
        step !== "confirm" &&
        within(e.target)
          ? e.target
          : null;
    };
    // The page gets none of the clicks made while choosing.
    const swallow = (e) => {
      if (e.target === host) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== "click" || step === "confirm") return;
      error.textContent = "";
      if (e.target.nodeType !== 1 || !within(e.target)) {
        error.textContent =
          step === "root"
            ? "ページ全体は選べません"
            : "橙色の枠の中をクリックしてください";
        return;
      }
      target = e.target;
      trail = [];
      draw();
    };
    const key = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeUi();
    };
    const keep = (e) => e.stopPropagation();
    for (const type of EVENTS) {
      addEventListener(type, swallow, { capture: true, passive: false });
      host.addEventListener(type, keep);
    }
    addEventListener("mousemove", over, true);
    addEventListener("keydown", key, true);
    function off() {
      cancelAnimationFrame(frame);
      for (const type of EVENTS) removeEventListener(type, swallow, true);
      removeEventListener("mousemove", over, true);
      removeEventListener("keydown", key, true);
    }
    ui = { host, off };
    document.documentElement.append(host);
    draw();
    follow();
    return { ok: true };
  }

  function dispose() {
    closeUi();
    stopWatch();
    selection = null;
  }
  const state = () => {
    if (selection && !watch && !intact(selection)) selection = null;
    return {
      origin: location.origin,
      state: watch
        ? "watching"
        : ui && !ui.done
          ? "picking"
          : selection
            ? "selected"
            : "none",
      selectionId: selection?.id ?? "",
    };
  };
  // Leaving the page ends it, also when the page comes back from the cache.
  addEventListener("pagehide", () => {
    closeUi();
    if (watch)
      fail("ページが読み込み直されました。もう一度チャット欄を選んでください");
  });
  globalThis.__trpgGeneric = {
    alive,
    dispose,
    state,
    pick,
    describe,
    infer,
    around,
    choose,
    start,
    // Stops watching and choosing. What was chosen stays for the next time.
    stop() {
      closeUi();
      stopWatch();
    },
  };
})();
