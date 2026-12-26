(() => {
  if (location.hostname.endsWith(".cc98.org") && location.hostname !== "www.cc98.org") return;
  if (
    window.top &&
    window.top !== window &&
    (window.parent !== window.top ||
      !/^cc98-reborn-topic-drawer:v1:[a-z0-9-]{20,80}$/i.test(window.name))
  )
    return;
  function decodeLocationValue(value) {
    let decoded = String(value || "");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) {
          break;
        }
        decoded = next;
      } catch {
        break;
      }
    }
    return decoded;
  }

  function isOpenIdAuthorizationRoute() {
    if (location.hostname === "openid.cc98.org") {
      return true;
    }
    if (!isWebVpnHost()) {
      return false;
    }
    const route = decodeLocationValue(`${location.pathname}${location.search}`);
    return /\/connect\/authorize(?:[/?#]|$)|\/(?:Account|PassKey)\/LogOn(?:[/?#]|$)/i.test(route);
  }

  function isPotentialWebVpnOpenIdCallback() {
    if (!isWebVpnHost()) {
      return false;
    }
    const result = decodeLocationValue(`${location.pathname}${location.search}${location.hash}`);
    return (
      /(?:^|[?&#])state=[^&#]+/i.test(result) && /(?:^|[?&#])(?:code|error)=[^&#]+/i.test(result)
    );
  }

  function getConfirmedWebVpnPrefixCacheKey() {
    return `cc98RebornConfirmedWebVpnPrefix:${location.origin}`;
  }

  function normalizeWebVpnProxyPrefix(prefix) {
    return String(prefix || "")
      .replace(/\/+$/, "")
      .toLowerCase();
  }

  function isConfirmedExternalWebVpnProxyPage() {
    if (!isWebVpnHost()) {
      return false;
    }
    const currentPrefix = getWebVpnProxyPrefixFromUrl(location.href);
    if (!currentPrefix) {
      return false;
    }
    try {
      const confirmedPrefix =
        sessionStorage.getItem(getConfirmedWebVpnPrefixCacheKey()) ||
        localStorage.getItem(getConfirmedWebVpnPrefixCacheKey()) ||
        "";
      return Boolean(
        confirmedPrefix &&
        normalizeWebVpnProxyPrefix(currentPrefix) !== normalizeWebVpnProxyPrefix(confirmedPrefix)
      );
    } catch {
      return false;
    }
  }

  if (
    isOpenIdAuthorizationRoute() ||
    isPotentialWebVpnOpenIdCallback() ||
    isConfirmedExternalWebVpnProxyPage()
  ) {
    return;
  }

  if (window.__cc98RebornSubmitMonitorInstalled) {
    return;
  }
  window.__cc98RebornSubmitMonitorInstalled = true;

  const MESSAGE_SOURCE = "cc98-reborn-submit-monitor";
  const DOM_BRIDGE_EVENT = "cc98-reborn-submit-monitor-event";
  const TOPIC_CONTENT_REQUEST_EVENT = "cc98-reborn-topic-content-request";
  const topicContentSnapshots = new Map();
  const MAX_TOPIC_CONTENT_SNAPSHOTS = 12;
  let monitorEventSequence = 0;

  function isWebVpnHost(hostname = location.hostname) {
    return /(?:^|\.)webvpn\.zju\.edu\.cn$/i.test(String(hostname || ""));
  }

  function isCc98RoutePath(pathname = "") {
    return /^\/(?:boardList|boardlist|newTopics|recommendedTopics|searchBoard|usercenter|topic|board|focus|search|user|message|editor|signin|logOn)(?:\/|$|\?)/i.test(
      String(pathname || "")
    );
  }

  function getWebVpnPrefixCacheKey() {
    return `cc98RebornWebVpnPrefix:${location.origin}`;
  }

  function getWebVpnProxyPrefixFromUrl(value) {
    try {
      const url = new URL(value, location.href);
      if (!isWebVpnHost(url.hostname)) {
        return "";
      }
      const match = url.pathname.match(/^(\/https?\/[^/?#]+)(?:\/|$)/i);
      return match ? `${url.origin}${match[1].replace(/\/+$/, "")}` : "";
    } catch {
      return "";
    }
  }

  function cacheWebVpnPrefix(prefix) {
    if (!prefix || !isWebVpnHost()) {
      return;
    }
    try {
      sessionStorage.setItem(getWebVpnPrefixCacheKey(), prefix);
      localStorage.setItem(getWebVpnPrefixCacheKey(), prefix);
    } catch {
      // Ignore storage failures; current/referrer extraction may still work.
    }
  }

  function getCachedWebVpnPrefix() {
    if (!isWebVpnHost()) {
      return "";
    }
    try {
      return (
        sessionStorage.getItem(getWebVpnPrefixCacheKey()) ||
        localStorage.getItem(getWebVpnPrefixCacheKey()) ||
        ""
      );
    } catch {
      return "";
    }
  }

  function getCurrentWebVpnPrefix() {
    if (!isWebVpnHost()) {
      return "";
    }
    const current = getWebVpnProxyPrefixFromUrl(location.href);
    if (current) {
      cacheWebVpnPrefix(current);
      return current;
    }
    const referrer = getWebVpnProxyPrefixFromUrl(document.referrer || "");
    if (referrer) {
      cacheWebVpnPrefix(referrer);
      return referrer;
    }
    return getCachedWebVpnPrefix();
  }

  function repairWebVpnNakedCc98Url(value) {
    if (!value || !isWebVpnHost()) {
      return value;
    }
    try {
      const url = new URL(value, location.href);
      if (
        !isWebVpnHost(url.hostname) ||
        getWebVpnProxyPrefixFromUrl(url.href) ||
        !isCc98RoutePath(url.pathname)
      ) {
        return url.href;
      }
      const prefix = getCurrentWebVpnPrefix();
      return prefix ? `${prefix}${url.pathname}${url.search}${url.hash}` : url.href;
    } catch {
      return value;
    }
  }

  function enforceCurrentWebVpnNakedRoute() {
    if (!isWebVpnHost()) {
      return false;
    }
    try {
      const url = new URL(location.href);
      if (!isCc98RoutePath(url.pathname) || getWebVpnProxyPrefixFromUrl(url.href)) {
        getCurrentWebVpnPrefix();
        return false;
      }
      const prefix = getCurrentWebVpnPrefix();
      if (!prefix) {
        return false;
      }
      const target = `${prefix}${url.pathname}${url.search}${url.hash}`;
      if (target === url.href) {
        return false;
      }
      location.replace(target);
      return true;
    } catch {
      return false;
    }
  }

  function patchWebVpnNavigation() {
    if (!isWebVpnHost()) {
      return;
    }
    getCurrentWebVpnPrefix();
    ["pushState", "replaceState"].forEach((method) => {
      const nativeMethod = history[method];
      if (typeof nativeMethod !== "function" || nativeMethod.__cc98RebornWebVpnPatched) {
        return;
      }
      const patched = function patchedWebVpnHistoryMethod(...args) {
        if (args.length >= 3 && args[2] !== undefined && args[2] !== null) {
          args[2] = repairWebVpnNakedCc98Url(String(args[2]));
        }
        return nativeMethod.apply(this, args);
      };
      patched.__cc98RebornWebVpnPatched = true;
      history[method] = patched;
    });
    try {
      const nativeAssign = Location.prototype.assign;
      if (typeof nativeAssign === "function" && !nativeAssign.__cc98RebornWebVpnPatched) {
        const patchedAssign = function patchedWebVpnAssign(url) {
          return nativeAssign.call(this, repairWebVpnNakedCc98Url(String(url || "")));
        };
        patchedAssign.__cc98RebornWebVpnPatched = true;
        Location.prototype.assign = patchedAssign;
      }
    } catch {
      // Some browsers expose Location methods as non-writable.
    }
    try {
      const nativeReplace = Location.prototype.replace;
      if (typeof nativeReplace === "function" && !nativeReplace.__cc98RebornWebVpnPatched) {
        const patchedReplace = function patchedWebVpnReplace(url) {
          return nativeReplace.call(this, repairWebVpnNakedCc98Url(String(url || "")));
        };
        patchedReplace.__cc98RebornWebVpnPatched = true;
        Location.prototype.replace = patchedReplace;
      }
    } catch {
      // Some browsers expose Location methods as non-writable.
    }
    document.addEventListener(
      "click",
      (event) => {
        const link = event.target?.closest?.("a[href]");
        if (!(link instanceof HTMLAnchorElement)) {
          return;
        }
        const rawHref = link.getAttribute("href") || link.href || "";
        const fixedHref = repairWebVpnNakedCc98Url(rawHref);
        let originalHref = rawHref;
        try {
          originalHref = new URL(rawHref, location.href).href;
        } catch {
          originalHref = rawHref;
        }
        if (!fixedHref || fixedHref === originalHref) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        location.assign(fixedHref);
      },
      true
    );
    [0, 80, 180, 360, 700, 1200, 2000].forEach((delay) => {
      setTimeout(enforceCurrentWebVpnNakedRoute, delay);
    });
  }

  patchWebVpnNavigation();

  function classifyRequest(url, method) {
    let parsed;
    try {
      parsed = new URL(url, location.href);
    } catch {
      return "";
    }
    const normalizedMethod = String(method || "GET").toUpperCase();
    const pathname = decodeLocationValue(parsed.pathname).replace(/\\/g, "/").replace(/\/+$/, "");
    if (normalizedMethod === "POST" && /\/topic\/\d+\/post$/i.test(pathname)) {
      return "reply";
    }
    if (normalizedMethod === "POST" && /\/board\/\d+\/topic$/i.test(pathname)) {
      return "post";
    }
    if (/^(?:PUT|PATCH)$/i.test(normalizedMethod) && /\/post\/\d+$/i.test(pathname)) {
      return "edit";
    }
    return "";
  }

  function classifyTopicContentRequest(url, method) {
    if (String(method || "GET").toUpperCase() !== "GET") {
      return null;
    }
    const value = decodeLocationValue(String(url || ""));
    const match = value.match(/\/Topic\/(\d+)\/(hot-post|post)(?=[/?#]|$)/i);
    if (!match) {
      return null;
    }
    const fromMatch = value.match(/[?&]from=(\d+)/i);
    const sizeMatch = value.match(/[?&]size=(\d+)/i);
    return {
      topicId: match[1],
      kind: match[2].toLowerCase() === "hot-post" ? "hot" : "page",
      from: Math.max(0, Number(fromMatch?.[1]) || 0),
      size: Math.max(0, Number(sizeMatch?.[1]) || 0),
      url: String(url || "")
    };
  }

  function emitMonitorMessage(type, payload) {
    const message = {
      source: MESSAGE_SOURCE,
      type,
      payload,
      monitorEventId: `${Date.now()}:${++monitorEventSequence}:${type}`
    };
    try {
      document.dispatchEvent(
        new CustomEvent(DOM_BRIDGE_EVENT, {
          detail: JSON.stringify(message)
        })
      );
    } catch {
      // The postMessage bridge below remains available.
    }
    window.postMessage(message, location.origin);
  }

  function reportResult(payload) {
    emitMonitorMessage("editor-submit-result", payload);
  }

  let submitRequestSequence = 0;

  function reportSubmitStart(payload) {
    emitMonitorMessage("editor-submit-start", payload);
  }

  // Observe only the native request that populates the current trace page.
  // The separate size=1 count request must not settle its reply list.
  let traceSequence = 0;
  function getCurrentTopicTraceKey() {
    const route = location.pathname.match(/\/topic\/(\d+)\/postid\/(\d+)(?:\/(\d+))?\/?$/i);
    return route
      ? route[1] + ":" + route[2] + ":" + (Math.max(1, Number(route[3]) || 1) - 1) * 10
      : "";
  }

  function traceRequestFor(url, method) {
    if (String(method || "GET").toUpperCase() !== "GET") return null;
    const current = getCurrentTopicTraceKey();
    if (!current) return null;
    let parsed;
    try {
      parsed = new URL(url, location.href);
    } catch {
      return null;
    }
    if (
      !/^https?:$/.test(parsed.protocol) ||
      (parsed.origin !== location.origin &&
        parsed.hostname !== "api.cc98.org" &&
        !(isWebVpnHost() && isWebVpnHost(parsed.hostname))) ||
      !/^\/(?:https?\/[a-f0-9]+\/)?post\/topic\/(?:specific-user|anonymous\/user)\/?$/i.test(
        decodeLocationValue(parsed.pathname)
      ) ||
      parsed.searchParams.get("size") !== "10"
    )
      return null;
    const key = [
      parsed.searchParams.get("topicid"),
      parsed.searchParams.get("postid"),
      parsed.searchParams.get("from")
    ].join(":");
    return key === current ? { key, sequence: ++traceSequence } : null;
  }

  function reportTraceOutcome(trace, status, data) {
    if (!trace || trace.sequence !== traceSequence || trace.key !== getCurrentTopicTraceKey())
      return;
    const result =
      status === 401 || status === 403
        ? "denied"
        : status < 200 || status >= 300 || !Array.isArray(data)
          ? "failed"
          : data.length
            ? "replies"
            : "empty";
    // Only route identity and a display status cross the world boundary.
    // Keep this terminal result available even if it beat drawer injection.
    document.documentElement.dataset.cc98TopicTraceOutcome = trace.key + ":" + result;
  }

  function reportTopicContentSnapshot(request, data, responseUrl = "", cacheKind = "api") {
    if (!request || !Array.isArray(data)) {
      return;
    }
    const items = data.slice(0, 60).map((item, index) => ({
      id: String(item?.id ?? item?.postId ?? ""),
      floor: Math.max(
        0,
        Number(
          item?.floor ?? item?.index ?? (request.kind === "page" ? request.from + index + 1 : 0)
        ) || 0
      ),
      content: typeof item?.content === "string" ? item.content : "",
      contentType: Number(item?.contentType) || 0,
      userId: String(item?.userId ?? ""),
      userName: String(item?.userName ?? ""),
      isAnonymous: Boolean(item?.isAnonymous),
      signatureCode: typeof item?.signatureCode === "string" ? item.signatureCode : ""
    }));
    const payload = {
      ...request,
      responseUrl: String(responseUrl || ""),
      items
    };
    const key = `${cacheKind}:${request.topicId}:${request.kind}:${request.from}`;
    topicContentSnapshots.delete(key);
    topicContentSnapshots.set(key, payload);
    while (topicContentSnapshots.size > MAX_TOPIC_CONTENT_SNAPSHOTS) {
      topicContentSnapshots.delete(topicContentSnapshots.keys().next().value);
    }
    emitMonitorMessage("topic-content-snapshot", payload);
  }

  // The rebuilt panes still send their edits to the forum textarea. Observe
  // that particular UBB instance's existing request, not any site-wide search.
  const MENTION_PROBE_EVENT = "cc98-reborn:mention-probe";
  const MENTION_RETRY_EVENT = "cc98-reborn:mention-retry";
  const MENTION_MORE_EVENT = "cc98-reborn:mention-more";
  const MENTION_REPLY_EVENT = "cc98-reborn:mention-reply";
  const MENTION_FORUM_MOUNT = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
  const MENTION_API_MOUNT = "/https/77726476706e69737468656265737421f1e748d22433310830079bab";
  const MENTION_AGE = 8000;
  const mentionByTextarea = new WeakMap();
  const mentionByOwner = new WeakMap();
  const mentionBySurface = new WeakMap();
  const watchedMentionOwners = new WeakSet();
  const mentionInvocations = new Set();
  let mentionSessionEpoch = 0;
  let synchronousMentionInvocation;
  const validMentionQuery = (value) => typeof value === "string" && /^[^@\s[\]]{1,20}$/.test(value);
  function mentionAtCaret(textarea) {
    const end = textarea.selectionStart;
    return /@([^@\s[\]]{1,20})$/.exec(textarea.value.slice(Math.max(0, end - 21), end))?.[1];
  }

  function mentionPageTransport() {
    const { hostname, protocol, port, pathname } = location;
    if (!port && /^(?:www\.)?cc98\.org$/.test(hostname) && /^https?:$/.test(protocol))
      return "direct";
    if (port || protocol !== "https:") return "";
    if (
      hostname === "webvpn.zju.edu.cn" &&
      (pathname === MENTION_FORUM_MOUNT || pathname.startsWith(MENTION_FORUM_MOUNT + "/"))
    )
      return "gateway";
    if (hostname === "www-cc98-org-s.webvpn.zju.edu.cn") return "proxy-host";
    return "";
  }
  function mentionRequestKeyword(value, method = "GET") {
    if (String(method).toUpperCase() !== "GET") return "";
    const transport = mentionPageTransport();
    if (!transport) return "";
    try {
      const url = new URL(value, location.href);
      if (url.port || url.username || url.password || url.protocol !== "https:") return "";
      const direct = url.hostname === "api.cc98.org" && url.pathname === "/user/search";
      const gateway =
        url.hostname === "webvpn.zju.edu.cn" && url.pathname === MENTION_API_MOUNT + "/user/search";
      const proxyHost =
        url.hostname === "api-cc98-org-s.webvpn.zju.edu.cn" && url.pathname === "/user/search";
      if (!(
        (transport === "direct" && direct) ||
        (transport === "gateway" && gateway) ||
        (transport === "proxy-host" && (gateway || proxyHost))
      ))
        return "";
      const params = url.searchParams;
      const core = new Set(["keyword", "from", "size"]);
      let proxyMarker = false;
      for (const [key, value] of params) {
        if (core.delete(key)) continue;
        // WEngine's native fetch wrapper prepends a bare origin marker such
        // as vpn-12-o2-www.cc98.org. It is proxy metadata, not a search option.
        if (
          transport === "direct" ||
          proxyMarker ||
          value !== "" ||
          !/^vpn-12-o[12]-(?:www\.)?cc98\.org$/.test(key)
        )
          return "";
        proxyMarker = true;
      }
      if (core.size || params.get("from") !== "0" || params.get("size") !== "10") return "";
      const query = params.get("keyword");
      return validMentionQuery(query) ? query : "";
    } catch {
      return "";
    }
  }
  function mentionWorkspace(textarea) {
    if (!(textarea instanceof HTMLTextAreaElement)) return null;
    const shell = textarea.closest(".ubb-editor.cc98-rebuild-dual-ubb-native-shell");
    const workspace = shell?.nextElementSibling;
    return workspace?.matches(".cc98-rebuild-native-dual-ubb-workspace") ? workspace : null;
  }
  function mentionWorkspaceActive(workspace) {
    const active = document.activeElement;
    return (
      !!workspace?.isConnected &&
      workspace.contains(active) &&
      !!active?.matches(".cc98-rebuild-dual-ubb-visual, .cc98-rebuild-dual-ubb-source")
    );
  }
  function getMentionOwner(textarea) {
    let fiber = getReactFiber(textarea);
    for (let depth = 0; fiber && depth < 20; fiber = fiber.return, depth++) {
      const owner = fiber.stateNode;
      if (
        owner?.customTextArea?.textarea === textarea &&
        typeof owner.detectAtQuery === "function" &&
        typeof owner.fetchAtSuggestions === "function"
      )
        return owner;
    }
    return null;
  }
  function activeNativeMentionSearch(owner, query) {
    // The supported paging editor retains its own search object for a same-keyword
    // edit. Keep only its identity here: never copy its private list or session.
    if (typeof owner.loadMoreAtSuggestions !== "function") return null;
    const search = owner.atSearch;
    return search && typeof search === "object" && search.keyword === query ? search : null;
  }
  function liveMentionSession(record) {
    return (
      mentionByTextarea.get(record.textarea) === record &&
      mentionByOwner.get(record.owner) === record &&
      record.epoch === mentionSessionEpoch &&
      (record.result || Date.now() - record.at <= MENTION_AGE) &&
      (!record.nativeSearch ||
        activeNativeMentionSearch(record.owner, record.query) === record.nativeSearch) &&
      record.href === location.href &&
      mentionWorkspace(record.textarea) === record.workspace
    );
  }
  function currentMention(record) {
    return (
      liveMentionSession(record) &&
      record.surface === document.activeElement &&
      mentionWorkspaceActive(record.workspace)
    );
  }
  function replyToMentionProbe(textarea, id, query, payload) {
    textarea.dispatchEvent(
      new CustomEvent(MENTION_REPLY_EVENT, {
        detail: JSON.stringify({ id, query, ...payload })
      })
    );
  }
  function sendMentionReply(record, id, payload) {
    if (currentMention(record)) replyToMentionProbe(record.textarea, id, record.query, payload);
  }
  function finishMention(record, payload) {
    if (!record || record.result || !liveMentionSession(record)) return;
    const page = mentionPageMetadata(record, payload, 0);
    record.count = page.count;
    record.nextFrom = page.nextFrom;
    record.result = { kind: "result", ...payload, ...page };
    record.completedAt = Date.now();
    if (record.id !== undefined) sendMentionReply(record, record.id, record.result);
  }
  function isSuccessfulMentionStatus(status) {
    return Number.isInteger(status) && status >= 200 && status < 300;
  }
  function isRetryableMentionResult(result) {
    const { status, invalid, networkFailure } = result;
    return (
      !invalid &&
      (networkFailure === true ||
        status === 401 ||
        status === 403 ||
        (Number.isInteger(status) && status >= 500 && status < 600))
    );
  }
  function mentionResultCount(count) {
    return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
  }
  function mentionPageMetadata(record, payload, from) {
    const rowCount = payload.rows?.length || 0;
    const end = from + rowCount;
    const knownCount =
      isSuccessfulMentionStatus(payload.status) && !payload.invalid
        ? mentionResultCount(payload.count ?? record.count)
        : undefined;
    // Totals may shrink between requests. They still end the search, but a
    // stale/inconsistent total is not suitable for the visible "shown / total".
    const count = rowCount && knownCount < end ? undefined : knownCount;
    // The deployed editor only supplies page one until it gains the upstream
    // capability. Never try to emulate it by replaying captured requests.
    const canPage =
      typeof record.owner.loadMoreAtSuggestions === "function" &&
      isSuccessfulMentionStatus(payload.status) &&
      !payload.invalid &&
      rowCount > 0 &&
      (knownCount == null ? rowCount === 10 : end < knownCount);
    return { count, canPage, nextFrom: canPage ? end : undefined };
  }
  function matchesOwnerSuggestions(owner, query, response) {
    if (!response?.rows?.length) return false;
    const state = owner.state;
    const shown = state?.atSuggestions;
    return (
      state?.atActive === true &&
      state.atQuery === query &&
      Array.isArray(shown) &&
      shown.length === response.rows.length &&
      shown.every(
        (row, index) =>
          String(row?.id) === response.rows[index].id && row.name === response.rows[index].name
      )
    );
  }
  function watchMentionOwner(owner) {
    if (watchedMentionOwners.has(owner)) return true;
    const original = owner.fetchAtSuggestions;
    const observe = function (query) {
      if (this !== owner || !validMentionQuery(query)) return original.apply(this, arguments);
      const record = mentionByOwner.get(owner);
      const claim =
        record?.query === query &&
        liveMentionSession(record) &&
        owner.state?.atActive === true &&
        owner.state.atQuery === query
          ? record
          : null;
      if (claim && !claim.nativeSearch)
        claim.nativeSearch = activeNativeMentionSearch(owner, query);
      // Keep track of another invocation even if it has lost focus. Two
      // same-keyword requests pending authorization cannot safely be paired.
      const invocation = { query, at: Date.now(), responses: [], certain: false };
      for (const pending of mentionInvocations) {
        if (Date.now() - pending.at > MENTION_AGE) mentionInvocations.delete(pending);
      }
      if (mentionInvocations.size < 32) mentionInvocations.add(invocation);
      const complete = async () => {
        mentionInvocations.delete(invocation);
        if (!claim || !liveMentionSession(claim)) return;
        if (invocation.overflow) {
          finishMention(claim, { invalid: true });
          return;
        }
        // The nearest synchronous caller is definitive. After an async auth
        // step, only a response already completed when this owner resolves
        // could have been consumed by it. If more than one qualifies, use the
        // owner's committed, nonempty suggestions as positive evidence.
        const candidates = invocation.responses.filter((item) => item.complete);
        const responses = await Promise.all(candidates.map((item) => item.result));
        const confirmed =
          responses.length <= 1
            ? responses
            : responses.filter((response) => matchesOwnerSuggestions(owner, query, response));
        finishMention(claim, confirmed.length === 1 ? confirmed[0] : { invalid: true });
      };
      const previous = synchronousMentionInvocation;
      synchronousMentionInvocation = invocation;
      try {
        const result = original.apply(this, arguments);
        void Promise.resolve(result).then(complete, complete);
        return result;
      } catch (error) {
        void complete();
        throw error;
      } finally {
        synchronousMentionInvocation = previous;
      }
    };
    try {
      owner.fetchAtSuggestions = observe;
      if (owner.fetchAtSuggestions !== observe) return false;
    } catch {
      return false;
    }
    watchedMentionOwners.add(owner);
    return true;
  }
  function findMentionInvocations(url, method) {
    if (!mentionInvocations.size && !synchronousMentionInvocation) return [];
    const query = mentionRequestKeyword(url, method);
    if (!query) return [];
    if (synchronousMentionInvocation?.query === query) {
      synchronousMentionInvocation.certain = true;
      return [synchronousMentionInvocation];
    }
    return [...mentionInvocations].filter((item) => !item.certain && item.query === query);
  }
  function projectMentionRows(rows) {
    if (!Array.isArray(rows) || rows.length > 10) return null;
    const candidates = [];
    for (const row of rows) {
      if (
        !/^[1-9]\d*$/.test(String(row?.id)) ||
        !Number.isSafeInteger(Number(row.id)) ||
        typeof row.name !== "string" ||
        !row.name.trim() ||
        row.name.length > 200
      )
        return null;
      const portraitUrl =
        typeof row.portraitUrl === "string" && row.portraitUrl.length <= 2048
          ? row.portraitUrl
          : undefined;
      candidates.push({ id: String(row.id), name: row.name, portraitUrl });
    }
    return candidates;
  }
  function rejectedMentionFetch(error) {
    // An abort or rejected JSON/response contract is not a transport failure.
    return error?.name === "TypeError" ? { networkFailure: true } : { invalid: true };
  }
  async function inspectMentionResponse(response, query) {
    const status = response.status;
    if (response.url && mentionRequestKeyword(response.url) !== query) return { invalid: true };
    if (status === 429) {
      const retryAfter = response.headers.get("retry-after") || "";
      return { status, retryAfter: retryAfter.slice(0, 100) };
    }
    if (/\btext\/html\b/i.test(response.headers.get("content-type") || ""))
      return { invalid: true };
    if (status === 204) return { status, rows: [] };
    if (!response.ok) return { status };
    const data = await response.clone().json();
    const rows = projectMentionRows(Array.isArray(data) ? data : data?.data);
    if (
      (data?.errorCode != null && data.errorCode !== 0) ||
      (data?.from != null && data.from !== 0) ||
      !rows
    )
      return { invalid: true };
    return { status, rows, count: mentionResultCount(data?.count) };
  }
  async function readNativeMentionPage(record, from, retry = false) {
    let source;
    try {
      const { owner } = record;
      source = await (retry && typeof owner.retryAtSuggestions === "function"
        ? owner.retryAtSuggestions(from)
        : owner.loadMoreAtSuggestions());
    } catch {
      return { invalid: true };
    }
    if (source?.from === from && source.networkFailure === true) return { networkFailure: true };
    if (
      source?.from !== from ||
      !Number.isInteger(source.status) ||
      source.status < 200 ||
      source.status > 599
    )
      return { invalid: true };
    const { status } = source;
    if (!isSuccessfulMentionStatus(status)) return { status };
    const rows = projectMentionRows(source.rows);
    if (!rows) return { invalid: true };
    return { status, rows, count: mentionResultCount(source.count) };
  }
  document.addEventListener(
    "input",
    (event) => {
      const textarea = event.target;
      const workspace = mentionWorkspace(textarea);
      if (!workspace || !mentionPageTransport()) return;
      const previous = mentionByTextarea.get(textarea);
      const owner = getMentionOwner(textarea);
      const query = mentionAtCaret(textarea);
      const nativeSearch = owner && query && activeNativeMentionSearch(owner, query);
      if (
        nativeSearch &&
        previous?.owner === owner &&
        previous.query === query &&
        previous.nativeSearch === nativeSearch &&
        liveMentionSession(previous)
      )
        return;
      mentionByTextarea.delete(textarea);
      if (!owner) return;
      mentionByOwner.delete(owner);
      // After a blur/account change the site may still hold an old same-query
      // object. Its deduplication will start no request: do not claim it.
      if (!query || nativeSearch || !mentionWorkspaceActive(workspace) || !watchMentionOwner(owner))
        return;
      const record = {
        textarea,
        workspace,
        owner,
        query,
        at: Date.now(),
        epoch: mentionSessionEpoch,
        href: location.href,
        surface: document.activeElement
      };
      mentionByTextarea.set(textarea, record);
      mentionByOwner.set(owner, record);
      mentionBySurface.set(record.surface, record);
      void Promise.resolve().then(() => {
        // Native React input runs after this capture listener. Only retain the
        // actual object selected by that input in the same live session.
        if (currentMention(record) && !record.nativeSearch)
          record.nativeSearch = activeNativeMentionSearch(owner, query);
      });
    },
    true
  );
  document.addEventListener(
    "focusout",
    (event) => {
      const record = mentionBySurface.get(event.target);
      if (!record) return;
      mentionBySurface.delete(event.target);
      // Detach the old picker immediately. The same editor can re-enter its
      // still-active, same-keyword native lookup without sending a new GET.
      record.surface = null;
      record.id = undefined;
    },
    true
  );
  window.addEventListener?.("storage", ({ key }) => {
    // Never inspect the changed value. A same-account token refresh may safely
    // invalidate a replay too, rather than crossing an account switch.
    if (
      key === null ||
      key === "__vpn_www.cc98.org" ||
      /^(?:__\d+_)?(?:userInfo|accessToken)(?:_expirationTime)?$/.test(key)
    )
      mentionSessionEpoch++;
  });
  document.addEventListener(MENTION_PROBE_EVENT, (event) => {
    if (typeof event.detail !== "string" || event.detail.length > 512) return;
    let probe;
    try {
      probe = JSON.parse(event.detail);
    } catch {
      return;
    }
    const id = probe?.id;
    if (!(Number.isSafeInteger(id) || (typeof id === "string" && id.length && id.length < 120)))
      return;
    const { query } = probe;
    const textarea = event.target;
    const workspace = mentionWorkspace(textarea);
    if (!validMentionQuery(query) || !mentionWorkspaceActive(workspace)) return;
    const owner = getMentionOwner(textarea);
    if (!owner) return; // A legacy or nonnative editor can use normal directory search.
    const record = mentionByTextarea.get(textarea);
    const unsupported = () => replyToMentionProbe(textarea, id, query, { kind: "unsupported" });
    if (
      !record ||
      record.owner !== owner ||
      record.query !== query ||
      mentionAtCaret(textarea) !== query ||
      !liveMentionSession(record) ||
      (record.id !== undefined && record.id !== id)
    )
      return unsupported();
    if (!record.surface) {
      if (
        Date.now() - (record.completedAt ?? record.at) > MENTION_AGE ||
        owner.state?.atActive !== true ||
        owner.state.atQuery !== query
      )
        return unsupported();
      record.surface = document.activeElement;
      mentionBySurface.set(record.surface, record);
    }
    if (!currentMention(record)) return unsupported();
    record.id = id;
    sendMentionReply(record, id, record.result || { kind: "pending" });
  });
  function mentionAction(event) {
    if (typeof event.detail !== "string" || event.detail.length > 512) return null;
    try {
      const action = JSON.parse(event.detail);
      const record = mentionByTextarea.get(event.target);
      if (
        record?.result &&
        record.id !== undefined &&
        action?.id === record.id &&
        action.query === record.query &&
        currentMention(record) &&
        getMentionOwner(record.textarea) === record.owner &&
        record.owner.state?.atActive === true &&
        record.owner.state.atQuery === record.query
      )
        return { record, action };
    } catch {
      // Ignore malformed or stale editor actions.
    }
    return null;
  }
  document.addEventListener(MENTION_RETRY_EVENT, async (event) => {
    const matched = mentionAction(event);
    if (!matched) return;
    const { record } = matched;
    if (
      !isRetryableMentionResult(record.result) ||
      mentionAtCaret(record.textarea) !== record.query
    )
      return;
    // Only one retry can use this settled result. A later retry requires a
    // newly observed, retryable failure from the same native editor.
    record.at = Date.now();
    record.result = undefined;
    sendMentionReply(record, record.id, { kind: "pending" });
    try {
      if (typeof record.owner.retryAtSuggestions === "function") {
        const result = await readNativeMentionPage(record, 0, true);
        if (getMentionOwner(record.textarea) === record.owner) finishMention(record, result);
      } else {
        // The deployed forum editor has no explicit retry method. Its regular
        // first-page method uses the same session and our existing observer.
        await record.owner.fetchAtSuggestions(record.query);
      }
    } catch {
      finishMention(record, { invalid: true });
    }
  });
  document.addEventListener(MENTION_MORE_EVENT, async (event) => {
    const matched = mentionAction(event);
    if (!matched) return;
    const { record, action } = matched;
    const { from } = action;
    const retry = action.retry === true;
    if (
      !Number.isSafeInteger(from) ||
      typeof record.owner.loadMoreAtSuggestions !== "function" ||
      (retry
        ? from !== record.retryFrom || mentionAtCaret(record.textarea) !== record.query
        : from !== record.nextFrom)
    )
      return;
    // Consume the offset first: concurrent clicks and failures cannot issue
    // duplicate requests. A failed offset opens only for a retry.
    record.nextFrom = undefined;
    record.retryFrom = undefined;
    sendMentionReply(record, record.id, { from, kind: "pending" });
    const result = await readNativeMentionPage(record, from, retry);
    if (!currentMention(record) || getMentionOwner(record.textarea) !== record.owner) return;
    const page = mentionPageMetadata(record, result, from);
    if (isSuccessfulMentionStatus(result.status) && !result.invalid) record.count = page.count;
    record.nextFrom = page.nextFrom;
    if (isRetryableMentionResult(result)) record.retryFrom = from;
    sendMentionReply(record, record.id, { from, kind: "result", ...result, ...page });
  });

  // Both native topic lists replace everything from the first duplicate ID
  // onward and use the resulting length as their next offset. If new threads
  // pushed a whole page across that offset, this deletes the tail and walks
  // backwards. Keep the server cursor independent of the visible unique rows.
  const topicPageOwners = new WeakMap();

  function mergeTopicPage(page, update) {
    const previous = page.data;
    const next = update.data;
    // Native concat keeps the old objects up to the start of the new batch.
    const start = next.findIndex((item, index) => item !== previous[index]);
    if (start < 0 || next.length - start > page.size) return update;
    const incoming = next.slice(start);
    if (start < previous.length && previous[start]?.id !== incoming[0]?.id) return update;
    if (incoming.some((item) => !item?.id) || previous.some((item) => !item?.id)) return update;
    const rows = new Map(previous.map((item) => [item.id, item]));
    for (const item of incoming) rows.set(item.id, item);
    // The forum caches the same freshly concatenated array after setState.
    // Correct that copy as well, without mutating the previous React state.
    next.splice(0, next.length, ...rows.values());
    return { ...update, from: page.from + incoming.length };
  }

  function topicPagePath(owner) {
    if (/\/newTopics\/?$/i.test(location.pathname))
      return owner.mediaOnly ? "/topic/new-media" : "/topic/new";
    const id = owner.props.id;
    if (id === -1) return "/me/followee/topic";
    if (id === -2) return "/topic/me/favorite";
    if (id === 0) return "/me/custom-board/topic";
    return "/board/" + id + "/topic";
  }

  function watchTopicPage(value, method) {
    if (
      method !== "GET" ||
      !/[?&]from=[1-9]/.test(value) ||
      !/\/(?:newTopics|focus(?:\/(?:board|user|favorite))?)\/?$/i.test(location.pathname) ||
      !document.querySelector('#cc98-comfort-app [data-feed-kind="topics"]')
    )
      return;
    const url = new URL(value, location.href);
    if (
      url.origin !== location.origin &&
      url.hostname !== "api.cc98.org" &&
      !(isWebVpnHost() && isWebVpnHost(url.hostname))
    )
      return;
    const from = Number(url.searchParams.get("from"));
    const size = Number(url.searchParams.get("size"));
    if (!Number.isInteger(size) || size < 1 || size > 20) return;
    const source = document.querySelector(".focus-topic-topicArea");
    for (let fiber = getReactFiber(source); fiber; fiber = fiber.return) {
      const owner = fiber.stateNode;
      if (
        typeof owner?.handleFetchNewTopics !== "function" ||
        typeof owner.setState !== "function" ||
        owner.isLoadable !== false ||
        owner.state?.from !== from ||
        !Array.isArray(owner.state.data)
      )
        continue;
      const path = topicPagePath(owner);
      if (url.pathname !== path && !(isWebVpnHost() && url.pathname === MENTION_API_MOUNT + path))
        return;
      if (!topicPageOwners.has(owner)) {
        const setState = owner.setState;
        owner.setState = function (update, callback) {
          const page = topicPageOwners.get(this);
          // Only the native append calls setState with an unlock callback;
          // initial loads, explicit refreshes and filter changes replace rows.
          if (
            page &&
            typeof callback === "function" &&
            Array.isArray(update?.data) &&
            update.data !== this.state.data &&
            update.data !== page.data &&
            !Object.isFrozen(update.data) &&
            update.from === update.data.length
          ) {
            topicPageOwners.set(this, null);
            if (this.state.data !== page.data || topicPagePath(this) !== page.path) {
              // An old request finished after the selected board changed.
              const current = this.state.data === page.data ? [] : this.state.data;
              update.data.splice(0, update.data.length, ...current);
              return setState.call(this, {}, callback);
            }
            if (document.querySelector('#cc98-comfort-app [data-feed-kind="topics"]')) {
              update = mergeTopicPage(page, update);
            }
          }
          return setState.call(this, update, callback);
        };
      }
      topicPageOwners.set(owner, { data: owner.state.data, path, from, size });
      return;
    }
  }

  // The native notification views also return [] on HTTP errors. Expose
  // only request completion to their own list, never a response or account.
  const notificationRequests = new WeakMap();
  function watchNotificationRequest(input, method) {
    if (method !== "GET" || !/\/notification\/(at|reply|system)\?/.test(input)) return;
    try {
      const url = new URL(input, location.href);
      const section = { at: "attme", reply: "response", system: "system" }[
        url.pathname.split("/").at(-1)
      ];
      const page = 1 + Number(url.searchParams.get("from")) / 10;
      const list = document.querySelector(".message-right");
      if (!list || !section || !Number.isSafeInteger(page) || page < 1) return;
      const key = section + ":" + page;
      const finish = (ok) => {
        if (notificationRequests.get(list) !== finish || !list.isConnected) return;
        if (!ok) list.dataset.cc98MessageFailed = key;
      };
      notificationRequests.set(list, finish);
      delete list.dataset.cc98MessageFailed;
      return finish;
    } catch {
      return;
    }
  }

  const nativeFetch = window.fetch;
  if (typeof nativeFetch === "function") {
    window.fetch = async function monitoredFetch(input, init) {
      const requestUrl =
        typeof input === "string" || input instanceof URL ? String(input) : input?.url;
      const requestMethod = init?.method || input?.method || "GET";
      const requestKind = classifyRequest(requestUrl, requestMethod);
      const topicContentRequest = classifyTopicContentRequest(requestUrl, requestMethod);
      const mentions = findMentionInvocations(requestUrl, requestMethod);
      const trace = traceRequestFor(requestUrl, requestMethod);
      const notify = watchNotificationRequest(requestUrl, requestMethod);
      try {
        watchTopicPage(requestUrl, requestMethod);
      } catch {
        // Leave the native request untouched if the forum's list implementation changes.
      }
      const requestId = requestKind ? ++submitRequestSequence : 0;
      if (requestKind) {
        reportSubmitStart({
          requestId,
          kind: requestKind,
          method: String(requestMethod).toUpperCase(),
          url: String(requestUrl || "")
        });
      }
      try {
        const pendingResponse = nativeFetch.apply(this, arguments);
        if (mentions.length) {
          const snapshot = { complete: false };
          snapshot.result = Promise.resolve(pendingResponse)
            .then(
              (result) => {
                snapshot.complete = true;
                return inspectMentionResponse(result, mentions[0].query);
              },
              (error) => {
                snapshot.complete = true;
                return rejectedMentionFetch(error);
              }
            )
            .catch(() => ({ invalid: true }));
          for (const mention of mentions) {
            // If a burst makes attribution unreliable, fail closed rather
            // than keeping or committing an arbitrarily truncated list.
            if (mention.responses.length < 8) mention.responses.push(snapshot);
            else mention.overflow = true;
          }
        }
        const response = await pendingResponse;
        notify?.(response.ok);
        if (trace) {
          if (!response.ok) reportTraceOutcome(trace, response.status);
          else
            response
              .clone()
              .json()
              .then(
                (data) => reportTraceOutcome(trace, response.status, data),
                () => reportTraceOutcome(trace, response.status)
              );
        }
        if (topicContentRequest && response.ok) {
          response
            .clone()
            .json()
            .then((data) =>
              reportTopicContentSnapshot(
                topicContentRequest,
                data,
                response.url || String(requestUrl || "")
              )
            )
            .catch(() => {});
        }
        if (requestKind) {
          const result = {
            requestId,
            kind: requestKind,
            method: String(requestMethod).toUpperCase(),
            url: response.url || String(requestUrl || ""),
            responseUrl: response.url || "",
            location: response.headers.get("location") || "",
            status: response.status,
            ok: response.ok
          };
          if (requestKind === "post") {
            response
              .clone()
              .text()
              .catch(() => "")
              .then((body) => {
                reportResult({
                  ...result,
                  body: String(body || "").slice(0, 2048)
                });
              });
          } else {
            reportResult({
              ...result,
              body: "",
              headersOnly: true
            });
          }
        }
        return response;
      } catch (error) {
        notify?.(false);
        if (trace) reportTraceOutcome(trace, 0);
        if (requestKind) {
          reportResult({
            requestId,
            kind: requestKind,
            method: String(requestMethod).toUpperCase(),
            url: String(requestUrl || ""),
            status: 0,
            ok: false,
            networkError: true,
            body: String(error?.message || "")
          });
        }
        throw error;
      }
    };
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function monitoredOpen(method, url) {
    this.__cc98RebornSubmitRequest = {
      kind: classifyRequest(url, method),
      method: String(method || "GET").toUpperCase(),
      url: String(url || "")
    };
    this.__cc98RebornTopicContentRequest = classifyTopicContentRequest(url, method);
    this.__cc98RebornTraceRequest = traceRequestFor(url, method);
    return nativeOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function monitoredSend() {
    const request = this.__cc98RebornSubmitRequest;
    const topicContentRequest = this.__cc98RebornTopicContentRequest;
    const trace = this.__cc98RebornTraceRequest;
    if (trace) {
      this.addEventListener(
        "loadend",
        () => {
          let data;
          try {
            if (this.status >= 200 && this.status < 300)
              data = this.responseType === "json" ? this.response : JSON.parse(this.responseText);
          } catch {
            // A malformed body is a failed read, not an empty result.
          }
          reportTraceOutcome(trace, this.status, data);
        },
        { once: true }
      );
    }
    if (topicContentRequest) {
      this.addEventListener(
        "loadend",
        () => {
          if (this.status < 200 || this.status >= 300) {
            return;
          }
          try {
            const data =
              this.responseType === "json" ? this.response : JSON.parse(this.responseText || "[]");
            reportTopicContentSnapshot(
              topicContentRequest,
              data,
              this.responseURL || topicContentRequest.url
            );
          } catch {
            // Ignore non-JSON and incomplete responses.
          }
        },
        { once: true }
      );
    }
    if (request?.kind) {
      const requestId = ++submitRequestSequence;
      reportSubmitStart({ ...request, requestId });
      this.addEventListener(
        "loadend",
        () => {
          let body = "";
          try {
            body = typeof this.responseText === "string" ? this.responseText : "";
          } catch {
            body = "";
          }
          reportResult({
            ...request,
            requestId,
            url: this.responseURL || request.url,
            responseUrl: this.responseURL || "",
            location: this.getResponseHeader("location") || "",
            status: this.status,
            ok: this.status >= 200 && this.status < 300,
            networkError: this.status === 0,
            body: String(body || "").slice(0, 2048)
          });
        },
        { once: true }
      );
    }
    return nativeSend.apply(this, arguments);
  };

  let renderedTopicSnapshotTimer = null;
  let renderedTopicSnapshotSignature = "";

  function getCurrentTopicRouteInfo() {
    const route = decodeLocationValue(`${location.pathname}${location.search}`);
    const match = route.match(/\/topic\/(\d+)(?:\/(\d+))?/i);
    if (!match) {
      return null;
    }
    const page = Math.max(1, Number(match[2]) || 1);
    return {
      topicId: match[1],
      from: (page - 1) * 10
    };
  }

  function getReactFiber(node) {
    if (!(node instanceof Element)) {
      return null;
    }
    const key = Object.keys(node).find(
      (name) => name.startsWith("__reactFiber$") || name.startsWith("__reactInternalInstance$")
    );
    return key ? node[key] : null;
  }

  // Read only the display fields missing from the rendered row. Do not
  // forward reply bodies, user objects or React internals across worlds.
  document.addEventListener("cc98-reborn-read-row", ({ target }) => {
    if (!(target instanceof HTMLElement)) return;
    const reply = target.matches(".user-center-router .user-post");
    if (!reply && !target.matches("#sendTopicInfo, .createTopic")) return;
    const route = location.pathname;
    for (
      let fiber = getReactFiber(target), depth = 0;
      fiber && depth < 16;
      fiber = fiber.return, depth++
    ) {
      const props = fiber.stateNode?.props || fiber.memoizedProps;
      const post = props?.userRecentPost;
      if (reply && post && /\/usercenter\/myposts\b/i.test(route)) {
        const link = target.querySelector(".user-post-content a[href], [data-cc98-reply-href]");
        const path = link?.dataset.cc98ReplyHref || link?.href || "";
        if (
          path.match(/\/topic\/(\d+)/i)?.[1] === String(post.topicId) &&
          typeof post.title === "string"
        ) {
          target.dataset.cc98ReplyTopic = String(post.topicId);
          target.dataset.cc98ReplyTitle = post.title.slice(0, 300);
        }
        return;
      }
      const topic = props?.topicInfo;
      if (
        target.id === "sendTopicInfo" &&
        topic &&
        String(topic.id) === route.match(/\/topic\/(\d+)/i)?.[1]
      ) {
        if (topic.replyCount > 0 && typeof topic.lastPostTime === "string")
          target.dataset.cc98LatestReply = topic.lastPostTime.slice(0, 19);
        return;
      }
      const edited = fiber.stateNode?.state?.postInfo;
      if (edited?.floor > 0 && String(edited.id) === route.match(/\/editor\/edit\/(\d+)/i)?.[1]) {
        target.dataset.cc98EditFloor = String(edited.floor);
        return;
      }
    }
  });

  // The forum uses the preview coordinates both for the source rectangle and
  // for the PNG/JPEG dimensions. Preserve the native pixel scale for detailed
  // crops; limit only the output, and only on this cropper's hidden canvas.
  const avatarOutputs = new WeakSet();
  function keepNativeAvatarOutputLimit(output) {
    if (avatarOutputs.has(output)) return;
    const encode = output.toBlob;
    output.toBlob = function (...args) {
      if (this !== output || this.width <= 500) return encode.apply(this, args);
      const thumbnail = document.createElement("canvas");
      thumbnail.width = thumbnail.height = 500;
      const context = thumbnail.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(output, 0, 0, 500, 500);
      return encode.apply(thumbnail, args);
    };
    avatarOutputs.add(output);
  }

  document.addEventListener("cc98-reborn-avatar-crop", (event) => {
    const handle = event.target;
    if (!(handle instanceof Element) || handle.id !== "resize") return;
    const preview = handle.closest("#cc98-comfort-app .user-center-config-avatar-preview");
    if (!preview) return;
    for (let fiber = getReactFiber(handle); fiber; fiber = fiber.return) {
      const owner = fiber.stateNode;
      if (owner?.resize !== handle || typeof owner.handleIMGLoad !== "function") continue;
      const state = owner.state,
        img = state.img;
      if (
        !state.isShown ||
        !img?.complete ||
        img !== preview.querySelector(":scope > img") ||
        img.naturalWidth < 160 ||
        img.naturalHeight < 160
      )
        return;
      if (event.detail !== "ready") {
        if (typeof event.detail !== "string") return;
        const values = event.detail.split(",").map(Number);
        if (values.length !== 3 || !values.every(Number.isFinite)) return;
        const [requested, cx, cy] = values;
        const max = Math.min(state.naturalWidth, state.naturalHeight);
        if (!(max > 0)) return;
        const size = Math.min(max, Math.max(100, requested));
        if (size > 500) keepNativeAvatarOutputLimit(owner.newAvatar);
        owner.setState({
          selectorWidth: size,
          selectorLeft: Math.max(0, Math.min(state.naturalWidth - size, cx - size / 2)),
          selectorTop: Math.max(0, Math.min(state.naturalHeight - size, cy - size / 2))
        });
      }
      event.preventDefault();
      return;
    }
  });

  function collectReactPostProps(reply) {
    const candidates = [
      reply,
      ...reply.querySelectorAll(".reply-content, .substance, .signature, article")
    ];
    let postInfo = null;
    let userInfo = null;
    for (const candidate of candidates) {
      let fiber = getReactFiber(candidate);
      for (let depth = 0; fiber && depth < 24; depth += 1, fiber = fiber.return) {
        const props = fiber.memoizedProps || fiber.pendingProps;
        if (!props || typeof props !== "object") {
          continue;
        }
        const possiblePost =
          props.postInfo && typeof props.postInfo === "object" ? props.postInfo : props;
        if (
          !postInfo &&
          typeof possiblePost.content === "string" &&
          (possiblePost.postId || possiblePost.id || possiblePost.floor)
        ) {
          postInfo = possiblePost;
        }
        if (!userInfo && props.userInfo && typeof props.userInfo === "object") {
          userInfo = props.userInfo;
        }
        if (postInfo && userInfo) {
          return { postInfo, userInfo };
        }
      }
    }
    return { postInfo, userInfo };
  }

  function annotateRenderedLazyImageSources(reply) {
    let changed = false;
    reply.querySelectorAll(".lazyload-placeholder").forEach((slot) => {
      let fiber = getReactFiber(slot);
      for (let depth = 0; fiber && depth < 12; depth += 1, fiber = fiber.return) {
        const props = fiber.memoizedProps || fiber.pendingProps;
        if (!props || typeof props !== "object") {
          continue;
        }
        const children = Array.isArray(props.children) ? props.children : [props.children];
        const image = children.find(
          (child) => child?.type === "img" && typeof child.props?.src === "string"
        );
        const src = typeof props.imageUri === "string" ? props.imageUri : image?.props.src;
        if (!src?.trim()) {
          continue;
        }
        const alt = typeof props.title === "string" ? props.title : image?.props.alt;
        if (slot.getAttribute("data-cc98-lazy-src") !== src) {
          slot.setAttribute("data-cc98-lazy-src", src);
          changed = true;
        }
        if (typeof alt === "string" && slot.getAttribute("data-cc98-lazy-alt") !== alt) {
          slot.setAttribute("data-cc98-lazy-alt", alt);
          changed = true;
        }
        break;
      }
    });
    return changed;
  }

  function forumLoginTimeToSeconds(raw) {
    if (typeof raw !== "string") return null;
    // CC98's unzoned dates are forum wall time (UTC+8), not browser-local time.
    const match =
      /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(
        raw.trim()
      );
    if (!match) return null;
    const [, day, hour, minute, second, zone] = match;
    const calendar = new Date(day + "T00:00:00Z");
    if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day)
      return null;
    const instant = Date.parse(`${day}T${hour}:${minute}:${second}${zone || "+08:00"}`);
    return Number.isFinite(instant)
      ? new Date(instant + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ")
      : null;
  }

  function collectRenderedTopicSnapshot(force = false) {
    renderedTopicSnapshotTimer = null;
    const route = getCurrentTopicRouteInfo();
    if (!route) {
      renderedTopicSnapshotSignature = "";
      return;
    }
    const replies = [...document.querySelectorAll(".reply")]
      .filter((reply) => !reply.closest("#cc98-comfort-app"))
      .slice(0, 30);
    let renderedMetadataChanged = false;
    const items = replies
      .map((reply, index) => {
        // React already knows the URL before react-lazyload mounts its <img>.
        // Keep this information on the original slot so clones preserve its place.
        renderedMetadataChanged =
          annotateRenderedLazyImageSources(reply) || renderedMetadataChanged;
        const author = reply.querySelector(".userMessage");
        if (author) {
          // Bind profile details to the public author link, never to quoted users.
          const uid = author
            .querySelector("a[href*='/user/id/']")
            ?.getAttribute("href")
            ?.match(/\/user\/id\/([1-9]\d*)(?:[/?#]|$)/i)?.[1];
          let score = null;
          let login = null;
          if (uid) {
            for (
              let fiber = getReactFiber(author), depth = 0;
              fiber && depth < 24;
              fiber = fiber.return, depth++
            ) {
              const props = fiber.memoizedProps || fiber.pendingProps;
              if (props?.userInfo && String(props.userInfo.id) === uid) {
                if (!props.isAnonymous) {
                  if (Number.isSafeInteger(props.userInfo.popularity))
                    score = props.userInfo.popularity;
                  login = forumLoginTimeToSeconds(props.userInfo.lastLogOnTime);
                }
                break;
              }
            }
          }
          for (const [key, detail] of [
            ["data-cc98-author-popularity", score],
            ["data-cc98-author-login", login]
          ]) {
            const value = detail === null ? null : `${uid}:${detail}`;
            if (author.getAttribute(key) !== value) {
              if (value === null) author.removeAttribute(key);
              else author.setAttribute(key, value);
              renderedMetadataChanged = true;
            }
          }
        }
        const { postInfo, userInfo } = collectReactPostProps(reply);
        if (!postInfo || typeof postInfo.content !== "string") {
          return null;
        }
        return {
          id: String(postInfo.postId ?? postInfo.id ?? ""),
          floor: Math.max(0, Number(postInfo.floor) || route.from + index + 1),
          content: postInfo.content,
          contentType: Number(postInfo.contentType) || 0,
          userId: String(postInfo.userId ?? userInfo?.id ?? ""),
          userName: String(postInfo.userName ?? userInfo?.name ?? ""),
          isAnonymous: Boolean(postInfo.isAnonymous),
          signatureCode: typeof userInfo?.signatureCode === "string" ? userInfo.signatureCode : ""
        };
      })
      .filter(Boolean);
    const reportMediaChange = () => {
      if (renderedMetadataChanged) {
        emitMonitorMessage("topic-content-snapshot", {
          ...route,
          kind: "rendered-media",
          items: [],
          responseUrl: location.href
        });
      }
    };
    if (!items.length) {
      reportMediaChange();
      return;
    }
    const signature = `${route.topicId}:${route.from}:${JSON.stringify(items)}`;
    if (!force && signature === renderedTopicSnapshotSignature) {
      reportMediaChange();
      return;
    }
    renderedTopicSnapshotSignature = signature;
    reportTopicContentSnapshot(
      {
        topicId: route.topicId,
        kind: "page",
        from: route.from,
        size: items.length,
        url: location.href
      },
      items,
      location.href,
      "rendered"
    );
  }

  function scheduleRenderedTopicSnapshot() {
    if (renderedTopicSnapshotTimer !== null || !getCurrentTopicRouteInfo()) {
      return;
    }
    renderedTopicSnapshotTimer = setTimeout(collectRenderedTopicSnapshot, 120);
  }

  document.addEventListener(TOPIC_CONTENT_REQUEST_EVENT, (event) => {
    let request;
    try {
      request = JSON.parse(String(event.detail || ""));
    } catch {
      return;
    }
    const route = getCurrentTopicRouteInfo();
    if (
      !route ||
      request?.source !== "cc98-reborn-content" ||
      request.type !== "request-topic-content-snapshot" ||
      String(request.topicId) !== route.topicId ||
      !Number.isInteger(request.from) ||
      request.from !== route.from
    ) {
      return;
    }
    // A receiver can attach after a fast API response or lose one bridge event.
    // Replay only this page (plus its hot posts), without another network read.
    for (const payload of topicContentSnapshots.values()) {
      if (
        String(payload.topicId) === route.topicId &&
        (payload.kind === "hot" || payload.from === route.from)
      ) {
        emitMonitorMessage("topic-content-snapshot", payload);
      }
    }
    clearTimeout(renderedTopicSnapshotTimer);
    collectRenderedTopicSnapshot(true);
  });

  const renderedTopicObserver = new MutationObserver((records) => {
    if (records.some((record) => !record.target.closest?.("#cc98-comfort-app")))
      scheduleRenderedTopicSnapshot();
  });
  renderedTopicObserver.observe(document.documentElement, {
    childList: true,
    subtree: true
  });
  [0, 180, 520, 1200, 2400].forEach((delay) => {
    setTimeout(scheduleRenderedTopicSnapshot, delay);
  });
})();
