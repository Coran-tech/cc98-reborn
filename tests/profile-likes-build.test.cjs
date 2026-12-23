const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const origin = "https://www.cc98.org";
const cases = [
  ["board", "该账号被1个版面禁言中"],
  ["plain", ""],
  ["locked", "该账号处于锁定状态"],
  ["site", "该账号处于全站禁言状态"],
  ["own", ""]
];

// Native User/Profile.tsx uses the same id for the optional account notice
// and the statistics, with the introduction between them.
function profile(own, warning, stats) {
  const name =
    "<p>测试用户<span>注册用户</span></p>" +
    '<div class="row"><span class="ant-tag ant-tag-has-color">收到的赞</span><span class="ant-tag board-head-information">5083</span></div>' +
    '<a href="/message/message?id=324"><button type="button">私信</button></a>';
  return (
    '<section class="user-center-exact"><div class="user-avatar"><img class="user-avatar-img" src="/avatar.svg" alt="头像"><div class="user-badge"><span>头衔</span></div></div>' +
    '<div class="user-profile"><div id="userId">' +
    (own
      ? name
      : '<div id="userId">' +
        name +
        '<button type="button" onclick="this.textContent=\'已关注\'">关注</button></div>') +
    "</div>" +
    (warning
      ? '<div id="userGenderAndBirthday"><span style="color:red">' + warning + "</span></div>"
      : "") +
    '<div id="userIntroducion">个人简介</div><div id="userGenderAndBirthday">' +
    stats
      .map(
        ([key, value]) => '<p><span class="user-profile-info">' + key + "</span>" + value + "</p>"
      )
      .join("") +
    '</div><div class="user-description"><article>签名</article></div></div>' +
    '<div class="user-activities"><div class="user-posts">动态</div></div></section>'
  );
}

async function main() {
  const dir = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: await executable(),
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + dir, "--disable-extensions-except=" + dir]
  });
  try {
    await context.setOffline(true);
    const skeleton = (
      await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8")
    ).split("  <script>")[0];
    await context.addInitScript(() =>
      localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}')
    );
    let html;
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.pathname.endsWith("/native-forum.css"))
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (url.pathname === "/avatar.svg")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#698aa2"/><circle cx="55" cy="50" r="29" fill="#e1eddb"/></svg>'
        });
      if (url.origin === origin && route.request().isNavigationRequest())
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "dark"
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
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(6000);
    await page.setViewportSize({ width: 1440, height: 1050 });
    const app = page.locator("#cc98-comfort-app .user-center-exact");
    const likes = app.locator(".cc98-rebuild-profile-like-stat");
    const badge = app.locator(".cc98-rebuild-profile-badge-account-state:visible");
    for (const [scenario, warning] of cases) {
      const own = scenario === "own";
      const stats = [
        ["性别", "男"],
        ["发帖数", "321"],
        ...(own ? [["财富值", "2650"]] : []),
        ["威望", "1"],
        ["粉丝数", "22"],
        ["风评", "-1"],
        ["注册时间", "2024-02-23 12:56"],
        ["最后登录", "2026-12-09 10:11"],
        ["被删帖数", "0"]
      ];
      html =
        skeleton.replace(
          /<section class="user-center-exact">.*?<\/section>/,
          profile(own, warning, stats)
        ) + "</body></html>";
      await page.goto(origin + (own ? "/usercenter" : "/user/id/324"));
      await likes.waitFor();
      if (process.env.CC98_PROFILE_PREVIEW)
        await app.screenshot({
          path: path.join(process.env.CC98_PROFILE_PREVIEW, "likes-" + scenario + ".png"),
          animations: "disabled"
        });
      const grid = app
        .locator("#userGenderAndBirthday")
        .filter({ has: page.locator(".user-profile-info") });
      const fields = await grid
        .locator(".cc98-rebuild-profile-stat-card")
        .evaluateAll((cards) =>
          cards.map((card) => [
            card.querySelector(".cc98-rebuild-profile-stat-label").textContent,
            card.querySelector(".cc98-rebuild-profile-stat-value").textContent
          ])
        );
      stats.splice(2, 0, ["收到的赞", "5083"]);
      assert.deepEqual(
        fields,
        stats,
        scenario + ": all statistics must sit below the introduction"
      );
      assert.equal(await app.locator(".cc98-rebuild-profile-stat-grid").count(), 1);
      assert.equal(await likes.count(), 1);
      assert.equal(
        await app.locator(".cc98-rebuild-profile-message-action").getAttribute("href"),
        "/message/message?id=324"
      );
      if (warning) {
        await badge.waitFor();
        assert.ok((await badge.innerText()).includes(warning));
        assert.equal(
          await app.locator("#userGenderAndBirthday:visible").count(),
          1,
          "no empty warning row above the introduction"
        );
      } else assert.equal(await badge.count(), 0);
      if (!own) {
        const follow = app.locator(".cc98-rebuild-profile-follow-button");
        await follow.click();
        assert.equal(await follow.innerText(), "已关注");
      }
      if (scenario === "board") {
        await app
          .locator("#userGenderAndBirthday")
          .first()
          .evaluate((node) => node.remove());
        await badge.waitFor({ state: "detached" });
        assert.equal(
          await grid.locator(".cc98-rebuild-profile-like-stat .board-head-information").innerText(),
          "5083"
        );
      }
    }
    assert.deepEqual(errors, []);
    console.log("Profile statistics: normal, board/site mute, locked, and own profiles passed");
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
