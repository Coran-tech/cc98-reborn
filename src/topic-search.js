(function () {
  "use strict";
  let runtime;
  function configure(services) {
    runtime = services;
  }
  const STORAGE_KEY = "cc98RebornTopicSearch:v1";
  const NOTICE = "为防止给服务器造成过大压力，这将需要等待一段时间。";
  let job = null;
  let view = null;
  let pendingStart = null;
  const textCache = new WeakMap();
  const emotionCode = /^(?:cc98\d{2}|ac(?:\d{2}|\d{4})|[acf]:\d{3}|tb\d{2}|ms\d{2}|em\d{2})$/i;

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  }
  function save() {
    if (!job) return;
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          scope: job.scope,
          topicId: job.topicId,
          query: job.query,
          includeQuotes: job.includeQuotes,
          phase: job.phase,
          confirmed: job.confirmed,
          unseen: job.unseen,
          maxPage: job.maxPage,
          refreshing: job.refreshing
        })
      );
    } catch {}
  }
  function makeJob(info, query = "", includeQuotes = true) {
    return {
      topicId: String(info.topicId),
      scope: runtime.accountScope(),
      query,
      includeQuotes,
      maxPage: Math.max(1, info.maxKnown || 1),
      phase: "idle",
      confirmed: false,
      unseen: false,
      pages: new Map(),
      matches: new Map(),
      revealed: new Set(),
      reader: null,
      epoch: 0,
      error: "",
      shown: 100,
      refreshing: false
    };
  }
  function imageEmotion(image) {
    const tagged =
      image.closest("[data-cc98-ubb-emotion-tag]")?.getAttribute("data-cc98-ubb-emotion-tag") || "";
    if (emotionCode.test(tagged)) return `[${tagged.toLowerCase()}]`;
    for (const attribute of [
      "src",
      "data-src",
      "data-original",
      "data-lazy-src",
      "data-original-src",
      "data-url",
      "data-actualsrc",
      "srcset",
      "data-srcset"
    ]) {
      let source = image.getAttribute(attribute) || "";
      try {
        source = decodeURIComponent(source);
      } catch {}
      let match = source.match(
        /(?:^|\/)(?:static\/)?images\/ac1?\/(\d{2}|\d{4})\.png(?:[?#\s,]|$)/i
      );
      if (match) return `[ac${match[1]}]`;
      match = source.match(
        /(?:^|\/)(?:static\/)?images\/CC98\/CC98(\d{2})\.(?:gif|png)(?:[?#\s,]|$)/i
      );
      if (match) return `[cc98${match[1]}]`;
      match = source.match(
        /(?:^|\/)(?:static\/)?images\/(tb|ms|em)\/\1(\d{2})\.(?:png|gif)(?:[?#\s,]|$)/i
      );
      if (match) return `[${match[1].toLowerCase()}${match[2]}]`;
      match = source.match(
        /(?:^|\/)(?:static\/)?images\/mahjong\/(animal2017|carton2017|face2017)\/(\d{3})\.(?:png|gif)(?:[?#\s,]|$)/i
      );
      if (match)
        return `[${{ animal2017: "a", carton2017: "c", face2017: "f" }[match[1].toLowerCase()]}:${match[2]}]`;
    }
    for (const attribute of ["alt", "title"]) {
      const label = (image.getAttribute(attribute) || "").trim().replace(/^\[|\]$/g, "");
      if (emotionCode.test(label)) return `[${label.toLowerCase()}]`;
    }
    return "";
  }
  function searchableText(record) {
    // Template content is inert: indexing never loads embedded media or runs
    // handlers, and literal queries only become text/mark nodes in the UI.
    const cached = textCache.get(record);
    if (cached && cached.html === record.contentHtml) return cached;
    const template = document.createElement("template");
    template.innerHTML = record.contentHtml;
    template.content
      .querySelectorAll("script, style, iframe, object, embed, button")
      .forEach((item) => item.remove());
    template.content.querySelectorAll("img").forEach((image) => {
      const token = imageEmotion(image);
      if (token) image.replaceWith(document.createTextNode(token));
    });
    template.content
      .querySelectorAll("p, br, div, li, blockquote, pre, tr, td, th, h1, h2, h3, h4")
      .forEach((item) => item.after(document.createTextNode(" ")));
    const extract = () => (template.content.textContent || "").replace(/\s+/g, " ").trim();
    const full = extract();
    const quoteSelector = "blockquote, .cc98-rebuild-quote-box, .cc98-rebuild-legacy-quote";
    let hasQuotes = false;
    template.content.querySelectorAll(quoteSelector + ", div[style]").forEach((item) => {
      if (
        item.matches(quoteSelector) ||
        runtime.isLegacyQuoteStyle(item.getAttribute("style"), "")
      ) {
        hasQuotes = true;
        item.remove();
      }
    });
    const index = { html: record.contentHtml, text: hasQuotes ? extract() : full, full };
    textCache.set(record, index);
    return index;
  }
  function indexPage(task, page, result) {
    task.pages.set(page, result);
    task.maxPage = Math.max(task.maxPage, result.maxPage || page);
    for (let floor = (page - 1) * 10 + 1; floor <= page * 10; floor++) task.matches.delete(floor);
    if (!task.query) return;
    const query = task.query.toLocaleLowerCase();
    for (const record of result.records) {
      const { text, full } = searchableText(record);
      const at = text.toLocaleLowerCase().indexOf(query);
      if (at >= 0) {
        task.matches.set(Number(record.floor), { record, text, at });
        continue;
      }
      // Anonymous display identities stay searchable without exposing an
      // underlying account ID that the forum did not display to readers.
      const uid = /^匿名(?:\s|$)/.test(record.user || "") ? "" : String(record.uid || "");
      const author = [record.user || "", uid ? `UID ${uid}` : ""].filter(Boolean).join(" · ");
      const authorAt = author.toLocaleLowerCase().indexOf(query);
      if (authorAt >= 0) {
        task.matches.set(Number(record.floor), {
          record,
          text: `用户：${author}${text ? ` · ${text}` : ""}`,
          at: authorAt + 3
        });
      } else if (task.includeQuotes && text !== full) {
        const match = full.toLocaleLowerCase().indexOf(query);
        if (match < 0) continue;
        // Preserve searches for metadata itself; collapse the usual native
        // reference header only if the hit remains visible in the excerpt.
        const brief = full.replace(
          /以下是引用\s*(\d+)\s*楼[：:][^<>]{0,100}?的发言[：:]\s*(?:>>\s*查看原帖\s*<<)?/g,
          "引用 #$1 · "
        );
        const briefAt = brief.toLocaleLowerCase().indexOf(query);
        task.matches.set(Number(record.floor), {
          record,
          text: briefAt < 0 ? full : brief,
          at: briefAt < 0 ? match : briefAt,
          quoteOnly: true
        });
      }
    }
  }
  function readAvailable(task) {
    const reader = globalThis.CC98RebornConversation.createReader(
      { topicId: task.topicId, maxKnown: task.maxPage },
      { capture: !task.refreshing }
    );
    try {
      for (const [page, result] of reader.cachedPages()) {
        if (task.pages.get(page) !== result) indexPage(task, page, result);
      }
      if (task.phase === "complete" && task.pages.size < task.maxPage) task.phase = "paused";
    } finally {
      reader.dispose();
    }
  }
  function filterReadPages(query, includeQuotes) {
    if (job.query !== query || job.includeQuotes !== includeQuotes) job.confirmed = false;
    job.query = query;
    job.includeQuotes = includeQuotes;
    job.matches.clear();
    job.shown = 100;
    job.error = "";
    for (const [page, result] of job.pages) indexPage(job, page, result);
    job.phase = job.pages.size < job.maxPage ? "paused" : "complete";
    if (job.phase === "complete") job.refreshing = false;
    view.results.scrollTop = 0;
    save();
    render();
  }
  function pause(task = job) {
    if (!task || task.phase !== "running") return;
    task.epoch++;
    task.phase = "paused";
    task.reader?.dispose();
    task.reader = null;
    save();
    render();
  }
  async function run(task, refresh = false) {
    const epoch = ++task.epoch;
    task.phase = "running";
    task.error = "";
    task.refreshing = refresh || task.refreshing;
    if (refresh) task.pages.clear();
    task.matches.clear();
    task.shown = 100;
    try {
      task.reader = globalThis.CC98RebornConversation.createReader(
        { topicId: task.topicId, maxKnown: task.maxPage },
        { refresh, capture: !task.refreshing }
      );
      for (const [page, result] of task.reader.cachedPages()) task.pages.set(page, result);
      for (const [page, result] of task.pages) indexPage(task, page, result);
      save();
      render();
      for (let page = 1; page <= task.maxPage; page++) {
        if (task !== job || epoch !== task.epoch) return;
        if (task.pages.has(page)) continue;
        const result = await task.reader.read(page);
        if (task !== job || epoch !== task.epoch) return;
        indexPage(task, page, result);
        save();
        render();
      }
      if (task !== job || epoch !== task.epoch) return;
      task.phase = "complete";
      task.refreshing = false;
      task.confirmed = false;
      task.unseen = !view;
      if (!view)
        runtime.showRebuiltTransientToast(null, `全文搜索完成：找到 ${task.matches.size} 个楼层`);
    } catch (error) {
      if (task !== job || epoch !== task.epoch) return;
      task.phase = error.name === "AbortError" ? "paused" : "error";
      task.error = error.name === "AbortError" ? "" : error.message || "页面读取失败，请稍后重试。";
    } finally {
      if (epoch === task.epoch) {
        task.reader?.dispose();
        task.reader = null;
        save();
        render();
      }
    }
  }
  function addSnippet(container, text, query, at) {
    // Replace codes only outside highlighted spans. The raw code remains
    // searchable, and no external images are loaded to render results.
    const plain = (part) =>
      document.createTextNode(
        part
          .replace(/\[([\w:]+)\]/g, (token, code) => (emotionCode.test(code) ? "[表情]" : token))
          .replace(/(?:\[表情\]){2,}/g, (sequence) => `[表情]×${sequence.length / 4}`)
      );
    const start = Math.max(0, at - 45),
      end = Math.min(text.length, at + query.length + 100);
    const excerpt = text.slice(start, end),
      lower = excerpt.toLocaleLowerCase(),
      needle = query.toLocaleLowerCase();
    if (start) container.append(document.createTextNode("…"));
    let cursor = 0,
      found;
    while ((found = lower.indexOf(needle, cursor)) >= 0 && needle) {
      container.append(
        plain(excerpt.slice(cursor, found)),
        node("mark", "", excerpt.slice(found, found + needle.length))
      );
      cursor = found + needle.length;
    }
    container.append(plain(excerpt.slice(cursor) + (end < text.length ? "…" : "")));
  }
  function updateEntry(button) {
    const same = job?.topicId === button.dataset.topicId && job?.scope === runtime.accountScope();
    const phase = same ? job.phase : "idle";
    let label = "全文搜索";
    if (phase === "running") {
      const progress =
        job.maxPage < 100
          ? `${job.pages.size}/${job.maxPage}`
          : `${Math.floor((job.pages.size / job.maxPage) * 100)}%`;
      label = `搜索中 ${progress}`;
    } else if (phase === "paused") label = "搜索已暂停";
    else if (phase === "error") label = "搜索中断";
    else if (phase === "complete" && job.unseen) {
      label = `完成 · ${job.matches.size > 999 ? "999+" : job.matches.size} 条`;
    }
    if (button.textContent !== label) button.textContent = label;
    button.title =
      phase === "running"
        ? `全文搜索：已读 ${job.pages.size}/${job.maxPage} 页`
        : phase === "complete"
          ? `全文搜索：找到 ${job.matches.size} 个楼层`
          : label;
    button.dataset.searchRunning = String(phase === "running");
    button.setAttribute("aria-busy", String(phase === "running"));
    button.setAttribute("aria-label", label === "全文搜索" ? label : "全文搜索：" + label);
  }
  function draftQuery() {
    return view.input.value.replace(/\s+/g, " ").trim();
  }
  function renderControls() {
    const busy = job.phase === "running";
    const dirty = job.query && draftQuery() !== job.query;
    view.input.disabled = busy;
    view.quotes.disabled = busy;
    view.action.textContent = busy
      ? "暂停搜索"
      : job.phase === "idle"
        ? "开始搜索"
        : job.phase === "complete" || dirty
          ? "重新搜索"
          : `继续搜索（剩余 ${job.maxPage - job.pages.size} 页）`;
    view.background.disabled = !busy;
    view.refresh.disabled = busy || !job.query;
    const progress = `已读 ${job.pages.size}/${job.maxPage} 页`;
    const found = `找到 ${job.matches.size} 个楼层`;
    const phase = busy
      ? "搜索中"
      : job.phase === "complete"
        ? "搜索完成"
        : job.phase === "error"
          ? "读取中断"
          : "已暂停";
    const summary =
      job.phase === "idle"
        ? "支持正文关键词、用户名 / UID 和 [ac01] 等表情编号，搜索本帖所有楼层。"
        : job.phase === "paused" || job.phase === "error"
          ? `${phase} · 仅在${progress}中${found}`
          : `${phase} · ${progress} · ${found}`;
    view.status.textContent = dirty ? `以下为「${job.query}」的结果 · ${summary}` : summary;
    view.progress.max = job.maxPage;
    view.progress.value = job.pages.size;
    view.progress.hidden = job.phase === "idle";
    view.error.textContent = job.error;
    view.error.hidden = !job.error;
  }
  function render() {
    document.querySelectorAll(".cc98-topic-search-entry").forEach(updateEntry);
    if (!view || !job || view.topicId !== job.topicId) return;
    const busy = job.phase === "running";
    renderControls();
    const scroll = view.results.scrollTop;
    const top = view.results.getBoundingClientRect().top;
    const anchor =
      scroll > 0 &&
      [...view.results.children].find(
        (row) => row.dataset.searchFloor && row.getBoundingClientRect().bottom > top
      );
    const offset = anchor && anchor.getBoundingClientRect().top - top;
    view.results.replaceChildren();
    for (const { record, text, at, quoteOnly } of [...job.matches.values()]
      .sort((a, b) => a.record.floor - b.record.floor)
      .slice(0, job.shown)) {
      const card = node("article", "cc98-topic-search-result");
      card.dataset.searchFloor = String(record.floor);
      const link = node(
        "a",
        "cc98-topic-search-result-link",
        `#${record.floor} · ${record.user || "CC98 用户"}`
      );
      link.href = `${new URL(runtime.buildTopicPageHref(job.topicId, Math.ceil(record.floor / 10)), location.href).href}#${record.floor}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.onclick = (event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey ||
          runtime.getSettings()?.openLinksInNewTab
        )
          return;
        const current = runtime.getTopicPageInfo();
        if (current?.topicId !== job.topicId || current.current !== Math.ceil(record.floor / 10))
          return;
        if (!runtime.scrollToRebuiltFloor?.(record.floor, { updateHash: true })) return;
        event.preventDefault();
        close();
      };
      const snippet = node("p", "cc98-topic-search-snippet");
      if (quoteOnly) snippet.append(node("small", "cc98-topic-search-quote-only", "仅引用命中"));
      addSnippet(snippet, text, job.query, at);
      card.append(link, node("small", "cc98-topic-search-result-time", record.publishedAt || ""));
      const reason =
        runtime.shouldBlockRebuiltItem({ type: "post", uid: record.uid, user: record.user }) ||
        globalThis.CC98RebornContentFilter?.reason(record, true) ||
        globalThis.CC98RebornSemanticFilter?.reason(record, true) ||
        "";
      if (reason && !job.revealed.has(record.floor)) {
        const reveal = node("button", "cc98-topic-search-reveal", `${reason} · 显示此楼`);
        reveal.type = "button";
        reveal.onclick = () => {
          job.revealed.add(record.floor);
          render();
        };
        card.append(reveal);
      } else card.append(snippet);
      view.results.append(card);
    }
    if (!job.matches.size)
      view.results.append(
        node(
          "p",
          "cc98-topic-search-empty",
          job.phase === "complete"
            ? "没有找到匹配的楼层。"
            : busy
              ? "正在搜索，命中结果会陆续显示。"
              : "搜索结果会显示在这里。"
        )
      );
    view.more.hidden = job.matches.size <= job.shown;
    const next =
      anchor && view.results.querySelector(`[data-search-floor="${anchor.dataset.searchFloor}"]`);
    if (next)
      view.results.scrollTop +=
        next.getBoundingClientRect().top - view.results.getBoundingClientRect().top - offset;
    else view.results.scrollTop = scroll;
  }
  function requestStart(refresh = false) {
    if (job.phase === "running") {
      pause();
      return;
    }
    const query = draftQuery();
    if (!query) {
      view.input.setCustomValidity("请输入关键词。");
      view.input.reportValidity();
      view.input.focus();
      return;
    }
    view.input.setCustomValidity("");
    if (job.scope !== runtime.accountScope()) return close();
    pendingStart = null;
    view.warning.hidden = true;
    if (!refresh) {
      if (job.pages.size < job.maxPage) readAvailable(job);
      if (job.pages.size === job.maxPage) {
        filterReadPages(query, view.quotes.checked);
        return;
      }
      if (
        job.confirmed &&
        job.phase === "paused" &&
        query === job.query &&
        view.quotes.checked === job.includeQuotes
      ) {
        run(job);
        return;
      }
    }
    pendingStart = { query, includeQuotes: view.quotes.checked, refresh };
    view.warning.firstElementChild.textContent =
      (refresh
        ? `将重新读取全部 ${job.maxPage} 页。`
        : `还需读取 ${job.maxPage - job.pages.size} 页。`) + NOTICE;
    view.warning.hidden = false;
    view.confirm.focus({ preventScroll: true });
  }
  function close() {
    if (!view) return;
    const old = view;
    view = null;
    pendingStart = null;
    document.removeEventListener("keydown", old.onKeydown, true);
    old.layer.remove();
    old.trigger?.focus({ preventScroll: true });
  }
  function open(info, trigger) {
    if (!info || !globalThis.CC98RebornConversation?.createReader) return;
    if (!job) restoreSaved();
    close();
    if (!job || job.topicId !== String(info.topicId) || job.scope !== runtime.accountScope()) {
      pause();
      job = makeJob(info);
      save();
    } else job.maxPage = Math.max(job.maxPage, info.maxKnown || 1);
    if (job.phase !== "running") readAvailable(job);
    if (job.unseen) {
      job.unseen = false;
      save();
    }
    const layer = node("div", "cc98-topic-search-layer");
    const panel = node("section", "cc98-topic-search-dialog");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "cc98-topic-search-title");
    const header = node("header", "cc98-topic-search-header");
    const title = node("h2", "", "帖内全文搜索");
    title.id = "cc98-topic-search-title";
    const dismiss = node("button", "cc98-topic-search-close", "×");
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", "关闭搜索窗口");
    globalThis.CC98RebornIcons?.set?.(dismiss, "x", { size: 18 });
    dismiss.onclick = close;
    header.append(title, dismiss);
    const form = node("form", "cc98-topic-search-form");
    const label = node("label", "cc98-topic-search-query-label", "关键词");
    const input = node("input", "cc98-topic-search-query");
    input.type = "search";
    input.maxLength = 200;
    input.value = job.query;
    input.placeholder = "正文、用户名 / UID、[ac01]";
    input.oninput = () => {
      pendingStart = null;
      warning.hidden = true;
      input.setCustomValidity("");
      renderControls();
    };
    label.append(input);
    const quoteLabel = node("label", "cc98-topic-search-quotes-label");
    const quotes = node("input");
    quotes.type = "checkbox";
    quotes.checked = job.includeQuotes;
    quotes.onchange = () => {
      pendingStart = null;
      warning.hidden = true;
      if (job.scope !== runtime.accountScope()) return close();
      if (job.query) filterReadPages(job.query, quotes.checked);
    };
    quoteLabel.append(quotes, document.createTextNode("包含引用内容"));
    const actions = node("div", "cc98-topic-search-actions");
    const action = node("button", "cc98-topic-search-primary");
    action.type = "submit";
    const refresh = node("button", "", "刷新内容");
    refresh.type = "button";
    refresh.onclick = () => requestStart(true);
    const background = node("button", "", "后台搜索");
    background.type = "button";
    background.onclick = close;
    actions.append(action, refresh, background);
    form.append(label, quoteLabel, actions);
    form.onsubmit = (event) => {
      event.preventDefault();
      requestStart();
    };
    const warning = node("div", "cc98-topic-search-warning");
    warning.hidden = true;
    warning.setAttribute("role", "alert");
    const confirm = node("button", "cc98-topic-search-primary", "确认开始");
    confirm.type = "button";
    const cancel = node("button", "", "取消");
    cancel.type = "button";
    cancel.onclick = () => {
      warning.hidden = true;
      pendingStart = null;
      action.focus();
    };
    warning.append(node("p", "", NOTICE), confirm, cancel);
    confirm.onclick = () => {
      if (!pendingStart) return;
      if (job.scope !== runtime.accountScope()) return close();
      const requested = pendingStart;
      pendingStart = null;
      warning.hidden = true;
      pause();
      job.query = requested.query;
      job.includeQuotes = requested.includeQuotes;
      job.confirmed = true;
      view.results.scrollTop = 0;
      run(job, requested.refresh);
    };
    const status = node("p", "cc98-topic-search-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const progress = node("progress", "cc98-topic-search-progress");
    progress.setAttribute("aria-label", "搜索页数进度");
    const error = node("p", "cc98-topic-search-error");
    error.setAttribute("role", "alert");
    const results = node("div", "cc98-topic-search-results");
    const more = node("button", "cc98-topic-search-more", "显示更多结果");
    more.type = "button";
    more.onclick = () => {
      job.shown += 100;
      render();
    };
    panel.append(
      header,
      form,
      warning,
      status,
      progress,
      error,
      results,
      more,
      node(
        "small",
        "cc98-topic-search-hint",
        "关闭窗口后继续在本标签页搜索；同帖翻页可恢复，离开本帖时暂停。"
      )
    );
    layer.append(panel);
    layer.onclick = (event) => {
      if (event.target === layer) close();
    };
    layer.addEventListener(
      "wheel",
      (event) => {
        if (!panel.contains(event.target)) event.preventDefault();
        event.stopPropagation();
      },
      { passive: false }
    );
    view = {
      layer,
      panel,
      trigger,
      topicId: job.topicId,
      input,
      quotes,
      action,
      refresh,
      background,
      warning,
      confirm,
      status,
      progress,
      error,
      results,
      more
    };
    view.onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
      if (event.key !== "Tab") return;
      const controls = [...panel.querySelectorAll("button, input, a")].filter(
        (item) => !item.disabled && item.getClientRects().length
      );
      const first = controls[0],
        last = controls.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first || !panel.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", view.onKeydown, true);
    document.body.append(layer);
    render();
    input.focus({ preventScroll: true });
  }
  function restoreSaved() {
    if (job || window.top !== window) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
      if (!saved) return;
      if (
        saved.version !== 1 ||
        saved.scope !== runtime.accountScope() ||
        !/^\d+$/.test(saved.topicId) ||
        typeof saved.query !== "string" ||
        saved.query.length > 200 ||
        !Number.isSafeInteger(saved.maxPage) ||
        saved.maxPage < 1 ||
        saved.maxPage > 100000
      ) {
        sessionStorage.removeItem(STORAGE_KEY);
        return;
      }
      job = makeJob(
        { topicId: saved.topicId, maxKnown: saved.maxPage },
        saved.query,
        saved.includeQuotes !== false
      );
      job.refreshing = saved.refreshing === true;
      job.confirmed = saved.confirmed === true;
      job.unseen = saved.unseen === true;
      job.phase = ["paused", "complete", "error"].includes(saved.phase)
        ? saved.phase
        : saved.phase === "running"
          ? "paused"
          : "idle";
      if (
        saved.phase === "running" &&
        saved.query &&
        runtime.getTopicPageInfo()?.topicId === saved.topicId &&
        runtime.getSettings()?.enabled !== false
      )
        run(job);
      else {
        if (runtime.getTopicPageInfo()?.topicId === saved.topicId && job.query) readAvailable(job);
        render();
      }
    } catch {
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch {}
    }
  }
  if (document.readyState === "loading")
    addEventListener("DOMContentLoaded", () => setTimeout(restoreSaved, 300), { once: true });
  else setTimeout(restoreSaved, 300);
  setInterval(() => {
    if (!job) return;
    if (job.scope !== runtime.accountScope()) {
      pause();
      close();
      job = null;
      render();
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch {}
      return;
    }
    if (
      runtime.getSettings()?.enabled === false ||
      runtime.getTopicPageInfo()?.topicId !== job.topicId
    ) {
      pause();
      close();
    }
  }, 500);
  addEventListener("pagehide", () => {
    save();
    if (job) {
      job.epoch++;
      job.reader?.dispose();
      job.reader = null;
    }
  });
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    if (job) {
      job.epoch++;
      job.reader?.dispose();
    }
    close();
    job = null;
    restoreSaved();
  });
  globalThis.CC98RebornTopicSearch = Object.freeze({
    configure,
    updateEntry,
    open,
    close,
    refreshFilters() {
      if (view) render();
    }
  });
})();
