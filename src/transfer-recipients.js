(() => {
  const limit = 10;
  const bound = new WeakMap();
  const names = (value) => new Set(value.match(/\S+/gu) ?? []);
  let sequence = 0;

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function unmount(router) {
    bound.get(router)?.stop();
    bound.delete(router);
  }

  function mount(router) {
    if (!router.classList.contains("cc98-rebuild-native-user-router")) return;
    const form = router.querySelector(".user-center-transfer-wealth > form");
    const field = form?.elements.namedItem("user-names");
    const amount = form?.elements.namedItem("wealth");
    const nameLabel = field?.closest(".transfer-wealth-input")?.querySelector(":scope > p");
    const amountLabel = amount?.closest(".transfer-wealth-input")?.querySelector(":scope > p");
    const current = bound.get(router);
    if (
      current &&
      current.field === field &&
      current.nameLabel === nameLabel &&
      current.amountLabel === amountLabel
    ) {
      current.render();
      return;
    }
    if (current) unmount(router);
    if (!field || !nameLabel || !amountLabel) return;

    const nativeAmountLabel = amountLabel.textContent;
    const count = document.createElement("small");
    count.className = "cc98-transfer-count";
    count.id = "cc98-transfer-count-" + ++sequence;
    const error = document.createElement("span");
    error.className = "cc98-transfer-error";
    error.setAttribute("role", "status");
    error.id = "cc98-transfer-error-" + sequence;
    const descriptions = () =>
      (field.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    field.setAttribute("aria-describedby", [...descriptions(), count.id, error.id].join(" "));
    const nativeInvalid = field.getAttribute("aria-invalid");
    let markedInvalid = false;
    function restoreValidity() {
      if (!markedInvalid) return;
      if (nativeInvalid === null) field.removeAttribute("aria-invalid");
      else field.setAttribute("aria-invalid", nativeInvalid);
      markedInvalid = false;
    }
    function render() {
      if (count.parentNode !== nameLabel) nameLabel.append(count);
      if (error.parentNode !== field.parentNode) field.after(error);
      const size = names(field.value).size;
      const over = size > limit;
      setText(count, size + "/" + limit);
      count.toggleAttribute("data-at-limit", size >= limit);
      setText(amountLabel, size > 1 ? "每人金额" : nativeAmountLabel);
      setText(error, over ? `已输入 ${size} 人，最多 ${limit} 人` : "");
      error.hidden = !over;
      if (over) {
        field.setAttribute("aria-invalid", "true");
        markedInvalid = true;
      } else restoreValidity();
      return over;
    }
    function validate(event) {
      if (!render()) return;
      // Native React owns the transfer. Only suppress an over-limit submission;
      // never send a request or override the native busy/disabled button state.
      event.preventDefault();
      event.stopImmediatePropagation();
      field.focus();
    }
    field.addEventListener("input", render);
    form.addEventListener("submit", validate, true);
    render();
    bound.set(router, {
      field,
      nameLabel,
      amountLabel,
      render,
      stop() {
        field.removeEventListener("input", render);
        form.removeEventListener("submit", validate, true);
        count.remove();
        error.remove();
        setText(amountLabel, nativeAmountLabel);
        const refs = descriptions().filter((id) => id !== count.id && id !== error.id);
        if (refs.length) field.setAttribute("aria-describedby", refs.join(" "));
        else field.removeAttribute("aria-describedby");
        restoreValidity();
      }
    });
  }
  globalThis.CC98RebornTransferRecipients = { limit, names, mount, unmount };
})();
