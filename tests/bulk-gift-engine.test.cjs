// All requests are handled by this in-memory fixture; no live wealth changes.
"use strict";

const assert = require("node:assert/strict");
const core = require("../src/bulk-gift-core.js");
const engine = require("../src/bulk-gift-engine.js");

const sender = "70";
const topicId = "9001";
const recipient = (floor, overrides = {}) => ({
  id: 10000 + floor,
  topicId: 9001,
  floor,
  userId: 100 + floor,
  userName: "用户" + floor,
  isDeleted: false,
  isAnonymous: false,
  ...overrides
});
const all = {
  mode: "all",
  count: 1,
  includeOriginal: false,
  repeat: false,
  amount: 100,
  basis: "gross"
};

function fixture(posts = Array.from({ length: 25 }, (_, i) => recipient(i + 1)), overrides = {}) {
  const state = {
    calls: [],
    uid: sender,
    key: "test-login",
    wealth: 5000,
    time: 1000,
    beforeSend: null,
    readProfiles: null,
    replyCount: posts.length - 1,
    uidInMe: null,
    profiles: Object.fromEntries(posts.map((post) => [String(post.userId), post.userName])),
    ...overrides
  };
  function request(url, options) {
    const { method, body, signal } = options;
    state.calls.push({ url, method, body });
    signal?.throwIfAborted();
    if (url === "/me") {
      return { id: state.uidInMe ?? Number(state.uid), wealth: state.wealth };
    }
    if (url === "/topic/9001") {
      return { id: 9001, title: "合成帖子", replyCount: state.replyCount };
    }
    const match = /^\/Topic\/9001\/post\?from=(\d+)&size=10$/.exec(url);
    if (match) return posts.slice(Number(match[1]), Number(match[1]) + 10);
    if (url.startsWith("/user?")) {
      const entries = [...new URLSearchParams(url.split("?")[1]).values()]
        .filter((uid) => Object.hasOwn(state.profiles, uid))
        .map((uid) => ({ id: Number(uid), name: state.profiles[uid] }));
      return state.readProfiles ? state.readProfiles(entries) : entries;
    }
    assert.equal(url, "/me/transfer-wealth");
    assert.equal(method, "PUT");
    assert.ok(body.userNames.length > 0 && body.userNames.length <= 10);
    assert.equal(new Set(body.userNames).size, body.userNames.length);
    assert.equal(typeof body.wealth, "number");
    return state.beforeSend ? state.beforeSend(body, options) : body.userNames.slice().reverse();
  }
  const getSession = () => (state.uid ? { uid: state.uid, key: state.key, request } : null);
  const create = () => engine.create({ getSession, core, now: () => state.time, paceMs: 0 });
  const service = create();
  const preview = (options = {}, controls) =>
    service.preview(topicId, { ...all, ...options }, controls);
  const writes = () => state.calls.filter((call) => call.method !== "GET");
  return { state, service, preview, writes, create };
}

async function main() {
  {
    const posts = [
      recipient(1),
      recipient(2, { isAnonymous: true, userName: "仅匿名者可见" }),
      recipient(3, { isDeleted: true }),
      recipient(4, { userId: Number(sender) }),
      recipient(5, { isAnonymous: undefined }),
      ...Array.from({ length: 21 }, (_, i) => recipient(i + 6))
    ];
    const rig = fixture(posts, { replyCount: 24 });
    const progress = [];
    const preview = await rig.preview({}, { onProgress: (p) => progress.push(p) });
    assert.equal(preview.topicId, topicId);
    assert.equal(preview.senderUid, sender);
    assert.equal(preview.throughFloor, 25);
    assert.equal(preview.scannedFloors, 25);
    assert.equal(preview.plan.recipients.length, 20);
    assert.equal(progress.at(-1).scannedFloors, 25);
    assert(!JSON.stringify(preview).includes("仅匿名者可见"));
    const previewLookups = rig.state.calls.filter(({ url }) => url.startsWith("/user?"));
    assert.equal(previewLookups.length, 3);
    const lookedUp = previewLookups.flatMap(({ url }) => [
      ...new URLSearchParams(url.split("?")[1]).values()
    ]);
    assert.deepEqual(
      lookedUp,
      Array.from({ length: 20 }, (_, i) => String(i + 106))
    );
    assert.deepEqual(rig.writes(), []);
    assert.throws(() => {
      preview.plan.batches[0][0].name = "其他账号";
    }, TypeError);
    await assert.rejects(rig.service.execute({ ...preview }, "假的对象"), /重新预览/);
    assert.deepEqual(rig.writes(), []);
    const output = await rig.service.execute(preview, "  测试赠米  ");
    assert.deepEqual(
      rig.writes().map((call) => call.body.userNames.length),
      [10, 10]
    );
    assert.deepEqual(
      rig.writes().map((call) => call.body.reason),
      ["测试赠米", "测试赠米"]
    );
    assert.equal(output.status, "complete");
    assert.equal(output.confirmedGross, 2000);
    assert.deepEqual(output.remaining, []);
    await assert.rejects(rig.service.execute(preview, "不可重复"), /重新预览/);
    assert.equal(rig.writes().length, 2);
  }
  {
    const posts = Array.from({ length: 12 }, (_, i) => recipient(i + 1));
    posts[1].userName = "已不用的旧名";
    delete posts[2].userName;
    posts[10].userId = posts[1].userId;
    posts[10].userName = "另一个旧名";
    const rig = fixture(posts);
    rig.state.profiles["102"] = "当前名称";
    rig.state.profiles["103"] = "补完整名称";
    delete rig.state.profiles["104"];
    const preview = await rig.preview();
    assert.equal(preview.plan.skipped.invalid, 1);
    assert.equal(preview.plan.skipped.duplicates, 1);
    assert.deepEqual(
      preview.plan.recipients.slice(0, 2).map((r) => r.name),
      ["当前名称", "补完整名称"]
    );
    const lookups = rig.state.calls.filter(({ url }) => url.startsWith("/user?"));
    assert.equal(lookups.length, 2);
    assert(!lookups[1].url.includes("id=102"));
    assert(!JSON.stringify(preview).includes("旧名"));
    const result = await rig.service.execute(preview, "按当前名称赠米");
    assert.equal(result.status, "complete");
    assert.equal(rig.writes()[0].body.userNames[0], "当前名称");
    assert.equal(rig.writes()[0].body.userNames[1], "补完整名称");
  }
  for (const readProfiles of [
    () => ({ ok: true }),
    (entries) => [...entries, entries[0]],
    (entries) => [...entries, { id: 987, name: "不在本次范围" }],
    (entries) => [entries[0], { ...entries[1], name: entries[0].name }],
    (entries) => [{ ...entries[0], name: " \u0000 " }]
  ]) {
    const rig = fixture(undefined, { readProfiles });
    await assert.rejects(rig.preview(), /收款人资料/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture();
    const first = await rig.preview({ mode: "first", count: 2 });
    assert.deepEqual(
      first.plan.recipients.map((r) => r.floor),
      [2, 3]
    );
    assert.equal(first.scannedFloors, 10);
    assert(!rig.state.calls.some(({ url }) => url.includes("from=10")));
    await assert.rejects(rig.service.execute(first, " "), /理由/);
    rig.state.wealth = 199;
    await assert.rejects(rig.service.execute(first, "余额预检"), /余额已变化/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture();
    const first = await rig.preview({ mode: "first", count: 1 });
    rig.state.key = "changed";
    await assert.rejects(rig.service.execute(first, "不同会话"), /账号或页面/);
    rig.state.key = "test-login";
    rig.state.time += 10 * 60 * 1000 + 1;
    await assert.rejects(rig.service.execute(first, "过期预览"), /10 分钟/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture();
    const first = await rig.preview({ mode: "first", count: 2 });
    rig.state.profiles[first.plan.recipients[1].uid] = "已改名";
    const result = await rig.service.execute(first, "显示名单必须与收款账号一致");
    assert.equal(result.status, "stopped");
    assert.match(result.error, /用户名或账号已变化/);
    assert.deepEqual(result.remaining, first.plan.recipients);
    assert.deepEqual(rig.writes(), []);
    const refreshed = await rig.preview({ mode: "first", count: 2 });
    assert.equal(refreshed.plan.recipients[1].name, "已改名");
    assert.equal((await rig.service.execute(refreshed, "按更新后的预览赠米")).status, "complete");
    assert.deepEqual(rig.writes()[0].body.userNames, [refreshed.plan.recipients[0].name, "已改名"]);
  }
  {
    const rig = fixture(undefined, {
      beforeSend: ({ userNames }) => userNames.slice(1)
    });
    const preview = await rig.preview();
    const result = await rig.service.execute(preview, "部分成功");
    assert.equal(result.status, "partial");
    assert.equal(result.confirmed.length, 9);
    assert.equal(result.failed.length, 1);
    assert.deepEqual(result.unconfirmed, []);
    assert.equal(result.remaining.length, 14);
    assert.equal(result.batchCount, 1);
    assert.equal(rig.writes().length, 1);
  }
  for (const beforeSend of [
    () => {
      throw new Error("timeout");
    },
    () => ({ ok: true }),
    () => ["非本批用户"],
    ({ userNames }) => [userNames[0], userNames[0]]
  ]) {
    const rig = fixture(undefined, { beforeSend });
    const preview = await rig.preview();
    const result = await rig.service.execute(preview, "结果未知");
    assert.equal(result.status, "unknown");
    assert.equal(result.confirmed.length, 0);
    assert.equal(result.unconfirmed.length, 10);
    assert.equal(result.remaining.length, 14);
    assert.match(result.error, /核对原站转账记录/);
    assert.equal(rig.writes().length, 1);
    await assert.rejects(rig.service.execute(preview, "不盲重试"), /重新预览/);
  }
  {
    let wantStop = false;
    const rig = fixture();
    const preview = await rig.preview();
    const result = await rig.service.execute(preview, "暂停在批次间", {
      shouldStop: () => wantStop,
      onProgress(progress) {
        assert.equal(progress.phase, "execute");
        assert.equal(progress.confirmed, 10);
        assert.equal(progress.remaining, 14);
        wantStop = true;
      }
    });
    assert.equal(result.status, "stopped");
    assert.equal(result.confirmed.length, 10);
    assert.equal(result.remaining.length, 14);
    assert.equal(rig.writes().length, 1);
  }
  {
    const controller = new AbortController();
    const rig = fixture(undefined, {
      beforeSend({ userNames }) {
        controller.abort();
        return userNames;
      }
    });
    const preview = await rig.preview();
    const result = await rig.service.execute(preview, "已收到回执后离页", {
      signal: controller.signal
    });
    assert.equal(result.status, "stopped");
    assert.equal(result.confirmed.length, 10);
    assert.deepEqual(result.unconfirmed, []);
    assert.equal(result.remaining.length, 14);
    assert.equal(rig.writes().length, 1);
  }
  {
    const controller = new AbortController();
    const rig = fixture();
    await assert.rejects(
      rig.preview({}, { signal: controller.signal, onProgress: () => controller.abort() }),
      { name: "AbortError" }
    );
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture([recipient(1), recipient(3)]);
    await assert.rejects(rig.preview(), /楼层不连续/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture([recipient(1)], { replyCount: 12 });
    await assert.rejects(rig.preview(), /未读完整/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture(undefined, { uidInMe: 81 });
    await assert.rejects(rig.preview(), /核对当前账号/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    const rig = fixture(undefined, { wealth: 315 });
    const preview = await rig.preview({ mode: "budget" });
    assert.equal(preview.plan.recipients.length, 3);
    assert.equal(preview.plan.remainingBalance, 15);
    assert.deepEqual(rig.writes(), []);
    const insufficient = await rig.preview({});
    await assert.rejects(rig.service.execute(insufficient, "不能超出余额"), /余额不足/);
    assert.deepEqual(rig.writes(), []);
  }
  {
    let waiting, release;
    const reached = new Promise((resolve) => {
      waiting = resolve;
    });
    const rig = fixture(undefined, {
      beforeSend: ({ userNames }) =>
        new Promise((resolve) => {
          release = () => resolve(userNames);
          waiting();
        })
    });
    const other = rig.create();
    const first = await rig.preview({ mode: "first" });
    const second = await other.preview(topicId, { ...all, mode: "first" });
    const run = rig.service.execute(first, "第一个窗口");
    await reached;
    await assert.rejects(other.execute(second, "第二个窗口"), /正在处理/);
    release();
    assert.equal((await run).status, "complete");
    assert.equal(rig.writes().length, 1);
  }
  console.log(
    "Bulk gift engine: cutoff, immutable confirmation, identity, balance, receipts and cancellation passed"
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
