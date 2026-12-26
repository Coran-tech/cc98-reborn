(function () {
  "use strict";
  const prefix = "cc98-reborn-topic-drawer:v1:";
  const channel = "CC98_REBORN_TOPIC_DRAWER";
  const marker = /^cc98-reborn-topic-drawer:v1:[a-z0-9-]{20,80}$/i;
  const forumRoute = (url) => globalThis.CC98RebornForumRoute?.parse(url.href);
  const readerContext = () => globalThis.CC98RebornTopicDrawerContext;
  const topicId = (url) => forumRoute(url)?.pathname.match(/^\/topic\/(\d+)(?:\/|$)/i)?.[1] || "";
  // Native SPA links may still be site-relative or point to the direct site.
  // Keep reader documents on the forum's own transport, never a sibling proxy.
  function readerUrl(url) {
    const here = forumRoute(location);
    if (!here || !["proxy-path", "proxy-host"].includes(here.transport)) return url;
    const target = forumRoute(url);
    if (target?.base === here.base || url.username || url.password) return url;
    const path =
      target?.transport === "direct"
        ? target.pathname
        : url.origin === location.origin
          ? url.pathname
          : "";
    if (!/^\/(?:topic|editor(?:\/edit)?)\/\d+(?:\/|$)/i.test(path)) return url;
    return new URL(here.base.replace(/\/$/, "") + path + url.search + url.hash);
  }
  const download = (link) =>
    link.hasAttribute("download") ||
    link.closest(
      ".download-file, .cc98-rebuild-download-button, [data-cc98-rebuild-no-new-tab], .cc98-image-viewer"
    );
  const child = window.top !== window;
  if (child) {
    // Hidden conversation/search probes must never start another full runtime.
    if (window.parent !== window.top || !marker.test(window.name) || !forumRoute(location)) return;
    const token = window.name.slice(prefix.length);
    document.documentElement.classList.add("cc98-topic-drawer-child");
    const post = (type, extra = {}) =>
      parent.postMessage({ channel, token, type, ...extra }, location.origin);
    let originTopic = topicId(new URL(location.href));
    addEventListener("message", (event) => {
      if (
        event.source !== parent ||
        event.origin !== location.origin ||
        event.data?.channel !== channel ||
        event.data.token !== token ||
        event.data.type !== "context" ||
        !/^\d+$/.test(event.data.topicId)
      )
        return;
      originTopic = event.data.topicId;
    });
    post("loading", { href: location.href });
    let observer,
      timer,
      lastState = "",
      disposed = false;
    function report() {
      if (disposed) return;
      const app = document.querySelector("#cc98-comfort-app");
      const trace = /\/topic\/\d+\/postid\/\d+(?:\/\d+)?\/?$/i.test(location.pathname);
      // Don't replace the toolbar title or reveal the pending skeleton while
      // the trace route is still fetching its filtered replies.
      if (trace && app?.dataset.cc98ContentPending === "true") return;
      if (trace && app?.querySelector(".cc98-rebuild-error-page")) {
        post("error");
        return;
      }
      if (
        !app?.querySelector(
          ".cc98-rebuild-post, .cc98-rebuild-native-editor, .cc98-rebuild-hero, .cc98-rebuild-route-status"
        )
      )
        return;
      const title = app.querySelector("h1")?.textContent?.trim() || document.title;
      const state = `${location.href}\n${title}`;
      if (state === lastState) return;
      lastState = state;
      post("ready", { href: location.href, title });
    }
    function queueReport() {
      if (!timer)
        timer = setTimeout(() => {
          timer = 0;
          report();
        }, 100);
    }
    function startObserver() {
      if (disposed || observer) return;
      observer = new MutationObserver(queueReport);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      report();
    }
    // The list owns the Back/Forward stack. Replacing a child document keeps
    // Chromium from inserting a second joint-history step for the same click.
    globalThis.CC98RebornDrawerChild = {
      replacePage(href) {
        const destination = readerUrl(new URL(href, location.href));
        if (
          forumRoute(destination)?.base !== forumRoute(location)?.base ||
          !topicId(destination) ||
          topicId(destination) !== topicId(location)
        )
          return false;
        location.replace(destination.href);
        return true;
      },
      replaceFloor(href) {
        history.replaceState(history.state, "", href);
        report();
      }
    };
    addEventListener("hashchange", report);
    document.addEventListener(
      "click",
      (event) => {
        if (
          event.defaultPrevented ||
          event.button ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const link = event.target.closest?.("a[href]");
        if (!link || download(link)) return;
        const reader = readerContext();
        if (reader?.isLinkedImageClick?.(event)) return;
        const raw = link.getAttribute("href")?.trim();
        if (!raw || raw === "#") return;
        let url;
        try {
          url = new URL(link.href, location.href);
        } catch {
          return;
        }
        if (!/^https?:$/.test(url.protocol)) return;
        if (link.closest(".cc98-image-link-menu")) reader?.closeImageLinkMenu?.();
        const currentTopic = topicId(new URL(location.href)) || originTopic;
        // Quote links sometimes contain a legacy page-local hash. Reuse the
        // reader's canonical floor URL rather than losing that correction here.
        const quote = reader?.getOriginalPostQuoteTargetFromLink?.(link);
        if (quote) url = new URL(quote.href, location.href);
        const destination = readerUrl(url);
        const route = forumRoute(destination);
        const sameForum = route && route.base === forumRoute(location)?.base;
        const sameTopic = sameForum && currentTopic && topicId(destination) === currentTopic;
        const editAction =
          sameForum &&
          /^\/editor\/edit\/\d+(?:\/|$)/i.test(route.pathname) &&
          link.closest(".comment1, .cc98-rebuild-post-actions") &&
          !link.closest(".cc98-rebuild-post-body, .cc98-rebuild-signature");
        const localHash =
          url.origin === location.origin &&
          url.pathname === location.pathname &&
          url.search === location.search &&
          url.hash;
        if (sameTopic || editAction || localHash) {
          // The conversation popup owns its floor links and keeps navigation in
          // that popup; pagination/ordinary quote floors stay in this document.
          if (
            sameTopic &&
            link.closest(".cc98-rebuild-conversation-layer") &&
            link.dataset.cc98ConversationFloor
          )
            return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const floor = quote?.floor || reader?.getSameTopicFloorFromLink?.(link);
          if (sameTopic && floor && reader?.scrollToRebuiltFloor?.(floor, { updateHash: true })) {
            // This capture handler runs before the search result's own click handler.
            if (link.classList.contains("cc98-topic-search-result-link"))
              globalThis.CC98RebornTopicSearch?.close();
            return;
          }
          if (sameTopic) location.replace(destination.href);
          else location.assign(destination.href);
          return;
        }
        // Non-thread navigation belongs to the browser, not this restricted
        // frame. The parent validates the actual user click before leaving.
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        post("navigate", { href: url.href, fromHref: location.href });
      },
      true
    );
    document.addEventListener("keydown", (event) => {
      // Let inner dialogs/editors handle Escape before closing the outer pane.
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.target.closest?.("input, textarea, [contenteditable]")
      )
        return;
      const floating = [
        ...document.querySelectorAll(
          ".cc98-rebuild-conversation-layer, .cc98-topic-search-layer, .ant-modal-wrap, #cc98-comfort-image-viewer, #cc98-image-link-menu"
        )
      ];
      if (
        floating.some(
          (element) =>
            !element.hidden &&
            getComputedStyle(element).display !== "none" &&
            getComputedStyle(element).visibility !== "hidden"
        )
      )
        return;
      post("close");
    });
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", startObserver, { once: true });
    else startObserver();
    addEventListener("pagehide", () => {
      disposed = true;
      observer?.disconnect();
      clearTimeout(timer);
    });
    addEventListener("pageshow", () => {
      if (disposed) {
        disposed = false;
        observer = null;
        lastState = "";
        startObserver();
      } else report();
    });
    // The local simulator embeds the runtime itself; production uses a targeted
    // injection rather than enabling every extension script in every iframe.
    if (!globalThis.__CC98_LOCAL_BOOTSTRAP__) {
      chrome.runtime.sendMessage({ type: "CC98_REBORN_INIT_TOPIC_DRAWER", token }, (result) => {
        const error = chrome.runtime.lastError;
        if (error || !result?.ok) post("error");
        else queueReport();
      });
    }
    return;
  }

  let enabled = false,
    openLinksInNewTab = false,
    prepareReadMark = null,
    view = null,
    splitRatio = 0.72;
  // Only keep coordinates, never the iframe or its document. A reload starts a new session.
  const positions = new Map();
  const ownerId = () => readerContext()?.ownerId?.() || "guest";
  const positionKey = (url) => `${ownerId()}:${topicId(url)}`;
  const titleSelector = "a.cc98-rebuild-card-title[href]";
  const drawerLinkSelector = [
    titleSelector,
    ".cc98-rebuild-board-topic-pages a[href]",
    "a.cc98-rebuild-latest-reply[href]"
  ].join(", ");

  function matchingTitle(root, id) {
    return [...root.querySelectorAll(titleSelector)].find(
      (link) => link.closest(".cc98-rebuild-card") && topicId(readerUrl(new URL(link.href))) === id
    );
  }

  function markReading(pane, title, reveal) {
    if (!title?.isConnected || view !== pane) return;
    pane.activeTitle?.deref()?.removeAttribute("aria-current");
    pane.activeTitle = new WeakRef(title);
    title.setAttribute("aria-current", "true");
    if (!reveal || innerWidth <= 700) return;
    const card = title.closest(".cc98-rebuild-card").getBoundingClientRect();
    const bar = document.querySelector("#cc98-comfort-app .cc98-rebuild-topbar");
    const top = Math.max(0, bar?.getBoundingClientRect().bottom || 0) + 12;
    const rect = card.height + 16 < innerHeight - top ? card : title.getBoundingClientRect();
    const delta = rect.top < top ? rect.top - top : Math.max(0, rect.bottom + 16 - innerHeight);
    if (delta) window.scrollBy({ top: delta, behavior: "instant" });
  }

  function watchTitle(pane, app, title, reveal) {
    const id = topicId(new URL(pane.topicHref));
    function update() {
      if (view !== pane) return;
      const active = pane.activeTitle?.deref();
      if (active?.isConnected && !reveal) return;
      const current = active?.isConnected ? active : matchingTitle(app, id);
      if (current) {
        markReading(pane, current, reveal);
        reveal = false;
      }
    }
    if (title) markReading(pane, title, false);
    requestAnimationFrame(update);
    const observer = new MutationObserver(() => {
      if (!pane.activeTitle?.deref()?.isConnected) update();
    });
    observer.observe(app, { childList: true, subtree: true });
    pane.controller.signal.addEventListener("abort", () => observer.disconnect());
  }

  // The browser scopes history.state to a single tab and restores it on F5.
  // Keep the router's own key/state intact and accept only this forum mount.
  function savedTarget() {
    const state = history.state?.cc98Drawer;
    if (!state || state.list !== location.href || state.owner !== ownerId()) return null;
    try {
      const target = new URL(state.href);
      const route = forumRoute(target);
      if (
        !route ||
        route.base !== forumRoute(location)?.base ||
        !/^\/topic\/\d+(?:\/postid\/\d+)?(?:\/\d+)?\/?$/i.test(route.pathname)
      )
        return null;
      return target;
    } catch {
      return null;
    }
  }
  function writeEntry(push) {
    if (!view || location.href !== view.parentHref || view.owner !== ownerId()) return;
    const cc98Drawer = {
      list: view.parentHref,
      href: view.topicHref,
      owner: view.owner,
      scroll: window.scrollY
    };
    history[push ? "pushState" : "replaceState"]({ ...history.state, cc98Drawer }, "");
  }
  // Only an explicit pager action in the same board can carry the reader
  // across a full document navigation. Consume its state once; Back and F5
  // then use the regular history entry (including subsequent manual closes).
  const handoffKey = prefix + "board-page";
  function turnBoardPage(href) {
    if (!view || view.owner !== ownerId()) return false;
    const target = new URL(href, location.href);
    const board = (url) => forumRoute(url)?.pathname.match(/^\/board\/(\d+)(?:\/\d+)?\/?$/i)?.[1];
    if (
      target.origin !== location.origin ||
      target.href === location.href ||
      !board(target) ||
      board(location) !== board(target) ||
      forumRoute(target).base !== forumRoute(location).base
    )
      return false;
    rememberPosition(view);
    const position = positions.get(view.positionKey);
    const reader = new URL(view.topicHref);
    if (reader.search || !topicId(reader)) return false;
    if (position && new URL(position).pathname === reader.pathname && !reader.hash)
      reader.hash = new URL(position).hash;
    // Only board and topic coordinates; do not persist a proxy URL or query.
    try {
      sessionStorage.setItem(
        handoffKey,
        JSON.stringify({
          page: forumRoute(target).pathname,
          owner: view.owner,
          topic: forumRoute(reader).pathname,
          floor: /^#\d+$/.test(reader.hash) ? reader.hash : "",
          at: Date.now()
        })
      );
    } catch {
      return false;
    }
    location.assign(target.href);
    return true;
  }
  let handoffRead = false;
  function takeBoardReader() {
    if (handoffRead || !document.getElementById("cc98-comfort-app")) return;
    handoffRead = true;
    try {
      const raw = sessionStorage.getItem(handoffKey);
      if (!raw) return;
      sessionStorage.removeItem(handoffKey);
      const entry = JSON.parse(raw);
      const here = forumRoute(location);
      if (
        history.state?.cc98Drawer ||
        !here ||
        entry.page !== here.pathname ||
        !/^\/board\/\d+(?:\/\d+)?\/?$/i.test(here.pathname) ||
        entry.owner !== ownerId() ||
        !Number.isFinite(entry.at) ||
        Math.abs(Date.now() - entry.at) > 60000 ||
        !/^\/topic\/\d+(?:\/postid\/\d+)?(?:\/\d+)?\/?$/i.test(entry.topic) ||
        !/^(?:#\d+)?$/.test(entry.floor)
      )
        return;
      const href = here.base.replace(/\/$/, "") + entry.topic + entry.floor;
      const cc98Drawer = { list: location.href, owner: entry.owner, href, scroll: 0 };
      history.replaceState({ ...history.state, cc98Drawer }, "");
    } catch {
      // If storage is disabled, leave the normal board pager usable.
    }
  }
  function clearEntry() {
    if (history.state?.cc98Drawer?.list !== location.href) return;
    const state = { ...history.state };
    delete state.cc98Drawer;
    history.replaceState(state, "");
  }
  function restoreEntry() {
    if (!enabled) return;
    const app = document.getElementById("cc98-comfort-app");
    if (!view && app) takeBoardReader();
    const url = savedTarget();
    if (!url) {
      if (!history.state?.cc98ComfortImageViewer)
        close({ restoreFocus: false, preserveHistory: true });
      return;
    }
    if (
      !app ||
      app.dataset.cc98ContentPending === "true" ||
      (view?.parentHref === location.href && view?.topicHref === url.href)
    )
      return;
    const title = matchingTitle(app, topicId(url));
    const scroll = history.state.cc98Drawer.scroll;
    open(title || node("a", "", "正在加载帖子…"), url, { fromHistory: true });
    if (Number.isFinite(scroll)) window.scrollTo({ top: scroll, behavior: "instant" });
  }
  function rememberPosition(pane) {
    try {
      const win = pane.frame.contentWindow,
        doc = pane.frame.contentDocument;
      if (!doc || !pane.layer.classList.contains("cc98-topic-drawer-ready")) return;
      const url = new URL(win.location.href);
      if (
        url.origin !== location.origin ||
        !topicId(url) ||
        positionKey(url) !== pane.positionKey ||
        url.search
      )
        return;
      const match = url.pathname.match(/\/topic\/\d+(?:\/(\d+))?\/?$/i);
      if (!match) return;
      const page = Number(match[1] || 1);
      const floors = [
        ...doc.querySelectorAll("#cc98-comfort-app .cc98-rebuild-post[data-post-floor]")
      ].filter(
        (el) => Math.ceil(Number(el.dataset.postFloor) / 10) === page && el.getClientRects().length
      );
      if (!floors.length) return; // Don't replace a good position with a loading shell.
      // A sliver of the preceding card at the top isn't the floor being read.
      const readingLine = Math.min(128, win.innerHeight * 0.18);
      const visible =
        floors.find((el) => el.getBoundingClientRect().bottom > readingLine) || floors.at(-1);
      url.hash = win.scrollY > 8 ? String(visible.dataset.postFloor) : "";
      positions.delete(pane.positionKey);
      positions.set(pane.positionKey, url.href);
      if (positions.size > 30) positions.delete(positions.keys().next().value);
    } catch {
      /* A navigating or external document has no readable position. */
    }
  }
  function node(tag, className, text) {
    const value = document.createElement(tag);
    value.className = className;
    if (text !== undefined) value.textContent = text;
    return value;
  }
  function createHeaderIconButton(action, label, icon, fallbackPath, asciiGlyph) {
    const button = node("button", `cc98-topic-drawer-${action}`);
    button.type = "button";
    const icons = globalThis.CC98RebornIcons;
    if (icons?.set) {
      icons.set(button, icon, { size: 18, label });
    } else {
      // Preserve the document-start script's independent icon fallback.
      button.title = label;
      button.setAttribute("aria-label", label);
      button.dataset.icon = icon;
      button.dataset.cc98AsciiGlyph = asciiGlyph;
      button.innerHTML = `<svg class="cc98-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${fallbackPath}"/></svg>`;
    }
    return button;
  }
  function plain(event) {
    return !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  }
  function changeParentLayout(change) {
    const virtual = globalThis.CC98RebornNewTopicsVirtual?.prepareResize?.();
    const reader = readerContext();
    const state = !virtual ? reader?.captureSeamlessRebuildScrollState?.() : null;
    // At the top, anchor the page itself. The taller split header moves
    // the first card down; compensating for that would hide the header.
    if (state?.position?.y === 0) state.anchorKey = "";
    change();
    if (state) reader?.restoreSeamlessRebuildScrollState?.(state, undefined, true);
  }
  function syncTools(split) {
    document
      .querySelectorAll("#cc98-comfort-app details.cc98-rebuild-topics-side-column")
      .forEach((tools) => {
        if (split && !tools.dataset.cc98DrawerCompact) {
          tools.open = false;
          tools.dataset.cc98DrawerCompact = "true";
        } else if (!split && tools.dataset.cc98DrawerCompact) {
          tools.open = !(tools.closest(".has-search-sort-controls") && window.innerWidth <= 600);
          delete tools.dataset.cc98DrawerCompact;
        }
      });
  }
  function setWidth(manualWidth) {
    if (!view) return;
    const split = innerWidth > 700;
    const max = Math.max(280, innerWidth - (split ? 320 : 0));
    const min = Math.min(520, max);
    // Only an explicit divider adjustment changes the preferred split. A narrow
    // window can clamp the panes or switch to an overlay without losing it.
    const target = manualWidth ?? (split ? innerWidth * splitRatio : innerWidth);
    const width = Math.round(Math.max(min, Math.min(max, target)));
    if (split && manualWidth !== undefined && width !== view.width) splitRatio = width / innerWidth;
    view.width = width;
    view.layer.style.setProperty("--cc98-drawer-width", `${view.width}px`);
    changeParentLayout(() => {
      const root = document.documentElement;
      root.style.setProperty("--cc98-drawer-width", `${view.width}px`);
      root.classList.add("cc98-topic-drawer-open");
      root.classList.toggle("cc98-topic-drawer-split", split);
      syncTools(split);
    });
    view.resizer.setAttribute("aria-valuemin", String(min));
    view.resizer.setAttribute("aria-valuemax", String(max));
    view.resizer.setAttribute("aria-valuenow", String(view.width));
  }
  function endDrag() {
    if (!view?.drag) return;
    const id = view.drag;
    view.drag = 0;
    view.layer.classList.remove("cc98-topic-drawer-dragging");
    if (view.resizer.hasPointerCapture(id)) view.resizer.releasePointerCapture(id);
  }
  function close({ restoreFocus = true, keepLayout = false, preserveHistory = false } = {}) {
    if (!view) return;
    if (!preserveHistory) clearEntry();
    endDrag();
    const old = view;
    rememberPosition(old);
    view = null;
    clearTimeout(old.timeout);
    cancelAnimationFrame(old.resizeFrame);
    old.controller.abort();
    old.activeTitle?.deref()?.removeAttribute("aria-current");
    // Removing the browsing context stops its React app, media, observers and
    // network readers. No hidden iframe or detached page is retained.
    old.frame.remove();
    old.layer.remove();
    readerContext()?.requestSecurityWatermarkRedraw?.();
    if (!keepLayout)
      changeParentLayout(() => {
        const root = document.documentElement;
        root.classList.remove("cc98-topic-drawer-open", "cc98-topic-drawer-split");
        root.style.removeProperty("--cc98-drawer-width");
        syncTools(false);
      });
    const opener = old.opener.deref();
    if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
  }
  function finishRefresh(pane) {
    pane.refreshFrom = null;
    pane.refresh.removeAttribute("aria-disabled");
  }
  function showError() {
    if (!view) return;
    finishRefresh(view);
    view.status.textContent = "侧窗加载未完成，可重新加载或在新标签页打开。";
    view.retry.hidden = false;
    view.layer.classList.add("cc98-topic-drawer-error");
  }
  function open(link, url, { fromHistory = false } = {}) {
    const app = document.getElementById("cc98-comfort-app");
    if (!app) return;
    const firstSplit = !view;
    if (view && !fromHistory) writeEntry(false);
    close({ restoreFocus: false, keepLayout: true, preserveHistory: true });
    const key = positionKey(url);
    // Feed titles commonly link to /1. Explicit floor, later-page and query links win.
    if (
      !fromHistory &&
      link.matches(titleSelector) &&
      !link.closest(".cc98-rebuild-card:has(.cc98-rebuild-favorite-meta)") &&
      !url.search &&
      !url.hash &&
      /\/topic\/\d+(?:\/1)?\/?$/i.test(url.pathname) &&
      positions.has(key)
    ) {
      url = new URL(positions.get(key));
    }
    const openedTopicId = topicId(url);
    let markReadyTopicRead = prepareReadMark?.(openedTopicId);
    const token = crypto.randomUUID();
    const controller = new AbortController(),
      options = { signal: controller.signal };
    const layer = node("div", "cc98-topic-drawer-layer");
    const panel = node("section", "cc98-topic-drawer-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "帖子侧窗");
    const header = node("header", "cc98-topic-drawer-header");
    const title = link.closest(".cc98-rebuild-card")?.querySelector(titleSelector);
    const openerTitle = (title || link).textContent.trim();
    const heading = node("span", "cc98-topic-drawer-title", openerTitle);
    const newTab = node("a", "cc98-topic-drawer-new-tab", "新标签页打开");
    newTab.title = "在新标签页打开当前阅读位置，使用完整窗口阅读";
    newTab.href = url.href;
    newTab.target = "_blank";
    newTab.rel = "noopener";
    const refresh = createHeaderIconButton(
      "refresh",
      "仅刷新帖子",
      "refresh-cw",
      "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8m0-5v5h-5m5 4a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16m5 0H3v5",
      "[R]"
    );
    const dismiss = createHeaderIconButton(
      "close",
      "关闭帖子侧窗",
      "x",
      "m18 6-12 12M6 6l12 12",
      "[X]"
    );
    header.append(heading, newTab, refresh, dismiss);
    const content = node("div", "cc98-topic-drawer-content");
    const frame = node("iframe", "cc98-topic-drawer-frame");
    frame.name = prefix + token;
    frame.title = "帖子内容";
    // No top-navigation grant: the parent validates and routes clicks that
    // leave the current thread; native replies can navigate only this frame.
    frame.setAttribute(
      "sandbox",
      "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
    );
    frame.src = url.href;
    const loading = node("div", "cc98-topic-drawer-loading");
    const status = node("p", "cc98-topic-drawer-status", "正在加载帖子…");
    status.setAttribute("role", "status");
    const retry = node("button", "cc98-topic-drawer-retry", "重新加载");
    retry.type = "button";
    retry.hidden = true;
    loading.append(status, retry);
    content.append(frame, loading);
    const resizer = node("div", "cc98-topic-drawer-resizer");
    resizer.tabIndex = 0;
    resizer.setAttribute("role", "separator");
    resizer.setAttribute("aria-label", "调整帖子侧窗宽度");
    resizer.setAttribute("aria-orientation", "vertical");
    const collapse = node("button", "cc98-topic-drawer-collapse");
    collapse.type = "button";
    collapse.title = "收起阅读面板";
    collapse.setAttribute("aria-label", collapse.title);
    const collapseIcon = globalThis.CC98RebornIcons?.create?.("chevron-right", { size: 18 });
    if (collapseIcon) collapse.append(collapseIcon);
    else
      collapse.innerHTML =
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
    // A sibling, not a child of the drag handle: pressing it never starts a resize.
    panel.append(header, content, resizer, collapse);
    layer.append(panel);
    // Reuse the reader's scroll action so pending reading anchors cannot undo
    // an explicit return to the top. Keep it outside the collapsed tools.
    // content.js contributes that control from a separate bundle; fall back to
    // a local scroll button if it is unavailable.
    const createBackTop = globalThis.CC98RebornCreateBackToTop;
    const backTop =
      typeof createBackTop === "function"
        ? createBackTop()
        : (() => {
            const button = node("button", "cc98-topic-drawer-back-top");
            button.type = "button";
            button.title = "回到页面顶部";
            button.setAttribute("aria-label", "回到页面顶部");
            button.addEventListener("click", () =>
              window.scrollTo({ top: 0, left: 0, behavior: "smooth" })
            );
            return button;
          })();
    backTop.className = "cc98-topic-drawer-back-top";
    if (globalThis.CC98RebornIcons?.set) {
      const icon = node("span", "cc98-icon-button");
      icon.setAttribute("aria-hidden", "true");
      globalThis.CC98RebornIcons.set(icon, "arrow-up", { size: 24 });
      backTop.replaceChildren(icon);
    } else
      backTop.innerHTML =
        '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 16V9c0-3 4-7 4-7s4 4 4 7v7H8Z"/><circle cx="12" cy="9" r="1.5"/><path d="m8 11-3 4v4l3-2m8-6 3 4v4l-3-2M10 19l-1 3m3-3v2m2-2 1 3"/></svg>';
    layer.append(backTop);
    // Parent feeds can now update while the drawer is open. Do not retain a
    // replaced parent tree merely to restore focus when this pane closes.
    view = {
      layer,
      frame,
      opener: new WeakRef(link),
      heading,
      newTab,
      refresh,
      refreshFrom: null,
      status,
      retry,
      resizer,
      token,
      controller,
      parentHref: location.href,
      topicHref: url.href,
      owner: ownerId(),
      positionKey: key,
      width: 0,
      drag: 0,
      resizeFrame: 0,
      timeout: 0
    };
    // Push before reflow: the browser records this scroll offset on the
    // outgoing list entry and restores it when Back closes the reader.
    if (!fromHistory) writeEntry(savedTarget()?.href !== url.href);
    setWidth();
    document.body.append(layer);
    watchTitle(view, app, title, firstSplit && !fromHistory);
    readerContext()?.requestSecurityWatermarkRedraw?.();
    dismiss.focus({ preventScroll: true });
    dismiss.addEventListener("click", () => close(), options);
    collapse.addEventListener("click", () => close(), options);
    refresh.addEventListener("click", reloadFrame, options);
    retry.addEventListener("click", reloadFrame, options);
    function reloadFrame() {
      if (view?.frame !== frame || refresh.getAttribute("aria-disabled") === "true") return;
      view.refreshFrom = frame.contentDocument;
      view.navigationClick = null;
      refresh.setAttribute("aria-disabled", "true");
      armTimeout();
      try {
        const activeLocation = frame.contentWindow.location;
        const activeUrl = new URL(activeLocation.href);
        const route = forumRoute(activeUrl);
        if (
          route &&
          route.base === forumRoute(url)?.base &&
          /^\/(?:topic|editor\/edit)\/\d+(?:\/|$)/i.test(route.pathname)
        ) {
          // Preserve the currently open page/query/floor, even before its
          // last hash change has been reported to the parent's header.
          newTab.href = activeUrl.href;
          activeLocation.reload();
          return;
        }
      } catch {
        // An error page or external document may not expose its location.
      }
      frame.src = newTab.href;
    }
    function armTimeout() {
      if (!view) return;
      clearTimeout(view.timeout);
      layer.classList.remove("cc98-topic-drawer-ready", "cc98-topic-drawer-error");
      status.textContent = "正在加载帖子…";
      retry.hidden = true;
      view.timeout = setTimeout(showError, 30000);
    }
    function observeNavigationClicks() {
      try {
        const childWindow = frame.contentWindow;
        const childDocument = frame.contentDocument;
        if (!view || !childDocument || view.navigationDocument === childDocument) return;
        view.navigationDocument = childDocument;
        // Observe the real click before the child's document capture handler.
        // A page script posting a forged message alone cannot navigate the top.
        childWindow.addEventListener(
          "click",
          (event) => {
            if (!view || !event.isTrusted || event.defaultPrevented || !plain(event)) return;
            view.navigationClick = null;
            const anchor = event.target.closest?.("a[href]");
            if (!anchor || download(anchor)) return;
            view.navigationClick = {
              target: anchor.href,
              document: frame.contentDocument,
              href: childWindow.location.href,
              at: performance.now()
            };
          },
          { capture: true, signal: controller.signal }
        );
      } catch {
        /* Cross-origin documents cannot request parent navigation. */
      }
    }
    frame.addEventListener(
      "load",
      () => {
        observeNavigationClicks();
        // A same-origin native document may have navigated before its bootstrap
        // reports ready; never reveal an unstyled page in the meantime.
        try {
          if (!frame.contentDocument?.querySelector("#cc98-comfort-app")) armTimeout();
        } catch {
          showError();
        }
      },
      options
    );
    resizer.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button) return;
        event.preventDefault();
        view.drag = event.pointerId;
        resizer.setPointerCapture(event.pointerId);
        layer.classList.add("cc98-topic-drawer-dragging");
      },
      options
    );
    resizer.addEventListener(
      "pointermove",
      (event) => {
        if (!view?.drag) return;
        view.nextWidth = innerWidth - event.clientX;
        if (!view.resizeFrame)
          view.resizeFrame = requestAnimationFrame(() => {
            if (view) {
              view.resizeFrame = 0;
              setWidth(view.nextWidth);
            }
          });
      },
      options
    );
    resizer.addEventListener("pointerup", endDrag, options);
    resizer.addEventListener("pointercancel", endDrag, options);
    resizer.addEventListener("lostpointercapture", endDrag, options);
    resizer.addEventListener(
      "keydown",
      (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        setWidth(
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? innerWidth
              : view.width + (event.key === "ArrowLeft" ? 1 : -1) * (event.shiftKey ? 80 : 20)
        );
      },
      options
    );
    addEventListener("resize", () => setWidth(), options);
    addEventListener(
      "scrollend",
      () => {
        if (
          history.state?.cc98Drawer?.href === view.topicHref &&
          history.state.cc98Drawer.scroll !== window.scrollY
        )
          writeEntry(false);
      },
      options
    );
    addEventListener(
      "message",
      (event) => {
        if (!view || event.source !== frame.contentWindow || event.origin !== url.origin) return;
        const data = event.data;
        if (data?.channel !== channel || data.token !== token) return;
        if (
          (data.type === "ready" || data.type === "error") &&
          view.refreshFrom &&
          frame.contentDocument === view.refreshFrom
        )
          return;
        if (data.type === "close") {
          close();
          return;
        }
        if (data.type === "navigate") {
          const click = view.navigationClick;
          view.navigationClick = null;
          if (!click || performance.now() - click.at > 1500) return;
          let target;
          try {
            target = new URL(data.href);
            if (
              !/^https?:$/.test(target.protocol) ||
              target.username ||
              target.password ||
              frame.contentDocument !== click.document ||
              frame.contentWindow.location.href !== click.href ||
              data.fromHref !== click.href ||
              click.target !== target.href ||
              (target.origin === url.origin && topicId(target) === topicId(url))
            )
              return;
          } catch {
            return;
          }
          if (openLinksInNewTab)
            window.open(
              target.href,
              "_blank",
              target.origin === location.origin ? "noopener" : "noopener,noreferrer"
            );
          else location.assign(target.href);
          return;
        }
        if (data.type === "error") {
          clearTimeout(view.timeout);
          showError();
          return;
        }
        if (data.type !== "ready" && data.type !== "loading") return;
        let target;
        try {
          target = new URL(data.href, url);
          if (
            target.href !== frame.contentWindow.location.href ||
            forumRoute(target)?.base !== forumRoute(url)?.base
          )
            return;
        } catch {
          return;
        }
        if (target.origin !== url.origin) return;
        observeNavigationClicks();
        if (topicId(target) === openedTopicId && target.href !== view.topicHref) {
          view.topicHref = target.href;
          writeEntry(!view.refreshFrom);
        }
        if (data.type === "loading") {
          view.navigationClick = null;
          frame.contentWindow.postMessage(
            { channel, token, type: "context", topicId: openedTopicId },
            url.origin
          );
          armTimeout();
          return;
        }
        clearTimeout(view.timeout);
        finishRefresh(view);
        heading.textContent = data.title || openerTitle;
        newTab.href = target.href;
        readerContext()?.requestSecurityWatermarkRedraw?.();
        layer.classList.remove("cc98-topic-drawer-error");
        layer.classList.add("cc98-topic-drawer-ready");
        if (
          markReadyTopicRead &&
          topicId(target) === openedTopicId &&
          view.parentHref === location.href
        ) {
          const markRead = markReadyTopicRead;
          markReadyTopicRead = null;
          markRead();
        }
      },
      options
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.target.closest?.("input, textarea, [contenteditable]")
        )
          return;
        event.preventDefault();
        close();
      },
      options
    );
    addEventListener(
      "pagehide",
      () => {
        writeEntry(false);
        close({ restoreFocus: false, preserveHistory: true });
      },
      options
    );
    armTimeout();
  }
  addEventListener("popstate", restoreEntry);
  addEventListener("pageshow", restoreEntry);
  document.addEventListener(
    "click",
    (event) => {
      if (!enabled || event.defaultPrevented || !plain(event)) return;
      const link = event.target.closest?.(drawerLinkSelector);
      // Use the rebuilt topic-card contract rather than a route allowlist, so
      // every feed (including dynamically appended cards) shares one behavior.
      if (!link?.closest("#cc98-comfort-app") || !link.closest(".cc98-rebuild-card")) return;
      const url = readerUrl(new URL(link.href, location.href));
      if (
        url.origin !== location.origin ||
        !topicId(url) ||
        forumRoute(url)?.base !== forumRoute(location)?.base
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      open(link, url);
    },
    true
  );
  globalThis.CC98RebornTopicDrawer = {
    sync(settings, prepareReadLaterMark) {
      prepareReadMark = prepareReadLaterMark;
      enabled = Boolean(
        settings?.enabled && settings.rebuildUi && settings.topicDrawerEnabled !== false
      );
      openLinksInNewTab = Boolean(settings?.openLinksInNewTab);
      if (view && (!enabled || view.parentHref !== location.href || view.owner !== ownerId())) {
        close({ restoreFocus: false });
      }
      if (!enabled) {
        clearEntry();
        positions.clear();
      } else if (!view && (!handoffRead || history.state?.cc98Drawer))
        requestAnimationFrame(restoreEntry);
    },
    close,
    turnBoardPage,
    getTopicHref: () => view?.topicHref || ""
  };
})();
