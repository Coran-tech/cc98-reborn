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
const storage = new Map();
const ctx = vm.createContext({
  sessionStorage: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  HTMLAnchorElement: class {},
  URL,
  CC98RebornForumRoute: route,
  location: new URL(vpn + mount + "/"),
  isOpenIdAuthorizationPage: () => false,
  isPotentialWebVpnOpenIdCallback: () => false,
  findExistingWebVpnCc98RouteHref: () => {
    throw Error("known forum should not scan all DOM links");
  },
  getConfirmedWebVpnCc98Prefix: () => vpn + "/https/stale",
  cleanupPostText: (text) => text || "",
  document: { querySelector: () => null }
});
vm.runInContext(
  [
    "isWebVpnHost",
    "isDirectCc98Host",
    "isKnownCc98WebVpnHost",
    "isCc98InternalNavigationHref",
    "repairWebVpnNakedCc98Href",
    "isAnnualReviewPath",
    "isCc98RoutePath",
    "getCc98RoutePathFromHref",
    "getCurrentCc98RoutePath",
    "getWebVpnProxyPrefixFromUrl",
    "getCurrentWebVpnCc98Prefix",
    "normalizeWebVpnProxyPrefix",
    "getWebVpnExternalOriginCacheKey",
    "readWebVpnExternalOriginCache",
    "isDirectExternalUrl",
    "rememberWebVpnExternalOrigin",
    "getDirectExternalUrlCandidate",
    "getWebVpnExternalProxyDirectHref",
    "getCurrentWebVpnProxySuffix",
    "getCurrentDocumentDirectExternalHref",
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
assert.equal(ctx.repairWebVpnNakedCc98Href("/topic/123"), vpn + mount + "/topic/123");
assert.equal(
  ctx.repairWebVpnNakedCc98Href("/annual-review-2025?from=menu#report"),
  vpn + mount + "/annual-review-2025?from=menu#report"
);
assert.equal(ctx.isCc98RoutePath("/annual-review-2026/"), true);
assert.equal(ctx.isCc98RoutePath("/annual-review-2025/extra"), false);
// A proxied attachment is not a forum page, but still needs its WebVPN URL.
const proxy = vpn + "/https/fixture-file";
const file = "https://file.cc98.org";
const link = Object.assign(new ctx.HTMLAnchorElement(), {
  dataset: {},
  getAttribute: (key) => (key === "href" ? proxy + "/a.png" : null),
  textContent: file + "/a.png"
});
assert.equal(ctx.getWebVpnExternalProxyDirectHref(link), "");
ctx.rememberWebVpnExternalOrigin(proxy, file);
assert.equal(storage.size, 0);
const key = ctx.getWebVpnExternalOriginCacheKey();
storage.set(key, JSON.stringify({ [proxy]: file }));
link.textContent = "";
assert.equal(ctx.getWebVpnExternalProxyDirectHref(link), "", "ignore stale attachment cache");
ctx.location = new URL(proxy + "/a.png");
assert.equal(ctx.getCurrentDocumentDirectExternalHref(), "");
ctx.location = new URL(vpn + mount + "/");
link.textContent = "https://example.org/a.png";
assert.equal(ctx.getWebVpnExternalProxyDirectHref(link), link.textContent);
link.textContent = "";
assert.equal(ctx.getWebVpnExternalProxyDirectHref(link), "https://example.org/a.png");

const external = "https://gaming-cc98-org-s.webvpn.zju.edu.cn/topic/123";
assert.equal(ctx.repairWebVpnNakedCc98Href(external), external);
assert.equal(ctx.shouldBootCc98Reborn(), true);
ctx.location = new URL(vpn + "/https/library/topic/123");
assert.equal(ctx.shouldBootCc98Reborn(), false);
for (const host of ["card.cc98.org", "gaming.cc98.org", "gaming-cc98-org-s.webvpn.zju.edu.cn"]) {
  const href = "https://" + host + "/topic/123";
  assert.equal(ctx.getCc98RoutePathFromHref(href), "");
  assert.equal(ctx.isCc98InternalNavigationHref(href), false);
  assert.equal(ctx.getDirectExternalUrlCandidate(href), "");
  ctx.location = new URL(href);
  assert.equal(ctx.shouldBootCc98Reborn(), false);
}
console.log("Forum routes: canonical home, navigation, host separation and stale prefix covered.");
