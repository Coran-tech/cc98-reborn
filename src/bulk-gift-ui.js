(function (root) {
  "use strict";
  const buttons = new WeakMap();
  const number = new Intl.NumberFormat("zh-CN");
  const fmt = (value) => number.format(value);
  const PAGE_SIZE = 5;
  let runtime, current;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function action(text, run, className = "") {
    const button = element("button", text, className);
    button.type = "button";
    button.addEventListener("click", run);
    return button;
  }

  function input(type, value = "") {
    const node = element("input");
    node.type = type;
    if (value) node.value = value;
    return node;
  }

  function select(items) {
    const node = element("select");
    for (const [value, text] of items) {
      const option = element("option", text);
      option.value = value;
      node.append(option);
    }
    return node;
  }

  function field(text, control) {
    const label = element("label", undefined, "cc98-bulk-gift-field");
    label.append(element("span", text), control);
    return label;
  }

  function check(text, control) {
    const label = element("label", undefined, "cc98-bulk-gift-check");
    label.append(control, document.createTextNode(text));
    return label;
  }

  function stopOrClose(view) {
    if (view.phase === "sending") {
      view.stop = true;
      view.status.textContent = "正在处理当前批次，完成后停止。";
      view.stopButton.disabled = true;
      return;
    }
    view.dialog.close();
  }

  function setPhase(view, phase) {
    view.phase = phase;
    view.dialog.dataset.phase = phase;
    view.form.hidden = phase !== "configure" && phase !== "preview";
    view.review.hidden = phase !== "review" && phase !== "sending" && phase !== "done";
    view.reviewControls.hidden = phase !== "review";
    view.executionControls.hidden = phase !== "sending";
    view.result.hidden = phase !== "done";
    view.closeButton.disabled = phase === "sending";
    view.previewButton.disabled = phase === "preview";
    view.formFields.disabled = phase === "preview";
  }

  function renderBatches(view, plan) {
    const last = Math.ceil(plan.batches.length / PAGE_SIZE) - 1;
    let page = 0;
    const list = element("div", undefined, "cc98-bulk-gift-batches");
    const paging = element("div", undefined, "cc98-bulk-gift-paging");
    const location = element("span");
    const render = () => {
      const first = page * PAGE_SIZE;
      list.replaceChildren();
      for (const [index, batch] of plan.batches.slice(first, first + PAGE_SIZE).entries()) {
        const group = element("section");
        group.append(element("h4", `第 ${first + index + 1} 批 · ${batch.length} 笔`));
        const members = element("ul");
        for (const recipient of batch)
          members.append(element("li", `#${recipient.floor} ${recipient.name}`));
        group.append(members);
        list.append(group);
      }
      location.textContent = `${page + 1} / ${last + 1}`;
      prev.disabled = page === 0;
      next.disabled = page === last;
    };
    const prev = action("上一页", () => {
      page--;
      render();
    });
    const next = action("下一页", () => {
      page++;
      render();
    });
    view.batches.replaceChildren();
    if (!plan.batches.length) return;
    paging.append(prev, location, next);
    view.batches.append(list);
    if (last > 0) view.batches.append(paging);
    render();
  }

  function renderReview(view, preview) {
    const { plan } = preview;
    const distinct = new Set(plan.recipients.map(({ uid }) => uid)).size;
    view.previewTitle.textContent = preview.title || `帖子 #${preview.topicId}`;
    view.previewCounts.textContent = `#${preview.topicId} · 已核对至 ${fmt(preview.scannedFloors)} 楼 · ${fmt(plan.recipients.length)} 笔 / ${fmt(distinct)} 人 · ${fmt(plan.batches.length)} 批`;
    view.previewReason.textContent = `理由：${view.reasonValue}`;
    view.amounts.replaceChildren();
    for (const [label, value] of [
      ["总扣除", plan.totalGross],
      ["手续费", plan.totalFee],
      ["合计到账", plan.totalNet]
    ]) {
      const stat = element("div");
      stat.append(element("dt", label), element("dd", fmt(value)));
      view.amounts.append(stat);
    }
    const count = Object.values(plan.skipped).reduce((total, n) => total + n, 0);
    view.cost.textContent = [
      `每笔扣 ${fmt(plan.gross)}，到账 ${fmt(plan.net)}。`,
      plan.affordable
        ? `预计剩余 ${fmt(plan.remainingBalance)}。`
        : `当前余额 ${fmt(preview.balance)}。`,
      count ? `跳过 ${fmt(count)} 楼（主楼、匿名、删除、自己或重复等）。` : "",
      view.repeat.checked && distinct < plan.recipients.length ? "重复收款人已拆到不同批次。" : ""
    ]
      .filter(Boolean)
      .join(" ");
    view.status.textContent = plan.affordable
      ? ""
      : plan.recipients.length
        ? "余额不足，不能发放这份名单。可调整范围，或按余额发放。"
        : "没有可发放的收款人。请检查范围、余额或是否包含主楼。";
    view.userApproved = false;
    view.ready.checked = false;
    view.ready.disabled = !plan.affordable;
    view.sendButton.disabled = true;
    renderBatches(view, plan);
    setPhase(view, "review");
    view.backButton.focus();
  }

  async function loadPreview(view, event) {
    event.preventDefault();
    if (view.phase !== "configure") return;
    const topicId = runtime.core.parseTopic(view.topic.value, runtime.forumBase());
    if (!topicId) {
      view.status.textContent = "请输入帖子 ID、CC98 帖子链接，或粘贴完整分享文案。";
      view.topic.focus();
      return;
    }
    const options = {
      mode: view.mode.value,
      count: view.mode.value === "first" ? view.count.valueAsNumber : undefined,
      repeat: view.repeat.checked,
      includeOriginal: view.includeOriginal.checked,
      amount: view.amount.valueAsNumber,
      basis: view.basis.value
    };
    try {
      runtime.core.amountOf(options.amount, options.basis);
    } catch (error) {
      view.status.textContent = error.message;
      view.amount.focus();
      return;
    }
    view.reasonValue = view.reason.value.trim() || `批量赠米 · 帖子 #${topicId}`;
    view.controller = new AbortController();
    setPhase(view, "preview");
    view.status.textContent = "正在查询帖子和当前余额…";
    try {
      const preview = await runtime.engine.preview(topicId, options, {
        signal: view.controller.signal,
        onProgress({ scannedFloors, throughFloor }) {
          if (current === view)
            view.status.textContent = `正在核对楼层 · ${fmt(scannedFloors)} / ${fmt(throughFloor)}`;
        }
      });
      if (current !== view) return;
      view.preview = preview;
      renderReview(view, preview);
    } catch (error) {
      if (current !== view) return;
      setPhase(view, "configure");
      view.status.textContent = error.message || "无法生成预览，请重试。";
      view.previewButton.focus();
    } finally {
      view.controller = null;
    }
  }

  async function send(view) {
    if (
      view.phase !== "review" ||
      !view.preview?.plan.affordable ||
      !view.userApproved ||
      !view.ready.checked
    )
      return;
    view.userApproved = false;
    view.stop = false;
    view.stopButton.disabled = false;
    view.controller = new AbortController();
    setPhase(view, "sending");
    view.status.textContent = "正在复核账号和余额…";
    view.stopButton.focus();
    try {
      const result = await runtime.engine.execute(view.preview, view.reasonValue, {
        signal: view.controller.signal,
        shouldStop: () => view.stop,
        onProgress({ batch, totalBatches, confirmed }) {
          if (current === view && !view.stop)
            view.status.textContent = `发放中 · 第 ${batch} / ${totalBatches} 批 · 已确认 ${confirmed} 笔`;
        }
      });
      if (current !== view) return;
      const labels = {
        complete: "发放完成",
        stopped: "发放已停止",
        partial: "发放未全部完成",
        unknown: "有一批结果待核对"
      };
      view.status.textContent = `${labels[result.status]} · 已确认 ${fmt(result.confirmed.length)} 笔，扣除 ${fmt(result.confirmedGross)}`;
      const notes = [];
      if (result.error) notes.push(result.error);
      if (result.failed.length)
        notes.push(
          `未成功：${result.failed.map(({ name, floor }) => `#${floor} ${name}`).join("、")}`
        );
      if (result.unconfirmed.length)
        notes.push(
          `待核对：${result.unconfirmed.map(({ name, floor }) => `#${floor} ${name}`).join("、")}。请先查转账记录，不要直接重发。`
        );
      if (result.remaining.length) notes.push(`另有 ${fmt(result.remaining.length)} 笔未提交。`);
      showResult(view, notes.join(" "));
    } catch (error) {
      if (current !== view) return;
      view.status.textContent = error.message || "发放已停止。";
      showResult(view, "如已发出请求，请先核对转账记录，再重新预览。");
    } finally {
      view.controller = null;
    }
  }

  function showResult(view, note) {
    view.resultNote.textContent = note;
    view.resultNote.hidden = !note;
    setPhase(view, "done");
    view.closeButton.focus();
  }

  function open(trigger) {
    if (current || !runtime) return;
    const dialog = element("dialog", undefined, "cc98-bulk-gift-dialog");
    dialog.setAttribute("aria-labelledby", "cc98-bulk-gift-title");
    const title = element("h2", "批量赠米");
    title.id = "cc98-bulk-gift-title";
    const header = element("header");
    const view = { dialog };
    current = view;
    view.closeButton = action("关闭", () => stopOrClose(view));
    header.append(title, view.closeButton);

    view.form = element("form");
    view.formFields = element("fieldset", undefined, "cc98-bulk-gift-fields");
    view.topic = input("text");
    view.topic.required = true;
    view.topic.placeholder = "可粘贴 CC98 分享文案、链接或帖子 ID";
    view.topic.autocomplete = "off";
    view.mode = select([
      ["first", "前 N 个"],
      ["all", "截至预览时全部"],
      ["budget", "按余额发放"]
    ]);
    view.count = input("number", "10");
    view.count.min = "1";
    view.count.step = "1";
    view.count.required = true;
    view.includeOriginal = input("checkbox");
    view.repeat = input("checkbox");
    view.amount = input("number");
    view.amount.min = "1";
    view.amount.step = "1";
    view.amount.required = true;
    view.basis = select([
      ["gross", "手续费前（扣除额）"],
      ["net", "手续费后（到账额）"]
    ]);
    view.reason = input("text");
    view.reason.maxLength = 200;
    view.reason.placeholder = "留空时使用「批量赠米 · 帖子 #ID」";
    const wide = (node) => {
      node.classList.add("cc98-bulk-gift-wide");
      return node;
    };
    const countField = field("人数", view.count);
    view.mode.addEventListener("change", () => {
      countField.hidden = view.mode.value !== "first";
      view.count.disabled = countField.hidden;
    });
    const flags = element("div", undefined, "cc98-bulk-gift-flags cc98-bulk-gift-wide");
    flags.append(check("包含主楼", view.includeOriginal), check("允许重复赠送", view.repeat));
    const topicField = wide(element("div"));
    const topicHint = element("small", undefined, "cc98-bulk-gift-muted");
    topicHint.id = "cc98-bulk-gift-topic-hint";
    topicHint.hidden = true;
    topicField.append(field("帖子 ID 或链接", view.topic), topicHint);
    view.topic.setAttribute("aria-describedby", topicHint.id);
    view.topic.addEventListener("input", () => {
      const topicId = runtime.core.parseTopic(view.topic.value, runtime.forumBase());
      topicHint.textContent = topicId ? "已识别帖子 #" + topicId : "";
      topicHint.hidden = !topicId;
    });
    view.formFields.append(
      topicField,
      field("收款范围", view.mode),
      countField,
      flags,
      field("每笔金额", view.amount),
      field("金额口径", view.basis),
      wide(field("转账理由", view.reason))
    );
    view.previewButton = element("button", "预览发放名单", "cc98-bulk-gift-primary");
    view.previewButton.type = "submit";
    const feeHelp = element(
      "p",
      "手续费按每笔扣除额的 10% 向下取整，最低 10。",
      "cc98-bulk-gift-muted"
    );
    view.form.append(view.formFields, feeHelp, view.previewButton);
    view.form.addEventListener("submit", (event) => void loadPreview(view, event));

    view.review = element("section", undefined, "cc98-bulk-gift-review");
    view.previewTitle = element("h3");
    view.previewCounts = element("p", undefined, "cc98-bulk-gift-muted");
    view.amounts = element("dl", undefined, "cc98-bulk-gift-amounts");
    view.cost = element("p", undefined, "cc98-bulk-gift-muted");
    view.previewReason = element("p", undefined, "cc98-bulk-gift-muted");
    view.batches = element("div");
    view.reviewControls = element("div", undefined, "cc98-bulk-gift-review-controls");
    view.ready = input("checkbox");
    view.sendButton = action(
      "确认发放",
      (event) => {
        if (event.isTrusted) void send(view);
      },
      "cc98-bulk-gift-primary"
    );
    // A forum script shares the DOM, but it cannot manufacture a trusted
    // activation or write this private per-preview approval flag.
    view.ready.addEventListener("click", (event) => {
      if (!event.isTrusted) {
        event.preventDefault();
        return;
      }
      view.userApproved = view.ready.checked && Boolean(view.preview?.plan.affordable);
      view.sendButton.disabled = !view.userApproved;
    });
    view.backButton = action("返回修改", () => {
      view.preview = null;
      view.status.textContent = "";
      setPhase(view, "configure");
      view.topic.focus();
    });
    const reviewActions = element("div", undefined, "cc98-bulk-gift-actions");
    reviewActions.append(view.backButton, view.sendButton);
    view.reviewControls.append(check("我已核对收款人和总扣除额", view.ready), reviewActions);
    view.review.append(
      view.previewTitle,
      view.previewCounts,
      view.amounts,
      view.cost,
      view.previewReason,
      view.batches,
      view.reviewControls
    );

    view.executionControls = element("div", undefined, "cc98-bulk-gift-actions");
    view.stopButton = action("停止后续批次", () => stopOrClose(view));
    view.executionControls.append(view.stopButton);
    view.result = element("div", undefined, "cc98-bulk-gift-result");
    view.resultNote = element("p");
    view.result.append(
      view.resultNote,
      action("刷新转账记录", () => location.reload())
    );
    view.status = element("p", undefined, "cc98-bulk-gift-status");
    view.status.setAttribute("role", "status");
    dialog.append(header, view.form, view.review, view.status, view.executionControls, view.result);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      stopOrClose(view);
    });
    dialog.addEventListener("close", () => {
      view.controller?.abort();
      dialog.remove();
      if (current === view) current = null;
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    });
    document.body.append(dialog);
    setPhase(view, "configure");
    dialog.showModal();
    view.topic.focus();
  }

  function unmount(router) {
    buttons.get(router)?.button.remove();
    buttons.delete(router);
    if (current && runtime && !runtime.onTransferPage()) stopOrClose(current);
  }

  function mount(router) {
    if (!runtime || !router.classList.contains("cc98-rebuild-native-user-router")) return;
    if (!runtime.onTransferPage()) {
      unmount(router);
      return;
    }
    const field = router.querySelector(
      '.user-center-transfer-wealth form input[name="user-names"]'
    );
    const row = field?.closest(".transfer-wealth-input");
    if (!row) {
      unmount(router);
      return;
    }
    const previous = buttons.get(router);
    if (previous?.row === row && previous.button.parentNode === row) return;
    previous?.button.remove();
    const button = action("批量赠米", () => open(button), "cc98-bulk-gift-open");
    row.append(button);
    buttons.set(router, { row, button });
  }

  root.CC98RebornBulkGiftUI = {
    configure: (services) => {
      runtime = services;
    },
    mount,
    unmount
  };
})(globalThis);
