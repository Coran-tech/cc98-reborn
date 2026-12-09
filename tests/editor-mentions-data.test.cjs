const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../src/editor-mentions-data.js"), "utf8");
const routes = fs.readFileSync(require.resolve("../src/forum-route.js"), "utf8");
const profile = (id, name) => ({ id, name });
const json = (data, options) => Response.json(data, options);
const noUser = () => new Response(null, { status: 404 });
const denied = () => new Response(null, { status: 403 });
const readRows = (groups) =>
  Array.from(groups.flatMap(([label, users]) => users.map((u) => [label, u.id, u.name])));
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

function fixture(handler, auth = "str-Bearer test-fixture") {
  const requests = [];
  const context = vm.createContext({
    URL,
    CC98RebornForumStorage: require("../src/forum-storage.js"),
    location: new URL("https://www.cc98.org/editor/123"),
    localStorage: {
      getItem: (key) => (key === "accessToken" ? auth : null)
    },
    document: { querySelector: () => null },
    CC98RebornHomeLive: { apiBase: () => "https://api.cc98.org" },
    fetch: async (url, init) => {
      const address = new URL(url);
      requests.push(address);
      if (address.pathname === "/user/search") {
        assert.match(address.searchParams.get("from"), /^\d+$/);
        assert.equal(address.searchParams.get("size"), "10");
      }
      return handler(address, init);
    }
  });
  vm.runInContext(routes, context);
  vm.runInContext(source, context);
  return {
    requests,
    setAuth(value) {
      auth = value;
    },
    directory: () => context.CC98RebornMentionDirectory(),
    findNext: (q, from, count) =>
      context.CC98RebornMentionDirectory().findNext(q, from, new AbortController().signal, count),
    find: (q, nativeSearch, options) =>
      context
        .CC98RebornMentionDirectory()
        .find(q, new AbortController().signal, nativeSearch, options)
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

async function run() {
  {
    const gate = deferred();
    const f = fixture(async (u) => {
      await gate.promise;
      const from = Number(u.searchParams.get("from"));
      if (u.pathname === "/message/recent-contact-users") {
        assert.equal(u.searchParams.get("size"), "12");
        return json([{ userId: 2 }, { userId: 9 }]);
      }
      assert.match(u.pathname, /^\/me\/follow(?:ee|er)$/);
      assert.equal(u.searchParams.get("size"), "10");
      if (u.pathname === "/me/followee") {
        return json(from === 0 ? [2, 5, 21, 22, 23, 24, 25, 26, 27, 28] : [6, 5, 7]);
      }
      return json([2, 6, 4]);
    });
    const a = new AbortController();
    const b = new AbortController();
    const first = f.directory().priorities(a.signal);
    const second = f.directory().priorities(b.signal);
    assert.equal(f.requests.length, 3, "only one first page per source while lookups overlap");
    a.abort();
    gate.resolve();
    assert.equal((await first).size, 0, "canceling one picker does not publish its result");
    const got = await second;
    same(Array.from(got.entries()), [
      ["2", 0],
      ["9", 0],
      ["5", 1],
      ["21", 1],
      ["22", 1],
      ["23", 1],
      ["24", 1],
      ["25", 1],
      ["26", 1],
      ["27", 1],
      ["28", 1],
      ["6", 1],
      ["7", 1],
      ["4", 2]
    ]);
    assert.equal(f.requests.length, 4, "following page two is fetched once past the first ten");
    got.clear();
    assert.equal((await f.directory().priorities(b.signal)).get("4"), 2);
    assert.equal(
      f.requests.length,
      4,
      "a caller cannot mutate the session cache or trigger refetches"
    );
  }
  {
    const f = fixture((u) => {
      if (u.pathname === "/message/recent-contact-users") return json([]);
      if (u.pathname === "/me/followee") {
        if (u.searchParams.get("from") === "0") return json([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
      }
      if (u.pathname === "/me/follower") return json([3, 41]);
      if (u.pathname === "/user/search") return json([profile(55, "用户名")]);
      return noUser();
    });
    const signal = new AbortController().signal;
    const got = await f.directory().priorities(signal);
    assert.equal(got.get("10"), 1, "an earlier following page survives a later failure");
    assert.equal(got.get("41"), 2, "another completed source survives a following failure");
    const n = f.requests.length;
    await f.directory().priorities(signal);
    assert.equal(f.requests.length, n, "a partial social result is briefly cached");
    same(readRows(await f.find("用户名")), [["用户名匹配", "55", "用户名"]]);
    assert(
      f.requests.some((u) => u.pathname === "/user/search"),
      "relation 429 is not a search 429"
    );
  }
  {
    const oldPage = deferred();
    const f = fixture(async (u, init) => {
      if (u.pathname !== "/me/followee") return json([]);
      if (init.headers.Authorization === "Bearer test-fixture") {
        assert.equal(u.searchParams.get("from"), "0");
        await oldPage.promise;
        return json([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      }
      assert.equal(init.headers.Authorization, "Bearer fresh");
      return json([99]);
    });
    const signal = new AbortController().signal;
    const oldDirectory = f.directory();
    const old = oldDirectory.priorities(signal);
    f.setAuth("str-Bearer fresh");
    const fresh = await f.directory().priorities(signal);
    same(Array.from(fresh.entries()), [["99", 1]]);
    oldPage.resolve();
    assert.equal((await old).size, 0, "an account switch discards the old pending page");
    assert.equal(
      (await oldDirectory.priorities(signal)).size,
      0,
      "a retired directory cannot rate candidates"
    );
    assert.equal(f.requests.length, 6, "the old account does not continue paging");
  }
  {
    const f = fixture((u) => {
      if (u.pathname !== "/me/followee") return json([]);
      const from = Number(u.searchParams.get("from"));
      return json(Array.from({ length: 10 }, (_, i) => from + i + 1));
    });
    const ranks = await f.directory().priorities(new AbortController().signal);
    assert.equal(ranks.size, 500);
    assert.equal(f.requests.filter((u) => u.pathname === "/me/followee").length, 50);
  }
  {
    const f = fixture((u) => {
      if (u.pathname === "/user/basic")
        return json(u.searchParams.getAll("id").map((id) => profile(Number(id), "用户" + id)));
      if (u.pathname !== "/me/followee") return json([]);
      const from = Number(u.searchParams.get("from"));
      return json(Array.from({ length: from === 0 ? 10 : 4 }, (_, i) => from + i + 1));
    });
    const suggestions = await f.find("");
    assert.equal(
      suggestions[1][1].length,
      12,
      "ordinary blank-mention suggestions remain capped at twelve"
    );
    const beforeRank = f.requests.length;
    assert.equal((await f.directory().priorities(new AbortController().signal)).get("14"), 1);
    assert.equal(
      f.requests.length,
      beforeRank,
      "ranking reuses the same pages and does not fetch profiles"
    );
    const guest = fixture(() => {
      throw Error("unexpected signed-out relation request");
    }, null);
    assert.equal((await guest.directory().priorities(new AbortController().signal)).size, 0);
    assert.equal(guest.requests.length, 0);
  }
  {
    const f = fixture(() => {
      throw Error("分页不应由扩展发起网络请求");
    });
    const rows = Array.from({ length: 10 }, (_, i) => profile(i + 1, "测试" + i));
    const first = (canPage) => () =>
      Promise.resolve({
        status: 200,
        rows,
        from: 0,
        count: 38,
        nextFrom: canPage ? 10 : undefined,
        canPage
      });
    const legacy = await f.find("测试", first(false));
    same(legacy.namePage, { end: 10, count: 38, next: 10, transport: "extension" });
    const capable = await f.find("测试", first(true));
    same(capable.namePage, { end: 10, count: 38, next: 10, transport: "native" });
    assert.equal(
      (await f.find("测试")).namePage,
      undefined,
      "cached matches don't carry another editor's cursor"
    );
    const read = f.directory().readNativePage;
    same(
      read(
        { status: 200, rows: rows.slice(0, 8), from: 10, count: 38, canPage: true, nextFrom: 18 },
        10
      ).page,
      { end: 18, count: 38, next: 18, transport: "native" }
    );
    same(read({ status: 200, rows, from: 10, canPage: true, nextFrom: 20 }, 10).page, {
      end: 20,
      count: null,
      next: 20,
      transport: "native"
    });
    same(
      read(
        { status: 200, rows: rows.slice(0, 8), from: 30, count: 38, canPage: true, nextFrom: 38 },
        30
      ).page,
      { end: 38, count: 38, next: null, transport: "native" }
    );
    assert.throws(() => read({ status: 200, rows, from: 0, count: 38 }, 10));
    assert.throws(
      () => read({ status: 403, from: 10 }, 10),
      (e) => e.status === 403
    );
    assert.equal(f.requests.length, 0);
  }
  {
    const rows = (from, size) =>
      Array.from({ length: size }, (_, i) => profile(from + i + 1, "测试" + (from + i + 1)));
    const first = { status: 200, rows: rows(0, 10), from: 0, count: 38, canPage: false };
    const f = fixture((address, init) => {
      assert.equal(address.origin, "https://api.cc98.org");
      assert.equal(address.pathname, "/user/search");
      assert.equal(address.searchParams.get("keyword"), "测试");
      assert.equal(init.headers.Authorization, "Bearer test-fixture");
      assert.equal(init.method ?? "GET", "GET");
      const from = Number(address.searchParams.get("from"));
      return json({ from, data: rows(from, Math.min(10, 38 - from)), count: 38, errorCode: 0 });
    });
    const groups = await f.find("测试", () => Promise.resolve(first));
    assert.equal(f.requests.length, 0, "the native first page is not re-requested");
    let page = groups.namePage;
    for (const from of [10, 20, 30]) {
      assert.equal(page.next, from);
      const more = await f.findNext("测试", from, page.count);
      assert.equal(more.users[0].id, String(from + 1));
      page = more.page;
    }
    same(page, { end: 38, count: 38, next: null, transport: "extension" });
    same(
      f.requests.map((u) => u.searchParams.get("from")),
      ["10", "20", "30"]
    );

    const guest = fixture(() => {
      throw Error("unexpected extension request");
    }, null);
    same((await guest.find("测试", () => Promise.resolve(first))).namePage, {
      end: 10,
      count: 38,
      next: null,
      transport: "native"
    });
    await assert.rejects(guest.findNext("测试", 10, 38), /无联系人访问会话/);
    assert.equal(guest.requests.length, 0, "paging never attempts an unauthenticated request");

    const unknown = await f.find("测试", () => Promise.resolve({ ...first, count: undefined }));
    assert.equal(
      unknown.namePage.next,
      null,
      "legacy first page without a confirmed count does not speculate"
    );
  }
  {
    for (const [response, end, hasMore] of [
      [() => json({ from: 10, data: [profile(11, "测试")], count: 38 }), 11, true],
      [() => json({ from: 10, data: [profile(11, "测试")] }), 11, false],
      [() => json({ from: 10, data: [], count: 38 }), 10, false],
      [() => new Response(null, { status: 204 }), 10, false]
    ]) {
      const f = fixture(response);
      const { page } = await f.findNext("测试", 10);
      assert.equal(page.end, end);
      assert.equal(page.next, hasMore ? end : null);
      assert.equal(page.transport, "extension");
      assert.equal(f.requests.length, 1);
    }
    for (const [response, status] of [
      [() => json({ from: 0, data: [] }), undefined],
      [() => json({ data: [profile(11, "测试")] }), undefined],
      [() => json({ from: 10, data: [], errorCode: 5 }), undefined],
      [() => json({ from: 10, data: [profile(11, "测试"), {}] }), undefined],
      [denied, 403],
      [() => new Response(null, { status: 429, headers: { "Retry-After": "60" } }), 429]
    ]) {
      const f = fixture(response);
      await assert.rejects(f.findNext("测试", 10, 38), (e) => e.status === status);
      assert.equal(f.requests.length, 1, "a bad page is not retried or sent to another endpoint");
      if (status === 429) {
        await assert.rejects(f.findNext("测试", 20, 38), (e) => e.status === 429);
        assert.equal(f.requests.length, 1, "paging also honors rate limits");
      }
    }
  }
  {
    const f = fixture((u) => {
      assert.equal(u.pathname + u.search, "/user/basic?id=1109");
      return json([profile(1109, "精确 UID")]);
    });
    const observed = (status, rows) => (q, signal) => {
      assert.equal(q, "1109");
      assert.equal(signal.aborted, false);
      return Promise.resolve({ status, rows });
    };
    const groups = await f.find(
      "1109",
      observed(200, [profile(42, "0110939"), profile(1109, "精确 UID")])
    );
    same(readRows(groups), [
      ["UID 精确匹配", "1109", "精确 UID"],
      ["用户名匹配", "42", "0110939"]
    ]);
    assert.equal(groups.partialError, undefined);
    // A fresh native empty response takes precedence over a previous nonempty search.
    same(readRows(await f.find("1109", observed(200, []))), [["UID 精确匹配", "1109", "精确 UID"]]);
    const denied = await f.find("1109", observed(403));
    assert.equal(denied.partialError?.status, 403);
    same(
      f.requests.map((u) => u.pathname),
      ["/user/basic", "/user/basic", "/user/basic"]
    );
  }
  {
    const f = fixture(() => {
      throw Error("unexpected extension request");
    });
    for (const [response, status] of [
      [{ status: 403 }, 403],
      [{ status: 200, rows: null }, undefined],
      [{ invalid: true, status: 200 }, undefined]
    ]) {
      await assert.rejects(
        f.find("没有", () => Promise.resolve(response)),
        (e) => e.status === status && e.scope === "name-search"
      );
    }
    same(readRows(await f.find("没有", () => Promise.resolve({ status: 200, rows: [] }))), []);
    assert.equal(f.requests.length, 0);
  }
  {
    const f = fixture((u) => {
      assert.equal(u.pathname + u.search, "/user/basic?id=1109");
      return json([profile(1109, "精确 UID")]);
    });
    let nativeAttempts = 0;
    const groups = await f.find(
      "1109",
      async () => {
        nativeAttempts++;
        return { networkFailure: true };
      },
      {
        paginate: true,
        retryNativeSearch: async (query, signal) => {
          assert.equal(query, "1109");
          assert.equal(signal.aborted, false);
          nativeAttempts++;
          return { status: 200, rows: [profile(42, "0110939")], count: 2 };
        },
        withRetry: async (run, retry) => {
          await assert.rejects(run, (e) => e.code === "MENTION_NETWORK_FAILURE");
          return retry();
        }
      }
    );
    same(readRows(groups), [
      ["UID 精确匹配", "1109", "精确 UID"],
      ["用户名匹配", "42", "0110939"]
    ]);
    assert.equal(groups.namePage.next, 1);
    assert.equal(nativeAttempts, 2);
    assert.equal(f.requests.length, 1, "retrying native fuzzy does not repeat UID or add a search");
  }
  {
    const f = fixture(
      () => assert.fail("native first page works without an extension session"),
      ""
    );
    const groups = await f.find(
      "有效查询",
      async () => ({ status: 200, rows: [profile(42, "有效查询结果")], count: 10 }),
      { paginate: true }
    );
    assert.equal(groups.namePage.next, null, "no extension session means no extension pagination");
    await assert.rejects(f.find("收款人", null, { paginate: true }));
    assert.equal(f.requests.length, 0);
  }
  {
    const f = fixture((u) => {
      if (u.pathname === "/user/basic") {
        assert.equal(u.search, "?id=1109");
        return json([profile(1109, "UID用户")]);
      }
      if (u.pathname === "/user/search") {
        assert.equal(u.searchParams.get("keyword"), "1109");
        return json({ data: [profile(42, "名含1109"), profile(1109, "UID用户")] });
      }
      assert.equal(u.pathname, "/user/name/1109");
      return noUser();
    });
    const groups = await f.find("1109");
    same(readRows(groups), [
      ["UID 精确匹配", "1109", "UID用户"],
      ["用户名匹配", "42", "名含1109"]
    ]);
    assert.equal(groups.partialError, undefined);
    await f.find("1109");
    assert.equal(f.requests.length, 3, "complete results are cached");
  }
  {
    const f = fixture((u) =>
      u.pathname === "/user/basic" ? json([profile(1109, "UID用户")]) : denied()
    );
    const groups = await f.find("1109");
    same(readRows(groups), [["UID 精确匹配", "1109", "UID用户"]]);
    assert.equal(groups.partialError?.status, 403);
    assert.equal(groups.partialError?.scope, "name-search");
    await f.find("1109");
    assert.equal(
      f.requests.length,
      6,
      "partial authorization errors must not be cached as results"
    );
  }
  for (const empty of [() => json([]), () => new Response(null, { status: 204 })]) {
    const f = fixture((u) => (u.pathname === "/user/search" ? empty() : denied()));
    const groups = await f.find("1109");
    same(readRows(groups), []);
    assert.equal(groups.partialError, undefined, "auxiliary errors do not override empty search");
  }
  for (const [response, status] of [
    [denied, 403],
    [() => json({}, { status: 401 }), 401],
    [() => json({}, { status: 503 }), 503],
    [() => json({ data: null }), undefined],
    [() => json({ data: [], count: 0, errorCode: 5 }), undefined],
    [() => json([profile(5, "")]), undefined],
    [
      () =>
        new Response("<!doctype html><title>WebVPN</title>", {
          status: 403,
          headers: { "Content-Type": "text/html; charset=utf-8" }
        }),
      undefined
    ]
  ]) {
    const f = fixture((u) => (u.pathname === "/user/search" ? response() : noUser()));
    await assert.rejects(f.find("不存在"), (e) => e.status === status && e.scope === "name-search");
  }
  {
    const f = fixture((u) =>
      u.pathname === "/user/search"
        ? json({ data: [{ ...profile(5, "新同学"), photourl: "/avatars/5.webp" }, { id: 6 }] })
        : noUser()
    );
    const groups = await f.find("同学");
    same(readRows(groups), [["用户名匹配", "5", "新同学"]]);
    assert.equal(groups[1][1][0].avatar, "https://www.cc98.org/avatars/5.webp");
    assert.equal(
      groups.partialError?.scope,
      "name-search",
      "some invalid rows are partial results"
    );
  }
  {
    const f = fixture((u) => {
      if (u.pathname === "/user/search") return denied();
      if (u.pathname === "/user/name/Coran") return json(profile(5, "Coran"));
      return noUser();
    });
    const groups = await f.find("Coran");
    same(readRows(groups), [["用户名精确匹配", "5", "Coran"]]);
    assert.equal(groups.partialError?.status, 403);
  }
  {
    const f = fixture((u) => {
      if (u.pathname === "/message/recent-contact-users") return json([{ userId: 5 }]);
      if (u.pathname === "/me/follower") return denied();
      if (u.pathname === "/me/followee") return json([]);
      if (u.pathname === "/user/basic") return json([profile(5, "Coran")]);
      return noUser();
    });
    const groups = await f.find("");
    same(readRows(groups), [["最近私信", "5", "Coran"]]);
    assert.equal(groups.partialError?.status, 403);
    assert.equal(groups.partialError?.scope, "contacts");
  }
  {
    const f = fixture((u) =>
      u.pathname === "/user/search"
        ? new Response(null, { status: 429, headers: { "Retry-After": "60" } })
        : noUser()
    );
    await assert.rejects(f.find("第一条"), (e) => e.status === 429);
    await assert.rejects(f.find("第二条"), (e) => e.status === 429);
    assert.equal(f.requests.filter((u) => u.pathname === "/user/search").length, 1);
  }
  console.log("Mention directory: basic UID profiles, web search pagination and partial failures.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
