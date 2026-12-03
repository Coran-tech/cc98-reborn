// Exercise the built MV3 extension on fully offline, synthetic account and forum pages.
// Usage: node tests/account-site-exclusion-build.test.cjs [unpacked-extension-path]
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable, postFixture } = require("./new-topics-virtual.test.cjs");

const dist = path.resolve(
  process.argv[2] || path.join(__dirname, "../dist/chrome-mv3-chrome-store")
);
const account = "https://account.cc98.org";
const forum = "https://www.cc98.org";
const topicUrl = forum + "/topic/7000000/1";
const accountPaths = ["/", "/Account/Register?from=forum"];
const bodyColor = "rgb(241, 233, 217)";
const nativeFont = "serif";

function accountFixture(isRegister) {
  const title = isRegister ? "创建 CC98 账号" : "CC98 账号中心";
  return `<!doctype html><html lang="zh-CN" data-account-site="fixture"><head>
    <meta charset="utf-8"><link rel="icon" href="data:,"><title>${title}</title>
    <style>body{background:${bodyColor};font-family:${nativeFont}}</style>
    <script>
      window.fixtureRequestAtDocumentStart = {
        fetch: Function.prototype.toString.call(window.fetch),
        xhr: Function.prototype.toString.call(XMLHttpRequest.prototype.send)
      };
      localStorage.setItem("account-site-fixture", "unchanged");
    </script>
  </head><body><div id="root"><header class="headerShell"><h1>${title}</h1></header>
    <p><span class="katex" id="account-style-probe">Native CSS probe</span></p>
    <form id="account-form" data-submits="0"><label>用户名 <input name="username"></label>
      <button type="submit">${isRegister ? "注册" : "继续"}</button></form></div>
    <script>document.querySelector("#account-form").onsubmit = (event) => {
      event.preventDefault();
      event.currentTarget.dataset.submits = String(Number(event.currentTarget.dataset.submits) + 1);
    };</script></body></html>`;
}

async function checkAccount(page, requestLog, pathname) {
  const target = account + pathname;
  const start = requestLog.length;
  await page.goto(target, { waitUntil: "load" });
  await page.locator("#account-form").waitFor();
  await page.locator('#account-form input[name="username"]').fill("synthetic-user");
  await page.locator('#account-form button[type="submit"]').click();
  assert.equal(await page.locator("#account-form").getAttribute("data-submits"), "1");
  const state = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const root = document.documentElement;
    const storedClass = root.className;
    const initial = {
      className: storedClass,
      rootFlags: root.getAttributeNames().filter((name) => name.startsWith("data-cc98-")),
      rebuild: Boolean(document.querySelector("#cc98-comfort-app")),
      background: getComputedStyle(document.body).backgroundColor,
      katex: getComputedStyle(document.querySelector("#account-style-probe")).fontFamily,
      monitor: Boolean(window.__cc98RebornSubmitMonitorInstalled),
      fetch: Function.prototype.toString.call(window.fetch),
      xhr: Function.prototype.toString.call(XMLHttpRequest.prototype.send),
      fromHead: window.fixtureRequestAtDocumentStart,
      storedMarker: localStorage.getItem("account-site-fixture")
    };
    // Test for dormant content CSS too: giving the document the theme class in
    // our synthetic fixture would expose any injected scoped theme sheet.
    root.classList.add("cc98-comfort");
    initial.themeToken = getComputedStyle(root).getPropertyValue("--cc98-comfort-bg").trim();
    root.className = storedClass;
    return initial;
  });
  assert.equal(page.url(), target, pathname + ": no extension navigation");
  assert.equal(state.className, "", pathname + ": no extension class");
  assert.deepEqual(state.rootFlags, [], pathname + ": no extension data flags");
  assert.equal(state.rebuild, false, pathname + ": no Reborn page");
  assert.equal(state.background, bodyColor, pathname + ": site background unchanged");
  assert.equal(state.katex, nativeFont, pathname + ": no separate KaTeX style injection");
  assert.equal(state.themeToken, "", pathname + ": no theme stylesheet injection");
  assert.equal(state.monitor, false, pathname + ": no MAIN request monitor");
  assert.match(state.fetch, /\[native code\]/, pathname + ": native fetch remains");
  assert.match(state.xhr, /\[native code\]/, pathname + ": native XHR remains");
  assert.deepEqual(state.fromHead, { fetch: state.fetch, xhr: state.xhr });
  assert.equal(state.storedMarker, "unchanged", pathname + ": page storage untouched");
  assert.deepEqual(requestLog.slice(start), [target], pathname + ": no additional page requests");
}

async function main() {
  await fs.access(path.join(dist, "manifest.json"));
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + dist,
      "--load-extension=" + dist,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1300, height: 850 }
  });
  const requestLog = [];
  try {
    await context.setOffline(true);
    await context.route(/^https?:\/\//, async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === account) {
        requestLog.push(url.href);
        if (
          route.request().isNavigationRequest() &&
          accountPaths.includes(url.pathname + url.search)
        )
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: accountFixture(url.pathname !== "/")
          });
      }
      if (url.href === topicUrl)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: postFixture() });
      return route.abort();
    });
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 12000 }));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "dark",
          previsitFirstPageForTopicImages: false,
          prewarmPostImages: false
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(14000);
    await page.goto(topicUrl);
    await page.locator("#cc98-comfort-app").waitFor();
    const positive = await page.evaluate(() => ({
      token: getComputedStyle(document.documentElement)
        .getPropertyValue("--cc98-comfort-bg")
        .trim(),
      fetchWrapped: !/\[native code\]/.test(Function.prototype.toString.call(window.fetch)),
      monitor: window.__cc98RebornSubmitMonitorInstalled === true
    }));
    assert.ok(positive.token, "forum positive control has injected theme CSS");
    assert.equal(positive.monitor, true, "forum positive control receives MAIN monitor");
    assert.equal(positive.fetchWrapped, true, "forum positive control wraps fetch");
    for (const pathname of accountPaths) await checkAccount(page, requestLog, pathname);
    console.log(
      "Account homepage and registration: native UI/store/network unchanged; no theme CSS, standalone KaTeX CSS, MAIN fetch/XHR monitor or Reborn app. Forum positive control still works."
    );
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
