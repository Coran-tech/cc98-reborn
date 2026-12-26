// Load the actual extension on representative native header markup without using a CC98 account.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const ext = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const direct = "https://www.cc98.org";
const mount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const proxyPath = "https://webvpn.zju.edu.cn" + mount;
const proxyHost = "https://www-cc98-org-s.webvpn.zju.edu.cn";
const messagePath = "/message/response";
const readLater = "#cc98-reborn-read-later";
const blacklist = "#cc98-reborn-blacklist";
const title = "CC98论坛";
const entry = (base) => `<div class="topBarRight"><div class="topBarUserInfo">
    <div class="topBarMessage"><a href="${base + messagePath}" class="messageTopBar">
      <div class="topBarBell"><i class="fa fa-bell-o">原站铃铛</i></div><div class="message-counter">3</div>
    </a></div>
    <div class="topBarUserImg"><img alt="" src="${base}/avatar.png"></div>
    <div class="topBarUserName">测试用户</div>
  </div>
  <div class="topBarMessageDetails-mainPage"><ul><li>
    <a href="${base + messagePath}">回复我的 <span class="message-counterLi">3</span></a>
  </li></ul></div>
  </div>`;
const home = (base, late) => `<!doctype html><html lang="zh-CN"><head>
  <meta charset="utf-8"><title>${title}</title></head><body><div id="root">
  <div class="headerShell headerShell-mainPage"><div class="header"></div>
    <div class="topBar-mainPage"><div class="topBarRow">${late ? "" : entry(base)}</div></div>
  </div>
  <div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div>
    <div class="mainPageListRow"><div class="mainPageListBoardName"><a href="${base}/board/81">[校园信息]</a></div>
    <div class="mainPageListTitle"><a href="${base}/topic/7100000/1">话题</a></div></div>
  </div></div></div></body></html>`;

async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
    viewport: { width: 1360, height: 850 }
  });
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === "chrome-extension:") return route.continue();
      const base = [proxyPath, proxyHost, direct].find((b) => u.href.startsWith(b + "/"));
      if (!base) return route.abort();
      if (u.origin + u.pathname === base + "/")
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: home(base, u.searchParams.has("late"))
        });
      if (u.origin + u.pathname === base + messagePath)
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><meta charset="utf-8"><title>${title}</title><div id="root"><div class="topBar">${entry(base)}</div><div class="message-root">合成消息页</div></div>`
        });
      if (route.request().resourceType() === "image")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"></svg>'
        });
      return route.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const settings = (patch = {}) =>
      worker.evaluate(
        (overrides) =>
          chrome.storage.local.set({
            cc98ComfortSettings: {
              enabled: true,
              rebuildUi: true,
              themeStyle: "modern",
              themeMode: "dark",
              homeHotOnly: true,
              ...overrides
            },
            "cc98RebornOpenIdBinding:v1": { bound: true, userId: "12", userName: "测试用户" }
          }),
        patch
      );
    await settings();
    const page = await ctx.newPage();
    page.setDefaultTimeout(6500);
    const toolbar = page.locator("#cc98-comfort-app > .cc98-rebuild-topbar");
    const bell = toolbar.locator(".topBarBell");
    const kind = (name) => page.locator(`#cc98-comfort-app[data-page-kind="${name}"]`);
    const avatar = toolbar.locator(".topBarUserImg img");
    const menu = toolbar.locator(".cc98-rebuild-side-topbar-menu");
    const response = menu.locator(`a[href$="${messagePath}"]`);
    const verify = async (name) => {
      await kind(name).waitFor();
      await bell.waitFor({ state: "attached" });
      assert.equal(await bell.isVisible(), false, page.url());
    };
    const verifyMenu = async (base) => {
      await avatar.hover();
      await response.waitFor({ state: "visible" });
      assert.equal(await menu.locator("[data-cc98-side-menu-kind=message]").count(), 4);
      assert.equal(await response.locator(".cc98-rebuild-side-topbar-menu-count").innerText(), "3");
      assert.equal(await response.getAttribute("href"), base + messagePath);
    };
    const mountLate = async (base) => {
      await kind("home").waitFor();
      await page.evaluate((markup) => {
        document.querySelector("#root .topBarRow").insertAdjacentHTML("beforeend", markup);
      }, entry(base));
      await verify("home");
    };
    await page.goto(direct + "/");
    await verify("home");
    await verifyMenu(direct);
    await toolbar.getByRole("link", { name: "稍后再看" }).click();
    await page.waitForURL(direct + "/" + readLater);
    await verify("readLater");
    await page.goto(direct + "/?fixture=blacklist" + blacklist);
    await verify("blacklist");

    await page.goto(proxyPath + "/");
    await verify("home");
    await toolbar.getByRole("link", { name: "稍后再看" }).click();
    await page.waitForURL(proxyPath + "/" + readLater);
    await verify("readLater");
    await verifyMenu(proxyPath);
    await response.click();
    await page.waitForURL(proxyPath + messagePath);
    await verify("message");

    await page.goto(proxyPath + "/" + blacklist);
    await verify("blacklist");
    await page.goto(proxyHost + "/?late");
    await mountLate(proxyHost);

    await settings({ themeStyle: "ascii" });
    await page.goto(direct + "/?late");
    await page.locator('html[data-cc98-comfort-style="ascii"]').waitFor();
    await mountLate(direct);
    await verifyMenu(direct);
    await page.goto(proxyPath + "/");
    await verify("home");

    // A saved preference from the retired rail must not move or duplicate the account menu.
    await settings({ sideTopbar: true });
    await page.goto(direct + "/");
    await verify("home");
    assert.equal(await page.locator("html").getAttribute("data-cc98-comfort-side-topbar"), null);
    assert.equal(await toolbar.evaluate((el) => getComputedStyle(el).position), "sticky");
    assert.equal(await page.locator(".cc98-rebuild-side-rail-menu").count(), 0);
    await verifyMenu(direct);

    const nativeBell = page.locator("#root .topBarBell");
    await settings({ enabled: false });
    await toolbar.waitFor({ state: "detached" });
    await nativeBell.waitFor({ state: "visible" });
    await page.goto(direct + "/");
    await nativeBell.waitFor({ state: "visible" });
    assert.equal(await toolbar.count(), 0);
    console.log(
      "Direct and WebVPN bells hidden in both styles; late header, unread menu and original UI passed."
    );
  } finally {
    await ctx.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
