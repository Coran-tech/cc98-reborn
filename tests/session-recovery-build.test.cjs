// Offline MV3: immutable native header and a second tab changing only a synthetic
// self record. No credentials, external endpoints or actual forms are used.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const repo = process.env.CC98_TEST_REPO || path.join(__dirname, "..");
const { executable } = require(path.join(repo, "tests/new-topics-virtual.test.cjs"));
const ext = path.resolve(process.argv[2] || "dist/chrome-mv3");
const origin = "https://www.cc98.org";
const binding = "cc98RebornOpenIdBinding:v1";
const target = "cc98RebornLoginReadingTarget:v1";
const guest = '<div class="topBarText"><a href="/logOn">登录</a></div>';
const member = '<a href="/user/id/12345"><span class="topBarUserName">模拟账号</span></a>';
const error =
  '<div class="errorState"><div class="errorTitle">访问失败</div><div class="errorText">您当前未登录</div><a href="/logOn?returnUrl=https://other.example/">点我登录</a></div>';
const focus =
  '<div class="focus-root"><div class="focus-nav"><a href="/focus/board">关注版面</a></div><div class="focus-board-area"><div class="focus-board focus-hover" id="focusBoard_0">全部帖子</div><div class="focus-board" id="focusBoard_106">学习天地</div><div class="focus-board" id="focusBoard_107">开怀一笑</div></div><div class="focus-topic-topicArea"></div></div>';
const item =
  '<div class="focus-topic"><a class="focus-topic-title" href="/topic/56789">测试帖子</a><a class="focus-topic-right" href="/board/105">测试版面</a></div>';
const login =
  '<div class="login"><form><p id="loginMessage"></p><button type="button">模拟界面</button></form></div>';
const main =
  '<div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div><div class="mainPageListRow"><div class="mainPageListBoardName"><a href="/board/105">[测试版面]</a></div><div class="mainPageListTitle"><a href="/topic/12345/1">离线样本</a></div></div></div></div>';
function html(header, content) {
  return (
    '<!doctype html><meta charset="utf-8"><title>CC98论坛</title><body><div id="root"><div class="headerShell headerShell-mainPage"><div class="topBar-mainPage"><div class="topBarRight"><div class="topBarUserInfo">' +
    header +
    '</div></div></div></div><section id="fixture">' +
    content +
    "</section></div></body>"
  );
}

async function run() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.CC98_BROWSER || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--load-extension=" + ext,
      "--disable-extensions-except=" + ext,
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ]
  });
  try {
    await context.setOffline(true);
    const visits = [];
    const errors = [];
    let current = false;
    let list = error;
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (
        request.resourceType() !== "document" ||
        url.origin !== origin ||
        request.method() !== "GET"
      )
        return route.abort();
      visits.push(url.pathname);
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html(
          current ? member : guest,
          url.pathname === "/logOn" ? login : url.pathname.startsWith("/focus") ? list : main
        )
      });
    });
    const sw = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await sw.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeMode: "dark",
          openLinksInNewTab: true,
          homeHotOnly: true,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const bind = (on) =>
      sw.evaluate(
        ([on, key]) =>
          on
            ? chrome.storage.local.set({ [key]: { bound: true, userId: "12345" } })
            : chrome.storage.local.remove(key),
        [on, binding]
      );
    const other = await context.newPage();
    await other.goto(origin + "/logOn");
    const setUser = async (id) => {
      current = !!id;
      await other.evaluate(
        (id) =>
          id
            ? localStorage.setItem(
                "userInfo",
                "obj-" + JSON.stringify({ id, name: id === 12345 ? "模拟账号" : "第二账号" })
              )
            : localStorage.removeItem("userInfo"),
        id
      );
    };
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(6500);
    const ui = page.locator("#cc98-comfort-app");
    const reportStatus = async (text) => {
      await page.evaluate(() => {
        const form = document.querySelector(".login form");
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        form.querySelector("#loginMessage").textContent = "登录中";
      });
      await page.evaluate(
        (text) => (document.querySelector("#loginMessage").textContent = text),
        text
      );
    };
    await page.goto(origin + "/focus/favorite");
    await ui.getByText("登录后即可查看关注").waitFor();
    await ui.getByText("去登录").click();
    await page.locator("form[data-cc98-login-redirect-bound]").waitFor({ state: "attached" });
    await reportStatus("登录失败");
    assert.equal(page.url(), origin + "/logOn");
    await reportStatus("登录成功 正在返回");
    await page.waitForURL(origin + "/focus/favorite");
    await ui.getByText("去登录").waitFor();
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), target), null);
    await page.goto(origin + "/logOn");
    await page.locator("form[data-cc98-login-redirect-bound]").waitFor({ state: "attached" });
    await page.evaluate(
      (k) =>
        sessionStorage.setItem(
          k,
          JSON.stringify({ at: Date.now(), href: "https://other.example/focus" })
        ),
      target
    );
    await reportStatus("登录成功");
    await page.waitForURL(origin + "/");
    console.log("401 login return and rejected external URL OK");

    await setUser(12345);
    await bind(true);
    await page.reload();
    await ui.locator(".topBarUserName").first().waitFor();
    await setUser(null);
    await bind(false);
    await ui.getByText("登录", { exact: true }).first().waitFor();
    assert.equal(await ui.locator(".topBarUserName").count(), 0);
    assert.equal(await page.locator(".cc98-rebuild-openid-bind-overlay").count(), 0);
    await page.goto(origin + "/focus");
    await ui.getByText("去登录").waitFor();
    const before = visits.length;
    list = focus;
    await setUser(12345);
    await ui.getByText("刷新账号").waitFor();
    assert.equal(visits.length, before, "self record without binding is not enough");
    await bind(true);
    await page.bringToFront();
    await ui.getByText("正在加载关注列表…").waitFor();
    assert.equal(visits.length, before + 1);
    const update = (value) =>
      page.evaluate((v) => (document.querySelector(".focus-topic-topicArea").innerHTML = v), value);
    await update('<div class="focus-empty">暂无收藏</div>');
    await ui.getByText("暂时没有帖子").waitFor();
    await update(item);
    await ui.getByText("测试帖子").first().waitFor();
    await page.evaluate(() => {
      document.querySelectorAll(".focus-board").forEach((chip) => {
        chip.onclick = () => {
          document.querySelector(".focus-hover").classList.remove("focus-hover");
          chip.classList.add("focus-hover");
        };
      });
    });
    const pending = ui.locator(".cc98-rebuild-focus-updating");
    for (const id of [106, 107, 0]) {
      await ui.locator('[data-focus-board="' + id + '"]').click();
      await pending.waitFor();
      assert.equal(await ui.locator('.cc98-rebuild-feed[aria-busy="true"][inert]').count(), 1);
      if (id === 106 && process.env.CC98_CAPTURE) await page.screenshot({ path: "tmp/focus.png" });
      await update(
        item
          .replace("/board/105", "/board/" + (id || 105))
          .replace("/topic/56789", "/topic/" + (id + 56789))
      );
      await pending.waitFor({ state: "detached" });
      assert.equal(await ui.locator(".cc98-rebuild-feed[inert]").count(), 0);
    }
    console.log("Focus switch loading and result replacement OK");
    await setUser(12346);
    await ui.getByText("账号状态已变更").waitFor();
    await update(item + item);
    await page.waitForLoadState("networkidle");
    assert.equal(await ui.getByText("测试帖子").count(), 0);
    assert.equal(visits.length, before + 1);
    await setUser(null);
    await bind(false);
    list = error;
    await page.goto(origin + "/focus/user");
    await ui.getByText("去登录").waitFor();
    const count = visits.length;
    await setUser(12345);
    await Promise.all([page.waitForEvent("domcontentloaded"), bind(true)]);
    await ui.getByText("重新加载").waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForLoadState("networkidle");
    assert.equal(visits.length, count + 1, "a second 401 keeps manual retry and must not loop");
    assert.deepEqual(errors, []);
    console.log("Cross-tab sign-out, bound retry, empty vs pending, stale user isolation OK");
  } finally {
    await context.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
