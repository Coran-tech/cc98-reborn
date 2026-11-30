const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { listFixture, postFixture } = require("./new-topics-virtual.test.cjs");

async function main() {
  const root = path.resolve(__dirname, ".."),
    ext = path.join(root, "dist/chrome-mv3"),
    origin = "https://www.cc98.org";
  const profile =
    (await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8"))
      .split("  <script>")[0]
      .replace(
        /<section class="user-center-exact">.*?<\/section>/,
        '<section class="user-center-exact"><h2>个人主页</h2><div class="user-avatar"><img class="user-avatar-img" alt="头像"><div class="user-badge"><span>头衔</span></div></div><div class="user-profile"><div id="userId"><p>测试用户</p></div><div id="userGenderAndBirthday"><span style="color:#bb5544">🚫 该账号已被锁定</span></div><div class="user-description"><article>正文 🚫</article></div></div></section>'
      ) + "</body></html>";
  const post = postFixture().replace(
    '<section class="topicInfo-info">',
    '<div class="center"><div class="column"><div class="row"><div class="pagination"><div class="page-nav"><a href="/topic/7000001/1">1</a></div></div></div><div style="color:red;margin:0.5rem">该帖已被锁定（锁定原因：测试原因）</div></div></div><section class="topicInfo-info">'
  );
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
    viewport: { width: 1250, height: 820 }
  });
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === "chrome-extension:") return route.continue();
      if (u.origin !== origin) return route.abort();
      if (u.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      const body = {
        "/newTopics": () => listFixture(8),
        "/usercenter": () => profile,
        "/topic/7000001/1": () => post
      }[u.pathname]?.();
      return body
        ? route.fulfill({ contentType: "text/html; charset=utf-8", body })
        : route.abort();
    });
    await ctx.addInitScript(() =>
      localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "测试用户" }))
    );
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    const out = process.env.CC98_ICON_SCREENSHOTS;
    const shot = async (loc, name) => {
      if (out)
        await loc.screenshot({
          path: path.join(out, name + ".png"),
          animations: "disabled",
          timeout: 7500
        });
    };
    for (const themeStyle of ["modern", "ascii"]) {
      await worker.evaluate(
        (themeStyle) =>
          chrome.storage.local.set({
            cc98ComfortSettings: {
              enabled: true,
              rebuildUi: true,
              themeStyle,
              themeMode: "dark",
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
          }),
        themeStyle
      );
      await p.goto(origin + "/newTopics");
      const button = p.locator(".cc98-rebuild-read-later-button").first(),
        icon = button.locator(":scope > svg");
      await icon.waitFor();
      assert.equal(await button.getAttribute("aria-pressed"), "false");
      assert.equal(await button.textContent(), "");
      assert.equal(await icon.evaluate((el) => getComputedStyle(el).display === "none"), false);
      assert(
        ["none", "normal", '""'].includes(
          await button.evaluate((el) => getComputedStyle(el, "::before").content)
        )
      );
      const before = await icon.innerHTML();
      await shot(button, themeStyle + "-clock");
      await button.click();
      await p.waitForFunction(
        () =>
          document
            .querySelector(".cc98-rebuild-read-later-button")
            ?.getAttribute("aria-pressed") === "true"
      );
      assert.match(await button.getAttribute("aria-label"), /移出稍后再看/);
      assert.notEqual(await icon.innerHTML(), before);
      await shot(button, themeStyle + "-saved");
      await button.click();
      await p.waitForFunction(
        () =>
          document
            .querySelector(".cc98-rebuild-read-later-button")
            ?.getAttribute("aria-pressed") === "false"
      );
      assert.equal(await icon.innerHTML(), before);
      assert.equal(p.url(), origin + "/newTopics");
      await p.goto(origin + "/usercenter");
      const badge = p.locator(".cc98-rebuild-profile-badge-account-state");
      await badge.locator("svg").waitFor();
      assert.equal(await badge.innerText(), "该账号已被锁定");
      assert.equal(await badge.locator("svg").getAttribute("aria-hidden"), "true");
      assert.match(await p.locator(".user-description article").first().textContent(), /正文 🚫/);
      await shot(badge, themeStyle + "-account");
      await p.goto(origin + "/topic/7000001/1");
      const card = p.locator(".cc98-rebuild-topic-locked-card");
      await card.locator("svg").waitFor();
      const gap = await card.evaluate((el) => {
        const icon = el.querySelector("svg"),
          text = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes("本帖"));
        const range = document.createRange();
        range.selectNodeContents(text);
        return range.getBoundingClientRect().left - icon.getBoundingClientRect().right;
      });
      assert(gap >= 4 && gap <= 16, "Expected a small visible gap; got " + gap + "px");
      assert.match(await card.innerText(), /锁定原因：测试原因/);
      await shot(card, themeStyle + "-thread");
      console.log(themeStyle + ": clock toggle, ban badge, thread lock gap " + gap + "px");
    }
  } finally {
    await ctx.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
