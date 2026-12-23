// Offline MV3 regression: real messaging, native account checks, auth-tab
// lifecycle and callback handling. No live WebVPN or OpenID endpoints.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const forum =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab/";
const key = "cc98RebornOpenIdBinding:v1";
const overlay = ".cc98-rebuild-openid-bind-overlay";
const fixture = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><title>CC98论坛</title>
  <body><div id="root">
  <div class="headerShell headerShell-mainPage"><div class="header"></div>
    <div class="topBar-mainPage"><div class="topBarRow"><div class="topBarRight">
      <div class="topBarUserInfo"><div class="topBarUserName"></div></div>
      <div class="topBarUserCenter"><a href="${forum}usercenter">个人中心</a></div>
    </div></div></div>
  </div>
  <div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div>
    <div class="mainPageListRow"><div class="mainPageListBoardName"><a href="${forum}board/81">[校园信息]</a></div>
    <div class="mainPageListTitle"><a href="${forum}topic/7100001/1">测试话题</a></div></div>
  </div></div></div>
  <script>
    window.mount = (id) => {
      const name = "测试账号";
      const old = document.querySelector(".topBarUserName");
      const label = old.cloneNode(false);
      label.textContent = name;
      const menu = {handleMouseEvent(){},logOff(){},props:{userInfo:{id,name}}};
      Object.defineProperty(label, "__reactFiber$fixture", {
        enumerable:true, get(){window.checked = id;return {return:{stateNode:menu}};}
      });
      window.checked = null;
      old.replaceWith(label);
    };
    mount(12);
  </script></body></html>`;

async function main() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--load-extension=" + extension,
      "--disable-extensions-except=" + extension
    ]
  });
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", (r) => {
      const url = r.request().url();
      if (url.startsWith("chrome-extension://")) return r.continue();
      if (url === forum)
        return r.fulfill({ contentType: "text/html;charset=utf-8", body: fixture });
      if (url.startsWith("https://www.cc98.org/?code=offline&state="))
        return r.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      return r.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() => {
      const create = chrome.tabs.create.bind(chrome.tabs);
      globalThis.authCount = 0;
      chrome.tabs.create = ({ url, ...options }, callback) => {
        const auth = new URL(url);
        if (
          auth.hostname !== "webvpn.zju.edu.cn" ||
          !auth.pathname.endsWith("/connect/authorize") ||
          !auth.searchParams.get("state")
        )
          throw Error("Unexpected authorization URL");
        globalThis.authCount++;
        globalThis.testCallback =
          "https://www.cc98.org/?code=offline&state=" +
          encodeURIComponent(auth.searchParams.get("state"));
        return create({ ...options, url: "about:blank" }, callback);
      };
      globalThis.fetch = async (value) => {
        const u = new URL(value);
        if (u.origin === "https://webvpn.zju.edu.cn") {
          if (u.pathname.endsWith("/connect/token"))
            return Response.json({ access_token: "offline", expires_in: 3600 });
          if (u.pathname.endsWith("/me")) return Response.json({ id: 12, name: "测试账号" });
        }
        return new Response(null, { status: 404 });
      };
      return chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "dark",
          homeHotOnly: true
        }
      });
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript((selector) => {
      window.changes = [];
      new MutationObserver((records) => {
        for (const record of records)
          for (const kind of ["addedNodes", "removedNodes"])
            for (const node of record[kind])
              if (node.matches?.(selector))
                window.changes.push(kind + ":" + node.dataset.accountId);
      }).observe(document, { childList: true, subtree: true });
    }, overlay);
    await page.goto(forum);
    const prompt = page.locator(overlay);
    const bind = prompt.getByRole("button", { name: "绑定同一账号" });
    const state = prompt.locator(".cc98-rebuild-openid-bind-status");
    const changes = () => page.evaluate(() => window.changes);
    const remount = async (id = 12) => {
      await page.evaluate((uid) => window.mount(uid), id);
      await page.waitForFunction((uid) => window.checked === uid, id);
    };
    const authPage = () => ctx.waitForEvent("page", { timeout: 8000 });
    await bind.waitFor();
    await page.locator("#cc98-comfort-app .topBarUserName").first().waitFor();
    await remount();
    assert.deepEqual(await changes(), ["addedNodes:12"], "startup must not remount the gate");

    // React can unmount the label for a frame. Clicking in this gap must
    // neither dismiss the prompt nor authorize using the previous identity.
    await bind.evaluate(async (button) => {
      const node = document.querySelector(".topBarUserName");
      const parent = node.parentNode;
      node.remove();
      window.checked = null;
      button.click();
      await new Promise(requestAnimationFrame);
      parent.append(node);
    });
    await page.waitForFunction(() => window.checked === 12);
    assert.deepEqual(await changes(), ["addedNodes:12"], "missing header is not a logout");
    assert.equal(await worker.evaluate(() => globalThis.authCount), 0);
    const [first] = await Promise.all([authPage(), bind.click()]);
    await remount();
    assert.equal(await state.getAttribute("data-state"), "pending");
    assert(await bind.isDisabled());
    await first.close();
    await prompt.locator('[data-state="error"]').waitFor();
    await remount();
    assert.equal(await state.getAttribute("data-state"), "error");
    assert(await bind.isEnabled());
    assert.deepEqual(await changes(), ["addedNodes:12"], "retry must use the same dialog");

    // Two clicks before the replacement header's UID has come back must
    // preserve this dialog and start exactly one new authorization.
    const [second] = await Promise.all([
      authPage(),
      bind.evaluate((button) => {
        window.mount(12);
        button.click();
        button.click();
      })
    ]);
    await remount();
    assert.equal(await state.getAttribute("data-state"), "pending");
    const closed = second.waitForEvent("close", { timeout: 8000 });
    // tabs.onUpdated closes the auth tab as soon as the callback URL appears.
    await second.goto(await worker.evaluate(() => globalThis.testCallback)).catch((e) => {
      if (!second.isClosed() && !e.message.includes("ERR_ABORTED")) throw e;
    });
    await closed;
    await prompt.waitFor({ state: "detached" });
    await remount();
    assert.equal(
      await worker.evaluate(
        async (k) => String((await chrome.storage.local.get(k))[k]?.userId),
        key
      ),
      "12"
    );
    assert.deepEqual(await changes(), ["addedNodes:12", "removedNodes:12"]);

    // Same display name, real account change. Never reuse a verified UID.
    await remount(13);
    await page.locator(overlay + '[data-account-id="13"]').waitFor();
    // A permanently missing header must not leave a stale gate forever.
    await page.evaluate(() => {
      const node = document.querySelector(".topBarUserName");
      const parent = node.parentNode;
      node.remove();
      window.restoreHeader = () => parent.append(node);
    });
    await prompt.waitFor({ state: "detached" });
    await page.evaluate(() => window.restoreHeader());
    await page.locator(overlay + '[data-account-id="13"]').waitFor();
    await page
      .locator(".topBarUserInfo")
      .first()
      .evaluate((node) => {
        node.innerHTML = '<a href="/logOn">登录</a>';
      });
    await prompt.waitFor({ state: "detached" });
    assert.equal(await worker.evaluate(() => globalThis.authCount), 2);
    console.log(
      "WebVPN OpenID: one stable dialog, cancel/retry, successful callback, UID switch and guest cleanup passed."
    );
  } finally {
    await ctx.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
