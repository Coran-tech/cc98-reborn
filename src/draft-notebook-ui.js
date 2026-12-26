// The editor supplies the canonical title and source; never copy rendered images or editor HTML.
(function () {
  "use strict";
  const core = globalThis.CC98RebornDraftNotebook;
  const buffers = new Map(),
    writes = new Map(),
    retry = new Map(),
    lastSeen = new WeakMap();
  function errorText(error) {
    return /quota/i.test(error?.message || "")
      ? "本地空间不足，请先备份或清理草稿"
      : error?.message || "无法保存草稿";
  }
  async function send(data) {
    const reply = await chrome.runtime.sendMessage({ type: "CC98_DRAFT_NOTEBOOK_WRITE", ...data });
    if (!reply?.ok) throw new Error(reply?.error || "草稿本未能写入，请重新加载扩展和页面");
  }
  function report(editor, msg, { clearOnEdit = false } = {}) {
    const status = editor.querySelector(".cc98-notebook-status");
    if (status) {
      status.hidden = false;
      status.textContent = msg;
      const current = lastSeen.get(editor);
      if (current) current.clearOnEdit = clearOnEdit ? status : null;
    }
  }
  function flush(key) {
    const batch = buffers.get(key);
    if (!batch && !retry.has(key)) return writes.get(key) || Promise.resolve();
    if (batch) {
      clearTimeout(batch.timer);
      buffers.delete(key);
    }
    const write = (writes.get(key) || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const failed = retry.get(key),
          rows = [...(failed?.rows || []), ...(batch?.rows || [])].slice(-core.STEPS - 1);
        if (!rows.length) return;
        const editor = batch?.editor || failed.editor;
        try {
          await send({ op: "append", key, batch: core.pack(rows) });
          retry.delete(key);
        } catch (error) {
          retry.set(key, { rows, editor });
          report(editor, "自动草稿未保存：" + errorText(error));
          throw error;
        }
      })
      .finally(() => {
        if (writes.get(key) === write) writes.delete(key);
      });
    writes.set(key, write);
    return write;
  }
  function capture(editor, key, state) {
    if (!key) return;
    const previous = lastSeen.get(editor);
    if (previous?.key === key && core.same(previous.state, state)) return;
    // Both editor surfaces report canonical changes here, including clearing the draft.
    if (previous?.clearOnEdit) {
      previous.clearOnEdit.hidden = true;
      previous.clearOnEdit.textContent = "";
    }
    lastSeen.set(editor, { key, state });
    let batch = buffers.get(key);
    if (!batch) {
      batch = { rows: [], editor, timer: setTimeout(() => void flush(key).catch(() => {}), 200) };
      buffers.set(key, batch);
    }
    batch.rows.push(state);
    if (batch.rows.length >= core.STEPS + 1) void flush(key).catch(() => {});
  }
  function flushAll() {
    return Promise.all(
      [...new Set([...buffers.keys(), ...writes.keys(), ...retry.keys()])].map(flush)
    );
  }
  addEventListener("pagehide", () => void flushAll().catch(() => {}));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) void flushAll().catch(() => {});
  });
  const element = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  function button(label, fn) {
    const b = element("button", "cc98-rebuild-editor-draft-button", label);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void fn(b);
    });
    return b;
  }
  function install(editor, bar, actions, ports) {
    const status = element("span", "cc98-notebook-status");
    status.hidden = true;
    status.setAttribute("role", "status");
    const panel = element("section", "cc98-notebook-panel");
    panel.hidden = true;
    const tabs = element("div", "cc98-notebook-tabs"),
      rows = element("ol", "cc98-notebook-rows");
    const source = element("label", "cc98-notebook-source"),
      select = element("select");
    source.append(element("span", "", "草稿来源"), select);
    source.hidden = true;
    select.addEventListener("change", () => void show("auto", select.value));
    panel.setAttribute("aria-label", "草稿本");
    let tab = "auto",
      seq = 0;
    const autos = button("自动历史", () => show("auto")),
      manuals = button("手动保存", () => show("manual"));
    const toggle = button("草稿本", () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute("aria-expanded", String(!panel.hidden));
      if (!panel.hidden) void show(tab);
    });
    toggle.setAttribute("aria-expanded", "false");
    const time = (at) =>
      new Date(at).toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
      });
    const sourceName = (doc) => {
      const [kind, id] = doc.split(":");
      const label = { edit: "编辑楼层", reply: "回复主题", post: "版面发帖", vote: "版面投票" }[
        kind
      ];
      return id === "general" ? label : label + " #" + id;
    };
    async function show(which, requestedDoc) {
      const n = ++seq;
      await ports.confirmIdentity();
      if (n !== seq || panel.hidden) return;
      tab = which;
      if (requestedDoc === undefined) {
        select.replaceChildren();
        source.hidden = true;
      }
      rows.replaceChildren();
      autos.setAttribute("aria-pressed", String(tab === "auto"));
      manuals.setAttribute("aria-pressed", String(tab === "manual"));
      const { auto, manual, reason } = ports.keys();
      if (!auto || !manual) {
        rows.replaceChildren(element("li", "", reason || "无法识别当前编辑器"));
        return;
      }
      try {
        const scope = core.info(auto);
        if (which === "auto" && requestedDoc === undefined) {
          // A SPA navigation can leave the previous editor's last batch pending.
          const local = new Set([...buffers.keys(), ...writes.keys(), ...retry.keys()]);
          const pending = await Promise.allSettled(
            [...local].filter((k) => core.info(k)?.owner === scope.owner).map(flush)
          );
          if (n !== seq || ports.keys().auto !== auto) return;
          if (pending.some((result) => result.status === "rejected"))
            report(editor, "有自动草稿尚未写入，列表只显示已保存的版本");
        } else await flush(auto);
        let k = which === "auto" ? auto : manual;
        if (which === "auto" && requestedDoc === undefined) {
          try {
            const reply = await chrome.runtime.sendMessage({
              type: "CC98_DRAFT_NOTEBOOK_SOURCES",
              key: auto
            });
            if (!reply?.ok) throw new Error(reply?.error || "请刷新页面后重试");
            if (n !== seq || ports.keys().auto !== auto) return;
            const other = reply.docs
              .filter((doc) => doc !== scope.doc && doc !== "manual" && core.key(scope.owner, doc))
              .sort((a, b) =>
                sourceName(a).localeCompare(sourceName(b), "zh-CN", { numeric: true })
              );
            for (const doc of [scope.doc, ...other]) {
              const label = (doc === scope.doc ? "当前 · " : "") + sourceName(doc);
              const option = element("option", "", label);
              option.value = doc;
              select.append(option);
            }
            source.hidden = !other.length;
          } catch (error) {
            if (n !== seq || ports.keys().auto !== auto) return;
            report(editor, "未能列出其他草稿来源：" + errorText(error));
          }
        } else if (which === "auto" && requestedDoc !== "manual" && select.value === requestedDoc) {
          k = core.key(scope.owner, requestedDoc) || auto;
          if (k !== auto) await flush(k);
        }
        if (n !== seq || ports.keys().auto !== auto) return;
        const data = (await chrome.storage.local.get(k))[k];
        if (n !== seq || ports.keys().auto !== auto) return;
        const items = !data
          ? []
          : which === "auto"
            ? core.unpack(data).reverse()
            : [...data].sort((a, b) => b.at - a.at);
        rows.replaceChildren();
        if (!items.length) {
          rows.append(
            element(
              "li",
              "cc98-notebook-empty",
              which === "auto"
                ? source.hidden
                  ? "编辑后，这里会保留最近 50 步。"
                  : "这里还没有自动草稿，可切换来源查看其他草稿。"
                : "点击「保存草稿」留下一个版本，直到你主动删除。"
            )
          );
          return;
        }
        for (const [index, item] of items.entries()) {
          const row = element("li", "cc98-notebook-row");
          const label = element("div", "cc98-notebook-description");
          const delta = which === "auto" ? data.steps[data.steps.length - 1 - index] : null;
          const offset = delta?.c?.[0] || 0,
            start = Math.max(0, offset - 18);
          const snippet =
            (start ? "…" : "") +
            item.content
              .slice(start, start + 75)
              .replace(/\s+/g, " ")
              .trim();
          const preview =
            which === "manual" || (!delta?.c && delta?.t)
              ? item.title || snippet
              : snippet || item.title;
          label.append(
            element("strong", "", preview || "空白草稿"),
            element(
              "small",
              "",
              time(item.at) +
                " · " +
                (item.doc ? sourceName(item.doc) + " · " : "") +
                item.content.length +
                " 字符"
            )
          );
          const restore = button("恢复", async () => {
            await ports.confirmIdentity();
            if (n !== seq || ports.keys().auto !== auto) {
              await show(tab);
              return;
            }
            const before = ports.state();
            const cross = which === "auto" && k !== auto;
            const prompt = cross
              ? "用「" +
                sourceName(core.info(k).doc) +
                "」的草稿替换当前编辑框？当前内容会保留在自动历史中。"
              : "用这个版本替换编辑框中的内容？";
            if (
              !core.same(before, item) &&
              (before.title || before.content) &&
              !window.confirm(prompt)
            )
              return;
            try {
              if (!core.same(before, item) && (cross || before.title || before.content)) {
                capture(editor, auto, before);
                await flush(auto);
              }
              if (ports.keys().auto !== auto || n !== seq) return;
              ports.restore(item);
              capture(editor, auto, ports.state());
              panel.hidden = true;
              toggle.setAttribute("aria-expanded", "false");
              report(editor, "已恢复到编辑框，尚未发表", { clearOnEdit: true });
            } catch (e) {
              report(editor, errorText(e));
            }
          });
          row.append(label, restore);
          if (which === "manual")
            row.append(
              button("删除", async () => {
                await ports.confirmIdentity();
                if (ports.keys().manual !== manual || !window.confirm("永久删除这一份手动草稿？"))
                  return;
                try {
                  await send({ op: "remove", key: manual, id: item.id });
                  await show(tab);
                } catch (e) {
                  report(editor, errorText(e));
                }
              })
            );
          rows.append(row);
        }
      } catch (e) {
        if (n === seq) rows.replaceChildren(element("li", "", errorText(e)));
      }
    }
    tabs.append(autos, manuals);
    panel.append(tabs, source, rows);
    actions.append(toggle);
    bar.append(status, panel);
    return {
      invalidate() {
        ++seq;
        panel.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        rows.replaceChildren();
        select.replaceChildren();
        source.hidden = true;
        status.hidden = true;
        status.textContent = "";
      },
      async save() {
        try {
          await ports.confirmIdentity();
          const { auto, manual, reason } = ports.keys();
          if (!auto || !manual) throw new Error(reason || "无法识别当前编辑器");
          const s = ports.state();
          if (!s.title.trim() && !s.content.trim()) throw new Error("没有可保存内容");
          await send({
            op: "save",
            key: manual,
            item: { ...s, doc: core.info(auto).doc, id: crypto.randomUUID() }
          });
          report(editor, "已存入手动草稿本");
          if (!panel.hidden) await show("manual");
        } catch (e) {
          report(editor, errorText(e));
        }
      }
    };
  }
  globalThis.CC98RebornNotebookUI = { capture, install, flushAll };
})();
