// Offline only. A successful reply must not reload the original page while
// the forum is still deciding whether to jump, even after the old 900 ms grace.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable, postFixture } = require("./new-topics-virtual.test.cjs");

const ext = path.resolve(process.argv[2] || "dist/chrome-mv3");
const origin = "https://www.cc98.org";
const historyKey = "cc98RebornReadingPages:v1:795406";
const topic = "/topic/2803718";
const endpoint = "/fixture-only" + topic + "/post";

function fixture(url) {
  const header = postFixture().split('<section class="topicInfo-info">')[0];
  if (url.pathname.startsWith("/usercenter/")) {
    const replies = url.pathname.endsWith("myposts");
    const href = replies ? topic + "/1007#0" : topic;
    const text = replies ? "## 长回复\n".repeat(80) : "合成专楼";
    const checked = url.search === "?off" ? "" : "checked";
    return (
      header +
      `<div class="user-center"><div class="user-center-content"><div class="user-center-head"><p>${replies ? "我的回复" : "我的足迹"}</p></div>
    <div class="user-center-body"><nav class="user-center-navigation"><ul><li><a href="/usercenter">个人主页</a></li></ul></nav>
    <div class="user-center-router"><div class="user-posts"><label><input type="checkbox" ${checked}>开启历史记录功能</label>
    <div class="user-post"><div class="user-post-info"><a class="user-post-date">2009-06-09 21:12:20</a></div>
    <div class="user-post-content"><p><a href="${href}">${text}</a></p></div></div></div></div></div></div></div></div></body></html>`
    );
  }
  return postFixture()
    .replace('data-floor="1"', 'data-floor="10069"')
    .replace('class="reply-floor">1', 'class="reply-floor">10069')
    .replace("?page=1", "/topic/2803718/1007")
    .replace(
      '<div class="ubb-editor">',
      '<div class="row">提示：该贴发布于6409天前，如无必要请勿回复。</div><div class="ubb-editor"><div class="ubb-buttons"></div>'
    )
    .replace(
      "</textarea></div>",
      '</textarea></div><div class="row"><div><button id="post-topic-button" class="button blue">回复</button></div></div>'
    )
    .replace(
      "</body>",
      `<script>document.querySelector("#post-topic-button").onclick=()=>fetch("${endpoint}",{method:"POST",body:"fixture"})</script></body>`
    );
}

async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + ext, "--disable-extensions-except=" + ext]
  });
  try {
    await ctx.setOffline(true);
    let submitted = 0,
      visits = 0;
    await ctx.route("**/*", (r) => {
      const url = new URL(r.request().url());
      if (url.protocol === "chrome-extension:") return r.continue();
      if (url.origin !== origin) return r.abort();
      if (url.pathname === endpoint && r.request().method() === "POST") {
        submitted++;
        return r.fulfill({ status: 200, body: "990012345" });
      }
      if (r.request().resourceType() !== "document") return r.abort();
      visits++;
      return r.fulfill({ contentType: "text/html; charset=utf-8", body: fixture(url) });
    });
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await sw.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 795406, userName: "LocalTester" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const p = await ctx.newPage();
    p.on("pageerror", (error) => console.log(error.message));
    p.setDefaultTimeout(5500);
    await p.addInitScript(() =>
      localStorage.setItem(
        "userInfo",
        'obj-{"id":795406,"name":"LocalTester","browsingHistoryEnabled":true}'
      )
    );
    await p.goto(origin + topic + "/1007");
    await p
      .locator(".cc98-rebuild-native-editor #post-topic-button")
      .waitFor()
      .catch(async (err) => {
        console.log((await p.locator("body").innerText()).slice(-420));
        throw err;
      });
    assert.match(await p.locator("#sendTopicInfo").innerText(), /主帖发布于 6409 天前/);
    await p.locator("#post-topic-button").click();
    const link = p.locator(".cc98-reply-published a");
    await link.waitFor();
    await p.waitForTimeout(1250);
    assert.equal(visits, 1);
    assert.equal(submitted, 1);
    assert.equal(await p.locator("#cc98-reborn-post-transition").count(), 0);
    await link.click();
    await p.waitForURL(origin + "/usercenter/myposts");
    await p.getByText("查看第 10070 楼 ↗").waitFor();
    const expand = p.getByRole("button", { name: "展开全文" });
    await expand.click();
    assert.equal(await p.locator(".cc98-reply-short").count(), 0);
    await p.getByRole("button", { name: "收起" }).click();
    await p.goto(origin + "/usercenter/myhistory");
    const resume = p.locator(".cc98-reading-jump");
    assert.equal(await resume.innerText(), "继续阅读 · 第 1007 页");
    assert.equal(await p.locator(".user-post-content a").getAttribute("href"), topic);
    await resume.click();
    await p.waitForURL(origin + topic + "/1007");
    await p.goto(origin + "/usercenter/myhistory?off");
    await p.locator(".cc98-created-label").waitFor();
    await sw.evaluate(async (key) => {
      for (let i = 0; i < 20; i++) {
        if ((await chrome.storage.local.get(key))[key]?.disabled) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw Error("Disabled browsing history retained an entry");
    }, historyKey);
    assert.equal(await resume.count(), 0);
    console.log(
      "Reply acknowledgement, old topic, floor 0, long excerpts, continuing and disabling history passed."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
