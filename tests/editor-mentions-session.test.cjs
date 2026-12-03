// Synthetic sessions only. The gateway lookup must never read other tenants or copy their Bearer.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const route = require("../src/forum-route.js");
const apiBase = require("../src/home-live.js").apiBase;
const js = fs.readFileSync(require.resolve("../src/editor-mentions-data.js"), "utf8");
const vpn = "https://webvpn.zju.edu.cn";
const mount = vpn + "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const metadata = "__vpn_www.cc98.org";
const signal = new AbortController().signal;
function fixture(url) {
  const store = new Map(),
    reads = [],
    requests = [];
  const ctx = vm.createContext({
    URL,
    CC98RebornForumStorage: require("../src/forum-storage.js"),
    location: new URL(url),
    CC98RebornForumRoute: route,
    CC98RebornHomeLive: { apiBase },
    localStorage: {
      getItem(k) {
        reads.push(k);
        return store.get(k) ?? null;
      }
    },
    async fetch(url, init) {
      requests.push({ url, ...init });
      const data = url.includes("/user/name/") ? null : [];
      return new Response(JSON.stringify(data), {
        status: data === null ? 404 : 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });
  vm.runInContext(js, ctx);
  const dir = ctx.CC98RebornMentionDirectory;
  const menu = { id: "", guest: false };
  dir.configure({ isGuest: () => menu.guest, headerUserId: () => menu.id });
  return { dir, menu, store, reads, requests };
}
async function main() {
  const { dir, menu, store, reads, requests } = fixture(mount + "/editor/1");
  store.set("accessToken", "str-Bearer not-cc98");
  store.set("__vpn_library.zju.edu.cn", '{"uuid":3}');
  store.set("__3_accessToken", "str-Bearer not-cc98-either");
  const checkPrivate = async (error) => {
    const count = requests.length;
    await assert.rejects(dir().find("", signal), error);
    assert.equal(requests.length, count, "no private requests without a usable forum session");
  };
  await checkPrivate({ code: "MENTION_SESSION_PENDING" });
  menu.id = "101";
  await checkPrivate({ code: "MENTION_CONTACT_SESSION" });
  await dir().find("公共", signal);
  assert(requests.length > 0 && requests.every((r) => !("Authorization" in r.headers)));
  assert(requests.every((r) => r.credentials === "include" && r.url.startsWith(vpn + "/https/")));
  requests.length = 0;
  for (const invalid of ["bad metadata", '{"uuid":0}', '{"uuid":"other"}']) {
    store.set(metadata, invalid);
    await checkPrivate({ code: "MENTION_CONTACT_SESSION" });
  }
  store.set(metadata, '{"uuid":"17"}');
  store.set("__17_userInfo", 'obj-{"id":101,"name":"同名"}');
  store.set("__17_accessToken", "str-Bearer synthetic-tenant");
  const first = dir();
  assert.equal(first, dir(), "stable directory while typing");
  await first.find("", signal);
  assert.equal(requests.length, 3);
  assert(requests.every((r) => r.headers.Authorization === "Bearer synthetic-tenant"));
  await first.find("", signal);
  assert.equal(requests.length, 3);
  menu.id = "102";
  assert.notEqual(dir(), first);
  await checkPrivate({ code: "MENTION_SESSION_PENDING" });
  store.set("__17_userInfo", 'obj-{"id":102,"name":"同名"}');
  store.set("__17_accessToken", "str-Bearer synthetic-next");
  await dir().find("", signal);
  assert.equal(requests.length, 6);
  assert(requests.slice(3).every((r) => r.headers.Authorization === "Bearer synthetic-next"));
  const searchStart = requests.length;
  await dir().find("同学", signal);
  const search = requests
    .slice(searchStart)
    .find((r) => new URL(r.url).pathname.endsWith("/user/search"));
  assert(search);
  assert.equal(search.headers.Authorization, "Bearer synthetic-next");
  assert.equal(new URL(search.url).searchParams.get("keyword"), "同学");
  store.set("__17_accessToken_expirationTime", "1");
  await checkPrivate({ status: 401 });
  menu.guest = true;
  await checkPrivate({ code: "MENTION_SIGN_IN" });
  assert(!reads.includes("accessToken") && !reads.some((k) => /library|__3_/.test(k)));
  assert.equal(fixture(vpn + "/https/library/editor/1").dir(), null);
  for (const origin of ["https://www.cc98.org", "https://www-cc98-org-s.webvpn.zju.edu.cn"]) {
    const x = fixture(origin + "/editor/1");
    x.store.set("userInfo", "invalid optional metadata");
    x.store.set("accessToken", "str-Bearer direct-forum");
    await x.dir().find("", signal);
    assert(
      x.requests.length === 3 &&
        x.requests.every((r) => r.headers.Authorization === "Bearer direct-forum")
    );
  }
  console.log(
    "Mention sessions: WebVPN tenant namespace, unknown/guest/expired, account switch and direct access passed."
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
