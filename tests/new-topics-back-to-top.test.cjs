"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { listFixture, postFixture, executable } = require("./new-topics-virtual.test.cjs");
const extension = process.env.CC98_TEST_EXTENSION || path.resolve(__dirname, "../dist/chrome-mv3");
const origin = "https://www.cc98.org";

async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + extension, "--disable-extensions-except=" + extension],
    viewport: { width: 1440, height: 960 }
  });
  try {
    await ctx.setOffline(true);
    await ctx.route(origin + "/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/newTopics")
        return route.fulfill({ contentType: "text/html", body: listFixture(240) });
      if (url.pathname.startsWith("/topic/"))
        return route.fulfill({ contentType: "text/html", body: postFixture() });
      if (route.request().resourceType() === "image")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"/>'
        });
      return route.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "light",
          topicDrawerEnabled: true,
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 795406, userName: "LocalTester" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(origin + "/newTopics");
    const feed = page.locator('#cc98-comfort-app [data-cc98-virtual="true"]');
    await feed.locator(":scope > article").first().waitFor();
    await page.waitForFunction(() => window.__newTopicsFixture.state.refreshClicks > 0);
    const farDown = async () => {
      await feed.evaluate((el) => scrollTo({ top: el.offsetHeight * 0.64, behavior: "instant" }));
      await page.waitForFunction(
        () => scrollY > 10000 && !document.querySelector('[data-cc98-virtual-index="0"]')
      );
    };
    const atTop = async (button, animate = true) => {
      const before = await page.evaluate(() => scrollY);
      await page.evaluate(() => {
        document.addEventListener(
          "click",
          () => {
            window.__returnPositions = [scrollY];
            const sample = () => {
              window.__returnPositions.push(scrollY);
              if (scrollY > 0) requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
          },
          { once: true }
        );
      });
      await button.click();
      try {
        await page.waitForFunction(
          () => scrollY <= 1 && !!document.querySelector('[data-cc98-virtual-index="0"]'),
          null,
          { timeout: 2600 }
        );
      } catch (e) {
        throw new Error(
          "Return to top stopped at " +
            (await page.evaluate(() => scrollY)) +
            " (from " +
            before +
            ")",
          { cause: e }
        );
      }
      const positions = await page.evaluate(() => window.__returnPositions);
      if (animate) {
        assert(
          new Set(positions.filter((y) => y > 0 && y < before)).size >= 2,
          "Expected multiple intermediate frames instead of an instant jump"
        );
      } else {
        assert.equal(positions[0], 0, "Reduced motion should reach the top on click");
      }
      // Delayed image/load and width callbacks must not restore the previous row.
      await feed.evaluate(async (el) => {
        el.dispatchEvent(new Event("load"));
        window.dispatchEvent(new Event("resize"));
        for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      });
      assert.equal(await page.evaluate(() => scrollY), 0);
      assert(await feed.locator('[data-cc98-virtual-index="0"]').count());
    };
    await farDown();
    await atTop(page.locator(".cc98-rebuild-back-to-top"));
    await farDown();
    const link = feed
      .locator('article a[href*="/topic/"]')
      .filter({ hasText: "Synthetic topic" })
      .first();
    await link.click();
    const drawer = page.locator(".cc98-topic-drawer-layer");
    await drawer.waitFor();
    const frame = drawer.locator("iframe");
    await frame.contentFrame().locator("body").waitFor();
    const href = await frame.getAttribute("src");
    await atTop(page.locator(".cc98-topic-drawer-back-top"));
    assert(await drawer.isVisible());
    assert.equal(await frame.getAttribute("src"), href);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await farDown();
    await atTop(page.locator(".cc98-topic-drawer-back-top"), false);
    console.log(
      "New topics: deep list and split reader both reach the first page row and stay at scrollY=0."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
