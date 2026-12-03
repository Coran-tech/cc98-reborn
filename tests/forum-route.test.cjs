const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const route = require("../src/forum-route.js");
const mount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const vpn = "https://webvpn.zju.edu.cn";
const legacy = "https://www-cc98-org-s.webvpn.zju.edu.cn";
for (const [base, transport] of [
  ["https://www.cc98.org", "direct"],
  ["http://www.cc98.org", "direct"],
  [vpn + mount, "proxy-path"],
  [legacy, "proxy-host"],
  [legacy + mount, "proxy-host"],
  ["http://localhost:5137", "local"]
]) {
  for (const [suffix, pathname] of [
    ["", "/"],
    ["/", "/"],
    ["/topic/123/2", "/topic/123/2"]
  ]) {
    assert.deepEqual(route.parse(base + suffix + "?a=1#11"), {
      base,
      pathname,
      search: "?a=1",
      hash: "#11",
      transport
    });
  }
}
for (const u of [
  vpn + "/",
  "http://webvpn.zju.edu.cn" + mount,
  vpn + "/topic/123",
  vpn + mount + "abc/topic/123",
  vpn + "/https/library/topic/123",
  "https://library.webvpn.zju.edu.cn/topic/123",
  "https://www.cc98.org:8443/topic/1",
  vpn + mount + "/../library/topic/1",
  "https://example.org/?next=" + vpn + mount,
  "https://openid.cc98.org/",
  "https://u:p@webvpn.zju.edu.cn" + mount,
  "not an address"
])
  assert.equal(route.parse(u), null, u);

const source = fs.readFileSync(require.resolve("../src/content.js"), "utf8");
function fn(name) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1);
  return source.slice(start, source.indexOf("\nfunction ", start + 1));
}
const ctx = vm.createContext({
  URL,
  CC98RebornForumRoute: route,
  location: new URL(vpn + mount + "/"),
  isOpenIdAuthorizationPage: () => false,
  isPotentialWebVpnOpenIdCallback: () => false,
  isWebVpnHost: (h = "webvpn.zju.edu.cn") =>
    h === "webvpn.zju.edu.cn" || h.endsWith(".webvpn.zju.edu.cn"),
  isDirectCc98Host: (h) => h === "www.cc98.org",
  findExistingWebVpnCc98RouteHref: () => {
    throw Error("known forum should not scan all DOM links");
  },
  getConfirmedWebVpnCc98Prefix: () => vpn + "/https/stale",
  getCurrentDocumentDirectExternalHref: () => "",
  document: {}
});
vm.runInContext(
  [
    "isCc98RoutePath",
    "getCc98RoutePathFromHref",
    "getCurrentCc98RoutePath",
    "getWebVpnProxyPrefixFromUrl",
    "getCurrentWebVpnCc98Prefix",
    "normalizeWebVpnProxyPrefix",
    "isCurrentWebVpnExternalProxyPage",
    "buildCc98RouteHref",
    "shouldBootCc98Reborn"
  ]
    .map(fn)
    .join("\n"),
  ctx
);
assert.equal(ctx.getCurrentCc98RoutePath(), "/");
assert.equal(ctx.getCurrentWebVpnCc98Prefix(), vpn + mount);
assert.equal(ctx.isCurrentWebVpnExternalProxyPage(), false);
assert.equal(
  ctx.buildCc98RouteHref("/userCenter#cc98-reborn-settings"),
  vpn + mount + "/userCenter#cc98-reborn-settings"
);
assert.equal(ctx.getCc98RoutePathFromHref(vpn + "/https/library/topic/123"), "");
assert.equal(ctx.shouldBootCc98Reborn(), true);
ctx.location = new URL(vpn + "/https/library/topic/123");
assert.equal(ctx.shouldBootCc98Reborn(), false);
console.log("Forum routes: canonical home, navigation, host separation and stale prefix covered.");
