(() => {
  const mentionDirectory = globalThis.CC98RebornMentionDirectory;
  const transfer = globalThis.CC98RebornTransferRecipients;

  // Both editors are contenteditable (including the highlighted UBB source). Edit through the
  // browser input pipeline so the existing sync, undo, draft and submit handlers see one edit.
  const surfaces =
    '.cc98-rebuild-dual-ubb-visual[contenteditable="true"], .cc98-rebuild-dual-ubb-source[contenteditable="true"]';
  const recipientField =
    '.cc98-rebuild-native-user-router .user-center-transfer-wealth form input[name="user-names"]';
  const boundary =
    "div,p,li,td,th,pre,blockquote,section,h1,h2,h3,h4,h5,h6,.cc98-rebuild-profile-signature-syntax-line";
  const atomic = 'br,img,video,audio,iframe,[contenteditable="false"]';
  const uidGroup = "UID 精确匹配";
  const priorityGroup = "优先匹配";
  const searchIdleMs = 100;
  const retryDelayMs = 250;
  let open = null,
    composing = null,
    insertingRecipient = null;

  function mentionAt(editor) {
    const sel = document.getSelection();
    if (
      !sel?.isCollapsed ||
      !sel.rangeCount ||
      document.activeElement !== editor ||
      !editor.contains(sel.focusNode)
    )
      return null;
    const caret = sel.getRangeAt(0);
    let node = caret.startContainer,
      offset = caret.startOffset,
      query = "";
    const parent = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (parent.closest('[contenteditable="false"]')) return null;
    const line = parent.closest(boundary);
    const limit = line && editor.contains(line) ? line : editor;
    // Read backwards only as far as the current token; never serialize the post or its images.
    while (node) {
      if (node.nodeType === Node.TEXT_NODE) {
        while (offset) {
          const ch = node.data[--offset];
          if (ch === "@") {
            const range = caret.cloneRange();
            range.setStart(node, offset);
            return { query, range, caret };
          }
          if (
            (ch === "\u200b" || ch === "\ufeff") &&
            node.parentElement?.classList.contains("cc98-rebuild-profile-signature-syntax-boundary")
          )
            continue;
          if (/[\s\u200b\ufeff[\]]/u.test(ch) || query.length >= 64) return null;
          query = ch + query;
        }
      } else if (offset) {
        node = node.childNodes[offset - 1];
        if (node.nodeType === Node.ELEMENT_NODE && node.matches(atomic + "," + boundary))
          return null;
        offset = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
        continue;
      }
      while (node !== limit && !node.previousSibling) node = node.parentNode;
      if (!node || node === limit) return null;
      node = node.previousSibling;
      if (node.nodeType === Node.ELEMENT_NODE && node.matches(atomic + "," + boundary)) return null;
      offset = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
    }
    return null;
  }

  function tokenAt(editor) {
    if (!(editor instanceof HTMLInputElement)) return mentionAt(editor);
    if (document.activeElement !== editor || editor.disabled || editor.readOnly) return null;
    const caret = editor.selectionStart;
    if (caret === null || caret !== editor.selectionEnd) return null;
    const { value } = editor;
    // The native transfer form separates recipients by whitespace. Replace
    // only the complete token around the caret, leaving everything else intact.
    const start = caret - (value.slice(0, caret).match(/\S*$/u)?.[0].length ?? 0);
    const end = caret + (value.slice(caret).match(/^\S*/u)?.[0].length ?? 0);
    if (end - start > 64) return null;
    const others = transfer.names(value.slice(0, start) + " " + value.slice(end));
    return { query: value.slice(start, caret), start, end, others };
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  let nextProbe = 0;
  // React also searches when the dual editor mirrors an edit into its native
  // textarea. Join only that editor's lookup. Editors without a native picker
  // do not claim the probe and use the directory's regular search instead.
  function nativeNameSearch(s, query, signal) {
    if (query.length > 20 || signal.aborted) return null;
    const shell = s.editor.closest(
      ".cc98-rebuild-native-dual-ubb-workspace"
    )?.previousElementSibling;
    const field = shell?.matches(".cc98-rebuild-dual-ubb-native-shell")
      ? shell.querySelector("textarea.cc98-rebuild-dual-ubb-native-textarea")
      : null;
    if (!field) return null;
    const id = String(++nextProbe);
    const first = nativeRequest(field, "cc98-reborn:mention-probe", { id, query }, signal);
    if (first) s.native = { field, id };
    return first;
  }
  function nativeRequest(field, event, payload, signal) {
    const { id, query, from } = payload;
    if (signal.aborted) return null;
    let claimed = false;
    let resolveResult, rejectResult;
    const result = new Promise((resolve, reject) => {
      resolveResult = resolve;
      rejectResult = reject;
    });
    const clean = () => {
      field.removeEventListener("cc98-reborn:mention-reply", reply);
      signal.removeEventListener("abort", abort);
    };
    function abort() {
      clean();
      rejectResult(new DOMException("Aborted", "AbortError"));
    }
    function reply(e) {
      if (e.target !== field || typeof e.detail !== "string" || e.detail.length > 65536) return;
      let message;
      try {
        message = JSON.parse(e.detail);
      } catch {
        return;
      }
      if (
        message?.id !== id ||
        message.query !== query ||
        (from == null ? message.from != null && message.from !== 0 : message.from !== from)
      )
        return;
      if (message.kind === "pending") claimed = true;
      if (message.kind === "unsupported") {
        claimed = true;
        clean();
        rejectResult(
          Object.assign(Error("暂时无法接管原站候选"), {
            code: "MENTION_NATIVE_UNAVAILABLE"
          })
        );
      }
      if (message.kind === "result") {
        claimed = true;
        clean();
        resolveResult(message);
      }
    }
    field.addEventListener("cc98-reborn:mention-reply", reply);
    signal.addEventListener("abort", abort, { once: true });
    field.dispatchEvent(
      new CustomEvent(event, {
        bubbles: true,
        detail: JSON.stringify(payload)
      })
    );
    if (claimed) return result;
    clean();
    return null;
  }
  function close() {
    if (!open) return;
    const { panel, editor, controller, timer, sessionCheck, placement } = open;
    open = null;
    clearTimeout(timer);
    clearTimeout(sessionCheck);
    cancelAnimationFrame(placement);
    controller.abort();
    panel.remove();
    for (const name of ["aria-controls", "aria-autocomplete", "aria-activedescendant"])
      editor.removeAttribute(name);
  }
  function place(s, token) {
    const { panel, editor } = s;
    const box = editor.getBoundingClientRect();
    const caret = token.caret?.getBoundingClientRect();
    const rect = s.recipient ? box : caret.height ? caret : token.range.getBoundingClientRect();
    if (rect.bottom < Math.max(0, box.top) || rect.top > Math.min(innerHeight, box.bottom)) {
      close();
      return;
    }
    const below = innerHeight - rect.bottom - 12,
      above = rect.top - 12;
    const up = below < 180 && above > below;
    panel.style.maxHeight = Math.min(320, Math.max(48, up ? above : below)) + "px";
    panel.style.left = Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) + "px";
    panel.style.top = Math.max(4, up ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4) + "px";
  }
  function statusContent(s, node, message, retry) {
    if (s.retry?.button.parentNode === node) s.retry = null;
    if (!retry) {
      node.textContent = message;
      return;
    }
    const button = el("button", "mention-retry", "重试");
    button.type = "button";
    // Keep the caret on the editing surface; the original forum lookup is tied
    // to that focused editor. Alt+Enter activates the same action by keyboard.
    button.tabIndex = -1;
    button.title = "重试（Alt+Enter）";
    button.setAttribute("aria-keyshortcuts", "Alt+Enter");
    s.retry = { button, run: retry };
    button.addEventListener("click", (event) => {
      if (event.isTrusted && open === s && s.retry?.button === button) retry();
    });
    node.replaceChildren(el("span", "", message), " ", button);
  }
  function status(s, message, retry) {
    if (!s.queryStatus?.isConnected) {
      s.queryStatus = el("div", "mention-status");
      s.queryStatus.setAttribute("role", "status");
      s.panel.append(s.queryStatus);
    }
    statusContent(s, s.queryStatus, message, retry);
  }
  function liveToken(s) {
    if (open !== s) return null;
    const token = tokenAt(s.editor);
    if (
      !token ||
      token.query !== s.query ||
      token.start !== s.start ||
      mentionDirectory() !== s.directory
    ) {
      update(s.editor);
      return null;
    }
    return token;
  }
  function requestScope(s) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timeout = setTimeout(abort, 8000);
    s.controller.signal.addEventListener("abort", abort, { once: true });
    return {
      signal: controller.signal,
      dispose() {
        clearTimeout(timeout);
        s.controller.signal.removeEventListener("abort", abort);
      }
    };
  }
  function retryable(error) {
    return (
      error?.code === "MENTION_NETWORK_FAILURE" ||
      error?.status === 401 ||
      error?.status === 403 ||
      (error?.status >= 500 && error?.status <= 599)
    );
  }
  async function retryOnce(s, signal, run, retry = run, onRetry) {
    try {
      return await run();
    } catch (error) {
      const canRetry = () => !s.recipient && !signal.aborted && retryable(error) && liveToken(s);
      if (!canRetry()) throw error;
      onRetry?.();
      await new Promise((resolve) => {
        const timer = setTimeout(done, retryDelayMs);
        function done() {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        }
        signal.addEventListener("abort", done, { once: true });
      });
      if (!canRetry()) throw error;
      return retry();
    }
  }
  function queryError(error) {
    switch (error?.code) {
      case "MENTION_SIGN_IN":
        return "请先登录 CC98";
      case "MENTION_SESSION_PENDING":
        return "正在确认论坛登录状态…";
      case "MENTION_CONTACT_SESSION":
        return "暂时无法读取当前登录会话";
      case "MENTION_NATIVE_UNAVAILABLE":
        return "原站候选暂不可用，可继续手动输入";
      default:
        if (error?.status === 401) return "登录状态已失效，请重新登录 CC98";
        if (error?.status === 403) return "当前查询未获授权";
        if (error?.status === 429) return "查询过于频繁，请稍后再试";
        return "未能取得用户列表，可继续手动输入";
    }
  }
  function active(s, index, scroll = false) {
    const rows = s.rows;
    if (!rows.length) return;
    rows[s.index]?.node.setAttribute("aria-selected", "false");
    s.index = (index + rows.length) % rows.length;
    const { node: row } = rows[s.index];
    row.setAttribute("aria-selected", "true");
    s.editor.setAttribute("aria-activedescendant", row.id);
    if (scroll) {
      if (row.offsetTop < s.panel.scrollTop) s.panel.scrollTop = row.offsetTop;
      else if (row.offsetTop + row.offsetHeight > s.panel.scrollTop + s.panel.clientHeight)
        s.panel.scrollTop = row.offsetTop + row.offsetHeight - s.panel.clientHeight;
      s.scrollTop = s.panel.scrollTop;
    }
  }
  function choose(s, index) {
    const hit = s.rows[index]?.user;
    const token = hit && liveToken(s);
    if (!token) return;
    if (s.recipient && (token.others.has(hit.name) || token.others.size >= transfer.limit)) return;
    close();
    if (s.recipient) {
      const { editor } = s;
      const trailingSpace = token.end === editor.value.length ? " " : "";
      editor.setSelectionRange(token.start, token.end);
      insertingRecipient = editor;
      try {
        // Use the browser input pipeline so the React-controlled transfer
        // field receives a normal input event, without triggering submit.
        document.execCommand("insertText", false, hit.name + trailingSpace);
      } finally {
        insertingRecipient = null;
      }
      // After adding at the end, stay on the empty next recipient; replacing
      // a name in the middle must not reopen or move the caret to the end.
      if (
        trailingSpace &&
        editor.value.endsWith(" ") &&
        editor.selectionStart === editor.value.length
      )
        update(editor);
      return;
    }
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(token.range);
    document.execCommand("insertText", false, "@" + hit.name + " ");
  }
  function addCandidates(s, label, users) {
    for (const u of users) {
      if (s.seen.has(u.id) || (s.recipient && /\s/u.test(u.name))) continue;
      s.seen.add(u.id);
      const row = el("div");
      row.id = "cc98-mention-option-" + s.candidates.length;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      const avatar = el("span", "mention-avatar", Array.from(u.name)[0]);
      avatar.setAttribute("aria-hidden", "true");
      if (u.avatar) {
        const img = el("img");
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.onerror = () => {
          avatar.textContent = Array.from(u.name)[0];
        };
        img.src = u.avatar;
        avatar.replaceChildren(img);
      }
      const name = el("span", "mention-name");
      const pos = s.query ? u.name.toLowerCase().indexOf(s.query.toLowerCase()) : -1;
      if (pos < 0) name.textContent = u.name;
      else
        name.append(
          u.name.slice(0, pos),
          el("mark", "", u.name.slice(pos, pos + s.query.length)),
          u.name.slice(pos + s.query.length)
        );
      row.append(avatar, name, el("small", "", "UID " + u.id));
      s.candidates.push({ user: u, label, node: row });
    }
  }
  function layoutCandidates(s, selected = s.rows[s.index]) {
    const rank = ({ label, user }) => (label === uidGroup ? -1 : (s.priorities?.get(user.id) ?? 3));
    const groups = new Map();
    for (const candidate of [...s.candidates].sort((a, b) => rank(a) - rank(b))) {
      const label =
        candidate.label !== uidGroup && s.priorities?.has(candidate.user.id)
          ? priorityGroup
          : candidate.label;
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(candidate);
    }
    const scrollTop = s.panel.scrollTop;
    const layout = document.createDocumentFragment();
    const rows = [];
    for (const [label, candidates] of groups) {
      const group = el("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", label);
      group.append(el("div", "mention-heading", label));
      for (const candidate of candidates) {
        const { node, user } = candidate;
        node.setAttribute("aria-selected", "false");
        if (s.others?.has(user.name)) {
          node.setAttribute("aria-disabled", "true");
          delete node.dataset.index;
          if (!node.querySelector(".mention-added"))
            node.insertBefore(el("span", "mention-added", "已添加"), node.lastChild);
        } else {
          if (node.hasAttribute("aria-disabled")) {
            node.removeAttribute("aria-disabled");
            node.querySelector(".mention-added")?.remove();
          }
          node.dataset.index = rows.length;
          rows.push(candidate);
        }
        group.append(node);
      }
      layout.append(group);
    }
    s.list.replaceChildren(layout);
    s.rows = rows;
    s.index = -1;
    s.panel.scrollTop = scrollTop;
    s.scrollTop = s.panel.scrollTop;
    const index = rows.indexOf(selected);
    if (s.recipient && index < 0) {
      s.keyboardChoice = false;
      s.editor.removeAttribute("aria-activedescendant");
    } else active(s, Math.max(0, index));
  }
  async function prioritize(s) {
    const priorities = await s.directory.priorities(s.controller.signal);
    if (!priorities.size || open !== s || mentionDirectory() !== s.directory) return;
    const token = liveToken(s);
    if (!token) return;
    s.priorities = priorities;
    if (s.candidates.some(({ label, user }) => label !== uidGroup && priorities.has(user.id))) {
      layoutCandidates(s, s.navigated ? s.rows[s.index] : null);
      place(s, token);
    }
  }
  function requestPriorities(s) {
    if (!s.query || s.prioritizing || !s.candidates.some(({ label }) => label !== uidGroup)) return;
    s.prioritizing = true;
    void prioritize(s).catch(() => {
      // A contact lookup must not block or replace a valid search result.
    });
  }
  function pageStatus(s, message, retry) {
    if (!s.footer) {
      s.footer = el("div", "mention-status");
      s.footer.setAttribute("role", "status");
      s.panel.append(s.footer);
    }
    statusContent(s, s.footer, message, retry);
  }
  function showPage(s, page, first) {
    s.next = page?.next ?? null;
    s.pageTransport = page?.transport;
    s.pageCount = page?.count;
    const tally = page?.count != null ? `已加载 ${page.end} / ${page.count} 条匹配` : "";
    if (s.next != null) pageStatus(s, tally || "向下滚动加载更多");
    else if (first && page && page.count != null && page.count > page.end)
      pageStatus(s, `已显示 ${page.end} / ${page.count} 个匹配；继续输入可缩小范围`);
    else if (s.footer) {
      if (tally) pageStatus(s, tally);
      else s.footer.remove();
    }
  }
  async function more(s, advance = false, retryFrom = null) {
    const from = retryFrom ?? s.next;
    if (from == null || s.loading || !liveToken(s)) return;
    const selected = s.rows[s.index];
    const previousLength = s.candidates.length;
    const request = requestScope(s);
    s.loading = true;
    pageStatus(s, retryFrom == null ? "正在加载更多…" : "正在重试…");
    try {
      const load = async (retry) => {
        if (s.pageTransport === "extension")
          return s.directory.findNext(s.query, from, request.signal, s.pageCount);
        if (!s.native) throw Error("原站分页入口已不可用");
        const reply = await nativeRequest(
          s.native.field,
          "cc98-reborn:mention-more",
          { id: s.native.id, query: s.query, from, ...(retry ? { retry: true } : {}) },
          request.signal
        );
        if (!reply) throw Error("原站分页入口已不可用");
        return s.directory.readNativePage(reply, from);
      };
      const page =
        retryFrom == null
          ? await retryOnce(
              s,
              request.signal,
              () => load(false),
              () => load(true),
              () => pageStatus(s, "正在重试…")
            )
          : await load(true);
      if (!liveToken(s)) return;
      addCandidates(s, "用户名匹配", page.users);
      const next = s.candidates[previousLength];
      if (next) {
        const advanceSelection = advance && s.rows[s.index] === selected;
        layoutCandidates(s);
        if (advanceSelection) {
          const available = s.candidates
            .slice(previousLength)
            .find((item) => s.rows.includes(item));
          if (available) active(s, s.rows.indexOf(available), true);
        }
      }
      showPage(s, page.page, false);
      if (next) requestPriorities(s);
    } catch (e) {
      if (!liveToken(s)) return;
      s.next = null;
      pageStatus(
        s,
        e?.status === 403
          ? "后续结果未获授权"
          : e?.status === 401
            ? "登录已过期，无法加载后续结果"
            : e?.status === 429
              ? "查询过于频繁，请稍后再试"
              : "未能加载后续结果",
        e?.status === 403 ? () => void more(s, false, from) : null
      );
    } finally {
      s.loading = false;
      request.dispose();
    }
  }
  function paint(s, groups) {
    const selectedId = s.rows[s.index]?.user.id;
    s.list = el("div");
    s.panel.replaceChildren(s.list);
    s.retry = s.queryStatus = s.footer = null;
    s.next = null;
    s.candidates = [];
    s.rows = [];
    s.seen.clear();
    s.index = -1;
    s.editor.removeAttribute("aria-activedescendant");
    for (const [label, users] of groups) addCandidates(s, label, users);
    if (!s.candidates.length && !groups.partialError) {
      status(s, s.query ? "没有匹配的用户" : "暂无可推荐的联系人");
      if (s.recipient && groups.namePage?.next != null) showPage(s, groups.namePage, true);
      return;
    }
    layoutCandidates(
      s,
      s.candidates.find(({ user }) => user.id === selectedId)
    );
    showPage(s, groups.namePage, true);
    const partial = groups.partialError;
    if (partial) {
      const what =
        partial.scope === "name-search"
          ? "用户名模糊查询"
          : partial.scope === "uid"
            ? "UID 查询"
            : "部分联系人";
      status(
        s,
        what + (partial.status === 403 ? "未获授权" : "暂不可用"),
        partial.status === 403 ? () => void lookup(s, true) : null
      );
    }
    requestPriorities(s);
  }

  async function lookup(s, retry = false) {
    // A caret change can precede the queued selectionchange handler.
    if (s.lookingUp || !liveToken(s)) return;
    s.lookingUp = true;
    if (retry) status(s, "正在重试…");
    const request = requestScope(s);
    try {
      const retryNativeSearch = (query, signal) => {
        const { field, id } = s.native;
        return (
          nativeRequest(field, "cc98-reborn:mention-retry", { id, query }, signal) ??
          Promise.reject(Error("原站查询入口已不可用"))
        );
      };
      const nativeSearch = (query, signal) => {
        if (!retry) return nativeNameSearch(s, query, signal);
        return s.native ? retryNativeSearch(query, signal) : null;
      };
      const groups = s.recipient
        ? await s.directory.find(s.query, request.signal, null, { paginate: true })
        : await s.directory.find(s.query, request.signal, nativeSearch, {
            paginate: true,
            retryNativeSearch,
            withRetry: retry
              ? undefined
              : (run, rerun) =>
                  retryOnce(s, request.signal, run, rerun, () => status(s, "正在重试…"))
          });
      const token = liveToken(s);
      if (!token) return;
      paint(s, groups);
      place(s, token);
    } catch (error) {
      const token = liveToken(s);
      if (!token) return;
      status(s, queryError(error), error?.status === 403 ? () => void lookup(s, true) : null);
      if (error?.code === "MENTION_SESSION_PENDING") {
        s.sessionCheck = setTimeout(() => {
          if (open !== s) return;
          if (s.directory !== mentionDirectory()) update(s.editor);
          else status(s, "暂时无法确认登录状态，可继续输入用户名");
        }, 800);
      }
      place(s, token);
    } finally {
      s.lookingUp = false;
      request.dispose();
    }
  }

  function update(editor) {
    const token = editor && tokenAt(editor);
    if (!token || composing === editor || (token.others && token.others.size >= transfer.limit)) {
      close();
      return;
    }
    const directory = mentionDirectory();
    if (
      open?.editor === editor &&
      open.query === token.query &&
      open.start === token.start &&
      open.directory === directory
    ) {
      if (open.recipient && open.value !== editor.value) {
        open.value = editor.value;
        open.others = token.others;
        if (open.list) layoutCandidates(open);
      }
      place(open, token);
      return;
    }
    close();
    const recipient = editor instanceof HTMLInputElement;
    const panel = el(
      "div",
      recipient ? "cc98-mention-picker cc98-mention-picker--recipient" : "cc98-mention-picker"
    );
    panel.id = "cc98-editor-mention-picker";
    panel.setAttribute("role", "listbox");
    panel.setAttribute("aria-label", recipient ? "选择收款人" : "提及用户");
    // Mutations inside the rebuilt shell don't trigger a forum page reconstruction.
    (editor.closest("#cc98-comfort-app") || document.body).append(panel);
    const s = (open = {
      editor,
      recipient,
      others: token.others,
      value: recipient ? editor.value : null,
      query: token.query,
      start: token.start,
      directory,
      panel,
      seen: new Set(),
      candidates: [],
      rows: [],
      index: -1,
      scrollTop: 0,
      controller: new AbortController()
    });
    editor.setAttribute("aria-controls", panel.id);
    editor.setAttribute("aria-autocomplete", "list");
    status(s, directory ? "正在查找用户…" : "未能取得用户列表，可继续手动输入");
    place(s, token);
    panel.addEventListener("mousedown", (e) => e.preventDefault());
    const nearBottom = () => panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 32;
    panel.addEventListener(
      "scroll",
      () => {
        const down = panel.scrollTop > s.scrollTop;
        s.scrollTop = panel.scrollTop;
        if (down && nearBottom()) void more(s);
      },
      { passive: true }
    );
    panel.addEventListener(
      "wheel",
      (e) => {
        if (e.deltaY > 0 && nearBottom()) void more(s);
      },
      { passive: true }
    );
    panel.addEventListener("pointermove", (e) => {
      const row = e.target.closest("[data-index]");
      if (!row) return;
      s.navigated = true;
      if (s.recipient) s.keyboardChoice = false;
      if (Number(row.dataset.index) !== s.index) active(s, Number(row.dataset.index));
    });
    panel.addEventListener("click", (e) => {
      const row = e.target.closest("[data-index]");
      if (row) choose(s, Number(row.dataset.index));
    });
    if (directory && open === s) s.timer = setTimeout(() => void lookup(s), searchIdleMs);
  }
  const surface = (target) =>
    target instanceof Element ? target.closest(surfaces + ", " + recipientField) : null;
  function openRecipient(e) {
    if (
      e.target instanceof HTMLInputElement &&
      e.target.matches(recipientField) &&
      composing !== e.target
    )
      update(e.target);
  }
  document.addEventListener("focusin", openRecipient);
  document.addEventListener("click", openRecipient);
  document.addEventListener("input", (e) => {
    const editor = surface(e.target);
    if (editor && editor !== insertingRecipient && !e.isComposing && composing !== editor)
      update(editor);
  });
  document.addEventListener(
    "compositionstart",
    (e) => {
      composing = surface(e.target);
      close();
    },
    true
  );
  document.addEventListener("compositionend", (e) => {
    composing = null;
    const editor = surface(e.target);
    if (editor) update(editor);
  });
  // The source editor already handles Enter at document capture. Only a live
  // suggestion should take precedence over its normal newline shortcut.
  window.addEventListener(
    "keydown",
    (e) => {
      const s = open;
      if (
        e.key === "Enter" &&
        e.target instanceof HTMLInputElement &&
        e.target.matches(recipientField) &&
        !e.isComposing &&
        e.keyCode !== 229 &&
        composing !== e.target &&
        (e.repeat || s?.editor === e.target)
      ) {
        // Enter in the picker selects only an explicitly highlighted recipient,
        // and a held key must never fall through to the native transfer form.
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (e.altKey && e.isTrusted && s.retry?.button.isConnected) s.retry.run();
        else if (
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.shiftKey &&
          s.keyboardChoice &&
          s.index >= 0
        )
          choose(s, s.index);
        else close();
        return;
      }
      if (
        !s ||
        e.target !== s.editor ||
        composing ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey
      )
        return;
      if (e.altKey) {
        if (e.key !== "Enter" || !e.isTrusted || !s.retry?.button.isConnected) return;
        if (!e.repeat) s.retry.run();
      } else if (e.key === "Escape") close();
      else if (e.key === "Enter" && s.rows.length) choose(s, s.index);
      else if (e.key === "ArrowDown" && s.index === s.rows.length - 1 && s.next != null) {
        s.navigated = true;
        s.keyboardChoice = true;
        void more(s, true);
      } else if (["ArrowDown", "ArrowUp"].includes(e.key) && s.rows.length) {
        s.navigated = true;
        s.keyboardChoice = true;
        active(
          s,
          s.index < 0
            ? e.key === "ArrowDown"
              ? 0
              : s.rows.length - 1
            : s.index + (e.key === "ArrowDown" ? 1 : -1),
          true
        );
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true
  );
  function reposition() {
    const s = open;
    if (s && !s.placement)
      s.placement = requestAnimationFrame(() => {
        s.placement = 0;
        if (open === s) update(s.editor);
      });
  }
  document.addEventListener("selectionchange", reposition);
  document.addEventListener(
    "scroll",
    (e) => {
      if (open && !open.panel.contains(e.target)) reposition();
    },
    true
  );
  window.addEventListener("resize", reposition);
  window.addEventListener("storage", () => {
    if (open && open.directory !== mentionDirectory()) update(open.editor);
  });
  document.addEventListener("focusout", (e) => {
    if (open?.editor === e.target) close();
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (open && !open.panel.contains(e.target) && !open.editor.contains(e.target)) close();
    },
    true
  );
  window.addEventListener("pagehide", close);
})();
