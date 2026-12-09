(() => {
  // Short-lived, in-memory suggestions only. A new forum session never reuses the
  // last session's contacts, and neither draft text nor search history is stored.
  let current;
  const pageSize = 12;
  const relationshipPageSize = 10;
  const relationshipLimit = 500;
  const contactPaths = ["/message/recent-contact-users", "/me/followee", "/me/follower"];
  // Match the forum's web editor: the page size is part of the API request.
  const searchSize = 10;
  const isId = (value) => /^[1-9]\d*$/.test(String(value));
  function user(value) {
    if (!isId(value?.id) || typeof value.name !== "string" || !value.name.trim()) return null;
    let avatar = "";
    const portrait = value.portraitUrl || value.photourl;
    if (typeof portrait === "string" && portrait.trim()) {
      try {
        const url = new URL(portrait, location.href);
        if (
          url.origin === location.origin ||
          (url.protocol === "https:" && /(^|\.)cc98\.org$/i.test(url.hostname))
        )
          avatar = url.href;
      } catch {
        /* Use an initial for malformed or off-site avatars. */
      }
    }
    return { id: String(value.id), name: value.name, avatar };
  }
  function scopedError(error, scope) {
    return Object.assign(Error(error?.message || "用户查询失败", { cause: error }), {
      status: error?.status,
      code: error?.code,
      scope
    });
  }
  function readUsers(result) {
    if (result?.errorCode != null && result.errorCode !== 0)
      throw Error("CC98 未返回有效的用户查询结果");
    const rows = Array.isArray(result) ? result : result?.data;
    if (!Array.isArray(rows)) throw Error("无法读取用户列表");
    const users = rows.map(user).filter(Boolean);
    const error = users.length === rows.length ? null : Error("部分用户资料格式不正确");
    if (error && !users.length) throw error;
    return { users, error };
  }
  function readUser(value) {
    if (value === null) return null;
    const result = user(value?.data ?? value);
    if (!result) throw Error("无法读取用户资料");
    return result;
  }
  function resultGroups(groups, partialError) {
    return partialError ? Object.assign(groups, { partialError }) : groups;
  }
  function searchPage(rowCount, from, count, transport, canContinue) {
    const end = from + rowCount;
    const total = Number.isSafeInteger(count) && count >= 0 ? count : null;
    const more =
      canContinue && rowCount > 0 && (total == null ? rowCount === searchSize : total > end);
    return {
      end,
      count: total != null && total >= end ? total : null,
      next: more ? end : null,
      transport
    };
  }
  function createDirectory(base, auth, sessionState) {
    const cache = new Map();
    const contactPages = new Map();
    const searchRate = { until: 0 };
    const contactRate = { until: 0 };
    const canUseExtensionSearch = sessionState === "ready" && Boolean(auth);
    let directory;
    let priorityCache;
    function httpError(status) {
      return Object.assign(Error("用户查询失败"), { status });
    }
    function networkError(cause) {
      return Object.assign(Error("未能连接 CC98 用户查询", { cause }), {
        code: "MENTION_NETWORK_FAILURE"
      });
    }
    function limit(after, rate = searchRate) {
      rate.until = Math.max(
        rate.until,
        (after && /^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after)) ||
          Date.now() + 15000
      );
    }
    function readNativeSearch(
      { status, rows, invalid, networkFailure, retryAfter, count, nextFrom, canPage, from },
      expectedFrom = 0
    ) {
      if (networkFailure === true) throw networkError();
      if (invalid || !Number.isInteger(status) || status < 100 || status > 599)
        throw Error("无法读取原站用户列表");
      if (status === 429) limit(retryAfter);
      if (status < 200 || status >= 300) throw httpError(status);
      if ((expectedFrom !== 0 || from != null) && from !== expectedFrom)
        throw Error("原站返回的页码不匹配");
      if (status === 204) rows = [];
      if (!Array.isArray(rows) || rows.length > searchSize) throw Error("无法读取原站用户列表");
      const read = readUsers(rows);
      read.page = searchPage(
        rows.length,
        expectedFrom,
        count,
        "native",
        canPage === true && nextFrom === expectedFrom + rows.length
      );
      // Older forum editors can search page one, but cannot ask for a second
      // page. Try the application's own authenticated endpoint only after a
      // successful, nonempty first page explicitly reports more matches.
      if (
        expectedFrom === 0 &&
        canPage !== true &&
        canUseExtensionSearch &&
        rows.length > 0 &&
        read.page.count > read.page.end
      ) {
        read.page.next = read.page.end;
        read.page.transport = "extension";
      }
      return read;
    }
    function remember(q, value) {
      if (!cache.has(q) && cache.size >= 32) cache.delete(cache.keys().next().value);
      cache.set(q, { value, until: Date.now() + 60000 });
    }
    function knownUsers() {
      const people = new Map();
      for (const { value, until } of cache.values()) {
        if (until <= Date.now()) continue;
        for (const [, rows] of value) for (const u of rows) people.set(u.id, u);
      }
      return people;
    }
    async function get(
      path,
      signal,
      single = false,
      noContent = single ? null : [],
      rate = searchRate
    ) {
      if (Date.now() < rate.until) throw httpError(429);
      let res;
      try {
        res = await fetch(base + path, {
          headers: auth
            ? { Authorization: auth, Accept: "application/json" }
            : { Accept: "application/json" },
          credentials: base.startsWith("https://webvpn.zju.edu.cn/") ? "include" : "same-origin",
          redirect: "error",
          cache: "no-store",
          signal
        });
      } catch (error) {
        if (!signal.aborted && error?.name === "TypeError") throw networkError(error);
        throw error;
      }
      // An HTTP status coming from an HTML gateway page describes the gateway,
      // not the forum account. Rate limiting still applies to the connection.
      if (
        res.status !== 204 &&
        res.status !== 429 &&
        /\btext\/html\b/i.test(res.headers.get("Content-Type") || "")
      )
        throw Error("收到网页而不是 CC98 用户数据");
      if (!res.ok) {
        if (res.status === 404 && single) return null;
        if (res.status === 401 && !auth) throw mentionSessionError(sessionState);
        if (res.status === 429) limit(res.headers.get("Retry-After"), rate);
        throw httpError(res.status);
      }
      if (res.status === 204) return noContent;
      return res.json();
    }
    function getContactPage(index, from, size) {
      const key = index + ":" + from;
      const cached = contactPages.get(key);
      if (cached?.pending || cached?.until > Date.now()) return cached.pending || cached.value;
      const entry = {};
      contactPages.set(key, entry);
      // A picker closing must not abort the shared page another picker is
      // awaiting. Each reader checks its own signal before requesting a next page.
      const requestSignal = globalThis.AbortSignal?.timeout?.(6000);
      entry.pending = get(
        contactPaths[index] + "?from=" + from + "&size=" + size,
        requestSignal,
        false,
        [],
        contactRate
      )
        .then((rows) => {
          if (!Array.isArray(rows)) throw Error("无效的联系人数据");
          const ordered =
            index === 0
              ? [...rows]
                  .sort((a, b) => (Date.parse(b?.time) || 0) - (Date.parse(a?.time) || 0))
                  .map((r) => r?.userId)
              : rows;
          const ids = ordered.slice(0, size).filter(isId).map(String);
          const error = ordered.every(isId) ? null : Error("部分联系人资料格式不正确");
          if (error && !ids.length) throw error;
          entry.value = { ids, error, size: Math.min(size, rows.length) };
          entry.until = Date.now() + (error ? 20000 : 60000);
          return entry.value;
        })
        .catch((error) => {
          contactPages.delete(key);
          throw error;
        })
        .finally(() => {
          entry.pending = null;
        });
      return entry.pending;
    }
    function isCurrent(signal) {
      return !signal?.aborted && mentionDirectory() === directory;
    }
    async function contactIds(index, maximum, signal) {
      const size = index === 0 ? pageSize : relationshipPageSize;
      const ids = new Set();
      let error;
      // Each source is sequential, using the site's known page size. Cap
      // enormous or repeating lists; ranking is optional and never delays search.
      for (let from = 0; from < maximum && isCurrent(signal); from += size) {
        const previousSize = ids.size;
        try {
          const page = await getContactPage(index, from, size);
          if (!isCurrent(signal)) break;
          error ??= page.error;
          for (const uid of page.ids) ids.add(uid);
          if (page.size < size || ids.size === previousSize) break;
        } catch (fetchError) {
          error ??= fetchError;
          break;
        }
      }
      return { ids: [...ids].slice(0, maximum), error };
    }
    async function priorities(signal) {
      if (!canUseExtensionSearch || !isCurrent(signal)) return new Map();
      if (priorityCache?.until > Date.now()) return new Map(priorityCache.ranks);
      const lists = await Promise.all(
        contactPaths.map((_, index) =>
          contactIds(index, index === 0 ? pageSize : relationshipLimit, signal)
        )
      );
      if (!isCurrent(signal)) return new Map();
      const ranks = new Map();
      for (const [rank, { ids }] of lists.entries()) {
        for (const uid of ids) if (!ranks.has(uid)) ranks.set(uid, rank);
      }
      priorityCache = {
        ranks,
        until: Date.now() + (lists.some(({ error }) => error) ? 20000 : 300000)
      };
      return new Map(ranks);
    }
    async function contacts(signal) {
      if (!auth) throw mentionSessionError(sessionState);
      const cached = cache.get("");
      if (cached?.until > Date.now()) return cached.value;
      const lists = await Promise.allSettled(
        contactPaths.map((_, index) => contactIds(index, pageSize, signal))
      );
      if (!isCurrent(signal)) return [];
      const ordered = lists.map((list) => list.value?.ids ?? []);
      const ids = [...new Set(ordered.flat())];
      let error = lists.map((list) => list.reason ?? list.value?.error).find(Boolean);
      if (!ids.length && error) throw scopedError(error, "contacts");
      const people = knownUsers();
      const missing = ids.filter((id) => !people.has(id));
      if (missing.length) {
        try {
          const profiles = readUsers(
            await get("/user/basic?" + missing.map((id) => "id=" + id).join("&"), signal)
          );
          error ??= profiles.error;
          for (const u of profiles.users) people.set(u.id, u);
        } catch (fetchError) {
          error ??= fetchError;
        }
      }
      if (error && !ids.some((id) => people.has(id))) throw scopedError(error, "contacts");
      const groups = ["最近私信", "我的关注", "我的粉丝"].map((label, i) => [
        label,
        ordered[i].map((id) => people.get(id)).filter(Boolean)
      ]);
      if (!signal.aborted && !error) remember("", groups);
      return resultGroups(groups, error && scopedError(error, "contacts"));
    }
    return (directory = {
      readNativePage: readNativeSearch,
      priorities,
      async findNext(q, from, signal, count) {
        if (!canUseExtensionSearch) throw mentionSessionError(sessionState);
        if (
          typeof q !== "string" ||
          !/^[^@\s[\]]{1,20}$/.test(q) ||
          !Number.isSafeInteger(from) ||
          from < 1 ||
          from > Number.MAX_SAFE_INTEGER - searchSize
        )
          throw Error("无法读取用户分页");
        const path =
          "/user/search?keyword=" + encodeURIComponent(q) + "&from=" + from + "&size=" + searchSize;
        const result = await get(path, signal, false, { from, data: [] });
        if (result?.from !== from || !Array.isArray(result.data) || result.data.length > searchSize)
          throw Error("用户分页结构不匹配");
        const read = readUsers(result);
        if (read.error) throw read.error;
        read.page = searchPage(result.data.length, from, result.count ?? count, "extension", true);
        return read;
      },
      async find(q, signal, nativeSearch, { paginate = false, retryNativeSearch, withRetry } = {}) {
        if (!q) return contacts(signal);
        if (paginate && !nativeSearch && !canUseExtensionSearch)
          throw mentionSessionError(sessionState);
        const observed = nativeSearch?.(q, signal);
        const cached = cache.get(q);
        if (!observed && !paginate && cached?.until > Date.now()) return cached.value;
        const uid = /^\d+$/.test(q) ? Number(q) : 0;
        const needle = q.toLowerCase();
        const known = [...knownUsers().values()].filter((u) =>
          u.name.toLowerCase().includes(needle)
        );
        const [exact, matches] = await Promise.allSettled([
          Number.isSafeInteger(uid) && uid > 0
            ? get("/user/basic?id=" + uid, signal).then((result) =>
                readUsers(result).users.find((u) => u.id === String(uid))
              )
            : null,
          searchByName(
            q,
            signal,
            known,
            observed,
            paginate && canUseExtensionSearch,
            retryNativeSearch,
            withRetry
          )
        ]);
        const exactUser = exact.value?.id === String(uid) ? [exact.value] : [];
        const groups = [
          ["UID 精确匹配", exactUser],
          ...(matches.value?.groups || []).map(([label, rows]) => [
            label,
            rows.filter((row) => row.id !== exactUser[0]?.id)
          ])
        ];
        const searchError = matches.reason ?? matches.value?.error;
        // An optional UID lookup cannot turn an authoritative empty fuzzy response
        // into an authorization failure. Conversely keep a true UID hit if fuzzy
        // search failed, but make the incomplete result clear.
        if (searchError && !groups.some(([, rows]) => rows.length))
          throw scopedError(searchError, "name-search");
        if (
          !searchError &&
          matches.value?.complete &&
          exact.status === "fulfilled" &&
          !signal.aborted
        )
          remember(q, groups.slice());
        // Page cursors belong to the active picker, never to the shared cache.
        if (matches.value?.page) groups.namePage = matches.value.page;
        return resultGroups(groups, searchError && scopedError(searchError, "name-search"));
      }
    });
    async function searchByName(
      q,
      signal,
      known,
      observed,
      paginate,
      retryNativeSearch,
      withRetry
    ) {
      const needle = q.toLowerCase();
      const keyword = encodeURIComponent(q);
      const isExact = (u) => u?.name.toLowerCase() === needle;
      const search = () =>
        observed
          ? observed.then(readNativeSearch)
          : get("/user/search?keyword=" + keyword + "&from=0&size=" + searchSize, signal).then(
              (result) => {
                const read = readUsers(result);
                if (
                  paginate &&
                  result?.from === 0 &&
                  result.data?.length <= searchSize &&
                  /^[^@\s[\]]{1,20}$/.test(q)
                ) {
                  read.page = searchPage(result.data.length, 0, result.count, "extension", true);
                }
                return read;
              }
            );
      const retry =
        observed && retryNativeSearch
          ? () => retryNativeSearch(q, signal).then(readNativeSearch)
          : search;
      const [fuzzy, exact] = await Promise.allSettled([
        withRetry ? withRetry(search, retry) : search(),
        observed
          ? null
          : known.find(isExact) || get("/user/name/" + keyword, signal, true).then(readUser)
      ]);
      const hit = isExact(exact.value) ? exact.value : null;
      if (fuzzy.status === "rejected") {
        return {
          groups: [
            ["用户名精确匹配", hit ? [hit] : []],
            ["最近加载的用户", observed ? [] : known.filter((u) => u.id !== hit?.id)]
          ],
          error: fuzzy.reason
        };
      }
      const rows = fuzzy.value.users.sort((a, b) => Number(isExact(b)) - Number(isExact(a)));
      const people = new Map();
      if (hit) people.set(hit.id, hit);
      for (const u of rows) if (!people.has(u.id)) people.set(u.id, u);
      return {
        groups: [["用户名匹配", [...people.values()]]],
        page: fuzzy.value.page,
        complete: exact.status === "fulfilled" || rows.some(isExact),
        error: fuzzy.value.error
      };
    }
  }
  function readMentionSession(route) {
    const guest = identity?.isGuest() === true;
    if (guest) return { auth: "", owner: "", state: "guest" };
    const shared = route.transport === "proxy-path";
    const headerId = shared ? String(identity?.headerUserId() || "") : "";
    const unavailable = (owner = headerId) => ({
      auth: "",
      owner,
      state: owner ? "unavailable" : "pending"
    });
    try {
      const read = globalThis.CC98RebornForumStorage.open(route, localStorage);
      if (!read) return unavailable();
      let stored;
      try {
        stored = JSON.parse((read("userInfo") || "null").replace(/^obj-/, ""));
      } catch {
        // Direct navigation has never required a profile cache to use its native credential.
        if (shared) return unavailable();
      }
      const storedId = isId(stored?.id) ? String(stored.id) : "";
      if (headerId && storedId && headerId !== storedId)
        return { auth: "", owner: headerId, state: "pending" };
      const owner = headerId || storedId;
      const auth = (read("accessToken") || "").replace(/^str-/, "");
      const expires = Number(read("accessToken_expirationTime"));
      if (expires && expires * 1000 <= Date.now()) return { auth: "", owner, state: "expired" };
      if (!/^Bearer\s+\S+$/i.test(auth)) return unavailable(owner);
      return { auth, owner, state: "ready" };
    } catch {
      return unavailable();
    }
  }
  function mentionSessionError(state) {
    if (state === "expired") return Object.assign(Error("CC98 登录已过期"), { status: 401 });
    const code =
      state === "guest"
        ? "MENTION_SIGN_IN"
        : state === "unavailable"
          ? "MENTION_CONTACT_SESSION"
          : "MENTION_SESSION_PENDING";
    return Object.assign(Error("当前无联系人访问会话"), { code });
  }
  function mentionDirectory() {
    const route = globalThis.CC98RebornForumRoute?.parse(location.href);
    const base = route && globalThis.CC98RebornHomeLive?.apiBase(location);
    if (!base) {
      current = null;
      return null;
    }
    const { auth, owner, state } = readMentionSession(route);
    if (
      current?.auth !== auth ||
      current.owner !== owner ||
      current.state !== state ||
      current.base !== base
    )
      current = { auth, owner, state, base, directory: createDirectory(base, auth, state) };
    return current.directory;
  }
  let identity;
  mentionDirectory.configure = (context) => {
    identity = context;
    current = null;
  };

  globalThis.CC98RebornMentionDirectory = mentionDirectory;
})();
