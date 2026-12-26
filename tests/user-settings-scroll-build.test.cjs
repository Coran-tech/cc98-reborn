// The native scroll button is a sibling of the navigation list, not a route.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const repo = process.env.CC98_TEST_REPO || path.join(__dirname, "..");
const { executable } = require(path.join(repo, "tests/new-topics-virtual.test.cjs"));
const ext = path.resolve(process.argv[2] || "dist/chrome-mv3");
const origin = "https://www.cc98.org";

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
      if (url.pathname.toLowerCase() === "/usercenter")
        return route.fulfill({ path: path.join(repo, "tests/user-settings-page.html") });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: { enabled: true, rebuildUi: true, themeMode: "dark" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const settingsURL = origin + "/usercenter#cc98-reborn-settings";
    await page.goto(settingsURL);
    const frame = page.locator("iframe.cc98-rebuild-user-settings-frame");
    await frame.contentFrame().locator("#enabled").waitFor({ state: "attached" });
    const initialFrame = await frame.elementHandle();
    const settings = frame.contentFrame();
    const toggle = settings.locator(".settings-switch").filter({ hasText: "顶部导航栏吸顶" });
    await toggle.waitFor();
    assert.equal(await settings.getByText("左侧效率栏").count(), 0);
    const header = page.locator("#cc98-comfort-app > .cc98-rebuild-topbar");
    async function checkScroll(sticky) {
      await page.waitForFunction(
        (expected) => document.documentElement.dataset.cc98ComfortStickyTopbar === expected,
        String(sticky)
      );
      await page.evaluate(() => window.scrollTo({ top: 640, behavior: "instant" }));
      await page.waitForFunction(() => scrollY >= 600);
      const { y } = await header.boundingBox();
      assert(sticky ? y >= 0 && y <= 20 : y < -500, `sticky=${sticky}, header y=${y}`);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }
    await checkScroll(true);
    await toggle.click();
    await checkScroll(false);
    await toggle.click();
    await checkScroll(true);
    assert(await initialFrame.isVisible(), "Toggling sticky must not replace the settings frame");
    await page.setViewportSize({ width: 350, height: 330 });
    await checkScroll(true);
    await toggle.click();
    await checkScroll(false);
    await toggle.click();
    await checkScroll(true);
    await page.setViewportSize({ width: 1440, height: 840 });
    await settings.locator(".settings-jump select").selectOption({ label: "显示与图片" });
    const section = settings.locator("#settings-显示与图片");
    await page.waitForFunction(() => scrollY > 400);
    const box = await section.boundingBox();
    assert(box.y >= 0 && box.y < 250);
    assert.match(await section.innerText(), /90%.*120%/);
    assert.match(await section.innerText(), /100%.*300%/);
    if (process.argv[3])
      await page.screenshot({ path: path.join(process.argv[3], "settings.png") });
    const top = page.locator("#userCenterNavigation #scrollToTop");
    await top.evaluate((button) => {
      button.addEventListener("click", () => window.scrollTo(0, 0));
      window.scrollTo(0, 500);
    });
    await page.waitForFunction(() => scrollY > 100);
    await top.locator(".top-button-text").click();
    await page.waitForFunction(() => scrollY === 0);
    assert.equal(page.url(), settingsURL);
    assert(await initialFrame.isVisible(), "Keep the same settings iframe and unsaved edits");
    const nav = page.locator("#userCenterNavigation");
    assert.equal(
      await nav.locator(".cc98-rebuild-settings-nav-entry").getAttribute("aria-current"),
      "page"
    );
    await nav.locator("a[href='/usercenter/config']").click();
    await page.locator("#fixture-native-router").waitFor({ state: "visible" });
    assert.equal(page.url(), origin + "/usercenter/config");
    assert(!(await frame.isVisible()));
    console.log("Native scroll preserved settings and its frame; real navigation closed settings.");
  } finally {
    await context.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
