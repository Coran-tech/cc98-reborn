(() => {
  const editions = globalThis.CC98RebornOnboardingContent?.editions;
  const route = globalThis.CC98RebornForumRoute;
  if (!editions || !route?.parse(location.href) || window !== window.top) return;

  const inviteKey = "cc98RebornOnboardingInvite:v1";
  // Only the package that issued the install invite may show it. In
  // particular, an unconsumed boolean invite from 1.0.0 is not carried over.
  const currentVersion = chrome.runtime.getManifest().version;
  const progressKey = "cc98RebornOnboardingProgress:v1";
  const sessionKey = "cc98RebornOnboardingSession:v1";
  const openParam = "cc98RebornGuide";
  const blockedSelector =
    "#cc98-comfort-loading, .cc98-rebuild-openid-bind-overlay, .cc98-rebuild-user-settings-frame, dialog[open], [aria-modal='true']";
  let invite = false;
  let progress = {};
  let guide = null;
  let scene = null;
  let edition;
  let chapter;
  let index = 0;
  let originalFocus;
  let stageTarget;
  let hint;
  let locateButton;
  let layoutFrame;
  let observer;
  let drawerWatch;
  let write = Promise.resolve();
  let didHandleRequest = false;
  let autoInviteSettled = false;
  let cameFromStorage = false;
  let tiles;
  let ring;
  let cover;
  let currentClick;
  let lifetime;
  let inviteNavigation;
  let mountTimers = [];
  let stopOpening;

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function routePath() {
    return route.parse(location.href)?.pathname.replace(/\/$/, "") || "/";
  }

  function rendered(el) {
    if (!el?.isConnected || !el.getClientRects().length) return false;
    const style = el.ownerDocument.defaultView?.getComputedStyle(el);
    return style && style.visibility === "visible" && style.display !== "none";
  }

  function disabledByPage() {
    if (!route.parse(location.href) || /^\/(?:logon|register|recover)(?:\/|$)/i.test(routePath()))
      return true;
    if (
      !document.documentElement.classList.contains("cc98-comfort") ||
      !document.querySelector("#cc98-comfort-app")
    )
      return true;
    return obscured(document) || obscured(drawerDocument());
  }

  function obscured(doc) {
    return (
      !!doc &&
      (doc.documentElement?.matches("[data-cc98-rebuild-transition-veil]") ||
        Array.from(doc.querySelectorAll(blockedSelector)).some(
          (element) => !guide?.contains(element) && rendered(element)
        ))
    );
  }

  function drawerFrame() {
    return document.querySelector(".cc98-topic-drawer-ready .cc98-topic-drawer-frame");
  }

  function drawerDocument() {
    return drawerFrame()?.contentDocument;
  }

  function session(set) {
    try {
      if (set === undefined) return JSON.parse(sessionStorage.getItem(sessionKey));
      if (set) sessionStorage.setItem(sessionKey, JSON.stringify(set));
      else sessionStorage.removeItem(sessionKey);
    } catch {
      // Some site contexts disallow session storage; in-page navigation still works.
    }
    return null;
  }

  function saveProgress(done = false) {
    const key = edition.id + ":" + chapter.id;
    const value = { index: done ? 0 : index, done };
    progress = { ...progress, [key]: value };
    write = write
      .then(async () => {
        const current = await chrome.storage.local.get(progressKey);
        await chrome.storage.local.set({
          [progressKey]: { ...current[progressKey], [key]: value }
        });
      })
      .catch(() => {});
  }

  function settleInvite() {
    if (!invite) return;
    invite = false;
    inviteNavigation?.abort();
    void chrome.storage.local.remove(inviteKey).catch(() => {});
  }

  function saveSession() {
    if (chapter && (scene === "step" || scene === "collapsed")) {
      session({
        base: route.parse(location.href)?.base,
        edition: edition.id,
        chapter: chapter.id,
        index
      });
    } else session(null);
  }

  function button(parent, label, action, kind = "quiet") {
    const el = node("button", "cc98-guide-button");
    el.type = "button";
    el.dataset.guideButton = kind;
    el.textContent = label;
    el.addEventListener("click", action);
    parent.append(el);
    return el;
  }

  function choice(parent, title, summary, action, status) {
    const el = button(parent, "", action, "choice");
    const heading = node("span", "cc98-guide-choice-title", title);
    if (status) heading.append(node("small", "cc98-guide-badge", status));
    el.append(heading, node("span", "cc98-guide-choice-summary", summary));
  }

  function render(screen) {
    if (screen === "step" && chapter?.id === "reading") {
      useDrawer();
      if (!chapter.steps.some(findTarget)) screen = "choose-topic";
    }
    scene = screen;
    if (!guide) {
      originalFocus = document.activeElement;
      guide = node("aside", "cc98-guide");
      guide.setAttribute("data-cc98-guide", "");
      document.body.append(guide);
      startTracking();
    }
    guide.dataset.guideScreen = screen;
    delete guide.dataset.guideStep;
    delete guide.dataset.guideTarget;
    delete guide.dataset.guideChapter;
    guide.replaceChildren();
    currentClick = stageTarget = hint = locateButton = tiles = ring = cover = null;
    saveSession();

    if (screen === "collapsed") {
      const bar = node("div", "cc98-guide-chip");
      bar.append(node("span", "cc98-guide-chip-label", chapter.title));
      button(bar, "继续引导", () => render("step"), "primary");
      button(bar, "退出引导", close);
      guide.append(bar);
      bar.querySelector("button")?.focus({ preventScroll: true });
      return;
    }

    if (screen === "step") {
      tiles = ["top", "bottom", "left", "right"].map((side) => {
        const tile = node("div", "cc98-guide-scrim");
        tile.dataset.side = side;
        guide.append(tile);
        return tile;
      });
      ring = node("div", "cc98-guide-ring");
      ring.setAttribute("data-guide-spotlight", "");
      ring.hidden = true;
      cover = node("div", "cc98-guide-cover");
      // The spotlight sits in the parent document and otherwise sends wheel
      // input over the reader to the list underneath it.
      for (const tile of [...tiles, cover]) {
        tile.addEventListener(
          "wheel",
          (event) => {
            const frame = drawerWatch?.frame;
            if (!frame || event.ctrlKey || event.defaultPrevented) return;
            const rect = frame.getBoundingClientRect();
            if (
              event.clientX < rect.left ||
              event.clientX > rect.right ||
              event.clientY < rect.top ||
              event.clientY > rect.bottom
            )
              return;
            event.preventDefault();
            const unit =
              event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.clientHeight : 1;
            frame.contentWindow.scrollBy({ top: event.deltaY * unit, behavior: "instant" });
          },
          { passive: false }
        );
      }
      cover.hidden = true;
      guide.append(ring, cover);
      guide.dataset.guideStep = chapter.steps[index].id;
      guide.dataset.guideChapter = chapter.id;
    } else if (screen !== "invite")
      guide.append(node("div", "cc98-guide-scrim cc98-guide-full-scrim"));

    const panel = node("section", "cc98-guide-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-labelledby", "cc98-guide-title");
    if (screen !== "invite" && screen !== "step") panel.setAttribute("aria-modal", "true");
    const eyebrow = node("div", "cc98-guide-eyebrow");
    const heading = node("h2", "cc98-guide-title");
    heading.id = "cc98-guide-title";
    heading.tabIndex = -1;
    const body = node("div", "cc98-guide-body");
    const actions = node("div", "cc98-guide-actions");
    panel.append(eyebrow, heading, body, actions);
    guide.append(panel);
    function paragraph(text) {
      body.append(node("p", "", text));
    }

    function bulletList(items) {
      const list = node("ul", "cc98-guide-list");
      for (const item of items) {
        const line = node("li");
        item.split(/`([^`]+)`/).forEach((part, index) => {
          if (index % 2 === 1) line.append(node("code", "", part));
          else if (part) line.append(part);
        });
        list.append(line);
      }
      body.append(list);
    }

    if (screen === "invite") {
      eyebrow.textContent = `CC98 Reborn · ${currentVersion}`;
      heading.append("Ciallo～ (∠・ω< )⌒★", node("br"), "欢迎来到 Reborn！");
      bulletList([
        "带你快速逛一遍新界面和几个超顺手的小工具",
        "全程不会帮你发帖、改设置或乱点操作，放心逛",
        "想跳过的随时能关，以后在插件设置里还能找回来"
      ]);
      button(actions, "先跳过", close);
      button(actions, "开始逛逛", openChooser, "primary");
      return; // An automatic welcome must not steal focus.
    }
    if (screen === "chooser") {
      eyebrow.textContent = "新手引导";
      heading.textContent = "想怎么逛？选个舒服的节奏吧～";
      const list = node("div", "cc98-guide-choices");
      for (const entry of editions) {
        choice(
          list,
          entry.title,
          entry.summary,
          () => {
            edition = entry;
            chapter = null;
            if (entry.id === "full") render("chapters");
            else if (entry.id === "quick") render("overview");
            else startChapter(entry.chapters[0], false);
          },
          entry.id === "standard" ? "推荐" : ""
        );
      }
      body.append(list);
      button(actions, "先退出", close);
    } else if (screen === "overview") {
      eyebrow.textContent = edition.title;
      heading.textContent = edition.chapters[0].title;
      paragraph("老熟人就不绕弯子啦，这几个新入口超好用：");
      const list = node("ul", "cc98-guide-overview-list");
      for (const item of edition.chapters[0].overview) {
        const entry = node("li");
        entry.append(node("strong", "", item.title), node("span", "", item.summary));
        list.append(entry);
      }
      body.append(list);
      button(actions, "换个档位", openChooser);
      button(actions, "带我逐个认位置", () => startChapter(edition.chapters[0], false));
      button(actions, "知道啦", close, "primary");
    } else if (screen === "chapters") {
      eyebrow.textContent = "全功能导览 · 按章节选看";
      heading.textContent = "想了解哪一部分？ (≧∇≦)ﾉ";
      const list = node("div", "cc98-guide-choices");
      for (const item of edition.chapters) {
        const state = progress[edition.id + ":" + item.id];
        choice(
          list,
          item.title,
          item.summary,
          () => startChapter(item, !state?.done),
          state?.done ? "已看完 ✓" : state?.index ? "接着看" : ""
        );
      }
      body.append(list);
      button(actions, "换个档位", openChooser);
      button(actions, "退出引导", close);
    } else if (screen === "choose-topic") {
      eyebrow.textContent = chapter.title;
      heading.textContent = "先打开一篇帖子";
      paragraph(
        "收起引导，在列表中点一篇想看的帖子，再点「继续引导」。选有图片和引用的帖子，能体验更多功能。"
      );
      button(actions, "回章节目录", () => render("chapters"));
      button(actions, "收起，去选帖", () => render("collapsed"), "primary");
    } else if (screen === "step") {
      const step = chapter.steps[index];
      eyebrow.textContent = `${edition.title} · 第 ${index + 1} / ${chapter.steps.length} 步`;
      heading.textContent = step.title;
      bulletList(step.body);
      if (step.where) body.append(node("p", "cc98-guide-path", step.where));
      hint = node("p", "cc98-guide-hint");
      hint.hidden = true;
      body.append(hint);
      if (step.target) {
        locateButton = button(actions, "帮我定位", () => {
          stageTarget?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
          if (stageTarget?.ownerDocument !== document)
            drawerWatch?.frame.scrollIntoView({
              block: "nearest",
              inline: "nearest",
              behavior: "instant"
            });
          schedule();
        });
        locateButton.hidden = true;
      }
      button(actions, "先收起", () => render("collapsed"));
      if (edition.id === "full") button(actions, "回章节目录", () => render("chapters"));
      else if (edition.id === "quick") button(actions, "回速览", () => render("overview"));
      else button(actions, "退出引导", close);
      if (index) button(actions, "上一步", () => move(-1));
      button(
        actions,
        index + 1 < chapter.steps.length ? "下一步" : "看完啦",
        () => move(1),
        "primary"
      );
    } else {
      eyebrow.textContent = edition.title;
      heading.textContent = chapter.title + " · 看完啦~";
      bulletList([
        "这一段已经完成啦！",
        "哪天忘了某个按钮在哪，去「插件设置 → 新手引导」随时回来翻就行"
      ]);
      const optional = chapter.optional ? null : edition.chapters.find((item) => item.optional);
      if (optional)
        choice(body, optional.title, optional.summary, () => startChapter(optional, false));
      button(actions, "换个档位", openChooser);
      if (edition.id === "full") button(actions, "回章节目录", () => render("chapters"), "primary");
      else button(actions, "愉快冲浪去", close, "primary");
    }
    heading.focus({ preventScroll: true });
    schedule();
  }

  function startChapter(item, resume) {
    chapter = item;
    const saved = resume && progress[edition.id + ":" + item.id]?.index;
    index = Number.isInteger(saved) ? Math.min(item.steps.length - 1, Math.max(0, saved)) : 0;
    saveProgress();
    render("step");
  }

  function move(by) {
    if (scene !== "step") return;
    if (index + by >= chapter.steps.length) {
      saveProgress(true);
      render("complete");
    } else {
      index = Math.max(0, index + by);
      saveProgress();
      render("step");
    }
  }

  function openChooser() {
    stopOpening?.();
    settleInvite();
    edition = chapter = null;
    render("chooser");
  }

  function close() {
    settleInvite();
    session(null);
    scene = null;
    guide?.remove();
    guide = currentClick = stageTarget = null;
    stopTracking();
    if (rendered(originalFocus)) originalFocus.focus({ preventScroll: true });
  }

  function findTarget(step) {
    const drawer = drawerWatch?.doc;
    const surfaces =
      step.surface === "drawer"
        ? [drawer]
        : step.surface === "either"
          ? [drawer, document]
          : [document];
    let first;
    for (const doc of surfaces) {
      if (!doc) continue;
      for (const selector of step.target || []) {
        for (const target of doc.querySelectorAll(selector)) {
          if (!rendered(target)) continue;
          first ||= target;
          if (targetBox(target)) return target;
        }
      }
    }
    return first;
  }

  function targetBox(target) {
    const rect = target.getBoundingClientRect();
    const frame = drawerWatch?.doc === target.ownerDocument ? drawerWatch.frame : null;
    const fr = frame?.getBoundingClientRect();
    const x = fr ? fr.left + frame.clientLeft : 0;
    const y = fr ? fr.top + frame.clientTop : 0;
    const pad = 5;
    const l = Math.max(0, fr ? x : 0, x + rect.left - pad);
    const t = Math.max(0, fr ? y : 0, y + rect.top - pad);
    const r = Math.min(innerWidth, fr ? x + frame.clientWidth : innerWidth, x + rect.right + pad);
    const b = Math.min(
      innerHeight,
      fr ? y + frame.clientHeight : innerHeight,
      y + rect.bottom + pad
    );
    const minHeight = target.matches(".cc98-rebuild-native-dual-ubb-workspace")
      ? Math.min(rect.height, frame?.clientHeight || innerHeight) * 0.65
      : 12;
    if (r - l < 16 || b - t < minHeight) return null;
    return { l, t, r, b };
  }

  function place(el, l, t, w, h) {
    el.style.left = l + "px";
    el.style.top = t + "px";
    if (w !== undefined) el.style.width = Math.max(0, w) + "px";
    if (h !== undefined) el.style.height = Math.max(0, h) + "px";
  }

  function panelPosition(box) {
    const card = guide.querySelector(".cc98-guide-panel");
    const space = box?.l - 25;
    card.style.maxWidth =
      space >= 270 && stageTarget?.ownerDocument === drawerWatch?.doc
        ? Math.floor(space) + "px"
        : "";
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const m = 12;
    const clamp = (n, max) => Math.max(m, Math.min(n, max));
    let x = (innerWidth - w) / 2;
    let y = (innerHeight - h) / 2;
    if (box) {
      if (innerHeight - box.b >= h + 2 * m) [x, y] = [box.l, box.b + m];
      else if (box.t >= h + 2 * m) [x, y] = [box.l, box.t - h - m];
      else if (innerWidth - box.r >= w + 2 * m) [x, y] = [box.r + m, box.t];
      else if (box.l >= w + 2 * m) [x, y] = [box.l - w - m, box.t];
      else y = box.t > innerHeight - box.b ? m : innerHeight - h - m;
    }
    place(card, clamp(x, innerWidth - w - m), clamp(y, innerHeight - h - m));
  }

  function layout() {
    layoutFrame = 0;
    if (!guide) return;
    useDrawer();
    if (disabledByPage() || (scene === "invite" && routePath() !== "/")) {
      guide.hidden = true;
      return;
    }
    guide.hidden = false;
    if (scene !== "step") return;
    const step = chapter.steps[index];
    stageTarget = findTarget(step);
    const box = stageTarget && targetBox(stageTarget);
    const preview =
      step.id === "topic-search" && stageTarget?.matches("button.cc98-topic-search-entry");
    currentClick = box && (step.advance === "click" || preview) ? stageTarget : null;
    guide.dataset.guideTarget = box ? "visible" : stageTarget ? "located" : "missing";
    if (locateButton) locateButton.hidden = !stageTarget || !!box;
    hint.hidden = !!box || !step.target;
    if (!hint.hidden)
      hint.textContent = stageTarget
        ? "目标按钮藏在视野外面啦，点一下定位就能滚过去。"
        : chapter.id === "reading"
          ? "这篇帖子暂时没有对应内容，可以跳过这一步。"
          : "这页暂时没这个按钮～可以先收起引导，照着上面的路径点过去再继续。";
    if (box) {
      const { l, t, r, b } = box;
      place(tiles[0], 0, 0, innerWidth, t);
      place(tiles[1], 0, b, innerWidth, innerHeight - b);
      place(tiles[2], 0, t, l, b - t);
      place(tiles[3], r, t, innerWidth - r, b - t);
      ring.hidden = false;
      place(ring, l, t, r - l, b - t);
      cover.hidden = !!currentClick;
      if (!cover.hidden) place(cover, l, t, r - l, b - t);
    } else {
      place(tiles[0], 0, 0, innerWidth, innerHeight);
      for (const tile of tiles.slice(1)) place(tile, 0, 0, 0, 0);
      ring.hidden = cover.hidden = true;
    }
    panelPosition(box);
  }

  function schedule() {
    if (guide && !layoutFrame) layoutFrame = requestAnimationFrame(layout);
  }

  function onKey(event) {
    if (!guide || guide.hidden || event.defaultPrevented) return;
    if (
      event.key === "Escape" &&
      (!["collapsed", "invite"].includes(scene) || guide.contains(event.target))
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    } else if (event.key === "Tab" && scene !== "collapsed" && scene !== "invite") {
      const items = Array.from(guide.querySelectorAll("button:not([hidden])"));
      if (currentClick) items.push(currentClick);
      const at = items.indexOf(event.target);
      event.preventDefault();
      items[
        at < 0
          ? event.shiftKey
            ? items.length - 1
            : 0
          : (at + (event.shiftKey ? -1 : 1) + items.length) % items.length
      ]?.focus({ preventScroll: true });
    }
  }

  function clicked(event) {
    if (!currentClick || guide?.hidden || !currentClick.contains(event.target)) return;
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    // Observe before native document capture: the drawer handles this actual link itself.
    if (chapter.steps[index].advance === "click") move(1);
    else {
      move(1);
      if (scene === "step") render("collapsed");
    }
  }

  function useDrawer() {
    const frame = drawerFrame();
    const doc = frame?.contentDocument;
    if (doc === drawerWatch?.doc) return;
    drawerWatch?.controller.abort();
    drawerWatch?.observer.disconnect();
    drawerWatch = null;
    if (!doc?.documentElement) return;
    const controller = new AbortController();
    const change = new MutationObserver(schedule);
    change.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "aria-modal", "data-cc98-rebuild-transition-veil"]
    });
    doc.defaultView?.addEventListener("scroll", schedule, {
      capture: true,
      signal: controller.signal
    });
    doc.defaultView?.addEventListener("keydown", onKey, {
      capture: true,
      signal: controller.signal
    });
    doc.defaultView?.addEventListener("click", clicked, {
      capture: true,
      signal: controller.signal
    });
    drawerWatch = { frame, doc, controller, observer: change };
  }

  function startTracking() {
    lifetime = new AbortController();
    const options = { signal: lifetime.signal, capture: true };
    for (const event of ["scroll", "resize", "hashchange", "popstate", "load"]) {
      window.addEventListener(event, schedule, options);
    }
    window.navigation?.addEventListener("currententrychange", schedule, options);
    window.addEventListener("keydown", onKey, options);
    window.addEventListener("click", clicked, options);
    observer = new MutationObserver((entries) => {
      if (entries.some((entry) => !guide?.contains(entry.target))) schedule();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "aria-modal", "data-cc98-rebuild-transition-veil"]
    });
  }

  function stopTracking() {
    lifetime?.abort();
    observer?.disconnect();
    drawerWatch?.controller.abort();
    drawerWatch?.observer.disconnect();
    drawerWatch = null;
    cancelAnimationFrame(layoutFrame);
    layoutFrame = 0;
  }

  function tryMount() {
    if (guide) return;
    if (disabledByPage()) return;
    const url = new URL(location.href);
    if (!didHandleRequest && url.searchParams.get(openParam) === "1") {
      didHandleRequest = true;
      url.searchParams.delete(openParam);
      history.replaceState(history.state, "", url);
      openChooser();
      return;
    }
    if (!cameFromStorage) {
      cameFromStorage = true;
      const saved = session();
      if (saved?.base === route.parse(location.href)?.base) {
        edition = editions.find((item) => item.id === saved.edition);
        chapter = edition?.chapters.find((item) => item.id === saved.chapter);
        if (chapter && Number.isInteger(saved.index) && chapter.steps[saved.index]) {
          index = saved.index;
          render("collapsed");
          return;
        }
      }
    }
    if (
      invite &&
      !autoInviteSettled &&
      routePath() === "/" &&
      document.querySelector("[data-home-section-kind] .cc98-rebuild-card-title")
    ) {
      autoInviteSettled = true;
      inviteNavigation?.abort();
      render("invite");
    }
  }

  function probeMount() {
    mountTimers.forEach(clearTimeout);
    mountTimers = [0, 120, 400, 800, 1400, 2200, 4000, 6500, 10000].map((wait) =>
      setTimeout(tryMount, wait)
    );
  }

  // A manual launch starts at document_start. Keep one visible transition
  // until the chooser can take over, yielding to login or other modal UI.
  function showOpening() {
    const initial = new URL(location.href);
    if (initial.searchParams.get(openParam) !== "1" || routePath() !== "/") return;
    const pending = node("aside", "cc98-guide cc98-guide-opening");
    pending.setAttribute("role", "status");
    const label = node("span", "", "正在打开新手引导…");
    pending.append(label);
    const update = () => {
      if (location.href !== initial.href || guide) {
        stopOpening?.();
        return;
      }
      if (!pending.isConnected && document.body) document.body.append(pending);
      pending.hidden = !!document.querySelector(
        ".cc98-rebuild-openid-bind-overlay, dialog[open], [aria-modal='true']"
      );
    };
    const watch = new MutationObserver(update);
    watch.observe(document.documentElement, { childList: true, subtree: true });
    const timeout = setTimeout(() => {
      label.textContent = "引导还没准备好，请检查页面是否加载成功。";
      button(pending, "重试", () => location.reload(), "primary");
      button(pending, "返回首页", () => {
        stopOpening?.();
        didHandleRequest = true;
        const url = new URL(location.href);
        url.searchParams.delete(openParam);
        history.replaceState(history.state, "", url);
      });
    }, 10000);
    stopOpening = () => {
      clearTimeout(timeout);
      watch.disconnect();
      pending.remove();
      stopOpening = null;
    };
    update();
  }

  showOpening();

  function watchForFirstHome() {
    if (inviteNavigation && !inviteNavigation.signal.aborted) return;
    inviteNavigation = new AbortController();
    const options = { signal: inviteNavigation.signal };
    const onNavigate = () => {
      if (routePath() === "/") probeMount();
    };
    window.navigation?.addEventListener("currententrychange", onNavigate, options);
    window.addEventListener("popstate", onNavigate, options);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "cc98-reborn:onboarding:open" || sender.id !== chrome.runtime.id) return;
    if (!disabledByPage()) {
      openChooser();
      respond({ ok: true });
    } else respond({ ok: false });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[progressKey]) progress = changes[progressKey].newValue || {};
    if (changes[inviteKey]) {
      invite = changes[inviteKey].newValue === currentVersion;
      if (invite) {
        watchForFirstHome();
        probeMount();
      } else {
        inviteNavigation?.abort();
        if (scene === "invite") close();
      }
    }
  });
  void chrome.storage.local
    .get([inviteKey, progressKey])
    .then((values) => {
      invite = values[inviteKey] === currentVersion;
      progress = values[progressKey] || {};
      const url = new URL(location.href);
      if (!invite && !url.searchParams.has(openParam) && !session()) return;
      if (invite) watchForFirstHome();
      // Only probe while a welcome, manual entry, or paused chapter is pending.
      probeMount();
      window.addEventListener("load", tryMount, { once: true });
    })
    .catch(() => {});
})();
