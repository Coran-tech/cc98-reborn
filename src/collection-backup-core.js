(function (root, factory) {
  const commonJS = typeof module === "object" && module.exports;
  const api = factory(
    commonJS ? require("./image-favorites-core.js") : root.CC98RebornImageFavoritesCore
  );
  if (commonJS) module.exports = api;
  else root.CC98RebornCollectionBackupCore = api;
})(globalThis, function (images) {
  "use strict";
  const LATER = "cc98RebornReadLater:v1:uid:";

  function parseKey(key) {
    if (typeof key !== "string") return null;
    if (key.startsWith(images.PREFIX)) {
      const owner = images.uid(key.slice(images.PREFIX.length));
      if (owner) return { kind: "images", owner };
    } else if (key.startsWith(LATER)) {
      const owner = key.slice(LATER.length);
      if (owner === "guest" || images.uid(owner)) return { kind: "readLater", owner };
    }
    return null;
  }

  function image(raw) {
    const result = raw && images.item(raw);
    if (!result || (raw.sourceHref && !result.sourceHref)) throw new Error("图片收藏地址无效");
    if (
      (raw.note !== undefined && typeof raw.note !== "string") ||
      (raw.sourceTitle !== undefined && typeof raw.sourceTitle !== "string") ||
      (raw.createdAt !== undefined && (!Number.isSafeInteger(raw.createdAt) || raw.createdAt < 0))
    )
      throw new Error("图片收藏信息无效");
    // UBB is derived, never replay arbitrary markup from the backup.
    return result;
  }

  function forumLink(raw, route) {
    if (typeof raw === "string" && raw.length && !/[\r\n\t]/.test(raw)) {
      let url;
      try {
        url = new URL(raw, "https://www.cc98.org");
      } catch {}
      if (url && /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.port) {
        const vpn = /^(?:[\w-]+\.)*webvpn\.zju\.edu\.cn$/i.test(url.hostname);
        if (vpn || /^(?:www\.)?cc98\.org$/i.test(url.hostname)) {
          const path = vpn ? url.pathname.replace(/^\/https?\/[^/]+\//i, "/") : url.pathname;
          const match = path.match(route);
          if (match) {
            // Let each browser's normal link builder apply its own WebVPN route.
            return { id: match[1], href: "https://www.cc98.org" + path + url.search + url.hash };
          }
        }
      }
    }
    throw new Error("稍后再看中的论坛地址无效");
  }

  function time(value) {
    if (value === undefined || value === null) return 0;
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("稍后再看时间无效");
    return value;
  }

  function laterItem(raw) {
    const { id, href } = forumLink(raw?.href, /^\/topic\/([1-9]\d*)(?:\/\d+)?\/?$/i);
    const key = "topic:" + id;
    if (raw.key !== undefined && raw.key !== key) throw new Error("稍后再看的帖号与地址不符");
    const optional = (name) => {
      if (raw[name] === undefined) return "";
      if (typeof raw[name] !== "string") throw new Error("稍后再看内容无效");
      return raw[name];
    };
    const boardHref = optional("boardHref");
    return {
      key,
      href,
      title: optional("title") || href,
      board: optional("board"),
      boardHref:
        boardHref && boardHref !== "#"
          ? forumLink(boardHref, /^\/board(?:List|\/\d+(?:\/\d+)?)\/?$/i).href
          : "",
      user: optional("user"),
      uid: optional("uid"),
      meta: optional("meta"),
      addedAt: time(raw.addedAt),
      readAt: time(raw.readAt)
    };
  }

  function validate(key, value) {
    const info = parseKey(key);
    if (!info || !Array.isArray(value)) throw new Error("个人收藏数据无效");
    const isImage = info.kind === "images";
    const entries = new Map();
    for (const raw of value) {
      const entry = isImage ? image(raw) : laterItem(raw);
      const id = isImage ? entry.url : entry.key;
      if (!entries.has(id)) entries.set(id, entry);
    }
    if (isImage && entries.size > images.MAX_ITEMS)
      throw new Error(`合并后图片收藏将超过每个账号 ${images.MAX_ITEMS} 张的上限`);
    return Array.from(entries.values());
  }

  function merge(key, current, imported) {
    // A duplicate already on this device keeps its note, position and read/unread choice.
    // New records follow in their original order. Do not conflate different accounts.
    if (current !== undefined && !Array.isArray(current)) throw new Error("本机个人收藏数据无效");
    return validate(key, [...(current || []), ...imported]);
  }
  return Object.freeze({ parseKey, validate, merge });
});
