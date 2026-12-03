// Actual MV3 drawer in offline browser. Fixtures are static, synthetic and require no account.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const repo = path.resolve(process.env.CC98_TEST_REPO || path.join(__dirname, ".."));
const localRequire = createRequire(path.join(repo, "package.json"));
const { chromium } = localRequire("playwright");
const { listFixture, postFixture } = localRequire("./tests/new-topics-virtual.test.cjs");
const extension = path.resolve(process.argv[2] || path.join(repo, "dist/chrome-mv3-chrome-store"));
const out = process.argv[3] ? path.resolve(process.argv[3]) : null;
const direct = "https://www.cc98.org";
const vpn =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const topic = "/topic/7000000/";
const frameSelector = ".cc98-topic-drawer-frame";
const readySelector = ".cc98-topic-drawer-ready";
const refreshName = "刷新侧窗";

function executable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (fs.existsSync(chromium.executablePath())) return chromium.executablePath();
  if (process.platform !== "win32")
    throw Error("Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a cached full Chromium binary");
  const cache = path.join(process.env.USERPROFILE, "AppData/Local/ms-playwright");
  for (const dir of fs
    .readdirSync(cache)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort()
    .reverse()) {
    const candidate = path.join(cache, dir, "chrome-win64/chrome.exe");
    if (fs.existsSync(candidate)) return candidate;
  }
  throw Error("Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a cached full Chromium binary");
}

function renderTopic(base, page, revision) {
  const floor = page === 2 ? 12 : 1;
  return postFixture()
    .replaceAll('href="/', `href="${base}/`)
    .replace('id="reply70000001" data-floor="1"', `id="reply7000000${page}" data-floor="${floor}"`)
    .replace('<span class="reply-floor">1</span>', `<span class="reply-floor">${floor}</span>`)
    .replace(
      "这是用于侧窗回归的合成内容。",
      `侧窗第 ${page} 页 · 读取 ${revision} <a href="${base}${topic}2">查看第 2 页</a>`
    )
    .replace(
      '<a href="?page=1">1</a>',
      `<a href="${base}${topic}1">1</a></li><li><a href="${base}${topic}2">2</a>`
    );
}

async function run() {
  if (out) fs.mkdirSync(out, { recursive: true });
  const take = async (page, name) => {
    if (out) await page.screenshot({ path: path.join(out, name + ".png"), animations: "disabled" });
  };
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: executable(),
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server",
      "--disable-quic"
    ],
    viewport: { width: 1440, height: 920 }
  });
  const pendingReleases = new Set();
  try {
    await context.setOffline(true);
    const docs = [];
    let next = null;
    await context.route(/^https?:\/\//, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const base = request.url().startsWith(vpn + "/")
        ? vpn
        : url.origin === direct
          ? direct
          : null;
      if (!base) return route.abort();
      const requestPath = (url.origin + url.pathname).slice(base.length);
      if (request.resourceType() === "image")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#285452"/></svg>'
        });
      if (request.resourceType() !== "document") return route.abort();
      const inFrame = Boolean(request.frame().parentFrame());
      docs.push({ href: request.url(), inFrame });
      if (requestPath === "/newTopics")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: listFixture(34) });
      if (requestPath === topic + "1" || requestPath === topic + "2") {
        if (next && requestPath === topic + "2") {
          const pending = next;
          next = null;
          pending.seen(request.url());
          if ((await pending.result) === "error") return route.abort();
        }
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: renderTopic(base, Number(requestPath.at(-1)), docs.length)
        });
      }
      return route.abort();
    });
    await context.addInitScript(() => {
      if (location.hostname === "www.cc98.org") {
        localStorage.setItem("accessToken", "str-Bearer offline-fixture");
        localStorage.setItem(
          "accessToken_expirationTime",
          String(Math.floor(Date.now() / 1000) + 900)
        );
        localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"LocalTester"}');
      }
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));

    function deferNextTopic() {
      let seen, finish;
      const request = new Promise((resolve) => {
        seen = resolve;
      });
      const result = new Promise((resolve) => {
        finish = resolve;
      });
      pendingReleases.add(finish);
      next = { seen, result };
      return {
        request,
        finish: (value) => {
          pendingReleases.delete(finish);
          finish(value);
        }
      };
    }

    const variants = [
      ["direct-dark", direct, "modern", 1440, 920],
      ["webvpn-ascii", vpn, "ascii", 1320, 850],
      ["narrow-dark", direct, "modern", 390, 844]
    ];
    const evidence = [];
    for (const [name, base, themeStyle, width, height] of variants) {
      if (process.env.CC98_DRAWER_QA_ONLY && process.env.CC98_DRAWER_QA_ONLY !== name) continue;
      await worker.evaluate(async (themeStyle) => {
        await chrome.storage.local.set({
          cc98ComfortSettings: {
            enabled: true,
            rebuildUi: true,
            topicDrawerEnabled: true,
            themeStyle,
            themeMode: "dark",
            prewarmPostImages: false,
            previsitFirstPageForTopicImages: false,
            openLinksInNewTab: false
          },
          "cc98RebornOpenIdBinding:v1": { bound: true, userId: 795406, userName: "LocalTester" },
          "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
        });
      }, themeStyle);
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.setViewportSize({ width, height });
      const listUrl = base + "/newTopics";
      await page.goto(listUrl, { waitUntil: "domcontentloaded" });
      const feedTitle = page.locator(`a.cc98-rebuild-card-title[href*="${topic}1"]`).first();
      await feedTitle.waitFor();
      assert.equal(
        await page.getByRole("button", { name: refreshName, exact: true }).count(),
        0,
        "refresh is drawer-only"
      );
      await feedTitle.click();
      const panel = page.getByRole("dialog", { name: "帖子侧窗", exact: true });
      await page.locator(readySelector).waitFor();
      if (width > 700) {
        const search = page.locator(
          "html.cc98-topic-drawer-split #cc98-comfort-app .cc98-rebuild-topbar .cc98-rebuild-search"
        );
        const input = search.getByRole("searchbox");
        const submit = search.getByRole("button", { name: "搜索", exact: true });
        const inputBox = await input.boundingBox();
        const submitBox = await submit.boundingBox();
        const formBox = await search.boundingBox();
        assert(inputBox && inputBox.width >= 96, "left search field remains usable in split view");
        assert(submitBox && submitBox.width <= 96, "search button does not take the text column");
        assert(inputBox.x + inputBox.width <= submitBox.x + 1, "input and button do not overlap");
        assert(submitBox.x + submitBox.width <= formBox.x + formBox.width + 1);
        assert.equal(await input.getAttribute("placeholder"), "搜索……");
        await input.click();
        await input.fill("分栏测试");
        assert.equal(await input.inputValue(), "分栏测试");
        await input.clear();
        await input.blur();
        if (out) {
          await search.screenshot({ path: path.join(out, "split-search-" + name + ".png") });
        }
      }
      const refresh = panel.getByRole("button", { name: refreshName, exact: true });
      const dismiss = panel.getByRole("button", { name: "关闭帖子侧窗", exact: true });
      const frame = await panel.locator(frameSelector).elementHandle();
      const child = await frame.contentFrame();
      await child.locator(".cc98-rebuild-post").first().waitFor();
      assert.equal(await refresh.getAttribute("title"), refreshName);
      assert.equal(await refresh.locator("svg").count(), 1);
      const control = await refresh.boundingBox(),
        close = await dismiss.boundingBox(),
        drawer = await panel.boundingBox();
      assert(
        control.width >= 24 && control.width <= 48 && control.height >= 24 && control.height <= 48,
        `${name}: compact accessible control`
      );
      assert(
        control.x < close.x && close.x - control.x <= 65,
        `${name}: refresh adjacent to close`
      );
      assert.deepEqual(await child.locator(".cc98-topic-drawer-refresh").count(), 0);

      const currentUrl = base + topic + "2?display=offline#12";
      await child.getByRole("link", { name: "查看第 2 页", exact: true }).first().click();
      await child.waitForURL(base + topic + "2");
      await child.locator(".cc98-rebuild-post").first().waitFor();
      await page.locator(readySelector).waitFor();
      // A real child-side history/hash change may take place without a fresh ready notification.
      await child.evaluate((target) => history.replaceState(history.state, "", target), currentUrl);
      assert.equal(child.url(), currentUrl);
      if (width >= 1200)
        await panel.getByRole("separator", { name: "调整帖子侧窗宽度" }).press("Shift+ArrowLeft");
      await page.evaluate(() => {
        window.scrollTo(0, 600);
        window.drawerQaBaseline = {
          app: document.getElementById("cc98-comfort-app"),
          frame: document.querySelector(".cc98-topic-drawer-frame"),
          panel: document.querySelector(".cc98-topic-drawer-panel"),
          oldChild: document.querySelector(".cc98-topic-drawer-frame").contentDocument,
          scroll: window.scrollY
        };
      });
      const rect = await panel.boundingBox();
      await take(page, name);
      const start = docs.length;
      const first = deferNextTopic();
      await refresh.press("Enter");
      const requested = await Promise.race([
        first.request,
        page.waitForTimeout(6000).then(() => {
          throw Error(`${name}: no refresh request for current page`);
        })
      ]);
      assert.equal(
        requested,
        currentUrl.split("#")[0],
        `${name}: query and later page retained for actual network reload`
      );
      assert.equal(await refresh.getAttribute("aria-disabled"), "true");
      await panel.getByText(/正在加载帖子/).waitFor();
      await refresh.press("Enter");
      await page.waitForTimeout(220);
      assert.equal(
        docs.slice(start).filter(({ href }) => href === requested).length,
        1,
        "repeated presses do not trigger duplicate requests"
      );
      assert(await dismiss.isEnabled());
      if (name === "direct-dark") await take(page, "drawer-refresh-loading");
      first.finish("ok");
      await page.locator(readySelector).waitFor();
      await child.waitForURL(currentUrl);
      await child.locator(".cc98-rebuild-post").first().waitFor();
      assert.equal(
        await child
          .getByText(/侧窗第 2 页 · 读取/)
          .first()
          .isVisible(),
        true
      );
      assert.notEqual(await refresh.getAttribute("aria-disabled"), "true");
      assert.equal(page.url(), listUrl);
      assert.deepEqual(await panel.boundingBox(), rect, "drawer stays exactly the same size");
      const retained = await page.evaluate(() => {
        const b = window.drawerQaBaseline;
        return {
          app: b.app === document.getElementById("cc98-comfort-app"),
          panel: b.panel === document.querySelector(".cc98-topic-drawer-panel"),
          frame: b.frame === document.querySelector(".cc98-topic-drawer-frame"),
          childReloaded: b.oldChild !== b.frame.contentDocument,
          scroll: b.scroll === window.scrollY
        };
      });
      assert.deepEqual(retained, {
        app: true,
        panel: true,
        frame: true,
        childReloaded: true,
        scroll: true
      });
      assert(
        docs.slice(start).every(({ inFrame }) => inFrame),
        "no outer document navigation on refresh"
      );

      if (name === "direct-dark") {
        // Shorten only the production error watchdog in the isolated script's test realm.
        await worker.evaluate(async (url) => {
          const [tab] = await chrome.tabs.query({ url });
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const previous = globalThis.setTimeout;
              globalThis.setTimeout = (fn, delay, ...args) =>
                previous(fn, delay === 30000 ? 1800 : delay, ...args);
            }
          });
        }, listUrl);
        const aborted = deferNextTopic();
        await refresh.press("Enter");
        await aborted.request;
        aborted.finish("error");
        const retry = panel.getByRole("button", { name: "重新加载", exact: true });
        await retry.waitFor({ timeout: 8000 });
        assert.notEqual(await refresh.getAttribute("aria-disabled"), "true");
        const retries = docs.length;
        await retry.click();
        await page.locator(readySelector).waitFor();
        await child.waitForURL(currentUrl);
        assert.equal(
          docs[retries].href,
          currentUrl.split("#")[0],
          "retry keeps the latest verified target"
        );
      }
      await dismiss.click();
      await panel.waitFor({ state: "detached" });
      assert(child.isDetached());
      assert.equal(page.url(), listUrl);
      evidence.push({ name, control, drawer, refreshedDrawer: rect, requested, retained });
      await page.close();
    }
    if (out)
      fs.writeFileSync(path.join(out, "metrics.json"), JSON.stringify(evidence, null, 2) + "\n");
    console.log(
      "Actual MV3 drawer refresh: exact current URL, child-only reload, preserved outer state, warm loading, no duplicate click, error/retry and close passed."
    );
  } finally {
    for (const release of pendingReleases) release("error");
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
