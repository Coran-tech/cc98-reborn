// Offline MV3 check: CC98 owns the report and its gestures, Reborn owns the navigation.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const extension = path.resolve(process.argv[2] || "dist/chrome-mv3");
const origin = "https://www.cc98.org";
const shell = `<!doctype html><html lang="zh"><meta charset="utf-8">
<link rel="stylesheet" href="/native.css"><title>CC98论坛</title>
<body style="display:flex; justify-content:center"><div id="root">
<div class="main-container"><div class="headerShell headerShell-normal">
<div class="headerWithoutImage"></div><div class="topBar"><div class="topBarRow">
<div class="topBarRight"><div class="topBarUserInfo"><span class="topBarUserName">测试用户</span></div></div>
</div></div></div><div id="spinner">Loading</div><div class="footer">论坛页脚</div></div>
</div></body></html>`;
const report = `<div class="annual-review-body"><div style="height:2rem"></div>
<div><div class="annual-review-page" style="background-image:linear-gradient(#dbedff,#e3f8ef)">
<div>年度报告</div><span class="annual-review-page2-topicCount">2025</span>
<img width="32" height="32" style="border-radius:50%" alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='32' height='32' fill='teal'/%3E%3C/svg%3E">
</div></div><i class="anticon anticon-down" style="z-index:99;font-size:2rem"><svg viewBox="0 0 24 24" width="1em" height="1em"><path d="M5 9l7 7 7-7" stroke="currentColor" stroke-width="2" fill="none"/></svg></i></div>`;

async function run() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.CC98_BROWSER || (await executable()),
    headless: true,
    viewport: { width: 1360, height: 820 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--load-extension=" + extension,
      "--disable-extensions-except=" + extension,
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ]
  });
  try {
    await context.setOffline(true);
    await context.route(/^https?:/, (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== origin) return r.abort();
      if (url.pathname === "/native.css")
        return r.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (r.request().resourceType() === "document")
        return r.fulfill({ body: shell, contentType: "text/html; charset=utf-8" });
      return r.abort();
    });
    const sw = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await sw.evaluate(async () => {
      await chrome.storage.local.remove("cc98RebornOnboardingInvite:v1");
      await chrome.storage.local.set({
        cc98ComfortSettings: { enabled: true, themeMode: "dark", fontScale: 110, sideTopbar: true },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5000);
    const header = page.locator(
      '#cc98-comfort-app[data-page-kind="annualReview"] > .cc98-rebuild-topbar'
    );
    const capture = async (p, name) => {
      if (process.argv[3]) await p.screenshot({ path: path.join(process.argv[3], name + ".png") });
    };
    await page.goto(origin + "/annual-review-2025");
    await header.waitFor();
    assert.equal(await page.locator("#cc98-comfort-app > :not(header)").count(), 0);
    assert(await page.locator("#spinner").isVisible());
    assert(!(await page.locator(".headerShell").isVisible()));
    const input = header.locator(".cc98-rebuild-search input").first();
    await input.fill("年度报告");
    await page.evaluate((markup) => {
      document.getElementById("spinner").outerHTML = markup;
      const node = document.querySelector(".annual-review-page");
      window.reportNode = node;
      node.parentElement.addEventListener("wheel", () => (node.dataset.wheel = "yes"));
      node.parentElement.addEventListener("mousedown", () => (node.dataset.down = "yes"));
      document.querySelector(".anticon-down").onclick = () => (node.dataset.arrow = "yes");
    }, report);
    await input.press("Escape");
    await page.mouse.move(0, 0);
    await capture(page, "annual-2025");
    const card = page.locator(".annual-review-page");
    assert.equal(await card.evaluate((el) => getComputedStyle(el).color), "rgb(0, 0, 0)");
    assert.equal(
      await card.locator("span").evaluate((el) => getComputedStyle(el).color),
      "rgb(255, 105, 180)"
    );
    assert.equal(
      await card.locator("img").evaluate((el) => getComputedStyle(el).borderRadius),
      "50%"
    );
    assert(await page.locator(".footer").isVisible());
    await card.click();
    await page.mouse.wheel(0, 20);
    await page.waitForFunction(() => window.reportNode.dataset.wheel === "yes");
    await page.locator(".anticon-down").click();
    assert(
      await card.evaluate(
        (el) => el === window.reportNode && el.dataset.down === "yes" && el.dataset.arrow === "yes"
      )
    );
    const popup = await context.newPage();
    popup.setDefaultTimeout(5000);
    await popup.setViewportSize({ width: 380, height: 580 });
    await popup.goto(new URL("/popup.html", sw.url()).href);
    const toggle = popup.locator(".settings-switch").filter({ hasText: "顶部导航栏吸顶" });
    await toggle.waitFor();
    assert.equal(await popup.locator(".settings-jump").count(), 0);
    assert.equal(await popup.getByText("左侧效率栏").count(), 0);
    assert.equal(await page.locator("[data-cc98-comfort-side-topbar]").count(), 0);
    await capture(popup, "annual-popup");
    await page.evaluate(() => {
      document.querySelector(".footer").style.marginBottom = "1400px";
      window.scrollTo(0, 500);
    });
    assert((await header.boundingBox()).y >= 0);
    await toggle.click();
    await page.waitForFunction(
      () => document.documentElement.dataset.cc98ComfortStickyTopbar === "false"
    );
    assert((await header.boundingBox()).y < -100);
    assert(await card.evaluate((el) => el === window.reportNode));
    await popup.reload();
    await toggle.waitFor();
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.goto(origin + "/annual-review-2026/?from=menu#report");
    await header.waitFor();
    await page.evaluate((markup) => {
      document.getElementById("spinner").outerHTML = markup;
      document.querySelector(".footer").style.marginBottom = "1400px";
    }, report);
    await capture(page, "annual-next");
    await page.evaluate(() => window.scrollTo(0, 500));
    assert((await header.boundingBox()).y < -100);
    await toggle.click();
    await page.waitForFunction(
      () => document.documentElement.dataset.cc98ComfortStickyTopbar === "true"
    );
    assert((await header.boundingBox()).y >= 0);
    await page.goto(origin + "/annual-review-2025/extra");
    await page.locator('#cc98-comfort-app[data-page-kind="generic"]').waitFor();
    const nav = page.locator("#cc98-comfort-app > .cc98-rebuild-topbar");
    // Generic pages can replace the shell as the native page settles. The fixture
    // must stay scrollable even when that happens between the two settings.
    await page.addStyleTag({ content: "#cc98-comfort-app { min-height: 1800px !important; }" });
    await page.evaluate(() => window.scrollTo(0, 500));
    assert.equal(await nav.evaluate((el) => getComputedStyle(el).position), "sticky");
    assert((await nav.boundingBox()).y >= 0);
    await toggle.click();
    await page.waitForFunction(
      () => document.documentElement.dataset.cc98ComfortStickyTopbar === "false"
    );
    await page.evaluate(() => window.scrollTo(0, 500));
    assert((await nav.boundingBox()).y < -100);
    await page.setViewportSize({ width: 1360, height: 760 });
    await toggle.click();
    await page.waitForFunction(
      () => document.documentElement.dataset.cc98ComfortStickyTopbar === "true"
    );
    assert((await nav.boundingBox()).y >= 0);
    const stored = await sw.evaluate(async () => {
      const { cc98ComfortSettings } = await chrome.storage.local.get("cc98ComfortSettings");
      return cc98ComfortSettings;
    });
    assert(!Object.hasOwn(stored, "sideTopbar"));
    assert.equal(stored.stickyTopbar, true);
    assert.deepEqual(errors, []);
    console.log(
      "Annual navigation only, native interactions, popup and persisted sticky toggle passed"
    );
  } finally {
    await context.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
