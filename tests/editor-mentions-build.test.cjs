// Offline MV3 integration; all users, contacts and search responses are fixtures.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const repo = path.resolve(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(repo, "dist/chrome-mv3"));
const site = "https://www.cc98.org",
  api = "https://api.cc98.org";
const gateway = "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421",
  vpnSite = gateway + "e7e056d22433310830079bab",
  vpnApi = gateway + "f1e748d22433310830079bab";
const people = new Map([
  [1, "bishi"],
  [2, "你好同学"],
  [3, "1号同学"],
  [4, "Coran"],
  [5, "你好"],
  [6, "林同学"]
]);
const user = (id) => ({ id, name: people.get(id) });
// Captured wire shape and pagination, with synthetic identities.
const hits1109 = Array.from({ length: 10 }, (_, i) => ({
  id: 71109 + i,
  name: i === 0 ? "01109同学" : "1109同学" + i
}));
const nativeOverlap = "?native-mention-overlap=1";
const pagedNative = nativeOverlap + "&pagination=native";
const pagedStock = nativeOverlap + "&pagination=stock";
const pagedPriority = nativeOverlap + "&pagination=priority";
const timedPlain = "?mention-debounce=extension";
const timedVpn = "?mention-debounce=webvpn-native";
const wengineMarker = "vpn-12-o2-www.cc98.org";
// Optional: CJS generated from the actual patched upstream UbbEditor + helper.
// Ordinary checkouts still exercise stock behavior without any external fixture.
const patchedFixture = process.env.CC98_NATIVE_PAGING_FIXTURE;
const pagingUid = { id: 1109, name: "UID 1109 精确命中" };
const next1109 = [
  hits1109[0],
  pagingUid,
  ...Array.from({ length: 8 }, (_, i) => ({ id: 81109 + i, name: "1109第二页" + i }))
];
const third1109 = tenUsers("1109第三页", 82100);
const last1109 = tenUsers("1109末页", 82200).slice(0, 8);
const unrelatedContact = { id: 99109, name: "1109但不在搜索结果里的联系人" };
const priorityProfiles = new Map(
  [pagingUid, ...hits1109, ...next1109, unrelatedContact].map((entry) => [entry.id, entry])
);
const firstPreferred = [3, 4, 2, 5, 1, 6].map((i) => hits1109[i]);
const continuationPreferred = [
  hits1109[3],
  hits1109[4],
  next1109[2],
  hits1109[2],
  hits1109[5],
  next1109[4],
  hits1109[1],
  hits1109[6],
  next1109[3]
];
const priorityCatalog = new Map([
  [
    "/message/recent-contact-users",
    [4, 3]
      .map((index, i) => ({
        userId: hits1109[index].id,
        time: "2026-09-0" + (9 - i) + "T12:00:00+08:00"
      }))
      .concat([
        { userId: next1109[2].id, time: "2026-09-06T12:00:00+08:00" },
        { userId: unrelatedContact.id, time: "2026-09-05T12:00:00+08:00" },
        { userId: pagingUid.id, time: "2026-09-04T12:00:00+08:00" }
      ])
  ],
  [
    "/me/followee",
    [hits1109[5], hits1109[3], next1109[4], pagingUid]
      .map((u) => u.id)
      .concat(Array.from({ length: 6 }, (_, i) => 99000 + i))
  ],
  ["/me/follower", [hits1109[6], hits1109[1], hits1109[2], next1109[3], pagingUid].map((u) => u.id)]
]);
function tenUsers(q, base = 72100) {
  return Array.from({ length: 10 }, (_, i) => ({ id: base + i, name: q + "匹配" + i }));
}

// Model the official UbbEditor class at ZJU-CC98/Forum d25e2e4:
// textarea onChange debounces detectAtQuery, fetches a first page, and checks
// the active keyword before placing suggestions in its state and dropdown.
function installNativeMentionFixture(api, makeUpstreamEditor, gatewayMarker) {
  const secondary = document.createElement("div");
  secondary.className = "ubb-editor";
  secondary.innerHTML = '<textarea id="fixture-secondary-native"></textarea>';
  secondary.hidden = true;
  document.body.append(secondary);
  attach(document.querySelector("#native-content"), "forum-editor");
  attach(secondary.querySelector("textarea"), "other-editor");

  function attach(textarea, source) {
    const nativeEditor = textarea.closest(".ubb-editor");
    const createStockEditor = () => ({
      customTextArea: { textarea },
      state: { atActive: false, atQuery: "", atSuggestions: [], atIndex: 0 },
      atTimer: null,
      setState(patch, callback) {
        Object.assign(this.state, typeof patch === "function" ? patch(this.state) : patch);
        nativeEditor.querySelector(".ubb-at-drop")?.remove();
        if (this.state.atActive && this.state.atSuggestions.length) {
          const list = document.createElement("div");
          list.className = "ubb-at-drop";
          for (const user of this.state.atSuggestions) {
            const row = document.createElement("div");
            row.className = "ubb-at-item";
            row.title = user.name;
            const name = document.createElement("div");
            name.className = "ubb-at-name";
            name.textContent = user.name;
            row.append(name);
            list.append(row);
          }
          nativeEditor.append(list);
        }
        callback?.();
      },
      detectAtQuery(value) {
        const match = /@([^@\s[\]]{1,20})$/.exec(value.slice(0, textarea.selectionStart));
        clearTimeout(this.atTimer);
        if (!match) return this.closeAtPanel();
        const keyword = match[1];
        this.setState({ atActive: true, atQuery: keyword, atIndex: 0, atSuggestions: [] });
        this.atTimer = setTimeout(() => this.fetchAtSuggestions(keyword), 300);
      },
      async fetchAtSuggestions(keyword) {
        try {
          // The real helper awaits formAuthorizeHeader before fetch. Interleave
          // one same-keyword request from a second UBB during this wait.
          if (keyword === "1109") await Promise.resolve();
          if (keyword === "异步" && source === "forum-editor")
            await new Promise((resolve) => setTimeout(resolve, 120));
          const response = await fetch(
            api +
              "/user/search?" +
              (gatewayMarker ? gatewayMarker + "&" : "") +
              "keyword=" +
              encodeURIComponent(keyword) +
              "&from=0&size=10",
            {
              headers: {
                Authorization: "Bearer offline-fixture",
                "X-Fixture-Request-Source": source
              }
            }
          );
          const payload = await response.json();
          if (this.state.atActive && this.state.atQuery === keyword)
            this.setState({ atSuggestions: Array.isArray(payload?.data) ? payload.data : [] });
        } catch {
          if (this.state.atActive && this.state.atQuery === keyword)
            this.setState({ atSuggestions: [] });
        }
      },
      closeAtPanel() {
        this.setState({ atActive: false, atQuery: "", atSuggestions: [], atIndex: 0 });
      }
    });
    const editor = makeUpstreamEditor
      ? makeUpstreamEditor({
          textarea,
          formAuthorizeHeader: async () => ({ Authorization: "Bearer offline-fixture" }),
          cc98Fetch: (relativePath, init) => {
            const headers = new Headers(init?.headers);
            headers.set("X-Fixture-Request-Source", source);
            return fetch(api + relativePath, { ...init, headers });
          }
        })
      : createStockEditor();
    const fiber = { return: { stateNode: editor } };
    nativeEditor.__reactFiber$fixture = fiber;
    textarea.__reactFiber$fixture = fiber;
    textarea.addEventListener("input", () => {
      if (editor.onChange) editor.onChange(textarea.value);
      else editor.detectAtQuery(textarea.value);
    });
  }
}

async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + extension, "--disable-extensions-except=" + extension],
    viewport: { width: 1200, height: 900 }
  });
  let releasePriorityLists;
  const priorityGate = new Promise((resolve) => {
    releasePriorityLists = resolve;
  });
  try {
    await ctx.setOffline(true);
    const requests = [];
    const extensionPageOffsets = [];
    const vpnQueries = [];
    const overlapRequests = [];
    const pagedRequests = [];
    const timedRequests = [];
    const initialRetries = [];
    const priorityLookups = new Set();
    let failFollowers = true;
    const html = (await fs.readFile(path.join(__dirname, "vote-editor.html"), "utf8"))
      .replace(/<script src="\/src\/[^"]+"><\/script>/g, "")
      .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "");
    const vpnHtml = html
      .replace(
        '<span class="topBarUserName">测试用户</span>',
        '<div class="topBarUserInfo"><div class="topBarUserName">测试用户</div></div>'
      )
      .replace(
        "</body>",
        `<script>
        const nativeMenu = { handleMouseEvent(){}, logOff(){},
          props: { showCardUser: true, userInfo: {id: 12345, name: "测试用户"} } };
        document.querySelector(".topBarUserName").__reactFiber$fixture = {return: {stateNode: nativeMenu}};
      </script></body>`
      );
    const installFixture = (factory = "", documentHtml = html, endpoint = api, marker = "") =>
      documentHtml.replace(
        "</body>",
        "<script>(" +
          installNativeMentionFixture.toString() +
          ")(" +
          JSON.stringify(endpoint) +
          "," +
          (factory ? "(" + factory + ")" : "null") +
          "," +
          JSON.stringify(marker) +
          ")</script></body>"
      );
    const overlapHtml = installFixture();
    const pagedHtml = patchedFixture ? installFixture(require(path.resolve(patchedFixture))) : null;
    await ctx.route("**/*", async (route) => {
      const raw = route.request().url();
      const onVpn = raw.startsWith(vpnApi + "/");
      const u = new URL(onVpn ? api + raw.slice(vpnApi.length) : raw);
      if (u.protocol === "chrome-extension:") return route.continue();
      if (u.href === site + "/editor/postVoteTopic/758")
        return route.fulfill({ contentType: "text/html", body: html });
      if (u.href === site + "/editor/postVoteTopic/758" + timedPlain)
        return route.fulfill({ contentType: "text/html", body: html });
      if (u.href === site + "/editor/postVoteTopic/758" + nativeOverlap)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: overlapHtml });
      if (
        u.href === site + "/editor/postVoteTopic/758" + pagedStock ||
        u.href === site + "/editor/postVoteTopic/758" + pagedPriority
      )
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: overlapHtml });
      if (pagedHtml && u.href === site + "/editor/postVoteTopic/758" + pagedNative)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: pagedHtml });
      if (u.href === vpnSite + "/editor/postVoteTopic/758")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: vpnHtml });
      if (u.href === vpnSite + "/editor/postVoteTopic/758" + timedVpn)
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: installFixture("", vpnHtml, vpnApi, wengineMarker)
        });
      if (u.pathname.endsWith("/tests/fixtures/native-forum.css"))
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (u.origin !== api) return route.abort();
      const frameUrl = route.request().frame().url();
      const timed = frameUrl.endsWith(timedPlain)
        ? "plain"
        : frameUrl.endsWith(timedVpn)
          ? "vpn"
          : "";
      if (
        timed &&
        (u.pathname === "/user/basic" ||
          u.pathname.startsWith("/user/name/") ||
          u.pathname === "/user/search")
      ) {
        const keyword =
          u.searchParams.get("keyword") ??
          u.searchParams.get("id") ??
          decodeURIComponent(u.pathname.slice(11));
        const from = Number(u.searchParams.get("from") || 0);
        const native = route.request().headers()["x-fixture-request-source"] === "forum-editor";
        const marked =
          u.searchParams.has(wengineMarker) && u.searchParams.get(wengineMarker) === "";
        timedRequests.push({
          timed,
          keyword,
          from,
          native,
          marked,
          path: u.pathname,
          at: Date.now()
        });
        if (u.pathname === "/user/basic") return route.fulfill({ json: [] });
        if (u.pathname.startsWith("/user/name/")) return route.fulfill({ status: 404, json: {} });
        if (timed === "vpn") {
          if (!onVpn || (from === 0 && (!native || !marked)) || (from === 10 && (native || marked)))
            return route.fulfill({ status: 403, json: {} });
          return route.fulfill({
            json: {
              data: from === 0 ? tenUsers(keyword, 82270) : [{ id: 82299, name: "2468后续候选" }],
              count: 11,
              from,
              size: 10,
              errorCode: 0
            }
          });
        }
        if (keyword === "1") await new Promise((resolve) => setTimeout(resolve, 650));
        return route.fulfill({
          json: {
            data: [{ id: 99109, name: keyword === "1" ? "单独1迟到" : keyword + "命中" }],
            count: 1,
            from,
            size: 10,
            errorCode: 0
          }
        });
      }
      const pagination = frameUrl.endsWith(pagedNative)
        ? "native"
        : frameUrl.endsWith(pagedStock)
          ? "stock"
          : frameUrl.endsWith(pagedPriority)
            ? "priority"
            : "";
      if (pagination === "priority" && priorityCatalog.has(u.pathname)) {
        const from = Number(u.searchParams.get("from") || 0);
        priorityLookups.add(u.pathname + "@" + from);
        await priorityGate;
        return route.fulfill({
          json:
            from === 0
              ? priorityCatalog.get(u.pathname)
              : u.pathname === "/me/followee" && from === 10
                ? [hits1109[2].id]
                : []
        });
      }
      if (pagination) {
        if (u.pathname === "/user/basic")
          return route.fulfill({
            json:
              pagination === "priority"
                ? u.searchParams
                    .getAll("id")
                    .map(Number)
                    .map((id) => priorityProfiles.get(id))
                    .filter(Boolean)
                : u.search === "?id=1109"
                  ? [pagingUid]
                  : []
          });
        if (u.pathname.startsWith("/user/name/")) return route.fulfill({ status: 400, json: {} });
        if (u.pathname === "/user/search") {
          const q = u.searchParams.get("keyword");
          const from = Number(u.searchParams.get("from"));
          const size = Number(u.searchParams.get("size"));
          const headers = route.request().headers();
          const source = headers["x-fixture-request-source"];
          pagedRequests.push({
            pagination,
            q,
            from,
            size,
            source,
            userAgent: headers["user-agent"],
            authorization: headers.authorization
          });
          assert.equal(size, 10, "each pagination request has exactly 10 slots");
          // Page zero must still be the native request. A patched owner handles
          // its own continuation; stock can only use the ordinary web session.
          const expectedSource = from === 0 || pagination === "native" ? "forum-editor" : undefined;
          if (source !== expectedSource) return route.fulfill({ status: 403, json: {} });
          if (from !== 0 && from !== 10 && from !== 20 && from !== 30)
            return route.fulfill({ status: 400, json: {} });
          if (from === 10 && ["分页受限", "持续受限", "迟到分页"].includes(q)) {
            const attempts = pagedRequests.filter(
              (request) =>
                request.pagination === pagination && request.q === q && request.from === from
            ).length;
            if (attempts <= (q === "持续受限" ? 2 : 1))
              return route.fulfill({ status: 403, json: {} });
            if (q !== "迟到分页") {
              return route.fulfill({
                json: {
                  data: [{ id: 82380, name: q + "重试命中" }],
                  count: 11,
                  from,
                  size,
                  errorCode: 0
                }
              });
            }
          }
          if ((q === "1109" || q === "迟到分页") && from === 10)
            await new Promise((resolve) => setTimeout(resolve, 650));
          const rows =
            q === "1109"
              ? from === 0
                ? hits1109
                : from === 10
                  ? next1109
                  : from === 20
                    ? third1109
                    : last1109
              : q === "新查询"
                ? [{ id: 72300, name: "新查询唯一候选" }]
                : from === 0
                  ? tenUsers(q)
                  : q === "空续页"
                    ? []
                    : tenUsers(q + "后页", 72200);
          return route.fulfill({
            json: { data: rows, count: q === "新查询" ? 1 : 38, from, size, errorCode: 0 }
          });
        }
      }
      if (
        frameUrl.endsWith(nativeOverlap) &&
        (u.pathname === "/user/search" || u.pathname.startsWith("/user/name/"))
      ) {
        const source = route.request().headers()["x-fixture-request-source"];
        const native = source === "forum-editor";
        const keyword = u.searchParams.get("keyword") ?? decodeURIComponent(u.pathname.slice(11));
        overlapRequests.push({ kind: u.pathname, keyword, source });
        if (u.pathname.startsWith("/user/name/")) return route.fulfill({ status: 400, json: {} });
        if (source === "other-editor")
          return route.fulfill({ json: { data: [{ id: 814, name: keyword + "其他编辑器" }] } });
        if (!native || keyword === "禁止") return route.fulfill({ status: 403, json: {} });
        if (["原站可重试", "原站暂断", "原站取消"].includes(keyword)) {
          const attempts = overlapRequests.filter((request) => request.keyword === keyword);
          if (attempts.length === 1)
            return keyword === "原站暂断"
              ? route.abort("failed")
              : route.fulfill({ status: 403, json: {} });
          return route.fulfill({
            json: {
              data: [{ id: 82412, name: keyword + "命中" }],
              count: 1,
              from: 0,
              size: 10,
              errorCode: 0
            }
          });
        }
        if (keyword === "旧人") await new Promise((resolve) => setTimeout(resolve, 1100));
        if (keyword === "同词") await new Promise((resolve) => setTimeout(resolve, 500));
        const rows =
          keyword === "1109"
            ? hits1109
            : keyword === "旧人"
              ? [{ id: 812, name: "旧人不应出现" }]
              : keyword === "新人"
                ? [{ id: 813, name: "新人应出现" }]
                : keyword === "同词"
                  ? [{ id: 815, name: "同词本编辑器" }]
                  : keyword === "异步"
                    ? [{ id: 816, name: "异步本编辑器" }]
                    : [];
        return route.fulfill({
          json: {
            data: rows,
            count: rows.length,
            from: 0,
            size: 10,
            errorCode: 0
          }
        });
      }
      let data,
        status = 200;
      if (u.pathname === "/message/recent-contact-users")
        data = [
          { userId: 2, time: "2026-01-01" },
          { userId: 4, time: "2026-02-01" }
        ];
      else if (u.pathname === "/me/followee") data = [2, 3];
      else if (u.pathname === "/me/follower") {
        status = failFollowers ? 503 : 200;
        data = failFollowers ? {} : [4, 6];
      } else if (u.pathname === "/user/basic") {
        const ids = u.searchParams.getAll("id").map(Number);
        if (ids.length === 1 && ids[0] === 403) status = 403;
        if (ids.length === 1 && ids[0] === 11) status = 400;
        data = ids.flatMap((id) =>
          id === 1110 ? [{ id, name: "按 UID 找到的用户" }] : people.has(id) ? [user(id)] : []
        );
      } else if (decodeURIComponent(u.pathname) === "/user/name/你好") data = user(5);
      else if (decodeURIComponent(u.pathname) === "/user/name/单独命中")
        data = { id: 13, name: "单独命中" };
      else if (u.pathname.startsWith("/user/name/")) {
        status = 404;
        data = null;
      } else if (u.pathname === "/user/search") {
        assert.equal(route.request().method(), "GET");
        const q = u.searchParams.get("keyword");
        const offset = u.searchParams.get("from");
        if (!onVpn && q === "仅扩展翻页") {
          assert(["0", "10"].includes(offset), "only the fixture's two offsets are valid");
          extensionPageOffsets.push(Number(offset));
        } else {
          assert.equal(offset, "0", "only the pagination fixture should request another page");
        }
        assert.equal(u.searchParams.get("size"), "10");
        if (onVpn) {
          vpnQueries.push(q);
          assert.equal(route.request().headers().authorization, undefined);
        }
        const rows =
          q === "404"
            ? [{ id: 14, name: "404同学" }]
            : [...people]
                .filter(([, n]) => n.toLowerCase().includes(q.toLowerCase()))
                .map(([id]) => user(id));
        data = { count: rows.length, data: rows };
        if (q === "1109") {
          assert.equal(u.search, "?keyword=1109&from=0&size=10");
          data = { data: hits1109, count: 38, from: 0, size: 10, extra: null, errorCode: 0 };
        }
        if (q === "11") status = 403;
        if (q === "可重试" || q === "1110") {
          initialRetries.push({ q, url: u.href, auth: route.request().headers().authorization });
          const attempts = initialRetries.filter((request) => request.q === q).length;
          if (attempts <= (q === "可重试" ? 3 : 1)) status = 403;
          else
            data = {
              count: 1,
              data: [{ id: 82401, name: q === "可重试" ? "可重试命中" : "1110重试命中" }]
            };
        }
        if (q === "仅扩展翻页") {
          const from = Number(offset);
          data = {
            count: 11,
            from,
            data: from === 0 ? tenUsers(q) : [{ id: 82460, name: q + "后页" }]
          };
        }
        if (q === "你好") data = { count: 11, data: [user(2)] };
        if (["失联", "单独命中", "号同"].includes(q)) {
          status = 503;
          data = {};
        }
        if (q === "空响应") return route.fulfill({ status: 204 });
        if (q === "不准查询") status = 403;
        if (q === "服务故障")
          return route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<html><title>Service unavailable</title></html>"
          });
        if (q === "重登") status = 401;
        if (q === "限速") status = 429;
        requests.push(q);
        if (q === "延迟") await new Promise((r) => setTimeout(r, 500));
      } else return route.abort();
      return route.fulfill({ status, json: data });
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "dark"
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: "测试用户" }
      })
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => {
      localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}');
      localStorage.setItem("accessToken", "str-Bearer offline-fixture");
    });
    await page.goto(site + "/editor/postVoteTopic/758");
    const visual = page.locator(".cc98-rebuild-dual-ubb-visual").first(),
      source = page.locator(".cc98-rebuild-dual-ubb-source").first();
    const text = page.locator("#native-content"),
      list = page.getByRole("listbox", { name: "提及用户" });
    await source.waitFor();
    // The offline fixture remounts the shell during its startup sync.
    await page.waitForTimeout(2200);
    const names = () => list.locator(".mention-name").allTextContents();
    async function ready(name) {
      await list.locator(".mention-name").filter({ hasText: name }).first().waitFor();
    }
    async function verify(value) {
      await page.waitForFunction(
        (v) => document.querySelector("#native-content").value === v,
        value
      );
    }
    async function write(el, value) {
      await el.fill("");
      await el.focus();
      await page.keyboard.insertText(value);
    }
    await write(visual, "@");
    await ready("1号同学");
    assert.deepEqual(await names(), ["Coran", "你好同学", "1号同学"]);
    await page.keyboard.press("Escape");
    failFollowers = false;
    await write(visual, "@");
    await ready("林同学");
    assert.deepEqual(await names(), ["Coran", "你好同学", "1号同学", "林同学"]);
    assert.deepEqual(await list.locator(".mention-heading").allTextContents(), [
      "最近私信",
      "我的关注",
      "我的粉丝"
    ]);
    if (process.env.CC98_MENTION_PREVIEW)
      await page.screenshot({ path: process.env.CC98_MENTION_PREVIEW });
    await list.getByRole("option").filter({ hasText: "Coran" }).click();
    await verify("@Coran ");
    assert.equal(await list.count(), 0);
    // Set a caret in the middle, not at the end; exercise keyboard insertion and source rehighlight.
    await write(source, "1234后文");
    await source.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const at = walker.currentNode.data.indexOf("后文");
        if (at >= 0) {
          getSelection().collapse(walker.currentNode, at);
          return;
        }
      }
      throw Error("Source text not found");
    });
    await page.keyboard.insertText("@1");
    await ready("1号同学");
    assert.deepEqual(await names(), ["bishi", "1号同学"]);
    await page.keyboard.press("Enter");
    await verify("1234@bishi 后文");
    assert((await visual.textContent()).includes("后文"));
    await write(visual, "1234 @你好");
    await list.getByRole("group", { name: "优先匹配" }).getByText("你好同学").waitFor();
    assert.deepEqual(await names(), ["你好同学", "你好"]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await verify("1234 @你好 ");
    await write(source, "下区 @你好");
    await ready("你好同学");
    await list.getByRole("option").filter({ hasText: "你好同学" }).click();
    await verify("下区 @你好同学 ");
    await write(source, "@404");
    await ready("404同学");
    await page.keyboard.press("Escape");
    assert.equal(await list.count(), 0);
    await write(source, "1234 @ Coran");
    await verify("1234 @ Coran");
    assert.equal(await list.count(), 0);
    await write(source, "@");
    await ready("Coran");
    await source.dispatchEvent("compositionstart");
    const notConsumed = await source.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          cancelable: true,
          bubbles: true
        })
      )
    );
    assert(notConsumed);
    assert.equal(await text.inputValue(), "@");
    await page.keyboard.insertText("你好");
    await source.dispatchEvent("compositionend");
    await ready("你好同学");
    await page.keyboard.press("Escape");
    await write(source, "@延迟");
    await page.waitForRequest((req) => new URL(req.url()).searchParams.get("keyword") === "延迟");
    await write(visual, "@1");
    await ready("bishi");
    await page.waitForTimeout(550);
    assert.deepEqual(await names(), ["bishi", "1号同学"]);
    await write(visual, "@失联");
    await list.getByText("未能取得用户列表，可继续手动输入").waitFor();
    await page.keyboard.insertText(" 测试");
    await verify("@失联 测试");
    assert.equal(await list.count(), 0);
    assert(requests.includes("你好") && !requests.includes(" Coran"));
    await write(source, "@Cor");
    await ready("Coran");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("手动输入");
    await verify("@Cor\n手动输入");
    await write(visual, "@单独命中");
    await ready("单独命中");
    await page.keyboard.press("Enter");
    await verify("@单独命中 ");
    await write(source, "@号同");
    await ready("1号同学");
    assert.deepEqual(await names(), ["1号同学"]);
    await list.getByText("用户名模糊查询暂不可用").waitFor();
    await write(source, "@没有这个人");
    await list.getByText("没有匹配的用户").waitFor();
    await write(source, "@空响应");
    await list.getByText("没有匹配的用户").waitFor();
    await write(source, "@不准查询");
    await list.getByText("当前查询未获授权").waitFor();
    await write(source, "@可重试");
    await list.getByText("当前查询未获授权").waitFor();
    await page.waitForTimeout(250);
    assert.equal(initialRetries.filter(({ q }) => q === "可重试").length, 2);
    const retryFirst = list.getByRole("button", { name: /重试/ });
    await retryFirst.waitFor();
    const thirdDenial = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/user/search" && url.searchParams.get("keyword") === "可重试";
    });
    await page.keyboard.down("Alt");
    try {
      await page.keyboard.down("Enter");
      assert.equal((await thirdDenial).status(), 403);
      await retryFirst.waitFor();
      // Holding Enter produces a repeated keydown rather than a new explicit action.
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
      await page.keyboard.up("Alt");
    }
    await page.waitForTimeout(250);
    assert.equal(initialRetries.filter(({ q }) => q === "可重试").length, 3);
    await retryFirst.click();
    await ready("可重试命中");
    const repeatedInitialRequest = initialRetries.filter(({ q }) => q === "可重试");
    assert.deepEqual(repeatedInitialRequest, Array(4).fill(repeatedInitialRequest[0]));
    assert.equal(repeatedInitialRequest[0].auth, "Bearer offline-fixture");
    await list.getByRole("option").filter({ hasText: "可重试命中" }).click();
    await verify("@可重试命中 ");
    await write(source, "@403");
    await list.getByText("没有匹配的用户").waitFor();
    await write(source, "@11");
    await list.getByText("当前查询未获授权").waitFor();
    await page.keyboard.type("09");
    await ready("01109同学");
    assert.deepEqual(
      await names(),
      hits1109.map((u) => u.name)
    );
    await list.getByText("已加载 10 / 38 条匹配").waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await verify("@1109同学1 ");
    await write(visual, "@1110");
    await ready("按 UID 找到的用户");
    await ready("1110重试命中");
    assert.deepEqual(await names(), ["按 UID 找到的用户", "1110重试命中"]);
    await write(source, "@仅扩展翻页");
    await ready("仅扩展翻页匹配9");
    await list.getByText("已加载 10 / 11 条匹配").waitFor();
    await page.waitForTimeout(350);
    assert.deepEqual(extensionPageOffsets, [0], "no second page before the user scrolls");
    await list.evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight;
    });
    await ready("仅扩展翻页后页");
    assert.deepEqual(extensionPageOffsets, [0, 10], "scroll requests exactly the next page");
    await write(source, "@服务故障");
    await list.getByText("未能取得用户列表，可继续手动输入").waitFor();
    await write(visual, "@重登");
    await list.getByText("登录状态已失效，请重新登录 CC98").waitFor();
    await write(visual, "@限速");
    await list.getByText("查询过于频繁，请稍后再试").waitFor();
    await write(visual, "@限速后");
    await list.getByText("查询过于频繁，请稍后再试").waitFor();
    assert(!requests.includes("限速后"), "respect the API cooldown");
    const vpn = await ctx.newPage();
    vpn.setDefaultTimeout(7000);
    await vpn.addInitScript(() => {
      window.mentionPrompts = [];
      new MutationObserver(() => {
        const prompt = document.querySelector("#cc98-editor-mention-picker .mention-status");
        if (prompt) window.mentionPrompts.push(prompt.textContent);
      }).observe(document, { subtree: true, childList: true });
    });
    await vpn.goto(vpnSite + "/editor/postVoteTopic/758");
    const upper = vpn.locator(".cc98-rebuild-dual-ubb-visual").first();
    const lower = vpn.locator(".cc98-rebuild-dual-ubb-source").first();
    const vpnList = vpn.getByRole("listbox", { name: "提及用户" });
    await lower.waitFor();
    await vpn.waitForTimeout(2200);
    for (const edit of [upper, lower]) {
      await edit.fill("");
      await edit.focus();
      await vpn.keyboard.insertText("@同学");
      const row = vpnList.getByRole("option").filter({ hasText: "你好同学" });
      await row.click();
      await vpn.waitForFunction(
        () => document.querySelector("#native-content").value === "@你好同学 "
      );
    }
    assert(
      !(await vpn.evaluate(() => window.mentionPrompts)).includes("登录 CC98 后可选择用户"),
      "a signed-in WebVPN session must not flash a guest prompt while resolving"
    );
    assert(vpnQueries.includes("同学"), "WebVPN used the proxied forum API");
    const paired = await ctx.newPage();
    paired.setDefaultTimeout(7000);
    await paired.addInitScript(() => {
      window.fixtureMentionNames = new Set();
      new MutationObserver(() => {
        for (const name of document.querySelectorAll("#cc98-editor-mention-picker .mention-name"))
          window.fixtureMentionNames.add(name.textContent);
      }).observe(document, { subtree: true, childList: true });
    });
    await paired.goto(site + "/editor/postVoteTopic/758" + nativeOverlap);
    const pairedUpper = paired.locator(".cc98-rebuild-dual-ubb-visual").first();
    const pairedLower = paired.locator(".cc98-rebuild-dual-ubb-source").first();
    const pairedList = paired.getByRole("listbox", { name: "提及用户" });
    const secondary = paired.locator("#fixture-secondary-native");
    async function pairedWrite(editor, value) {
      await editor.fill("");
      await editor.focus();
      await paired.keyboard.insertText(value);
    }
    await pairedLower.waitFor();
    await paired.waitForTimeout(2200);
    const response1109 = paired.waitForResponse(
      (response) =>
        new URL(response.url()).searchParams.get("keyword") === "1109" &&
        response.request().headers()["x-fixture-request-source"] === "forum-editor"
    );
    await pairedWrite(pairedUpper, "@1109");
    assert.equal(
      (await response1109).status(),
      200,
      "the forum itself successfully looked up 1109"
    );
    await pairedList.getByRole("option", { name: /01109同学/ }).click();
    await paired.waitForFunction(
      () => document.querySelector("#native-content").value === "@01109同学 "
    );
    assert.deepEqual(
      overlapRequests.filter((request) => request.keyword === "1109"),
      [{ kind: "/user/search", keyword: "1109", source: "forum-editor" }]
    );
    await pairedWrite(pairedLower, "@空匹配");
    await pairedList.getByText("没有匹配的用户").waitFor();
    assert.deepEqual(
      overlapRequests.filter(({ keyword }) => keyword === "空匹配").map(({ source }) => source),
      ["forum-editor"]
    );
    await pairedWrite(pairedLower, "@禁止");
    await pairedList.getByText("当前查询未获授权").waitFor();
    assert.deepEqual(
      overlapRequests.filter(({ keyword }) => keyword === "禁止").map(({ source }) => source),
      ["forum-editor", "forum-editor"],
      "persistent 403 stops after one automatic retry"
    );
    await pairedWrite(pairedLower, "@原站可重试");
    await pairedList.getByRole("option", { name: /原站可重试命中/ }).click();
    await paired.waitForFunction(
      () => document.querySelector("#native-content").value === "@原站可重试命中 "
    );
    assert.deepEqual(
      overlapRequests.filter(({ keyword }) => keyword === "原站可重试"),
      Array.from({ length: 2 }, () => ({
        kind: "/user/search",
        keyword: "原站可重试",
        source: "forum-editor"
      })),
      "a native first-page retry did not switch transport or launch extra queries"
    );
    await pairedWrite(pairedUpper, "@原站暂断");
    await pairedList.getByRole("option", { name: /原站暂断命中/ }).waitFor();
    assert.deepEqual(
      overlapRequests.filter(({ keyword }) => keyword === "原站暂断").map(({ source }) => source),
      ["forum-editor", "forum-editor"],
      "confirmed network failure retries the same official query only once"
    );
    await pairedWrite(pairedUpper, "@原站取消");
    await pairedList.getByText("正在重试…").waitFor();
    await paired.keyboard.press("Escape");
    await paired.waitForTimeout(350);
    assert.deepEqual(
      overlapRequests.filter(({ keyword }) => keyword === "原站取消").map(({ source }) => source),
      ["forum-editor"],
      "closing the picker cancels the scheduled retry"
    );
    await pairedWrite(pairedLower, "@旧人");
    await paired.waitForRequest((req) => new URL(req.url()).searchParams.get("keyword") === "旧人");
    await pairedWrite(pairedLower, "@新人");
    await pairedList.getByRole("option", { name: /新人应出现/ }).waitFor();
    await paired.waitForTimeout(1150);
    assert.equal(await pairedList.getByText("旧人不应出现").count(), 0);
    assert.equal(await pairedList.getByText("新人应出现").count(), 1);
    await pairedWrite(pairedLower, "前文X后文 @另一个");
    await pairedLower.evaluate((node) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const pos = walker.currentNode.data.indexOf("后文");
        if (pos < 0) continue;
        getSelection().collapse(walker.currentNode, pos);
        return;
      }
      throw Error("Could not place test caret before the second half of the source");
    });
    await paired.keyboard.insertText("@同词");
    await secondary.evaluate((node) => {
      node.value = "@同词";
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    try {
      await pairedList.getByRole("option", { name: /同词本编辑器/ }).waitFor();
    } catch (cause) {
      throw new Error(
        "Same-keyword overlap: " +
          JSON.stringify(overlapRequests.filter((request) => request.keyword === "同词")) +
          "; status " +
          (await pairedList.locator(".mention-status").allTextContents()).join(" / "),
        { cause }
      );
    }
    assert.equal(
      await paired.evaluate(() => window.fixtureMentionNames.has("同词其他编辑器")),
      false,
      "a same-keyword response from a different UBB instance never becomes a candidate"
    );
    await paired.keyboard.press("Enter");
    await paired.waitForFunction(
      () => document.querySelector("#native-content").value === "前文X@同词本编辑器 后文 @另一个"
    );
    const asyncResponses = ["other-editor", "forum-editor"].map((source) =>
      paired.waitForResponse(
        (res) =>
          new URL(res.url()).searchParams.get("keyword") === "异步" &&
          res.request().headers()["x-fixture-request-source"] === source
      )
    );
    await pairedWrite(pairedUpper, "@异步");
    await secondary.evaluate((node) => {
      node.value = "@异步";
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const response of await Promise.all(asyncResponses)) assert.equal(response.status(), 200);
    assert.deepEqual(
      overlapRequests
        .filter((request) => request.keyword === "异步")
        .map((request) => request.source),
      ["other-editor", "forum-editor"],
      "the separate editor sends its request first while the focused UBB awaits authorization"
    );
    await paired.waitForFunction(() => {
      const picker = document.querySelector("#cc98-editor-mention-picker");
      return (
        picker?.querySelector('[role="option"]')?.textContent.includes("异步本编辑器") ||
        picker?.querySelector(".mention-status")?.textContent.includes("未能取得用户列表")
      );
    });
    assert.equal(
      await paired.evaluate(() => window.fixtureMentionNames.has("异步其他编辑器")),
      false,
      "a request starting during another UBB's authorization wait is never attributed to it"
    );
    for (const kind of pagedHtml ? ["stock", "native"] : ["stock"]) {
      const paging = await ctx.newPage();
      paging.setDefaultTimeout(7000);
      await paging.goto(
        site + "/editor/postVoteTopic/758" + (kind === "native" ? pagedNative : pagedStock)
      );
      const webUserAgent = await paging.evaluate(() => navigator.userAgent);
      const pagingUpper = paging.locator(".cc98-rebuild-dual-ubb-visual").first();
      const pagingLower = paging.locator(".cc98-rebuild-dual-ubb-source").first();
      const pagingList = paging.getByRole("listbox", { name: "提及用户" });
      const pagingOptions = pagingList.getByRole("option");
      const pagingOption = (name) =>
        pagingList.locator(".mention-name").filter({ hasText: new RegExp("^" + name + "$") });
      const traffic = (q) => pagedRequests.filter((row) => row.pagination === kind && row.q === q);
      const offsets = (q) => traffic(q).map((row) => row.from);
      async function typePaged(editor, q) {
        await editor.fill("");
        await editor.focus();
        await paging.keyboard.insertText("@" + q);
      }
      const waitOffset = (q, from, kind = "request") => {
        const matches = (message) => {
          const url = new URL(message.url());
          return (
            url.pathname === "/user/search" &&
            url.searchParams.get("keyword") === q &&
            url.searchParams.get("from") === String(from)
          );
        };
        return kind === "request"
          ? paging.waitForRequest(matches)
          : paging.waitForResponse(matches);
      };
      async function scrollPagingBottom(burst = false) {
        await pagingList.evaluate((node, repeat) => {
          if (node.scrollHeight <= node.clientHeight)
            throw Error("Candidate list is not scrollable");
          node.scrollTop = node.scrollHeight;
          if (repeat) for (let i = 0; i < 8; i++) node.dispatchEvent(new Event("scroll"));
        }, burst);
      }
      await pagingLower.waitFor();
      await paging.waitForTimeout(2200);
      await typePaged(pagingUpper, "1109");
      await pagingOption(hits1109.at(-1).name).waitFor();
      assert.equal(
        await pagingOptions.count(),
        11,
        "first page has ten fuzzy hits and one exact UID"
      );
      assert.equal(await pagingList.locator(".mention-name").first().textContent(), pagingUid.name);
      assert.deepEqual(offsets("1109"), [0], "no speculative fetch beyond the first page");
      const secondPageRequest = waitOffset("1109", 10);
      await scrollPagingBottom();
      await secondPageRequest;
      await scrollPagingBottom(true);
      await pagingOption(next1109.at(-1).name).waitFor();
      assert.deepEqual(offsets("1109"), [0, 10], "one request when scroll repeats during loading");
      assert.equal(
        await pagingOptions.count(),
        19,
        "duplicates and the extra UID are not appended"
      );
      assert.equal(await pagingOption(hits1109[0].name).count(), 1);
      const thirdPageRequest = waitOffset("1109", 20);
      await scrollPagingBottom();
      await thirdPageRequest;
      await pagingOption(third1109.at(-1).name).waitFor();
      assert.equal(await pagingOptions.count(), 29);
      const lastPageRequest = waitOffset("1109", 30);
      await scrollPagingBottom();
      await lastPageRequest;
      await pagingOption(last1109.at(-1).name).waitFor();
      assert.equal(
        await pagingOptions.count(),
        37,
        "38 raw matches, two duplicated IDs, one exact UID"
      );
      await scrollPagingBottom(true);
      await paging.waitForTimeout(450);
      assert.deepEqual(
        offsets("1109"),
        [0, 10, 20, 30],
        "the short final page terminates pagination"
      );
      assert.deepEqual(
        traffic("1109").map((row) => row.source),
        kind === "native"
          ? ["forum-editor", "forum-editor", "forum-editor", "forum-editor"]
          : ["forum-editor", undefined, undefined, undefined],
        "the forum owns page zero, and its native continuation takes precedence over the web fallback"
      );
      for (const row of traffic("1109")) {
        assert.equal(row.userAgent, webUserAgent, "no substituted user agent for later pages");
        assert.equal(
          row.authorization,
          "Bearer offline-fixture",
          "same web account for every page"
        );
      }
      if (kind === "stock" && process.env.CC98_MENTION_STOCK_PREVIEW)
        await pagingList.screenshot({ path: process.env.CC98_MENTION_STOCK_PREVIEW });
      await pagingOption(last1109.at(-1).name).click();
      await paging.waitForFunction(
        (expected) => document.querySelector("#native-content").value === expected,
        "@" + last1109.at(-1).name + " "
      );

      await typePaged(pagingUpper, "空续页");
      await pagingOption("空续页匹配9").waitFor();
      const emptyPageResponse = waitOffset("空续页", 10, "response");
      await scrollPagingBottom();
      assert.equal((await emptyPageResponse).status(), 200);
      await scrollPagingBottom(true);
      await paging.waitForTimeout(450);
      assert.deepEqual(offsets("空续页"), [0, 10], "an empty page terminates pagination");
      assert.equal(await pagingOptions.count(), 10, "empty later page keeps previous candidates");

      await typePaged(pagingLower, "分页受限");
      await pagingOption("分页受限匹配9").waitFor();
      const deniedPageResponse = waitOffset("分页受限", 10, "response");
      await scrollPagingBottom();
      assert.equal((await deniedPageResponse).status(), 403);
      assert.equal(await pagingOptions.count(), 10, "403 does not remove prior-page candidates");
      await scrollPagingBottom(true);
      await pagingOption("分页受限重试命中").waitFor();
      assert.equal(await pagingOptions.count(), 11, "retry appends without replacing prior rows");
      assert.equal(await pagingOption("分页受限匹配0").count(), 1);
      assert.deepEqual(offsets("分页受限"), [0, 10, 10], "retry preserves the rejected offset");
      const [, failed, retried] = traffic("分页受限");
      assert.deepEqual(retried, failed, "retry uses the same web account and transport");
      assert.equal(retried.authorization, "Bearer offline-fixture");
      await pagingOption("分页受限重试命中").click();
      await paging.waitForFunction(
        () => document.querySelector("#native-content").value === "@分页受限重试命中 "
      );

      await typePaged(pagingLower, "持续受限");
      await pagingOption("持续受限匹配9").waitFor();
      await scrollPagingBottom();
      await pagingList.getByText("后续结果未获授权").waitFor();
      await scrollPagingBottom(true);
      await paging.waitForTimeout(350);
      assert.deepEqual(offsets("持续受限"), [0, 10, 10], "the page retry stops after one denial");
      if (kind === "stock" && process.env.CC98_MENTION_RETRY_PREVIEW)
        await pagingList.screenshot({ path: process.env.CC98_MENTION_RETRY_PREVIEW });
      await pagingList.getByRole("button", { name: /重试/ }).click();
      await pagingOption("持续受限重试命中").waitFor();
      assert.deepEqual(offsets("持续受限"), [0, 10, 10, 10], "manual retry remains available");

      await typePaged(pagingLower, "迟到分页");
      await pagingOption("迟到分页匹配9").waitFor();
      const inFlightPage = waitOffset("迟到分页", 10, "response");
      await scrollPagingBottom();
      assert.equal((await inFlightPage).status(), 403);
      await waitOffset("迟到分页", 10);
      await typePaged(pagingLower, "新查询");
      await pagingOption("新查询唯一候选").waitFor();
      await paging.waitForTimeout(700);
      assert.equal(
        await pagingOptions.count(),
        1,
        "late previous-page response cannot pollute a new query"
      );
      assert.equal(await pagingList.getByRole("button", { name: /重试/ }).count(), 0);
      await paging.keyboard.press("Enter");
      await paging.waitForFunction(
        () => document.querySelector("#native-content").value === "@新查询唯一候选 "
      );
    }
    const priority = await ctx.newPage();
    priority.setDefaultTimeout(7000);
    await priority.goto(site + "/editor/postVoteTopic/758" + pagedPriority);
    const priorityUpper = priority.locator(".cc98-rebuild-dual-ubb-visual").first();
    const priorityLower = priority.locator(".cc98-rebuild-dual-ubb-source").first();
    const priorityList = priority.getByRole("listbox", { name: "提及用户" });
    const priorityGroup = priorityList.getByRole("group", { name: "优先匹配", exact: true });
    const ordinaryGroup = priorityList.getByRole("group", { name: "用户名匹配", exact: true });
    const namesIn = (scope) => scope.locator(".mention-name").allTextContents();
    const selected = priorityList.getByRole("option", { selected: true }).locator(".mention-name");
    const priorityTraffic = () =>
      pagedRequests
        .filter((row) => row.pagination === "priority" && row.q === "1109")
        .map((row) => row.from);
    async function typePriority(surface) {
      await surface.fill("");
      await surface.focus();
      await priority.keyboard.insertText("@1109");
    }
    async function atBottom() {
      await priorityList.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
        node.dispatchEvent(new Event("scroll"));
      });
    }
    await priorityLower.waitFor();
    await priority.waitForTimeout(2200);
    await typePriority(priorityUpper);
    await ordinaryGroup.getByText(hits1109.at(-1).name).waitFor();
    assert.deepEqual(
      await namesIn(priorityList),
      [pagingUid, ...hits1109].map((u) => u.name),
      "first search results remain available while all priority lookups are held"
    );
    assert.deepEqual(priorityTraffic(), [0]);
    await priority.keyboard.press("ArrowDown");
    assert.equal(await selected.textContent(), hits1109[0].name);
    releasePriorityLists();
    await priorityGroup.getByText(hits1109[6].name).waitFor();
    assert.deepEqual(
      [...priorityLookups].sort(),
      [...Array.from(priorityCatalog.keys(), (key) => key + "@0"), "/me/followee@10"].sort(),
      "only full contact-directory pages are continued"
    );
    assert.deepEqual(
      await namesIn(priorityGroup),
      firstPreferred.map((u) => u.name)
    );
    assert.equal(
      await selected.textContent(),
      hits1109[0].name,
      "reordering preserves selected UID"
    );
    assert.equal(await priorityList.locator(".mention-name").first().textContent(), pagingUid.name);
    assert.deepEqual(priorityTraffic(), [0], "learning priorities does not trigger a next page");
    assert.equal((await namesIn(priorityList)).includes(unrelatedContact.name), false);
    if (process.env.CC98_MENTION_PRIORITY_PREVIEW)
      await priorityList.screenshot({ path: process.env.CC98_MENTION_PRIORITY_PREVIEW });
    await atBottom();
    await priorityGroup.getByText(next1109[3].name).waitFor();
    assert.deepEqual(
      await namesIn(priorityGroup),
      continuationPreferred.map((u) => u.name)
    );
    assert.equal(
      await selected.textContent(),
      hits1109[0].name,
      "page append preserves selected UID"
    );
    const afterPage = await namesIn(priorityList);
    assert.equal(afterPage.length, 19);
    assert.equal(afterPage[0], pagingUid.name);
    assert.equal(
      new Set(afterPage).size,
      afterPage.length,
      "cross-source and cross-page deduplication"
    );
    assert.deepEqual(
      priorityTraffic(),
      [0, 10],
      "promoting later-page contacts fetches no extra page"
    );
    await priority.keyboard.press("Enter");
    await priority.waitForFunction(
      (value) => document.querySelector("#native-content").value === value,
      "@" + hits1109[0].name + " "
    );

    await typePriority(priorityLower);
    await priorityGroup.getByText(firstPreferred[0].name).click();
    await priority.waitForFunction(
      (value) => document.querySelector("#native-content").value === value,
      "@" + firstPreferred[0].name + " "
    );
    // One browser-side task schedules the inter-key intervals, so round trips
    // through Playwright do not accidentally turn a typing burst into pauses.
    async function insertBurst(surface, chunks, gap = 37) {
      await surface.focus();
      return surface.evaluate(
        async (editor, options) => {
          const stamps = [];
          const capture = () => stamps.push(Date.now());
          editor.addEventListener("input", capture, true);
          try {
            for (let i = 0; i < options.chunks.length; i++) {
              if (!document.execCommand("insertText", false, options.chunks[i]))
                throw Error("Chromium did not insert the test input");
              if (i < options.chunks.length - 1) {
                // Count the editor's synchronous input work toward the gap.
                const remaining = Math.max(0, options.gap - (Date.now() - stamps.at(-1)));
                await new Promise((resolve) => setTimeout(resolve, remaining));
              }
            }
          } finally {
            editor.removeEventListener("input", capture, true);
          }
          return stamps;
        },
        { chunks, gap }
      );
    }
    const timedQueries = (mode, path = "/user/search") =>
      timedRequests.filter((request) => request.timed === mode && request.path === path);
    function assertBurst(stamps, length, requireOverall = true) {
      assert.equal(stamps.length, length, "the editor actually received separate inputs");
      for (let i = 1; i < stamps.length; i++)
        assert(
          stamps[i] - stamps[i - 1] < 100,
          "test inputs remained within the debounce window: " +
            stamps.map((time) => time - stamps[0])
        );
      if (requireOverall)
        assert(stamps.at(-1) - stamps[0] > 100, "burst spans more than a single debounce window");
    }
    function assertPluginDelay(request, finalInput) {
      const delay = request.at - finalInput;
      assert(
        delay >= 90 && delay < 280,
        "lookup followed the last input's 100 ms debounce: " + delay
      );
    }
    const debounce = await ctx.newPage();
    // Earlier scenarios are complete. They keep live forum timers while
    // open, which compete with this event-time-sensitive test.
    for (const page of ctx.pages()) if (page !== debounce) await page.close();
    debounce.setDefaultTimeout(7000);
    await debounce.addInitScript(() => {
      window.staleDebounceNames = new Set();
      new MutationObserver(() => {
        for (const name of document.querySelectorAll("#cc98-editor-mention-picker .mention-name"))
          window.staleDebounceNames.add(name.textContent);
      }).observe(document, { subtree: true, childList: true });
    });
    await debounce.goto(site + "/editor/postVoteTopic/758" + timedPlain);
    const debounceUpper = debounce.locator(".cc98-rebuild-dual-ubb-visual").first();
    const debounceLower = debounce.locator(".cc98-rebuild-dual-ubb-source").first();
    const debounceList = debounce.getByRole("listbox", { name: "提及用户" });
    await debounceLower.waitFor();
    await debounce.waitForTimeout(2200);
    for (const [surface, keyword] of [
      [debounceUpper, "1234"],
      [debounceLower, "5678"]
    ]) {
      await surface.fill("");
      const stamps = await insertBurst(surface, ["@", ...keyword]);
      assertBurst(stamps, 5);
      await debounceList.getByText(keyword + "命中").waitFor();
      assertPluginDelay(timedQueries("plain").at(-1), stamps.at(-1));
      assertPluginDelay(timedQueries("plain", "/user/basic").at(-1), stamps.at(-1));
    }
    // Consecutive multi-character insertions exercise the browser input event
    // path used when pasting, without touching the host's real clipboard.
    await debounceLower.fill("");
    const pasted = await insertBurst(debounceLower, ["@24", "68"]);
    assertBurst(pasted, 2, false);
    await debounceList.getByText("2468命中").waitFor();
    assertPluginDelay(timedQueries("plain").at(-1), pasted.at(-1));
    assert.deepEqual(
      timedQueries("plain").map((request) => request.keyword),
      ["1234", "5678", "2468"]
    );
    assert.deepEqual(
      timedQueries("plain", "/user/basic").map((request) => request.keyword),
      ["1234", "5678", "2468"]
    );

    await debounceUpper.fill("");
    const oldSearch = debounce
      .waitForRequest((request) => {
        const u = new URL(request.url());
        return u.pathname === "/user/search" && u.searchParams.get("keyword") === "1";
      })
      .then(() => ({ at: Date.now() }));
    const single = await insertBurst(debounceUpper, ["@", "1"]);
    assertPluginDelay(await oldSearch, single.at(-1));
    const later = await insertBurst(debounceUpper, ["4", "5", "6"]);
    await debounceList.getByText("1456命中").waitFor();
    assertPluginDelay(timedQueries("plain").at(-1), later.at(-1));
    await debounce.waitForTimeout(700);
    assert.deepEqual(
      timedQueries("plain").map((request) => request.keyword),
      ["1234", "5678", "2468", "1", "1456"]
    );
    assert.equal(await debounce.evaluate(() => window.staleDebounceNames.has("单独1迟到")), false);

    const gatewayPage = await ctx.newPage();
    gatewayPage.setDefaultTimeout(7000);
    await gatewayPage.addInitScript(() => {
      localStorage.setItem("__vpn_www.cc98.org", '{"uuid":12}');
      localStorage.setItem("__12_userInfo", 'obj-{"id":12345,"name":"测试用户"}');
      localStorage.setItem("__12_accessToken", "str-Bearer offline-fixture");
    });
    await gatewayPage.goto(vpnSite + "/editor/postVoteTopic/758" + timedVpn);
    const gatewayLower = gatewayPage.locator(".cc98-rebuild-dual-ubb-source").first();
    const gatewayList = gatewayPage.getByRole("listbox", { name: "提及用户" });
    await gatewayLower.waitFor();
    await gatewayPage.waitForTimeout(2200);
    const vpnStamps = await insertBurst(gatewayLower, ["@", "2", "4", "6", "8"]);
    assertBurst(vpnStamps, 5);
    await gatewayList.getByText("2468匹配9").waitFor();
    assert.equal(timedQueries("vpn").length, 1, "no duplicate first-page VPN request");
    assert.equal(timedQueries("vpn")[0].native, true);
    assert.equal(timedQueries("vpn")[0].marked, true);
    assert(timedQueries("vpn")[0].at - vpnStamps.at(-1) >= 275, "native debounce stays unchanged");
    assertPluginDelay(timedQueries("vpn", "/user/basic")[0], vpnStamps.at(-1));
    await gatewayList.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new Event("scroll"));
    });
    await gatewayList.getByText("2468后续候选").click();
    await gatewayPage.waitForFunction(
      () => document.querySelector("#native-content").value === "@2468后续候选 "
    );
    assert.deepEqual(
      timedQueries("vpn").map(({ keyword, from, native, marked }) => [
        keyword,
        from,
        native,
        marked
      ]),
      [
        ["2468", 0, true, true],
        ["2468", 10, false, false]
      ]
    );
    console.log(
      "Both editing panes: native requests, in-place insertion, IME, stale responses, manual input and " +
        (pagedHtml ? "stock and patched scrolling pagination" : "stock scrolling pagination") +
        ", contact priority, 100 ms debounce, WEngine-marked WebVPN requests, and manual retries passed."
    );
  } finally {
    releasePriorityLists();
    await ctx.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
