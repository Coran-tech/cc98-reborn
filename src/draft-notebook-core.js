(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CC98RebornDraftNotebook = api;
})(globalThis, function () {
  "use strict";
  // A baseline plus 50 transitions: the state before the fiftieth edit is still recoverable.
  const STEPS = 50,
    LIMIT = 4 * 1024 * 1024;
  const prefix = "cc98RebornNotebook:v1:";
  const ownerRx = /^(?:guest|[1-9]\d{0,15})$/;
  const docRx = /^(?:edit|reply|post|vote):(?:[1-9]\d{0,15}|general)$/;
  function key(owner, doc) {
    return ownerRx.test(owner) && (doc === "manual" || docRx.test(doc))
      ? prefix + owner + ":" + doc
      : "";
  }
  function info(k) {
    if (typeof k !== "string" || !k.startsWith(prefix)) return null;
    const [owner, ...rest] = k.slice(prefix.length).split(":");
    const doc = rest.join(":");
    return key(owner, doc) === k ? { owner, doc } : null;
  }
  function invalid() {
    throw new Error("草稿本数据无效或超出容量");
  }
  function clean(s) {
    if (
      !s ||
      typeof s.title !== "string" ||
      typeof s.content !== "string" ||
      s.title.length > 10000 ||
      s.content.length > LIMIT ||
      !Number.isSafeInteger(s.at) ||
      s.at <= 0
    )
      invalid();
    return { title: s.title, content: s.content, at: s.at };
  }
  function same(a, b) {
    return !!a && !!b && a.title === b.title && a.content === b.content;
  }
  // Store only the edited substring. Typing 50 characters into a long post doesn't store 50 posts.
  function diff(a, b) {
    if (a === b) return null;
    let l = 0,
      r = 0,
      n = Math.min(a.length, b.length);
    if (b.startsWith(a) || a.startsWith(b)) l = n;
    else {
      while (l < n && a.charCodeAt(l) === b.charCodeAt(l)) l++;
      while (r < n - l && a.charCodeAt(a.length - 1 - r) === b.charCodeAt(b.length - 1 - r)) r++;
    }
    return [l, a.length - l - r, b.slice(l, b.length - r)];
  }
  function change(s, p, max) {
    if (p === null) return s;
    if (
      !Array.isArray(p) ||
      p.length !== 3 ||
      !Number.isSafeInteger(p[0]) ||
      p[0] < 0 ||
      !Number.isSafeInteger(p[1]) ||
      p[1] < 0 ||
      p[0] + p[1] > s.length ||
      typeof p[2] !== "string" ||
      s.length - p[1] + p[2].length > max
    )
      invalid();
    return s.slice(0, p[0]) + p[2] + s.slice(p[0] + p[1]);
  }
  function apply(s, e) {
    if (!e || !Number.isSafeInteger(e.at) || e.at <= 0) invalid();
    return { at: e.at, title: change(s.title, e.t, 10000), content: change(s.content, e.c, LIMIT) };
  }
  function unpack(book) {
    if (!book || !Array.isArray(book.steps) || book.steps.length > STEPS) invalid();
    const rows = [clean(book.base)];
    for (const e of book.steps) rows.push(apply(rows.at(-1), e));
    return rows;
  }
  function pack(rows) {
    const list = [];
    for (const raw of rows) {
      const s = clean(raw);
      if (!same(s, list.at(-1))) list.push(s);
    }
    const kept = list.slice(-STEPS - 1);
    if (!kept.length) invalid();
    return {
      base: kept[0],
      steps: kept.slice(1).map((s, i) => ({
        at: s.at,
        t: diff(kept[i].title, s.title),
        c: diff(kept[i].content, s.content)
      }))
    };
  }
  function manual(item) {
    if (
      !item ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(item.id) ||
      !docRx.test(item.doc)
    )
      invalid();
    return { ...clean(item), id: item.id, doc: item.doc };
  }
  function validate(k, value) {
    const scope = info(k);
    if (!scope) invalid();
    if (scope.doc !== "manual") return pack(unpack(value));
    if (!Array.isArray(value)) invalid();
    const list = value.map(manual);
    if (new Set(list.map((x) => x.id)).size !== list.length) invalid();
    return list;
  }
  function merge(k, current, incoming) {
    const valid = validate(k, incoming);
    if (current === undefined) return valid;
    const local = validate(k, current);
    if (info(k).doc === "manual") {
      const ids = new Set(local.map((s) => s.id));
      return [...local, ...valid.filter((s) => !ids.has(s.id))];
    }
    // Deduplicate reimports by timestamp + text; retain distinct edits in the same millisecond.
    const sorted = [...unpack(local), ...unpack(valid)].sort((a, b) => a.at - b.at);
    const rows = [];
    for (const s of sorted) {
      let duplicate = false;
      for (let i = rows.length - 1; i >= 0 && rows[i].at === s.at; i--)
        if (same(rows[i], s)) {
          duplicate = true;
          break;
        }
      if (!duplicate) rows.push(s);
    }
    return pack(rows);
  }
  return { STEPS, key, info, clean, same, pack, unpack, manual, validate, merge };
});
