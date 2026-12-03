// Loads the actual MV3 extension against local copies of native CC98 markup.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { chromium } = require("playwright");
const { listFixture, postFixture, executable } = require("./new-topics-virtual.test.cjs");
const ext = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const mount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const gateway = "https://webvpn.zju.edu.cn" + mount;

async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
    viewport: { width: 1280, height: 900 }
  });
  try {
    await ctx.setOffline(true);
    const center = (
      await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8")
    ).replace(/<script>[\s\S]*?<\/script>/, "");
    await ctx.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      const pathname = url.pathname.replace(mount, "");
      if (pathname.toLowerCase().startsWith("/usercenter"))
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: center });
      if (pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (pathname === "/newTopics" || pathname === "/")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: listFixture(8) });
      if (/^\/topic\/\d+/.test(pathname))
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: postFixture() });
      return route.abort();
    });
    await ctx.addInitScript(() => {
      if (location.protocol === "https:")
        localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}');
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          topicDrawerEnabled: true,
          themeStyle: "modern",
          themeMode: "dark"
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: "测试用户" }
      })
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    const deep = "/userCenter#cc98-reborn-settings";
    await page.goto(gateway + deep);
    const button = page.getByRole("link", { name: /打开插件设置/ });
    await button.waitFor();
    await page.reload();
    await button.waitFor();
    const count = ctx.pages().length;
    assert.equal(await page.locator(".cc98-rebuild-user-settings-frame").count(), 0);
    const target = await button.getAttribute("href");
    for (const selector of [
      ".cc98-rebuild-settings-nav-entry",
      ".cc98-rebuild-nav [data-cc98-settings-link]"
    ]) {
      assert.equal(await page.locator(selector).first().getAttribute("href"), target);
    }
    const [settings] = await Promise.all([ctx.waitForEvent("page"), button.click()]);
    await settings.locator("#openBlacklist").waitFor({ state: "attached" });
    assert.equal(ctx.pages().length, count + 1);
    assert.equal(new URL(settings.url()).protocol, "chrome-extension:");
    const rules = settings;
    await settings.locator("#openBlacklist").click();
    await rules.waitForURL(gateway + "/#cc98-reborn-blacklist");
    const action = rules.getByRole("link", { name: /打开语义屏蔽设置/ });
    await action.waitFor();
    const [semantic] = await Promise.all([ctx.waitForEvent("page"), action.click()]);
    await semantic.locator("#semantic-form").waitFor();
    await semantic.close();
    await rules.close();
    await page.goto("https://www.cc98.org" + deep);
    await page
      .frameLocator(".cc98-rebuild-user-settings-frame")
      .locator("#openBlacklist")
      .waitFor({ state: "attached" });
    for (const base of [
      gateway,
      "https://www-cc98-org-s.webvpn.zju.edu.cn",
      "https://www.cc98.org"
    ]) {
      await page.goto(base + "/newTopics");
      await page.locator("a.cc98-rebuild-card-title").first().click();
      await page.locator(".cc98-topic-drawer-ready").waitFor();
      const child = await (
        await page.locator(".cc98-topic-drawer-frame").elementHandle()
      ).contentFrame();
      assert(child.url().startsWith(base + "/topic/"));
      await child.locator(".cc98-rebuild-post").first().waitFor();
      await page.locator(".cc98-topic-drawer-close").click();
    }
    console.log(
      "WebVPN settings, rules and semantic settings open on request; direct settings embed; drawer renders on both proxy formats and direct."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
