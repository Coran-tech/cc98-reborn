(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CC98RebornExtensionFrame = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  function forumOrigin(value, extensionOrigin) {
    if (value === extensionOrigin) return true;
    let url;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash)
      return false;
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      return url.protocol === "http:" || url.protocol === "https:";
    }
    if (url.protocol !== "https:" || url.port) return false;
    if (url.hostname === "openid.cc98.org") return false;
    if (url.hostname === "cc98.org" || url.hostname.endsWith(".cc98.org")) return true;
    return url.hostname === "www-cc98-org-s.webvpn.zju.edu.cn";
  }

  function trustedAncestors(ancestorOrigins, extensionOrigin) {
    if (!ancestorOrigins || typeof ancestorOrigins.length !== "number") return false;
    const ancestors = Array.from(ancestorOrigins);
    return ancestors.every((origin) => forumOrigin(origin, extensionOrigin));
  }

  function isTrustedClick(event) {
    return Boolean(event?.isTrusted && event.button === 0);
  }

  return { trustedAncestors, isTrustedClick };
});
