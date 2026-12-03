// A ZJU path-proxy origin serves several unrelated websites. Match the forum
// mount as a whole segment, never just the gateway's hostname or a "/topic/" suffix.
(function (root) {
  const mount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
  function parse(value) {
    let u;
    try {
      u = new URL(value?.href || value);
    } catch {
      return null;
    }
    if (u.username || u.password || !/^https?:$/.test(u.protocol)) return null;
    let base = u.origin,
      pathname = u.pathname,
      transport;
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") {
      transport = "local";
    } else if (u.port) {
      return null;
    } else if (u.hostname === "www.cc98.org" || u.hostname === "cc98.org") {
      transport = "direct";
    } else if (u.protocol !== "https:") {
      return null;
    } else if (u.hostname === "webvpn.zju.edu.cn") {
      if (pathname !== mount && !pathname.startsWith(mount + "/")) return null;
      base += mount;
      pathname = pathname.slice(mount.length) || "/";
      transport = "proxy-path";
    } else if (u.hostname === "www-cc98-org-s.webvpn.zju.edu.cn") {
      transport = "proxy-host";
      // Some links on the old dedicated hostname also include the encrypted mount.
      if (/^\/https?\//i.test(pathname)) {
        if (pathname !== mount && !pathname.startsWith(mount + "/")) return null;
        base += mount;
        pathname = pathname.slice(mount.length) || "/";
      }
    } else return null;
    return { base, pathname, search: u.search, hash: u.hash, transport };
  }
  const api = { parse };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CC98RebornForumRoute = api;
})(globalThis);
