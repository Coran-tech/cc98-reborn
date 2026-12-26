const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../src/content.js"), "utf8");
const slice = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const values = new Map();
const context = vm.createContext({
  URL,
  location: new URL("https://www.cc98.org/"),
  HOME_HOT_RANK_CACHE_KEY_PREFIX: "rank:",
  homeHotRankingStates: new Map(),
  normalizeText: (value) => String(value).trim(),
  isDirectCc98Host: (host) => /^(www\.)?cc98\.org$/.test(host),
  isWebVpnHost: (host) => host === "webvpn.zju.edu.cn",
  getWebVpnProxyPrefixFromUrl: () => "/https/proxy",
  getCurrentWebVpnCc98Prefix: () => "/https/proxy",
  normalizeWebVpnProxyPrefix: (value) => value,
  localStorage: {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value)
  }
});
vm.runInContext(
  slice("function isAnnualReviewPath(", "function getCurrentCc98RoutePath(") +
    slice("function getHomeHotRankCacheKey(", "function getBoardSections("),
  context
);
const item = (id, suffix = "") => ({
  title: `帖子 ${id}`,
  href: `https://www.cc98.org/topic/${id}${suffix}`
});
const rank = (items, rankable = true) =>
  context.getHomeHotItemsWithRankMovement({ title: "热门话题", items, rankable });
const key = "rank:热门话题";
// A persisted pre-API baseline uses full URLs and /1. Keep its real movements.
values.set(
  key,
  JSON.stringify({
    entries: [1, 2, 3].map((id, index) => ({
      key: item(id, "/1").href,
      href: item(id, "/1").href,
      rank: index + 1
    }))
  })
);
assert.deepEqual(
  Array.from(rank([item(1), item(2), item(3)]), (x) => x.rankMovement),
  ["", "", ""]
);
for (const href of [
  "/topic/1/1",
  "/topic/1/8#75",
  "http://cc98.org/topic/1?x=1",
  "https://webvpn.zju.edu.cn/https/proxy/topic/1/1"
]) {
  assert.equal(context.getHomeHotRankItemKey({ href }), "topic:1");
}
const changed = rank([item(2, "/1"), item(1), item(4)]);
assert.deepEqual(
  Array.from(changed, (x) => [x.rankMovement, x.rankDelta]),
  [
    ["up", 1],
    ["down", 1],
    ["new", 0]
  ]
);
assert(
  Array.from(rank([item(2), item(1, "/1"), item(4, "/1")])).every((x) => !x.rankMovementAnimated)
);
// Reloading retains the canonical baseline and does not announce old topics anew.
context.homeHotRankingStates.clear();
assert(Array.from(rank([item(2), item(1), item(4)])).every((x) => !x.rankMovement));
// Older cache entries without href are migrated from their URL key too.
context.homeHotRankingStates.clear();
values.set(key, JSON.stringify({ entries: [{ key: item(1, "/1").href, rank: 1 }] }));
assert.equal(rank([item(1)])[0].rankMovement, "");
context.homeHotRankingStates.clear();
values.set(key, JSON.stringify({ entries: [{ key: "title:无链接", rank: 1 }] }));
assert.equal(rank([{ title: "无链接" }])[0].rankMovement, "");
// A stale or missing native DOM snapshot must never replace a persisted API baseline.
const fresh = Array.from({ length: 10 }, (_, index) => item(200 + index));
const stale = Array.from({ length: 10 }, (_, index) => item(100 + index, "/1"));
values.delete(key);
context.homeHotRankingStates.clear();
assert(
  Array.from(rank(fresh)).every((x) => !x.rankMovement),
  "the first valid list is neutral"
);
const baseline = values.get(key);
for (let reload = 0; reload < 3; reload++) {
  context.homeHotRankingStates.clear();
  assert(Array.from(rank(stale, false)).every((x) => !x.rankMovement));
  rank([]);
  assert.equal(values.get(key), baseline);
  assert(Array.from(rank(fresh)).every((x) => !x.rankMovement));
  assert.equal(values.get(key), baseline);
}
const entrant = rank([...fresh.slice(0, 9), item(999)]);
assert.equal(Array.from(entrant).filter((x) => x.rankMovement === "new").length, 1);
assert.equal(entrant[9].rankMovement, "new");
assert(
  Array.from(rank(stale)).every((x) => x.rankMovement === "new"),
  "a genuine full turnover is allowed"
);
console.log(
  "Homepage ranks: canonical identities, cold boot, provisional/empty list isolation and real movement passed."
);
