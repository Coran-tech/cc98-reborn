// Offline real MV3 content script on the path-based WebVPN forum mount.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const ext = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const origin = "https://webvpn.zju.edu.cn";
const forum = origin + "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const api = origin + "/https/77726476706e69737468656265737421f1e748d22433310830079bab";
const topics = Array.from({ length: 10 }, (_, i) => ({
  id: 7100000 + i,
  title: "校园话题 " + (i + 1),
  boardId: 81,
  boardName: "校园信息"
}));
const entry = (label) =>
  `<div class="topBarRight"><div class="topBarUserInfo"><div class="topBarUserImg"><img src="${forum}/static/photo.jpg"></div><div class="topBarUserName">${label}</div></div></div>`;
function html(pending) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>CC98论坛</title></head><body><div id="root">
    <div class="headerShell headerShell-mainPage"><div class="header"></div><div class="topBar-mainPage"><div class="topBarRow">${pending ? "" : entry("用户甲")}</div></div></div>
    <div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div>${topics.map((t) => `<div class="mainPageListRow"><div class="mainPageListBoardName"><a href="${forum}/board/81">[校园信息]</a></div><div class="mainPageListTitle"><a href="${forum}/topic/${t.id}/1">${t.title}</a></div></div>`).join("")}</div></div>
    <a id="body-author" href="${forum}/user/id/88"><img alt="其他人的头像" src="${forum}/static/other.jpg">另一个用户</a>
    </div></body></html>`;
}
async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + ext, "--disable-extensions-except=" + ext],
    viewport: { width: 1360, height: 850 }
  });
  try {
    await ctx.setOffline(true);
    await ctx.addInitScript(() => {
      if (location.hostname === "www.cc98.org") {
        localStorage.setItem(
          "currentUser",
          'obj-{"profile":{"uid":"12","userName":"legacy","faceUrl":"https://www.cc98.org/avatar.jpg"}}'
        );
        localStorage.setItem(
          "accessToken_expirationTime",
          String(Math.floor(Date.now() / 1000) + 900)
        );
        localStorage.setItem("accessToken", "str-Bearer offline-test");
        return;
      }
      localStorage.setItem("__vpn_www.cc98.org", JSON.stringify({ uuid: 12 }));
      localStorage.setItem("__12_accessToken", "str-Bearer offline-test");
      localStorage.setItem("accessToken", "str-Bearer other-app");
      localStorage.setItem("userInfo", 'obj-{"id":800,"name":"其他站点的账号"}');
    });
    let info = 0,
      details = 0;
    await ctx.route("**/*", (r) => {
      const url = r.request().url(),
        u = new URL(url);
      if (u.protocol === "chrome-extension:") return r.continue();
      if (url === "https://www.cc98.org/")
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body: html(true).replaceAll(forum, "https://www.cc98.org")
        });
      if (u.origin + u.pathname === forum + "/")
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body: html(u.searchParams.has("pending"))
        });
      if (url === api + "/config/index") {
        info++;
        return r.fulfill({ json: { onlineUserCount: 67, hotTopic: topics } });
      }
      if (url.startsWith(api + "/topic/basic?")) {
        assert.equal(r.request().headers().authorization, "Bearer offline-test");
        details++;
        return r.fulfill({
          json: u.searchParams
            .getAll("id")
            .map((id) => ({ id: Number(id), replyCount: Number(id) - 7100000, hitCount: 75 }))
        });
      }
      if (r.request().resourceType() === "image")
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"></svg>'
        });
      return r.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "dark",
          homeHotOnly: true,
          previsitFirstPageForTopicImages: false,
          prewarmPostImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: "12", userName: "用户甲" }
      })
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    const bar = page.locator("#cc98-comfort-app .cc98-rebuild-actions");
    await page.goto(forum + "/");
    await bar
      .locator(".topBarRight .topBarUserName")
      .getByText("用户甲", { exact: true })
      .waitFor();
    await page.waitForFunction(() => {
      const a = [...document.querySelectorAll("#cc98-comfort-app .cc98-rebuild-home-stats")];
      return (
        a.length === 10 &&
        a.every(
          (n, i) => [...n.querySelectorAll("b")].map((b) => b.textContent).join("/") === i + "/75"
        )
      );
    });
    assert.equal(info, 1);
    assert.equal(details, 1);
    assert.equal(
      await bar.locator(".cc98-rebuild-user-fallback,.cc98-rebuild-forced-user-entry").count(),
      0
    );
    await page.goto(forum + "/?pending=1");
    // Unknown identity on a shared gateway stays neutral; neither a foreign
    // storage record nor a post author's profile is the signed-in user.
    const pending = bar.locator(".cc98-rebuild-user-fallback");
    await pending.waitFor();
    await page.waitForTimeout(1500); // allow initial whole-shell rebuilds
    await pending.evaluate((n) => {
      window.stableEntry = n;
    });
    await page.waitForTimeout(1500);
    assert(
      await pending.evaluate((n) => n === window.stableEntry),
      "stabilization retained the same fallback across timer passes"
    );
    assert(await page.locator("#root #body-author").count(), "author remained in the native page");
    await page.evaluate(
      (markup) =>
        document.querySelector("#root .topBarRow").insertAdjacentHTML("beforeend", markup),
      entry("隐私模式")
    );
    await bar
      .locator(".topBarRight .topBarUserName")
      .getByText("隐私模式", { exact: true })
      .waitFor();
    assert.equal(await bar.locator(".cc98-rebuild-forced-user-entry").count(), 0);
    assert.equal(await page.locator("#root .cc98-rebuild-forced-user-entry").count(), 0);
    await page.evaluate((url) => {
      localStorage.removeItem("userInfo");
      localStorage.removeItem("__12_accessToken");
      document.querySelector("#root .topBarRow").innerHTML =
        '<div class="topBarUserInfo"><div class="topBarText"><a href="' +
        url +
        '/logOn">登录</a></div></div>';
    }, forum);
    await bar.locator('.cc98-rebuild-guest-user-entry a[href*="/logOn"]').waitFor();
    assert.equal(await bar.locator(".topBarUserName").count(), 0);
    await page.goto("https://www.cc98.org/");
    const legacy = bar.locator(".cc98-rebuild-forced-user-entry");
    await legacy.locator(".topBarUserName").getByText("legacy", { exact: true }).waitFor();
    assert.equal(
      await legacy.locator(".topBarUserImg img").getAttribute("src"),
      "https://www.cc98.org/avatar.jpg"
    );
    console.log(
      "WebVPN mounted home: all ten authenticated counters, stable native and pending header, privacy mask and logout passed."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
