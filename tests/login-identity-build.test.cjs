// Real MV3 content scripts on offline native forum/login fixtures. No account or transaction.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const tokenUrl = "https://openid.cc98.org/connect/token";
const key = "cc98RebornOpenIdBinding:v1";
const overlay = ".cc98-rebuild-openid-bind-overlay";
const guest = '<div class="topBarText"><a href="/logOn">登录</a></div>';
const member =
  '<a class="topBarUserCenter-mainPage" href="/user/id/12345"><span class="topBarUserName">测试会员</span></a>';
const head = (content) =>
  '<div class="headerShell headerShell-mainPage"><div class="header"></div><div class="topBar-mainPage"><div class="topBarRow"><div class="topBarRight"><div class="topBarUserInfo">' +
  content +
  "</div></div></div></div></div>";
const topics =
  '<div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div><div class="mainPageListRow"><div class="mainPageListBoardName"><a href="/board/81">[版面]</a></div><div class="mainPageListTitle"><a href="/topic/6723443/1">公开话题</a></div></div></div><a href="/user/id/456">楼主</a></div>';
const html = (body) =>
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CC98论坛</title><body><div id="root">' +
  body +
  "</div></body></html>";
const form = `<div class="login"><form><input name="username"><input type="password" name="password"><button type="submit">登录</button><p class="login-message" id="loginMessage"></p></form></div>
<script>document.querySelector(".login form").onsubmit = async (e) => {
  e.preventDefault();
  const message = document.querySelector("#loginMessage"), button=e.currentTarget.querySelector("button");
  message.textContent="登录中"; button.disabled=true;
  try {
    const response = await fetch("${tokenUrl}", {method:"POST"});
    if (!response.ok) throw Error("密码错误");
    window.seedMember();
    message.textContent="登录成功 正在返回";
    setTimeout(() => location.assign("/"), 700);
  } catch(error) {
    // A changed expiration timestamp is not proof that this login attempt succeeded.
    localStorage.setItem("refresh_token_expirationTime", String(Math.floor(Date.now()/1000)+1800));
    message.textContent="登录失败 未知错误 " + error.message;
  } finally {button.disabled=false;}
};</script>`;

async function main() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension]
  });
  try {
    await ctx.setOffline(true);
    let outcome = "dns",
      currentHeader = "",
      tokenPosts = 0;
    await ctx.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.href === tokenUrl && req.method() === "POST") {
        tokenPosts++;
        return outcome === "dns"
          ? route.abort("namenotresolved")
          : route.fulfill({
              status: outcome === "good" ? 200 : 400,
              headers: { "access-control-allow-origin": origin },
              json:
                outcome === "good" ? { access_token: "offline-only" } : { error: "invalid_grant" }
            });
      }
      if (url.origin === origin && url.pathname === "/")
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: html(head(currentHeader) + topics)
        });
      if (url.origin === origin && url.pathname === "/logOn")
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: html(head(guest) + form)
        });
      return route.abort();
    });
    await ctx.addInitScript(() => {
      if (location.origin !== "https://www.cc98.org") return;
      window.seedMember = () => {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const part = (obj) => btoa(JSON.stringify(obj)).replace(/=/g, "");
        const token = part({ alg: "none" }) + "." + part({ sub: "12345", exp }) + ".fixture";
        localStorage.setItem("accessToken", "str-Bearer " + token);
        localStorage.setItem("refresh_token_expirationTime", String(exp));
        localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试会员"}');
      };
      const mode = new URL(location.href).searchParams.get("setup");
      if (mode) {
        localStorage.clear();
        sessionStorage.clear();
        // "home" contains "me"; scanning arbitrary storage keys plus recursive id extraction
        // used to admit the first hot topic from this unrelated cache as the signed-in user.
        localStorage.setItem(
          "homeSnapshot",
          'obj-{"hotTopic":[{"id":6723443,"author":{"id":456}}]}'
        );
        if (mode === "member") window.seedMember();
        if (mode === "stale")
          localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试会员"}');
      }
      // Detect transient wrong gates, not just a panel that survives the final timeout.
      new MutationObserver((records) => {
        for (const { addedNodes } of records)
          for (const node of addedNodes)
            if (
              node.nodeType === 1 &&
              (node.matches(".cc98-rebuild-openid-bind-overlay") ||
                node.querySelector(".cc98-rebuild-openid-bind-overlay"))
            )
              sessionStorage.setItem("test:saw-gate", node.textContent);
      }).observe(document, { childList: true, subtree: true });
    });
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await sw.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          homeHotOnly: true,
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const bind = (userId = "12345") =>
      sw.evaluate(
        ([k, id]) =>
          chrome.storage.local.set({
            [k]: { bound: true, userId: id, userName: "测试会员", boundAt: Date.now() }
          }),
        [key, userId]
      );
    const unbind = () => sw.evaluate((k) => chrome.storage.local.remove(k), key);
    const readBinding = () =>
      sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k]?.userId, key);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const goto = (p) => page.goto(origin + p, { waitUntil: "domcontentloaded", timeout: 30000 });
    const home = () =>
      page.locator("#cc98-comfort-app").getByText("公开话题", { exact: true }).first().waitFor();
    const noGate = async (label) => {
      await page.waitForTimeout(1500);
      const shown = await page.evaluate(() => sessionStorage.getItem("test:saw-gate"));
      assert.equal(shown, null, label);
      assert.equal(await page.locator(overlay).count(), 0, label);
    };
    const only = process.env.CC98_LOGIN_TEST_CASE;
    if (!only || only === "home") {
      await unbind();
      currentHeader = guest;
      await goto("/?setup=guest");
      await home();
      await noGate("public hot topics are not a signed-in identity");
      await bind();
      await goto("/?setup=stale");
      await home();
      await noGate("leftover userInfo must not override a native guest header");
      assert.equal(await readBinding(), "12345", "visiting a guest home is not an explicit logout");
      currentHeader = "";
      await goto("/?setup=guest");
      await home();
      await noGate("a missing header is not an account switch");
      assert.equal(await readBinding(), "12345", "a topic UID must not erase the real binding");
    }
    if (!only || only === "login") {
      await bind();
      currentHeader = guest;
      await goto("/logOn?setup=guest");
      const login = page.locator("#cc98-comfort-app .login");
      const submit = login.getByRole("button", { name: "登录", exact: true });
      const status = login.locator("#loginMessage");
      for (const [scenario, text] of [
        ["dns", "Failed to fetch"],
        ["bad", "密码错误"]
      ]) {
        outcome = scenario;
        await submit.click();
        await status.filter({ hasText: text }).waitFor();
        await noGate("a failed native login is not a successful forum session");
        assert.equal(
          new URL(page.url()).pathname,
          "/logOn",
          "show the original error and allow retry"
        );
        assert.equal(await submit.isEnabled(), true);
        assert.equal(
          await readBinding(),
          "12345",
          "a failed login must not clear an existing binding"
        );
      }
      assert.equal(tokenPosts, 2, "each failure is one intercepted test request");
      await unbind();
      currentHeader = member;
      outcome = "good";
      await submit.click();
      await home();
      await page
        .locator(overlay)
        .getByText(/当前网页账号：测试会员/)
        .waitFor();
      assert.equal(tokenPosts, 3, "retry should succeed normally");
    }
    if (!only || only === "bound") {
      await bind();
      currentHeader =
        member + '<ul class="topBarUserCenter"><li data-test-logout>退出登录</li></ul>';
      await goto("/?setup=member");
      await home();
      await noGate("correctly bound member keeps the home accessible");
      assert.equal(await readBinding(), "12345");
      // The native menu normally opens on hover. Activate its existing logout item,
      // as opposed to merely navigating to a public page or a failed login form.
      await page.locator("[data-test-logout]").first().dispatchEvent("click");
      await page.waitForURL((url) => url.pathname.toLowerCase() === "/logon");
      assert.equal(await readBinding(), undefined, "explicit logout still clears the binding");
      // A verified switch (even with the same display name) still requires a new binding.
      await bind("789");
      currentHeader = member;
      await goto("/?setup=member");
      await home();
      await page
        .locator(overlay)
        .getByText(/当前网页账号：测试会员/)
        .waitFor();
      assert.equal(
        await readBinding(),
        undefined,
        "confirmed different UID releases the old binding"
      );

      // During SPA reconciliation credentials can disappear before the page component unmounts.
      await page.evaluate((entry) => {
        localStorage.removeItem("userInfo");
        localStorage.removeItem("accessToken");
        localStorage.removeItem("refresh_token_expirationTime");
        document.querySelector("#root .topBarRow").innerHTML =
          '<div class="topBarRight"><div class="topBarUserInfo">' + entry + "</div></div>";
      }, guest);
      await page.locator(overlay).waitFor({ state: "detached" });
    }
    console.log("Public home, native login errors/retry and correct account binding passed.");
  } finally {
    await ctx.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
