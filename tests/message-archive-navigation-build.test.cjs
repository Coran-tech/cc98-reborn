// Exercise native React-shaped lists and a real local archive without a live account.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const base = "https://www.cc98.org";
const ext = path.resolve(process.argv[2] || "dist/chrome-mv3");
const shell = (
  body
) => `<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/native.css">
<div id="root"><header class="topBar"><span class="topBarUserName">测试用户</span></header>${body}</div>`;
const messages = (body) =>
  shell(`<div class="message-root"><div class="message"><div class="message-content">
<nav class="message-nav"><a href="/message/response">回复我的</a><a href="/message/attme">@我的</a><a href="/message/system">系统通知</a><a href="/message/message">我的私信</a></nav>
<div class="message-right">${body}</div></div></div></div>`);
function fixture(url) {
  if (url.pathname.startsWith("/topic/100")) {
    const page = url.pathname.endsWith("/2") ? 2 : 1,
      floor = (page - 1) * 10 + 1;
    return shell(`<div class="topicInfo-info"><h1 id="essay1">离线查看引用</h1><button class="followTopic">收藏</button>
    <div class="reply" data-floor="${floor}"><span class="reply-floor">${floor}</span><a href="/user/id/12345">测试用户</a>
    <div class="reply-content"><div class="substance"><article>本地楼层 ${floor}
    <a href="/topic/100/1#1">查看原帖</a> · <a href="/topic/999/2#1">其他帖子</a> · <a href="/topic/100/2#5">缺失楼层</a></article></div></div>
    <div class="comment1">发表于 2026-10-28 12:00:00</div></div></div>
    <div class="pagination"><ul class="page-nav"><li><a href="/topic/100/1">1</a></li><li><a href="/topic/100/2">2</a></li></ul></div>`);
  }
  if (url.pathname === "/message/message")
    return messages(`<div class="message-message"><div class="message-message-people">
    <div class="message-message-pTitle">近期私信</div><div class="message-message-pList"><div id="contact_1"><div class="message-message-person"><div class="message-message-pName">小甲</div></div></div>
    <div class="message-message-plMore"><div id="moreShow">显示更多小伙伴</div></div></div></div>
    <div class="message-message-window"><div class="message-message-wHeader"><div class="message-message-wTitle">与 小甲 的私信</div></div>
    <div class="message-message-wContent" id="messageContent">${Array.from({ length: 40 }, (_, i) => `<div class="message-message-wc"><div class="message-message-wcReceiver"><div class="message-message-wcContent"><div class="message-message-wcText" id="${100 + i}">本地样例 ${i}</div></div></div></div>`).join("")}</div>
    <div class="message-message-wPost"><textarea class="message-message-wPostArea"></textarea></div></div></div>`);
  if (url.pathname === "/message/system")
    return messages(`<div class="message-system">
    <div class="message-system-box"><div class="message-system-box-content"><article><a href="/topic/100"><span>[color=gray]奖励《[标题]》 [原文]</span><br><span>[/color]</span></a></article></div></div></div>`);
  const active = url.pathname.includes("attme") ? "" : " active";
  return messages(`<div class="message-response">${active ? '<div class="message-response-box">本地回复</div>'.repeat(35) : ""}</div>
    <div class="message-pager"><div class="pagination"><ul class="page-nav">
    <li class="page-item"><a class="page-link${active}" href="/message/response/1#1">1</a></li>
    ${active ? '<li class="page-item"><a class="page-link" href="/message/response/2#1">2</a></li>' : ""}</ul></div></div>`);
}
async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.CC98_BROWSER || (await executable()),
    headless: true,
    viewport: { width: 1024, height: 640 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ]
  });
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin !== base || route.request().method() !== "GET") return route.abort();
      if (url.pathname === "/native.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (url.pathname === "/notification/at") return route.fulfill({ status: 500, body: "[]" });
      if (/^\/(message|topic)\//.test(url.pathname))
        return route.fulfill({ contentType: "text/html", body: fixture(url) });
      return route.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeMode: "dark",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: "测试用户" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    await ctx.addInitScript(() => {
      if (location.protocol === "https:")
        localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}');
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const visit = async (key) => {
      await page.goto(base + "/message/" + key);
      await page.locator(".cc98-rebuild-native-message").waitFor();
    };
    await visit("attme");
    const status = page.locator(".cc98-message-list-status");
    await status.filter({ hasText: "正在加载消息" }).waitFor();
    await page
      .locator(".page-link")
      .first()
      .evaluate((a) => a.classList.add("active"));
    await status.filter({ hasText: "暂无 @ 我的消息" }).waitFor();
    assert(!(await page.locator(".message-pager").isVisible()));
    await page.evaluate(async () => {
      await fetch("/notification/at?from=0&size=10");
    });
    await status.filter({ hasText: "消息加载失败" }).waitFor();
    if (process.env.CC98_QA) await page.screenshot({ path: "failed.png" });
    await visit("system");
    const award = page.locator(".message-system-box-content a");
    await award.hover();
    assert.equal(await award.textContent(), "奖励《[标题]》 [原文]");
    assert.equal(await award.getAttribute("href"), "/topic/100");
    assert.equal(await award.evaluate((el) => getComputedStyle(el).textDecorationLine), "none");
    if (process.env.CC98_QA) await page.screenshot({ path: "system.png" });
    await visit("response");
    const next = page.locator(".page-link").last();
    await next.evaluate(
      (a) =>
        (a.onclick = (e) => {
          e.preventDefault();
          history.pushState({}, "", a.href);
          setTimeout(() => {
            document.querySelector(".page-link.active").classList.remove("active");
            a.classList.add("active");
            document.querySelector(".message-response-box").textContent = "新一页";
          }, 100);
        })
    );
    await next.scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => scrollY > 100));
    await next.click();
    await page.waitForFunction(
      () =>
        document.querySelector(".message-response-box")?.textContent === "新一页" && scrollY === 0
    );
    assert(
      await page.evaluate(
        () =>
          document.querySelector(".message-response-box").getBoundingClientRect().top >=
          document.querySelector(".cc98-rebuild-topbar").getBoundingClientRect().bottom
      )
    );
    console.log("Loading, empty, failed, safe notification and pagination passed.");
    await visit("message");
    await page.locator('#contact_1[aria-current="true"]').waitFor();
    const pane = page.locator("#messageContent");
    await pane.evaluate((el) => {
      el.scrollTop = 150;
      document.querySelector("#moreShow").onclick = () => {
        window.readingTop = el.scrollTop;
        setTimeout(() => {
          window.beforeNativeJump = el.scrollTop;
          el.scrollTop = el.scrollHeight;
          window.nativeJump = el.scrollTop;
        }, 100);
      };
    });
    await page.locator("#moreShow").click();
    await page.waitForFunction(
      () => window.nativeJump > 200 && document.querySelector("#messageContent").scrollTop === 150
    );
    assert.deepEqual(
      await page.evaluate(() => [window.readingTop, window.beforeNativeJump]),
      [150, 150]
    );
    if (process.env.CC98_QA) await page.screenshot({ path: "dm.png" });
    await pane.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    assert(await pane.evaluate((el) => el.scrollTop > 200));
    await pane.evaluate((el) => {
      el.scrollTop = 120;
      window.nativeJump = 0;
      document.querySelector("#moreShow").click();
      document.querySelector(".message-message-person").click();
    });
    await page.waitForFunction(() => window.nativeJump > 200);
    assert(
      await pane.evaluate((el) => el.scrollTop > 200),
      "A deliberate contact switch supersedes the old anchor"
    );
    console.log("Only contact pagination restores conversation position.");
    await page.goto(base + "/topic/100");
    await page.locator(".cc98-topic-archive-entry").first().click();
    await page.getByRole("button", { name: "开始存档", exact: true }).click();
    await page
      .locator(".cc98-topic-archive-status")
      .filter({ hasText: "存档完成" })
      .waitFor({ timeout: 16000 });
    const opening = ctx.waitForEvent("page");
    const view = page.getByRole("button", { name: "查看存档", exact: true });
    await view.click();
    const reader = await opening;
    reader.setDefaultTimeout(6000);
    await reader.locator("#archive-pagination .archive-page-number").last().click();
    await reader.locator('[data-floor="11"]').waitFor();
    await reader.reload();
    await reader.locator('[data-floor="11"]').waitFor();
    assert((await reader.locator(".archive-content").innerText()).includes("（在线）"));
    await reader.getByRole("link", { name: "查看原帖", exact: true }).click();
    await reader.waitForFunction(() => document.activeElement?.dataset.floor === "1");
    if (process.env.CC98_QA) await reader.screenshot({ path: "archive.png" });
    await reader.getByRole("link", { name: "缺失楼层", exact: true }).click();
    await reader.locator("#archive-status").filter({ hasText: "未保存第 15 楼" }).waitFor();
    assert.equal(
      await reader.locator("#archive-status a").getAttribute("href"),
      base + "/topic/100/2#5"
    );
    reader.once("dialog", (dialog) => dialog.accept());
    await reader.locator("#archive-delete").click();
    await view.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "开始存档", exact: true }).waitFor();
    console.log(
      "Archive F5, local floor reference, explicit online fallback and cross-tab deletion passed."
    );
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
