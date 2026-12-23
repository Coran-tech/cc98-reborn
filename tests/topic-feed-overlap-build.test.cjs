const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable, postFixture } = require("./new-topics-virtual.test.cjs");
const { frontendRoot } = require("./local-forum-path.cjs");
const root = path.join(__dirname, "..");
const extension = process.env.CC98_TEST_EXTENSION || path.join(root, "dist/chrome-mv3");
const origin = "https://www.cc98.org";
const output = process.env.CC98_FEED_EVIDENCE;

function bootNativeList() {
  const { React, ReactDOM } = window,
    h = React.createElement;
  const focus = location.pathname === "/focus";
  const limit = focus ? 200 : 500;
  const batch = (start, size) =>
    Array.from({ length: size }, (_, i) => ({ id: 7100000 + start + i }));
  const fixture = (window.__list = { loads: [], armed: false, limit });
  class TopicList extends React.Component {
    constructor(props) {
      super(props);
      this.state = { data: batch(0, limit - 41), from: limit - 41 };
      this.isLoadable = true;
      this.handleFetchNewTopics = this.handleFetchNewTopics.bind(this);
      fixture.owner = this;
    }
    componentDidMount() {
      for (const type of ["wheel", "scroll"])
        document.addEventListener(type, this.handleFetchNewTopics, { passive: true });
    }
    async handleFetchNewTopics() {
      if (
        !fixture.armed ||
        !this.isLoadable ||
        innerHeight + scrollY + 300 < document.documentElement.scrollHeight
      )
        return;
      const { from } = this.state;
      if (from >= limit) return;
      fixture.armed = false;
      this.isLoadable = false;
      fixture.loads.push(from);
      // Topic-New.tsx / FocusTopicArea.tsx: new arrivals move the previous page
      // across the offset. The forum replaces its suffix at the first match.
      const path = focus ? "/me/custom-board/topic" : "/topic/new";
      const pending = fetch(
        "https://api.cc98.org" + path + "?from=" + from + "&size=" + Math.min(20, limit - from)
      );
      if (fixture.switchDuringLoad) fixture.reset();
      const page = await (await pending).json();
      const previous = this.state.data;
      let i = 0;
      for (; i < previous.length; i++) if (previous[i].id === page[0].id) break;
      const data = previous.slice(0, i).concat(page);
      this.setState({ data, from: data.length }, () => {
        this.isLoadable = true;
      });
      fixture.cachedIds = data.map((row) => row.id);
    }
    render() {
      return h(
        "div",
        { className: "focus-topic-topicArea" },
        this.state.data.map(({ id }) =>
          h(
            "div",
            { key: id, className: "focus-topic" },
            h("a", { href: "/user/id/1000", className: "focus-topic-left" }, "示例用户"),
            h(
              "a",
              { href: "/topic/" + id + "/1", className: "focus-topic-title" },
              "校园里的春天 · " + id
            ),
            h("div", { className: "focus-topic-info" }, "今天 08:20 · 浏览 32"),
            h("a", { href: "/board/81", className: "focus-topic-right" }, "校园生活")
          )
        )
      );
    }
  }
  function mount(id) {
    ReactDOM.render(h(TopicList, { id }), document.getElementById("list"));
  }
  mount(0);
  fixture.reset = () => {
    if (focus) mount(81);
    fixture.owner.setState({ data: batch(1000, 20), from: 20 });
  };
  fixture.race = () => {
    fixture.armed = true;
    fixture.switchDuringLoad = true;
    fixture.owner.setState({ data: batch(0, 40), from: 40 });
    scrollTo(0, document.documentElement.scrollHeight);
    return fixture.owner.handleFetchNewTopics();
  };
}

const header =
  '<!doctype html><meta charset="utf-8"><title>CC98论坛</title><body><div id="root"><header class="topBar"><a href="/">CC98</a><div class="topBarRight"><a class="topBarUserName" href="/user/id/795406">LocalTester</a></div></header>';
function listFixture(focus) {
  const controls = focus
    ? '<div class="focus-nav"><a href="/focus/board">关注版面</a></div><div class="focus-board-area"><button class="focus-board focus-hover" id="focusBoard_0">全部帖子</button><button class="focus-board" id="focusBoard_81">校园生活</button></div>'
    : '<button id="new-topic-classic-button" class="focus-hover">经典模式</button>';
  return (
    header +
    '<div class="focus-root">' +
    controls +
    '<div id="list"></div></div></div><script src="/react.js"></script><script src="/react-dom.js"></script><script>(' +
    bootNativeList +
    ")()</script></body>"
  );
}

function homeFixture() {
  const rows = Array.from(
    { length: 10 },
    (_, i) =>
      '<div class="mainPageListRow"><div class="mainPageListBoardName"><a href="/board/' +
      (i + 1) +
      '">[' +
      (i === 5 ? "校内活动" : "随笔") +
      ']</a></div><div class="mainPageListTitle"><a href="/topic/' +
      (7500000 + i) +
      '/1">校园春日笔记 ' +
      (i + 1) +
      "</a></div></div>"
  ).join("");
  return (
    header +
    '<div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div>' +
    rows +
    "</div></div></div></body>"
  );
}

async function main() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1024, height: 740 },
    reducedMotion: "reduce"
  });
  const errors = [];
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (
        url.origin === "https://api.cc98.org" &&
        ["/topic/new", "/me/custom-board/topic"].includes(url.pathname)
      ) {
        const from = Number(url.searchParams.get("from"));
        const size = Number(url.searchParams.get("size"));
        const shift = from % 100 === 99 ? 22 : 21;
        const json = Array.from({ length: size }, (_, i) => ({ id: 7100000 + from + i - shift }));
        return route.fulfill({ headers: { "Access-Control-Allow-Origin": origin }, json });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/react.js" || url.pathname === "/react-dom.js") {
        const pkg = url.pathname.slice(1, -3);
        return route.fulfill({
          path: path.join(frontendRoot, "node_modules", pkg, "umd", pkg + ".production.min.js")
        });
      }
      const body =
        url.pathname === "/"
          ? homeFixture()
          : url.pathname.startsWith("/topic/")
            ? postFixture()
            : ["/newTopics", "/focus"].includes(url.pathname)
              ? listFixture(url.pathname === "/focus")
              : "";
      return body
        ? route.fulfill({ body, contentType: "text/html; charset=utf-8" })
        : route.abort();
    });
    await context.addInitScript(() =>
      localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"LocalTester"}')
    );
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    const settings = (style) =>
      worker.evaluate(
        (style) =>
          chrome.storage.local.set({
            cc98ComfortSettings: {
              enabled: true,
              rebuildUi: true,
              topicDrawerEnabled: true,
              openLinksInNewTab: false,
              themeStyle: style,
              themeMode: style === "ascii" ? "dark" : "light",
              homeHotOnly: true,
              blockedBoards: "校内活动",
              placeholderText: "已根据你的屏蔽规则折叠一条内容",
              prewarmPostImages: false,
              previsitFirstPageForTopicImages: false
            },
            "cc98RebornOnboardingInvite:v1": "",
            "cc98RebornOpenIdBinding:v1": {
              bound: true,
              userId: 795406,
              userName: "LocalTester",
              boundAt: 42
            },
            "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
          }),
        style
      );
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror", (e) => errors.push(e.message));
    for (const style of ["ascii", "modern"]) {
      await settings(style);
      await page.goto(origin + "/");
      const list = page.locator(".cc98-rebuild-home-hot-section .cc98-rebuild-list");
      await list.locator(".cc98-rebuild-hot-blocked").waitFor();
      await list.locator("a.cc98-rebuild-card-title").first().click();
      await page.locator(".cc98-topic-drawer-ready").waitFor({ timeout: 12000 });
      // Use a single open drawer: a small window may clamp its initial width.
      // Maximizing it must restore 72%, not reuse the clamped pixel width.
      const separator = page.locator(".cc98-topic-drawer-resizer");
      for (const [width, manual] of [
        [1024, false],
        [1700, false],
        [920, false],
        [1700, true]
      ]) {
        await page.setViewportSize({ width, height: width === 1700 ? 1040 : 740 });
        if (manual) await separator.press("Home");
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        const result = await list.evaluate((list) => {
          const blocked = list.querySelector(".cc98-rebuild-hot-blocked");
          const copy = blocked.querySelector(".cc98-rebuild-hot-blocked-copy");
          const button = blocked.querySelector("button");
          const row = list.querySelector(".cc98-rebuild-card");
          const app = document.getElementById("cc98-comfort-app");
          const bounds = (node) => node.getBoundingClientRect();
          return {
            divider: bounds(document.querySelector(".cc98-topic-drawer-panel")).left,
            width: list.clientWidth,
            copy: copy.clientWidth,
            title: bounds(row.querySelector(".cc98-rebuild-card-title")).width,
            columns: getComputedStyle(row).gridTemplateColumns.split(" ").length,
            action:
              bounds(button).left >= bounds(copy).right &&
              bounds(button).right <= bounds(blocked).right,
            overflow: Math.max(
              list.scrollWidth - list.clientWidth,
              app.scrollWidth - app.clientWidth,
              document.documentElement.scrollWidth - innerWidth
            )
          };
        });
        const expected = manual ? width - 520 : Math.max(320, Math.round(width * 0.28));
        const scenario = style + "-" + width + (manual ? "-manual" : "");
        if (output) {
          console.log(scenario, "divider:", result.divider, "left list:", result.width);
          await page.evaluate(() => scrollTo(0, 0));
          await page.screenshot({ path: path.join(output, scenario + ".png") });
        }
        assert(
          Math.abs(result.divider - expected) <= 2,
          scenario + ": expected divider at " + expected + "px, got " + result.divider + "px"
        );
        if (style === "ascii") {
          assert.equal(result.columns, manual ? 6 : 3);
          assert(result.title >= 95);
        }
        assert(result.copy >= result.width - 205, "folded text keeps full width beside the action");
        assert(result.action);
        assert(result.overflow < 2);
      }
      await list.locator(".cc98-rebuild-hot-blocked button").click();
      await list.getByText("校园春日笔记 6", { exact: true }).waitFor();
      await page.setViewportSize({ width: 1024, height: 740 });
    }
    for (const [url, style] of [
      ["/newTopics", "ascii"],
      ["/focus", "modern"]
    ]) {
      await settings(style);
      await page.goto(origin + url);
      const feed = page.locator('#cc98-comfort-app [data-feed-kind="topics"]');
      const rows = feed.locator(":scope > article");
      await rows.first().waitFor();
      await page.mouse.move(100, 450);
      const snapshot = () =>
        page.evaluate(() => {
          const { owner, loads, cachedIds } = window.__list;
          const rows = document.querySelectorAll(
            '#cc98-comfort-app [data-feed-kind="topics"] > article'
          );
          const cacheOk =
            JSON.stringify(cachedIds) === JSON.stringify(owner.state.data.map((row) => row.id));
          return {
            loads,
            cacheOk,
            from: owner.state.from,
            native: owner.state.data.length,
            last: rows[rows.length - 1]?.dataset.itemKey,
            y: scrollY
          };
        });
      const bottom = async () => {
        await page.mouse.wheel(0, 200000);
        await page.waitForTimeout(320);
      };
      await bottom();
      await bottom();
      const start = await snapshot();
      for (let i = 0; i < 4; i++) {
        await page.evaluate(() => {
          window.__list.armed = true;
        });
        await bottom();
        const result = await snapshot();
        assert(result.cacheOk);
        assert.equal(result.from, start.from + Math.min((i + 1) * 20, 41));
        assert.equal(result.native, start.from + (i === 0 ? 0 : 19));
        assert.equal(result.loads.length, Math.min(3, i + 1));
        if (i === 0) {
          assert.equal(result.last, start.last);
          assert(Math.abs(result.y - start.y) < 2);
        }
      }
      const end = await snapshot();
      assert.deepEqual(end.loads, [start.from, start.from + 20, start.from + 40]);
      assert(end.last.endsWith("/topic/" + (7100000 + end.native - 1) + "/1"));
      // Change filter before a pending page resolves. Neither state nor
      // the array cached by the forum may incorporate the late response.
      await page.evaluate(() => window.__list.race());
      await page.evaluate(() => scrollTo(0, 0));
      await feed.locator('[data-item-key$="/topic/7101000/1"]').waitFor({ state: "attached" });
      const switched = await snapshot();
      assert.equal(switched.native, 20);
      assert(switched.cacheOk);
    }
    assert.deepEqual(errors, []);
    console.log("topic-feed-overlap-build: ok");
  } finally {
    await context.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
