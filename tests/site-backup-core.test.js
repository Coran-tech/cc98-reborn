const assert = require("node:assert/strict");
const site = require("../src/site-backup-core.js");

const origin = "https://www.cc98.org";
const vpn = "https://www-cc98-org-s.webvpn.zju.edu.cn";
const sort = "cc98RebornSearchSort:v2";
const local = "cc98RebornDraft:v1:reply:71";
const scoped = "cc98RebornDraft:v1:uid:123:reply:71";
const history = "cc98RebornSearchHistory:v1:uid:123";
const draft = (text, time, key = local) => ({
  key,
  kind: "reply",
  title: "标题",
  content: text,
  href: origin + "/topic/71?token=private#unsafe",
  updatedAt: time
});
class Store {
  constructor(values) {
    this.map = new Map(Object.entries(values).map(([k, v]) => [k, JSON.stringify(v)]));
  }
  get length() {
    return this.map.size;
  }
  key(i) {
    return [...this.map.keys()][i];
  }
  getItem(k) {
    return this.map.get(k) ?? null;
  }
  setItem(k, v) {
    this.map.set(k, v);
  }
  removeItem(k) {
    this.map.delete(k);
  }
  get(k) {
    return JSON.parse(this.getItem(k));
  }
}
function area(seed = {}) {
  const values = { ...seed },
    reads = [];
  return {
    values,
    reads,
    async getKeys() {
      return Object.keys(values);
    },
    async get(keys) {
      reads.push(keys);
      return Object.fromEntries(
        (keys ?? Object.keys(values))
          .filter((k) => Object.hasOwn(values, k))
          .map((k) => [k, values[k]])
      );
    },
    async set(valuesToSet) {
      Object.assign(values, valuesToSet);
    }
  };
}
async function main() {
  const long = "原始正文".repeat(140000);
  const web = new Store({
    [sort]: { primary: "views-desc" },
    [local]: draft(long, 15),
    [history]: [{ query: "旧搜索", searchedAt: 12 }],
    userInfo: { id: 9 },
    access_token: "never-copy"
  });
  const ext = area({ "cc98RebornOpenIdBinding:v1": { token: "never-read" } });
  await site.synchronize(ext, web, origin);
  const draftKey = site.keyFor(origin, local),
    sortKey = site.keyFor(origin, sort);
  assert.equal(site.kind(sortKey), "sort");
  assert.equal(ext.values[sortKey], "views-desc");
  assert.equal(ext.values[draftKey].content, long);
  assert.equal(ext.values[draftKey].href, origin + "/topic/71");
  assert.equal(ext.values[history][0].query, "旧搜索");
  assert.ok(!ext.reads.flat().includes("cc98RebornOpenIdBinding:v1"));
  for (const key of [
    "userInfo",
    "access_token",
    "cc98RebornSearchHistory:v1:uid:../../probe",
    "cc98RebornDraft:v1:uid:0:reply:71",
    "cc98RebornDraft:v1:reply:" + encodeURIComponent(origin + "/editor?code=private")
  ])
    assert.equal(site.keyFor(origin, key), "");
  assert.equal(site.keyFor("https://openid.cc98.org", local), "");
  assert.equal(site.keyFor("https://evil.test", local), "");
  assert.equal(site.keyFor("https://other.webvpn.zju.edu.cn", local), "");

  // Import with no current page: preserve origin/UID and prefer newer local drafts.
  const incoming = area({
    [draftKey]: draft("restored", 20),
    [site.keyFor(vpn, local)]: draft("vpn only", 99),
    [sortKey]: "time-asc",
    [history]: [{ query: "备份", searchedAt: 22 }]
  });
  const fresh = new Store({});
  await site.synchronize(incoming, fresh, origin);
  assert.equal(fresh.get(sort), "time-asc");
  assert.equal(fresh.get(local).content, "restored");
  assert.equal(
    fresh.get(history),
    null,
    "do not copy another user's global history to every origin"
  );
  fresh.setItem(local, JSON.stringify(draft("local newest", 25)));
  fresh.setItem(history, JSON.stringify([{ query: "本地", searchedAt: 32 }]));
  await site.synchronize(incoming, fresh, origin);
  assert.equal(incoming.values[draftKey].content, "local newest");
  assert.deepEqual(
    fresh.get(history).map((x) => x.query),
    ["本地", "备份"]
  );
  assert.equal(incoming.values[site.keyFor(vpn, local)].updatedAt, 99);
  const vpnSite = new Store({});
  await site.synchronize(incoming, vpnSite, vpn);
  assert.equal(vpnSite.get(local).content, "vpn only");

  const retired = new Store({
    "cc98RebornDraftScope:v1": { version: 1, legacyOwner: 123 },
    [local]: draft("legacy", 12),
    [scoped]: draft("scoped", 20, scoped)
  });
  const collected = site.collect(retired, origin);
  assert.equal(collected[draftKey], undefined);
  assert.equal(site.owner(site.keyFor(origin, scoped)), "123");
  assert.equal(collected[site.keyFor(origin, scoped)].content, "scoped");
  retired.removeItem(scoped);
  site.clearLegacyShadow(retired, origin, scoped);
  assert.equal(
    Object.keys(site.collect(retired, origin)).length,
    0,
    "deliberately cleared drafts cannot resurrect"
  );
  assert.equal(site.validate(history, [{ query: "示例", searchedAt: 0 }])[0].searchedAt, 0);
  assert.throws(() => site.validate(history, [{ query: "XX", searchedAt: -1 }]));
  assert.throws(() => site.validate(sortKey, "eval"));
  assert.throws(() => site.validate(draftKey, { title: "", content: 3, updatedAt: 1 }));
  const quota = area();
  quota.set = async () => {
    throw Error("QUOTA_BYTES");
  };
  await assert.rejects(site.synchronize(quota, web, origin), /QUOTA_BYTES/);
  assert.equal(web.get(local).content, long);
  const oldChrome = area({ [sortKey]: "time-desc" });
  delete oldChrome.getKeys;
  await site.synchronize(oldChrome, new Store({}), origin);
  console.log(
    "Forum site backup: original data, offline import, account and origin isolation, long drafts, non-destructive merge, quota and legacy Chrome passed"
  );
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
