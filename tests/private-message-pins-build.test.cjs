// Test the bundled content script in its isolated world, not page-injected legacy scripts.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const url = origin + "/message/message?id=1001";
const key = "cc98RebornPrivateMessagePins:v1:uid:12345";

async function main() {
  const fixture = (await fs.readFile(path.join(__dirname, "private-message-sidebar.html"), "utf8"))
    .replace(/<script src="\/src\/[^"]+"><\/script>/g, "")
    .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "");
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 960 }
  });
  const errors = [];
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === "chrome-extension:") return route.continue();
      if (u.origin !== origin) return route.abort();
      if (u.pathname === "/message/message")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture });
      if (u.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (u.pathname.startsWith("/uploads/") || u.pathname.startsWith("/images/"))
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>'
        });
      return route.abort();
    });
    await ctx.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "测试用户" }));
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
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
    const page = ctx.pages()[0];
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    const pin = page.locator("#contact_1002 .cc98-message-pin");
    const first = () =>
      page
        .locator("#contact-list > [id^='contact_']")
        .evaluateAll(
          (rows) =>
            [...rows].sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y)[0]
              .id
        );
    const stored = () => worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
    const state = (pressed) =>
      page.waitForFunction(
        (pressed) => {
          const b = document.querySelector("#contact_1002 .cc98-message-pin");
          return b && !b.disabled && b.getAttribute("aria-pressed") === String(pressed);
        },
        pressed,
        { timeout: 4500 }
      );
    await page.goto(url);
    await pin.waitFor();
    await state(false);
    assert.equal(await first(), "contact_1001");
    await pin.click();
    await state(true);
    assert.equal(await first(), "contact_1002");
    assert.deepEqual(
      (await stored()).map((p) => p.uid),
      ["1002"]
    );
    assert.equal(
      await page.evaluate(() => __sidebarFixture.switched),
      0,
      "pinning must not open/read the conversation"
    );
    assert.equal(
      await page
        .locator("#contact_1002 .message-counterPerson")
        .evaluate((e) => e.classList.contains("displaynone")),
      false
    );
    await page.reload();
    await state(true);
    assert.equal(await first(), "contact_1002");
    // A saved contact can be absent from the site's current page. The synthetic row uses
    // the same content-script navigation hook as the live built extension.
    await page.locator("#contact_1002").evaluate((row) => row.remove());
    const shortcut = page.locator('.cc98-message-pin-shortcut[data-cc98-pinned-uid="1002"]');
    await shortcut.locator(".message-message-pName").click();
    await page.waitForURL(origin + "/message/message?id=1002");
    await page.goto(url);
    await state(true);
    await pin.click();
    await state(false);
    assert.equal(await first(), "contact_1001");
    assert.deepEqual(
      (await stored()).map((p) => p.uid),
      []
    );
    await page.reload();
    await state(false);
    assert.equal(await first(), "contact_1001");
    assert.deepEqual(errors, []);
    console.log(
      "Private message pins (built extension): pin, reorder, persist, unpin and unread state passed."
    );
  } catch (error) {
    const button = ctx.pages()[0]?.locator("#contact_1002 .cc98-message-pin");
    console.error(
      "Second contact pin:",
      await button
        ?.evaluate((e) => ({
          disabled: e.disabled,
          pressed: e.getAttribute("aria-pressed"),
          title: e.title
        }))
        .catch(() => "missing")
    );
    throw error;
  } finally {
    await ctx.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
