const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const repo = process.env.CC98_TEST_REPO || path.join(__dirname, "..");
const { executable } = require(path.join(repo, "tests/new-topics-virtual.test.cjs"));
const ext = path.resolve(process.argv[2] || "dist/chrome-mv3");
const origin = "https://www.cc98.org";

const fs = require("node:fs");
const template = fs.readFileSync(path.join(__dirname, "user-settings-page.html"), "utf8");
function fixture(url) {
  const page = url.pathname;
  if (page.startsWith("/user/name/"))
    return '<html><title>用户不存在 - CC98论坛</title><div id="root"><div class="errorState"><div class="errorTitle">404</div><div class="errorText">用户不存在</div></div></div></html>';
  const current = Number(page.split("/").at(-1));
  let html = "";
  if (page.includes("myfavorites"))
    html =
      '<div class="user-posts"><div class="user-post-operator"><div class="ant-select">默认分组</div><div class="ant-select">按发帖时间排序</div><div class="ant-input-search"><input class="ant-input" value="' +
      (url.search ? "阅读" : "") +
      '"></div><div class="user-post-operator-tips">收藏搜索目前只能按照最后回复排序</div></div><hr><div class="user-posts">没有主题</div></div>';
  if (page.includes("mytopics"))
    html =
      '<div class="user-posts">' +
      Array.from(
        { length: 10 },
        (_, i) =>
          '<div class="user-post"><div class="user-post-info"><a class="user-post-board" href="/board/105">编程技术</a><a class="user-post-date">2026-12-10 11:25:12</a></div><div class="user-post-content"><p><a href="/topic/' +
          (i + 1) +
          '">合成样例 ' +
          (i + 1) +
          "</a></p></div></div>"
      ).join("<hr>") +
      "</div>";
  if (page.includes("myfans"))
    html =
      '<div class="user-center-myfans"><div class="user-center-myfans-exact">' +
      [9, 35, 3]
        .map(
          (id) =>
            '<div class="user-center-myfollowings-user"><p><span class="user-center-myfollowings-user-id"><a href="/user/id/' +
            id +
            '">' +
            id +
            "</a></span></p></div>"
        )
        .join("<hr>") +
      "</div></div>";
  if (page.startsWith("/user/id/"))
    html =
      '<div class="user-avatar"><img class="user-avatar-img" alt="头像"></div><div class="user-profile"><div id="userId"><div id="userId"><p>用户<span>注册用户</span></p><a href="/message/message?id=' +
      current +
      '"><button>私信</button></a><button>关注</button></div></div></div><div class="user-activities"><div class="user-posts">动态</div></div>';
  return template
    .replace('<textarea id="native-profile-draft">个人主页草稿</textarea>', html)
    .replace(
      "<script>",
      '<script>localStorage.setItem("userInfo","obj-"+JSON.stringify({id:35,name:"测试用户"}));'
    );
}

async function run() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.CC98_BROWSER || (await executable()),
    headless: true,
    viewport: { width: 1440, height: 840 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--load-extension=" + ext,
      "--disable-extensions-except=" + ext,
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ]
  });
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
      if (url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(repo, "tests/fixtures/native-forum.css") });
      if (route.request().resourceType() === "document")
        return route.fulfill({ contentType: "text/html", body: fixture(url) });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: { enabled: true, rebuildUi: true, themeMode: "dark" },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: "35",
          userName: "测试用户",
          boundAt: Date.now()
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.setViewportSize({ width: 1024, height: 640 });
    const app = page.locator("#cc98-comfort-app");
    const goto = async (path) => {
      await page.goto(origin + path);
      await app.waitFor();
    };
    const shot = async (name) => {
      if (process.env.CC98_USER_SHOTS)
        await page.screenshot({ path: path.join(process.env.CC98_USER_SHOTS, name + ".png") });
    };
    await goto("/usercenter/myfavorites/order/0/group/0/1?keyword=阅读");
    const clear = app.locator(".cc98-clear-favorite-search");
    await clear.waitFor();
    assert.equal(await app.locator(".ant-select:visible").count(), 0);
    assert.equal(await app.locator(".cc98-empty-favorites").innerText(), "没有匹配的收藏");
    await shot("fav");
    await clear.click();
    await app.locator(".ant-select").first().waitFor();
    assert.equal(await clear.count(), 0);
    await goto("/usercenter/myfans");
    await app.locator(".cc98-sort-fans").waitFor();
    const sorted = () =>
      app
        .locator(".user-center-myfollowings-user")
        .evaluateAll((els) =>
          els
            .sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y)
            .map((el) => el.innerText.trim())
        );
    assert.deepEqual(await sorted(), ["3", "9", "35"]);
    console.log("Filtered and empty favorites, clear, fan order passed");
    await goto("/usercenter/mytopics");
    await app.locator(".cc98-my-topics .user-post").first().waitFor();
    assert.equal(await app.locator(".cc98-user-menu-toggle").isVisible(), false);
    assert.equal(await app.locator(".user-posts > hr:visible").count(), 0);
    await shot("topics");
    await page.evaluate(() => window.scrollTo(0, 200));
    const listTop = await page.evaluate(() => window.scrollY);
    await app.locator(".cc98-rebuild-blacklist-nav-entry").click();
    const panel = app.locator(".cc98-rebuild-user-blacklist-panel");
    await panel.waitFor();
    assert.equal(new URL(page.url()).hash, "#cc98-reborn-blacklist");
    await page.goBack();
    await app.locator(".cc98-my-topics .user-post").first().waitFor();
    assert.equal(page.url(), origin + "/usercenter/mytopics");
    await page.waitForFunction((y) => Math.abs(window.scrollY - y) < 2, listTop);
    await page.goForward();
    await panel.waitFor();
    await page.reload();
    await panel.waitFor();
    await page.setViewportSize({ width: 350, height: 330 });
    const menu = app.locator(".cc98-user-menu-toggle");
    await menu.waitFor();
    assert.equal(await app.locator("#userCenterNavigation > ul").isVisible(), false);
    await shot("menu");
    await menu.press("Enter");
    assert.equal(await app.locator("#userCenterNavigation > ul").isVisible(), true);
    console.log("Topic density, rules history/reload and mobile menu passed");
    await page.setViewportSize({ width: 1024, height: 640 });
    await goto("/user/id/35");
    await app.locator(".cc98-own-profile").waitFor();
    assert.equal(await app.locator(".cc98-rebuild-profile-follow-action").isVisible(), false);
    assert.equal(await app.locator(".cc98-rebuild-profile-message-action").isVisible(), true);
    await goto("/user/id/9");
    await app.locator(".cc98-rebuild-profile-follow-action").waitFor();
    await app.locator(".cc98-rebuild-search-type").click();
    await app.locator(".cc98-rebuild-search-type-menu").getByText("用户", { exact: true }).click();
    const search = app.locator('input[type="search"]').first();
    await search.fill("找不到");
    await search.press("Enter");
    await app.locator(".cc98-rebuild-error-secondary").waitFor();
    assert.equal(await search.inputValue(), "找不到");
    assert.equal(await app.locator(".cc98-rebuild-search-type").innerText(), "用户");
    await app.locator(".cc98-rebuild-error-secondary").click();
    await app.locator(".cc98-rebuild-profile-follow-action").waitFor();
    await page.waitForTimeout(550);
    assert.equal(page.url(), origin + "/user/id/9");
    console.log("Profile actions and single Back after user search passed");
  } finally {
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
