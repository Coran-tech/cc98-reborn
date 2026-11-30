const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { listFixture, executable } = require("./new-topics-virtual.test.cjs");

const origin = "https://www.cc98.org";
const extension = process.env.CC98_TEST_EXTENSION || path.resolve(__dirname, "../dist/chrome-mv3");

async function main() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1200, height: 850 }
  });
  const errors = [];
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/newTopics")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: listFixture(48) });
      if (url.pathname.startsWith("/v2-upload/"))
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#57979d"/></svg>'
        });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "ascii",
          themeMode: "dark",
          blockedTitleKeywords: "BlockedProbe",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("[CC98 Reborn] rebuild failed"))
        errors.push(message.text());
    });
    await page.goto(origin + "/newTopics");
    const feed = page.locator('#cc98-comfort-app [data-cc98-virtual="true"]');
    await feed.waitFor({ state: "attached" });
    await page.evaluate(() => window.__newTopicsFixture.append(1));
    const cards = feed.locator(":scope > [data-item-key]");
    await cards.first().waitFor();
    assert.ok((await cards.count()) < 49, "the virtual feed should not mount every post");
    await feed.locator(".cc98-rebuild-blocked").first().waitFor();

    const status = () =>
      worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: "https://www.cc98.org/newTopics" });
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => globalThis.CC98RebornNewTopicsVirtual.status()
        });
        return result.result;
      });
    await page.waitForFunction(() => window.__newTopicsFixture.state.refreshClicks > 0);
    const second = feed.locator('[data-item-key$="/topic/7000001/1"]');
    const editedTitle = "Updated virtual card";
    await page.evaluate((title) => {
      const row = document.querySelector("#native-topic-list [data-fixture-index='1']");
      row.querySelector(".card-topic-title").textContent = title;
      row.querySelector("img").dataset.src = "/v2-upload/thumbnail/t/changed.jpg";
    }, editedTitle);
    await second.getByText(editedTitle, { exact: true }).waitFor();
    await second
      .locator(".cc98-rebuild-image-frame[data-status='loaded'] img[src$='/changed.jpg']")
      .waitFor();
    assert.equal((await status()).total, 49);

    // The native list appends again after the first paint; the rebuilt feed must follow it.
    await page.locator("[data-new-topics-virtual-toggle]").evaluate((button) => button.click());
    await page.evaluate(() => window.__newTopicsFixture.append(1));
    await feed.locator('[data-item-key$="/topic/7000049/1"]').waitFor({ state: "attached" });
    assert.equal(await cards.count(), 50);
    assert.deepEqual(errors, []);
    console.log(
      "Built extension: virtual cards render, block titles, update decoded media and append new rows."
    );
  } catch (error) {
    if (errors.length) console.error([...new Set(errors)].join("\n"));
    throw error;
  } finally {
    await context.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
