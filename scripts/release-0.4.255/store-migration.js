(() => {
  "use strict";

  const id = "cc98-reborn-store-migration";
  const store = "https://chromewebstore.google.com/detail/cc98-reborn/njfhkgjkndlmegmocgdmlmkddifagafk";
  const vpnMount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";

  function isForumPage() {
    const { hostname, pathname } = location;
    const onForumMount = pathname === vpnMount || pathname.startsWith(vpnMount + "/");
    if (hostname === "webvpn.zju.edu.cn" && !onForumMount) return false;
    if (hostname === "www-cc98-org-s.webvpn.zju.edu.cn" && /^\/https?\//i.test(pathname) && !onForumMount) return false;
    if (!["cc98.org", "www.cc98.org", "webvpn.zju.edu.cn", "www-cc98-org-s.webvpn.zju.edu.cn"].includes(hostname)) return false;
    const route = onForumMount ? pathname.slice(vpnMount.length) : pathname;
    return !/^\/(?:connect\/|Account\/LogOn(?:\/|$)|PassKey\/LogOn(?:\/|$))/i.test(route);
  }

  if (window.top !== window || !isForumPage() || document.getElementById(id)) return;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function show() {
    const dialog = document.createElement("dialog");
    dialog.id = id;
    dialog.setAttribute("aria-labelledby", id + "-title");
    dialog.setAttribute("aria-describedby", id + "-description");

    const title = element("h2", "升级到 CC98 Reborn 1.0.0");
    title.id = id + "-title";
    const description = element("p", "从 Chrome 应用商店安装后，后续版本将自动更新。你也可以继续使用 GitHub 手动安装版。");
    description.id = id + "-description";
    const backup = element("p", "切换安装渠道前，建议先导出本地备份。", "store-migration-backup");

    const actions = document.createElement("footer");
    const dismiss = element("button", "暂时关闭", "store-migration-dismiss");
    dismiss.type = "button";
    dismiss.autofocus = true;
    const link = element("a", "前往 Chrome 应用商店", "store-migration-link");
    link.href = store;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    dismiss.addEventListener("click", () => dialog.close());
    link.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    actions.append(dismiss, link);
    dialog.append(title, description, backup, actions);
    document.body.append(dialog);
    dialog.showModal();
  }

  function hasBlockingDialog() {
    return document.querySelector(".cc98-rebuild-openid-bind-overlay, dialog[open]");
  }

  // Let the account-binding gate take priority if it is already open.
  setTimeout(() => {
    if (!isForumPage() || document.getElementById(id)) return;
    if (!hasBlockingDialog()) {
      show();
      return;
    }
    const observer = new MutationObserver(() => {
      if (hasBlockingDialog()) return;
      observer.disconnect();
      if (isForumPage() && !document.getElementById(id)) show();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
  }, 350);
})();
