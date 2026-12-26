// Exercise the built extension against the forum's real React 16 / Router 4 link behavior.
// No network is available: fixture HTML, scripts and board pages use Playwright interception.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = path.resolve(process.env.CC98_REBORN_TEST_ROOT || path.join(__dirname, ".."));
const fromRepo = createRequire(path.join(root, "package.json"));
const { chromium } = fromRepo("playwright");
const { executable } = fromRepo("./tests/new-topics-virtual.test.cjs");
const args = process.argv.slice(2);
const baseline = args.includes("--baseline");
const build = path.resolve(
  args.find((arg) => !arg.startsWith("--")) || path.join(root, "dist/chrome-mv3")
);
const output = process.env.CC98_EDITOR_BOARD_EVIDENCE;
const { frontendRoot } = fromRepo("./tests/local-forum-path.cjs");
const forumVendor = path.join(frontendRoot, "node_modules");
const direct = "https://www.cc98.org";
const vpn =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const boardHref = "/board/81";
const boardName = "合成校园生活版";
const topicEdit = "/editor/edit/7101101";
const replyEdit = "/editor/edit/7101102";
const editorSource = "保留当前编辑器里的合成草稿";

function bootNativeApp(basename, boardHref, boardName, replyEdit, editorSource) {
  const { React, ReactDOM, ReactRouterDOM } = window;
  const h = React.createElement;
  const { BrowserRouter, Route, Link } = ReactRouterDOM;
  const probe = (window.__editBoardFixture = {
    documentId: `${Date.now()}-${Math.random()}`,
    routes: [],
    nativeLinkClicks: []
  });
  function recordLink(event) {
    probe.nativeLinkClicks.push({
      href: event.currentTarget.getAttribute("href"),
      underOriginalParent: Boolean(event.currentTarget.closest("#fixture-native-editor-parent")),
      underReborn: Boolean(event.currentTarget.closest("#cc98-comfort-app")),
      ctrl: event.ctrlKey,
      veil: document.documentElement.hasAttribute("data-cc98-rebuild-transition-veil")
    });
  }
  function Editor({ isReply }) {
    return h(
      "div",
      { className: "createTopic" },
      h(
        "div",
        { className: "row" },
        h(Link, { to: "/" }, "首页"),
        h("i", { className: "fa fa-chevron-right" }),
        h(Link, { to: boardHref, id: "fixture-native-board", onClick: recordLink }, boardName),
        h("i", { className: "fa fa-chevron-right" }),
        h("div", null, "编辑主题")
      ),
      !isReply &&
        h(
          "div",
          { className: "createTopicTitle" },
          h("div", { className: "createTopicListName" }, "标题"),
          h("input", { defaultValue: "合成主题标题", placeholder: "请输入标题" })
        ),
      h(
        "div",
        { className: "ubb-editor" },
        h(
          "div",
          { className: "ubb-buttons" },
          h("button", { type: "button", className: "ubb-button" }, "表情")
        ),
        h("textarea", { defaultValue: editorSource })
      ),
      h("button", { id: "post-topic-button", type: "button", className: "button blue" }, "编辑")
    );
  }
  function Board() {
    return h(
      "section",
      { className: "board-body", id: "fixture-native-board-page" },
      h(
        "div",
        { className: "board-head-body" },
        h("h1", { className: "board-head-name" }, boardName)
      ),
      h("div", { className: "board-head-bar" }, h(Link, { to: "/editor/postTopic/81" }, "发主题")),
      h(
        "div",
        { className: "board-postItem-body" },
        h(
          "div",
          { className: "board-postItem-title" },
          h(Link, { to: "/topic/7000000/1" }, "已加载正确版面的合成主题")
        )
      )
    );
  }
  ReactDOM.render(
    h(
      BrowserRouter,
      { basename },
      h(Route, {
        render: ({ location, history }) => {
          probe.routes.push({ pathname: location.pathname, action: history.action });
          return h(
            React.Fragment,
            null,
            h(
              "header",
              { className: "topBar" },
              h(Link, { className: "topBarCC98", to: "/" }, "CC98"),
              h(
                "div",
                { className: "topBarRight" },
                h(Link, { className: "topBarUserName", to: "/user/id/795406" }, "LocalTester")
              )
            ),
            h(
              "section",
              { id: "fixture-native-editor-parent" },
              location.pathname === boardHref
                ? h(Board)
                : h(Editor, { isReply: location.pathname === replyEdit })
            )
          );
        }
      })
    ),
    document.getElementById("root")
  );
}

function fixture(base) {
  const args = [
    new URL(base).pathname.replace(/\/$/, ""),
    boardHref,
    boardName,
    replyEdit,
    editorSource
  ];
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>编辑主题 - CC98论坛</title></head>
    <body><div id="root"></div><script src="${base}/fixtures/react.js"></script><script src="${base}/fixtures/react-dom.js"></script>
    <script src="${base}/fixtures/router.js"></script><script>(${bootNativeApp})(...${JSON.stringify(args)})</script></body></html>`;
}

const read = (p) =>
  p.evaluate(() => {
    const native = document.querySelector("#fixture-native-board");
    const hero = document.querySelector(".cc98-rebuild-editor-meta > a.cc98-rebuild-chip");
    return {
      documentId: window.__editBoardFixture?.documentId,
      routes: window.__editBoardFixture?.routes,
      nativeLinkClicks: window.__editBoardFixture?.nativeLinkClicks,
      nativeHref: native?.getAttribute("href"),
      heroHref: hero?.href,
      nativeMounted: Boolean(native?.closest("#fixture-native-editor-parent")),
      rebuiltMounted: Boolean(native?.closest("#cc98-comfort-app")),
      editorSource: native?.closest(".createTopic")?.querySelector("textarea")?.value,
      nativeBoard: Boolean(document.getElementById("fixture-native-board-page")),
      rebuiltBoard: document.querySelector("#cc98-comfort-app .cc98-rebuild-board-hero h1")
        ?.textContent
    };
  });

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(build, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  const vendorPaths = {
    "/fixtures/react.js": path.join(forumVendor, "react/umd/react.production.min.js"),
    "/fixtures/react-dom.js": path.join(forumVendor, "react-dom/umd/react-dom.production.min.js"),
    "/fixtures/router.js": path.join(forumVendor, "react-router-dom/umd/react-router-dom.min.js")
  };
  await Promise.all(Object.values(vendorPaths).map((file) => fs.access(file)));
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--load-extension=${build}`,
      `--disable-extensions-except=${build}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1440, height: 960 },
    locale: "zh-CN",
    reducedMotion: "reduce"
  });
  const report = { build, version: manifest.version, baseline, cases: {} };
  let page, active;
  try {
    if (output) await fs.mkdir(output, { recursive: true });
    await context.setOffline(true);
    context.on("requestfailed", (request) => {
      if (active && request.isNavigationRequest())
        active.failedRequests.push({ url: request.url(), error: request.failure()?.errorText });
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      const base = url.href.startsWith(vpn + "/")
        ? vpn
        : url.href.startsWith(direct + "/")
          ? direct
          : "";
      if (!base) return route.abort();
      const routePath = url.pathname.slice(new URL(base).pathname.replace(/\/$/, "").length);
      if (vendorPaths[routePath])
        return route.fulfill({
          path: vendorPaths[routePath],
          contentType: "text/javascript; charset=utf-8"
        });
      if ([topicEdit, replyEdit, boardHref].includes(routePath)) {
        if (route.request().isNavigationRequest()) active.documents.push(url.href);
        return route.fulfill({ body: fixture(base), contentType: "text/html; charset=utf-8" });
      }
      return route.abort();
    });
    await context.addInitScript(() => {
      if (["https://www.cc98.org", "https://webvpn.zju.edu.cn"].includes(location.origin)) {
        localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"LocalTester"}');
      }
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    assert.equal(
      await worker.evaluate(() => chrome.runtime.getManifest().version),
      manifest.version
    );
    await worker.evaluate(() =>
      chrome.storage.local.set({
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: 795406,
          userName: "LocalTester",
          boundAt: 42
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const scenarios = baseline
      ? [
          { key: "native-no-reborn", rebuildUi: false },
          { key: "old-crumb" },
          { key: "old-hero", hero: true }
        ]
      : [
          { key: "topic-edit" },
          { key: "reply-edit", isReply: true },
          { key: "settings-new-tab", option: true },
          { key: "webvpn-topic-edit", base: vpn },
          { key: "ctrl-new-tab", ctrl: true }
        ];
    for (const scenario of scenarios) {
      const { base = direct, rebuildUi = true, hero, option, ctrl, isReply, key } = scenario;
      const firstURL = base + (isReply ? replyEdit : topicEdit),
        expectedBoard = base + boardHref;
      active = report.cases[key] = { documents: [], pageErrors: [], failedRequests: [] };
      await worker.evaluate(
        ({ openLinksInNewTab, rebuildUi }) =>
          chrome.storage.local.set({
            cc98ComfortSettings: {
              enabled: rebuildUi,
              rebuildUi,
              openLinksInNewTab,
              themeStyle: "modern",
              themeMode: "dark",
              prewarmPostImages: false,
              previsitFirstPageForTopicImages: false
            }
          }),
        { openLinksInNewTab: Boolean(option), rebuildUi }
      );
      page = await context.newPage();
      page.setDefaultTimeout(6500);
      page.on("pageerror", (error) => active.pageErrors.push(error.message));
      await page.goto(firstURL);
      const nativeLink = page.locator(
        rebuildUi ? "#cc98-comfort-app #fixture-native-board" : "#root #fixture-native-board"
      );
      const heroLink = page.locator(".cc98-rebuild-editor-meta > a.cc98-rebuild-chip", {
        hasText: boardName
      });
      await nativeLink.waitFor();
      if (rebuildUi) {
        await heroLink.waitFor();
        const label = isReply ? "编辑回复" : "编辑主题";
        await page
          .locator(".cc98-rebuild-editor-breadcrumb > :last-child")
          .filter({ hasText: label })
          .waitFor();
        assert.equal(await page.locator(".cc98-rebuild-hero h1").innerText(), label);
        assert.equal(await heroLink.evaluate((node) => node.href), expectedBoard);
      }
      assert.equal(await nativeLink.evaluate((node) => node.href), expectedBoard);
      if (isReply) assert.equal(await page.locator(".createTopicTitle").count(), 0);
      active.before = await read(page);
      assert.equal(active.before.rebuiltMounted, rebuildUi);
      if (output && key === "topic-edit") {
        const crumbs = page.locator(".cc98-rebuild-editor-breadcrumb");
        await crumbs.screenshot({ path: path.join(output, "native-board-breadcrumb.png") });
      }
      const link = hero ? heroLink : nativeLink;
      if (option || ctrl) {
        const popupPromise = context.waitForEvent("page", { timeout: 5500 });
        await link.click(ctrl ? { modifiers: ["Control"] } : {});
        const target = await popupPromise;
        await target.waitForURL(
          (url) => url.href === expectedBoard || (ctrl && url.protocol === "chrome-error:"),
          { timeout: 5500 }
        );
        active.targetUrl = target.url();
        if (target.url() === expectedBoard) {
          await target.getByRole("heading", { name: boardName, exact: true }).last().waitFor();
          active.target = await read(target);
          assert(active.target.nativeBoard);
          assert.equal(active.documents.filter((url) => url === expectedBoard).length, 1);
        } else {
          // Chromium may fail the browser-managed Ctrl+click startup before
          // attaching its offline route interceptor. Read the target's actual
          // session-history entry instead of simulating the new-tab behavior.
          const cdp = await context.newCDPSession(target);
          const history = await cdp.send("Page.getNavigationHistory");
          active.targetHistory = history.entries[history.currentIndex];
          const attemptedURL = [active.targetHistory?.url, active.targetHistory?.userTypedURL].find(
            (value) => /^https?:\/\//.test(value || "")
          );
          if (attemptedURL) assert.equal(attemptedURL, expectedBoard);
          await cdp.detach();
        }
        active.after = await read(page);
        assert.equal(page.url(), firstURL);
        assert.equal(active.after.documentId, active.before.documentId);
        assert.equal(active.after.editorSource, editorSource);
        assert(
          !active.after.nativeMounted && active.after.rebuiltMounted,
          "opening a new tab does not restore/release the current editor"
        );
        if (option)
          assert.deepEqual(
            active.after.nativeLinkClicks,
            [],
            "global new-tab option wins before SPA Link handler"
          );
        if (ctrl)
          assert.deepEqual(
            active.after.nativeLinkClicks.map((event) => [
              event.ctrl,
              event.underReborn,
              event.href
            ]),
            [[true, true, boardHref]]
          );
        await target.close();
      } else {
        await link.click();
        await page.waitForURL(expectedBoard);
        if (key === "old-crumb") {
          await page.waitForFunction(() => !document.getElementById("fixture-native-board-page"));
          await page.waitForTimeout(140);
        } else {
          await page
            .locator(
              rebuildUi
                ? "#cc98-comfort-app .cc98-rebuild-board-hero h1"
                : "#fixture-native-board-page .board-head-name"
            )
            .filter({ hasText: boardName })
            .waitFor();
        }
        active.after = await read(page);
        if (key === "old-crumb") {
          assert.equal(active.after.documentId, active.before.documentId);
          assert.equal(
            active.after.nativeBoard,
            false,
            "the old router changed URL but did not mount the board"
          );
          assert(
            active.pageErrors.some((error) => /removeChild|not a child/i.test(error)),
            active.pageErrors.join("; ")
          );
          assert.deepEqual(
            active.after.nativeLinkClicks.map((event) => event.underOriginalParent),
            [false]
          );
        } else if (hero) {
          assert(
            active.after.nativeBoard && active.after.rebuiltBoard === boardName,
            "old independently generated hero navigates correctly"
          );
          assert.notEqual(active.after.documentId, active.before.documentId);
        } else {
          assert.equal(
            active.after.documentId,
            active.before.documentId,
            "native SPA navigation stays in the same document"
          );
          assert(active.after.nativeBoard);
          assert(
            active.after.routes.some(
              (route) => route.pathname === boardHref && route.action === "PUSH"
            )
          );
          assert.deepEqual(
            active.after.nativeLinkClicks.map((event) => [event.underOriginalParent, event.veil]),
            [[true, false]],
            "the original editor parent is restored before React Link; no new board veil"
          );
          assert.equal(active.documents.filter((url) => url === expectedBoard).length, 0);
        }
      }
      if (key !== "old-crumb") assert.deepEqual(active.pageErrors, []);
      await page.close();
      page = null;
    }
    console.log(
      `Editor board link ${baseline ? "baseline reproduced against native router and hero chip" : "verified: topic/reply edit, real new tabs with setting and Ctrl, prefixed WebVPN SPA route"}.`
    );
  } catch (error) {
    report.failure = error.stack;
    if (page && active) active.failureState = await read(page).catch(() => null);
    if (output && page)
      await page
        .screenshot({
          path: path.join(output, baseline ? "baseline-failure.png" : "candidate-failure.png")
        })
        .catch(() => {});
    throw error;
  } finally {
    if (output)
      await fs.writeFile(
        path.join(output, baseline ? "baseline.json" : "candidate.json"),
        JSON.stringify(report, null, 2) + "\n"
      );
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
