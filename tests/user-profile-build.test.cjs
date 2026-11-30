const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.join(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const profilePath = "/usercenter";
const favoritesPath = "/usercenter/myfavorites/order/2/group/9/1";
const stats = [
  ["性别", "男"],
  ["发帖数", "812"],
  ["财富值", "291304"],
  ["粉丝数", "15"],
  ["威望", "1"],
  ["风评", "9"],
  ["注册时间", "2025-08-27 23:01"],
  ["最后登录", "2026-11-30 03:09"]
];
const profile = `<div class="user-avatar">
  <img width="360" height="360" class="user-avatar-img" src="/avatar.svg" alt="头像">
  <div class="user-badge"><span>测试头衔</span></div>
</div>
<div class="user-profile">
  <div id="userId"><p>测试用户 <span>注册用户</span></p>
    <div class="row"><span class="ant-tag-has-color">收到的赞</span><span class="board-head-information">1954</span></div>
    <a href="/message/message"><button>私信</button></a>
  </div>
  <div id="userGenderAndBirthday">${stats
    .map(([label, value]) => `<p><span class="user-profile-info">${label}</span>${value}</p>`)
    .join("")}</div>
  <div class="user-description"><article>签名测试</article></div>
</div>`;

async function main() {
  const fixture = await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8");
  const render = (inner) =>
    fixture
      .replace(
        /<section class="user-center-exact">.*?<\/section>/,
        `<section class="user-center-exact"><h2>个人主页</h2>${inner}</section>`
      )
      .split("  <script>")[0] + "</body></html>";
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce"
  });
  const errors = [];
  const groupRequests = [];
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin === "https://api.cc98.org" && url.pathname === "/me/favorite-topic-group") {
        groupRequests.push(route.request().method());
        return route.fulfill({
          headers: { "access-control-allow-origin": origin },
          json: { errorCode: 0, data: [{ id: 9, name: "验证分组", count: 1 }] }
        });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/avatar.svg")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360"><rect width="360" height="360" fill="#4f839a"/></svg>'
        });
      if (url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (url.pathname === profilePath || url.pathname === favoritesPath)
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: render(
            url.pathname === profilePath ? profile : '<div class="user-post-operator"></div>'
          )
        });
      return route.abort();
    });
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 8000 }));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          themeMode: "dark",
          themeStyle: "modern",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: "12345",
          userName: "测试用户",
          boundAt: Date.now()
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    await context.addInitScript(() => {
      if (location.origin !== "https://www.cc98.org") return;
      localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "测试用户" }));
      localStorage.setItem("accessToken", "str-Bearer fixture");
    });
    const page = context.pages()[0] || (await context.newPage());
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("[CC98 Reborn] rebuild failed"))
        errors.push(message.text());
    });
    await page.goto(origin + profilePath);
    const app = page.locator("#cc98-comfort-app");
    await app
      .locator(".cc98-rebuild-profile-hero")
      .waitFor({ state: "visible", timeout: 8000 })
      .catch((error) => {
        throw new Error(errors.join("\n") || error.message, { cause: error });
      });
    await app.locator(".cc98-rebuild-profile-badge-panel").waitFor({ state: "visible" });
    assert.equal(await app.locator(".cc98-rebuild-profile-stat-card").count(), stats.length + 1);
    assert.equal(await app.locator("#userId > p .cc98-rebuild-profile-message-action").count(), 1);
    assert.equal(await app.locator("[data-favorite-share-open]").count(), 0);
    assert.equal(
      await app.locator(".user-avatar-img").evaluate((img) => img.getBoundingClientRect().width),
      160
    );
    await page.waitForFunction(
      () => !document.documentElement.hasAttribute("data-cc98-rebuild-transition-veil")
    );

    const screenshotDir = process.env.CC98_PROFILE_SCREENSHOTS;
    if (screenshotDir)
      await page.screenshot({
        path: path.join(screenshotDir, "profile-reborn.png"),
        animations: "disabled"
      });
    await page.setViewportSize({ width: 430, height: 900 });
    await worker.evaluate(async () => {
      const { cc98ComfortSettings: settings } =
        await chrome.storage.local.get("cc98ComfortSettings");
      await chrome.storage.local.set({
        cc98ComfortSettings: { ...settings, themeStyle: "ascii", themeMode: "light" }
      });
    });
    await page
      .locator('html[data-cc98-comfort-style="ascii"][data-cc98-comfort-tone="light"]')
      .waitFor();
    assert.equal(await app.locator(".cc98-rebuild-profile-stat-last-login").count(), 1);
    if (screenshotDir)
      await page.screenshot({
        path: path.join(screenshotDir, "profile-ascii-narrow.png"),
        animations: "disabled"
      });

    await page.goto(origin + favoritesPath);
    const share = app.getByRole("button", { name: "分享收藏夹", exact: true });
    await share.waitFor({ state: "visible", timeout: 8000 });
    assert.equal(await share.count(), 1);
    await share.click();
    const dialog = page.getByRole("dialog", { name: "分享收藏夹" });
    await dialog.waitFor({ state: "visible" });
    await dialog
      .locator('[data-favorite-share="export-group"] option[value="9"]')
      .waitFor({ state: "attached", timeout: 6000 });
    assert.deepEqual(groupRequests, ["GET"]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(
      "Built extension: profile badges, stats and actions restored; favorites still opens and reads groups."
    );
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
