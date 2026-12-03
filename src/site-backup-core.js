(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CC98RebornSiteBackupCore = api;
})(globalThis, function () {
  "use strict";

  const PREFIX = "cc98RebornSiteBackup:v1:";
  const SORT = "cc98RebornSearchSort:v2";
  const DRAFT = "cc98RebornDraft:v1:";
  const HISTORY = /^cc98RebornSearchHistory:v1:uid:(guest|[1-9]\d{0,15})$/;
  const sortCriteria = ["original", "views-desc", "time-desc", "time-asc"];
  const uid = (value) =>
    /^[1-9]\d{0,15}$/.test(String(value)) && Number.isSafeInteger(Number(value));
  const object = (value) => value && typeof value === "object" && !Array.isArray(value);

  function forumOrigin(origin) {
    try {
      const u = new URL(origin);
      return (
        u.origin === origin &&
        !u.port &&
        /^https?:$/.test(u.protocol) &&
        [
          "cc98.org",
          "www.cc98.org",
          "www-cc98-org-s.webvpn.zju.edu.cn",
          "webvpn.zju.edu.cn"
        ].includes(u.hostname)
      );
    } catch {
      return false;
    }
  }

  function draftParts(key, origin) {
    if (!key.startsWith(DRAFT)) return null;
    const match = /^(?:uid:([1-9]\d{0,15}):)?(edit|post|vote|reply):([^:\s]{1,2048})$/.exec(
      key.slice(DRAFT.length)
    );
    if (!match || (match[1] && !uid(match[1]))) return null;
    if (!/^(?:[1-9]\d*|unknown)$/.test(match[3])) {
      // Editors without an ID fall back to an encoded route. Never accept
      // arbitrary URLs / login callbacks as draft identities.
      try {
        const u = new URL(decodeURIComponent(match[3]));
        if (
          u.origin !== origin ||
          u.username ||
          u.password ||
          u.hash ||
          !/\/(?:editor|topic)(?:\/|$)/i.test(u.pathname) ||
          [...u.searchParams.keys()].some((k) => /token|secret|password|^code$|^state$/i.test(k))
        )
          return null;
      } catch {
        return null;
      }
    }
    return { owner: match[1] || "", kind: match[2] };
  }
  function keyFor(origin, local) {
    if (!forumOrigin(origin) || typeof local !== "string") return "";
    const history = HISTORY.exec(local);
    if (history && (history[1] === "guest" || uid(history[1]))) return local;
    if (local === SORT || draftParts(local, origin))
      return PREFIX + encodeURIComponent(origin) + ":" + local;
    return "";
  }
  function identify(key) {
    if (typeof key !== "string") return null;
    const history = HISTORY.exec(key);
    if (history && (history[1] === "guest" || uid(history[1]))) {
      return {
        kind: "history",
        origin: "",
        local: key,
        owner: history[1] === "guest" ? "" : history[1]
      };
    }
    if (!key.startsWith(PREFIX)) return null;
    const i = key.indexOf(":", PREFIX.length);
    if (i === -1) return null;
    try {
      const origin = decodeURIComponent(key.slice(PREFIX.length, i)),
        local = key.slice(i + 1);
      if (keyFor(origin, local) !== key) return null;
      return {
        kind: local === SORT ? "sort" : "draft",
        origin,
        local,
        owner: draftParts(local, origin)?.owner || ""
      };
    } catch {
      return null;
    }
  }
  function history(items) {
    if (!Array.isArray(items) || items.length > 24) throw new Error("搜索历史格式无效");
    const latest = new Map();
    for (const [i, item] of items.entries()) {
      const query = typeof item === "string" ? item : item?.query;
      if (typeof query !== "string" || !query.trim() || query.length > 120)
        throw new Error("搜索历史内容无效");
      const text = query.replace(/\s+/g, " ").trim();
      const searchedAt = typeof item === "string" ? items.length - i : item.searchedAt;
      if (!Number.isSafeInteger(searchedAt) || searchedAt < 0) throw new Error("搜索历史时间无效");
      const key = text.toLocaleLowerCase();
      if (!latest.has(key) || latest.get(key).searchedAt < searchedAt)
        latest.set(key, { query: text, searchedAt });
    }
    return [...latest.values()].sort((a, b) => b.searchedAt - a.searchedAt).slice(0, 12);
  }
  function validate(key, value) {
    const info = identify(key);
    if (info?.kind === "history") {
      if (Array.isArray(value) && value.length > 12) throw new Error("搜索历史条数无效");
      return history(value);
    }
    if (info?.kind === "sort") {
      const criterion = object(value) ? value.primary : value;
      if (!sortCriteria.includes(criterion)) throw new Error("搜索排序无效");
      return criterion;
    }
    if (
      info?.kind === "draft" &&
      object(value) &&
      typeof value.title === "string" &&
      typeof value.content === "string" &&
      Number.isSafeInteger(value.updatedAt) &&
      value.updatedAt >= 0
    ) {
      // Restore only fields consumed by the editor. URLs can carry transient
      // query parameters or fragments; no login information belongs in a backup.
      let href = "";
      try {
        const u = new URL(value.href);
        if (u.origin === info.origin) href = u.origin + u.pathname;
      } catch {}
      const kind = draftParts(info.local, info.origin).kind;
      return {
        key: info.local,
        kind: kind === "vote" ? "post" : kind,
        title: value.title,
        content: value.content,
        href,
        updatedAt: value.updatedAt
      };
    }
    throw new Error("本地编辑草稿格式无效");
  }
  function merge(key, existing, incoming) {
    const next = validate(key, incoming);
    if (existing == null || identify(key).kind === "sort") return next;
    const current = validate(key, existing);
    if (identify(key).kind === "history") return history([...current, ...next]);
    return current.updatedAt >= next.updatedAt ? current : next;
  }
  function readLocal(storage, local) {
    const raw = storage.getItem(local);
    return raw === null ? undefined : JSON.parse(raw);
  }
  function scopeOwner(storage) {
    try {
      const scope = readLocal(storage, "cc98RebornDraftScope:v1");
      if (scope === undefined) return "";
      return scope?.version === 1 && uid(scope.legacyOwner) ? String(scope.legacyOwner) : null;
    } catch {
      return null;
    }
  }
  function collect(storage, origin) {
    const records = Object.create(null);
    if (!forumOrigin(origin)) return records;
    const scope = scopeOwner(storage);
    for (let i = 0; i < storage.length; i++) {
      const local = storage.key(i);
      let key = keyFor(origin, local);
      if (!key) continue;
      // A retired beta recorded an explicit owner for the formerly shared
      // fallback. Never relabel that fallback as the user currently signed in.
      const parts = draftParts(local, origin);
      if (parts && !parts.owner) {
        if (scope === null) continue;
        if (scope) key = keyFor(origin, DRAFT + "uid:" + scope + ":" + local.slice(DRAFT.length));
      }
      const value = readLocal(storage, local);
      if (value !== undefined) records[key] = merge(key, records[key], value);
    }
    return records;
  }
  function clearLegacyShadow(storage, origin, local) {
    const parts = draftParts(local, origin);
    if (parts?.owner && scopeOwner(storage) === parts.owner) {
      storage.removeItem(local.replace(DRAFT + "uid:" + parts.owner + ":", DRAFT));
    }
  }
  function apply(storage, key, incoming, origin) {
    const info = identify(key);
    if (!info || (info.kind !== "history" && info.origin !== origin)) return;
    // A general backup created before UID scoping must never be assigned
    // to an arbitrary user on a device whose old drafts have an explicit owner.
    if (info.kind === "draft" && !info.owner && scopeOwner(storage) !== "") return;
    const previous = readLocal(storage, info.local);
    if (info.kind === "draft" && previous && previous.updatedAt >= incoming.updatedAt) return;
    const next = info.kind === "draft" ? merge(key, previous, incoming) : validate(key, incoming);
    if (JSON.stringify(next) !== JSON.stringify(previous))
      storage.setItem(info.local, JSON.stringify(next));
  }
  async function synchronize(area, storage, origin) {
    if (!forumOrigin(origin)) return;
    // Scope value reads to the known keys, especially on profiles with large
    // notebooks and image libraries. Chrome 116–129 lack getKeys().
    const all = area.getKeys ? undefined : await area.get(null);
    const keys = all ? Object.keys(all) : await area.getKeys();
    const source = collect(storage, origin);
    const selected = keys.filter(
      (key) => identify(key)?.origin === origin || Object.hasOwn(source, key)
    );
    const stored = all || (await area.get(selected));
    const updates = {};
    for (const key of new Set([...selected, ...Object.keys(source)])) {
      const local = source[key],
        ext = stored[key];
      const next = ext === undefined ? local : merge(key, local, ext);
      if (next === undefined) continue;
      apply(storage, key, next, origin);
      if (JSON.stringify(next) !== JSON.stringify(ext)) updates[key] = next;
    }
    if (Object.keys(updates).length) await area.set(updates);
  }
  return {
    kind: (key) => identify(key)?.kind || "",
    owner: (key) => identify(key)?.owner || "",
    isKey: (key) => Boolean(identify(key)),
    identify,
    keyFor,
    validate,
    merge,
    collect,
    clearLegacyShadow,
    apply,
    synchronize,
    forumOrigin
  };
});
