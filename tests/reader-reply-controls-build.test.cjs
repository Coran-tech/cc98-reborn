// Exercise the built extension against forum markup without posting or contacting CC98.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const { native } = require("./topic-archive.test.cjs");
const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const topic = "https://www.cc98.org/topic/100";
const introduction = "https://www.cc98.org/topic/6726862";
const previousIntroduction = "https://www.cc98.org/topic/6521472";
const reply = "这是本地回归测试的回复。";
function fixture(md) {
  const id = md ? "post-topic-button-md" : "post-topic-button";
  const content = native(1).replace(
    '<img src="https://file.cc98.org/photo.png">',
    '<img alt="阅读图片" src="https://file.cc98.org/v4-upload/d/2026/1201/reading-view.jpg">' +
      '<img alt="下一张图片" src="https://file.cc98.org/v4-upload/d/2026/1201/second-view.jpg">' +
      "<p>继续阅读</p>".repeat(75)
  );
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>阅读与回复 - CC98论坛</title>
    <link rel="stylesheet" href="/native.css"></head><body><div id="root"><header class="topBar"><span class="topBarUserName">测试用户</span></header><div class="topicInfo-info">${content}</div>
    <div id="sendTopicInfo"><div class="ubb-editor"><div class="ubb-buttons"></div><textarea></textarea></div>
    <div class="row" style="justify-content:center"><div style="display:flex;flex-direction:column;align-items:center"><div>
    <button id="${id}" class="button blue">回复</button><button id="${id}-anonymous" class="button grey">匿名回复</button>
    </div><p>在本版面匿名回复每次需消耗2000财富值。</p></div></div></div></div>
    <script>window.clicked=[]; document.querySelectorAll('[id^="post-topic-button"]').forEach(b=>b.addEventListener('click',()=>window.clicked.push(b.id)));</script></body></html>`;
}
async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + extension, "--disable-extensions-except=" + extension],
    viewport: { width: 1150, height: 760 }
  });
  try {
    await ctx.setOffline(true);
    await ctx.addInitScript(() =>
      localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}')
    );
    await ctx.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.protocol === "chrome-extension:") return r.continue();
      if (u.origin + u.pathname === topic)
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body: fixture(u.searchParams.has("md"))
        });
      if (u.pathname === "/native.css")
        return r.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (r.request().resourceType() === "image")
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="280" height="140"><rect width="280" height="140" fill="teal"/></svg>'
        });
      return r.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "dark",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: "测试用户" }
      })
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(topic);
    const picture = page.locator('#cc98-comfort-app img[alt="阅读图片"]').first();
    const stage = page.locator(".cc98-image-viewer-stage");
    await picture.waitFor();
    await page.waitForTimeout(1800);
    // The forum listens on keyup, not just keydown.
    await page.evaluate(() => {
      window.pageKeys = [];
      window.addEventListener("keyup", (event) => {
        if (["ArrowLeft", "ArrowRight"].includes(event.key)) window.pageKeys.push(event.key);
      });
    });
    await picture.click();
    const viewer = page.locator("#cc98-comfort-image-viewer");
    const readingY = await page.evaluate(() => scrollY);
    assert.ok(
      await viewer
        .locator(".cc98-image-viewer-close")
        .evaluate((el) => el === document.activeElement)
    );
    for (const key of ["Shift+Tab", "Tab"]) {
      for (let n = 0; n < 16; n++) {
        await page.keyboard.press(key);
        assert.ok(await viewer.evaluate((el) => el.contains(document.activeElement)));
      }
    }
    assert.equal(await page.evaluate(() => scrollY), readingY);
    await page.keyboard.press("=");
    await page.waitForFunction(
      () =>
        new DOMMatrix(
          getComputedStyle(document.querySelector(".cc98-image-viewer-stage img")).transform
        ).a > 1.1
    );
    await page.keyboard.press("ArrowRight");
    assert.match(await stage.locator("img").getAttribute("src"), /second-view/);
    await page.keyboard.press("ArrowLeft");
    assert.match(await stage.locator("img").getAttribute("src"), /reading-view/);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    assert.ok(
      await picture.evaluate(
        (el) => document.activeElement.contains(el) && document.activeElement !== document.body
      )
    );
    assert.equal(await page.evaluate(() => scrollY), readingY);
    assert.deepEqual(await page.evaluate(() => window.pageKeys), []);
    await page.keyboard.press("ArrowRight");
    assert.deepEqual(await page.evaluate(() => window.pageKeys), ["ArrowRight"]);
    for (const back of [false, true]) {
      await picture.scrollIntoViewIfNeeded();
      await picture.click();
      await stage.waitFor();
      const start = await page.evaluate(() => scrollY);
      if (!back) {
        const bounds = await stage.boundingBox();
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await page.mouse.wheel(0, -15);
        await page.waitForFunction(() => {
          const img = document.querySelector(".cc98-image-viewer-stage img");
          return img && new DOMMatrix(getComputedStyle(img).transform).a > 1.005;
        });
        await page.waitForTimeout(180);
        const scale = await stage
          .locator("img")
          .evaluate((img) => new DOMMatrix(getComputedStyle(img).transform).a);
        assert(Math.abs(scale - Math.pow(1.12, 0.15)) < 0.002, "fine wheel zoom in the package");
      }
      if (back) await page.evaluate(() => history.back());
      else await stage.click({ position: { x: 32, y: 90 } });
      await stage.waitFor({ state: "detached" });
      assert(
        Math.abs((await page.evaluate(() => scrollY)) - start) < 2,
        "close preserves the reading position"
      );
      await page.mouse.move(540, 400);
      await page.mouse.wheel(0, 320);
      await page.waitForFunction((y) => scrollY > y + 200, start);
      await page.waitForTimeout(800);
      assert(
        (await page.evaluate(() => scrollY)) > start + 200,
        "viewer must not undo the first wheel after closing"
      );
    }
    let brandedTail = "";
    for (const md of [false, true]) {
      if (md) await page.goto(topic + "?md=1");
      const id = md ? "post-topic-button-md" : "post-topic-button";
      const primary = page.locator(".cc98-rebuild-native-editor #" + id),
        anon = page.locator(".cc98-rebuild-native-editor #" + id + "-anonymous");
      await primary.scrollIntoViewIfNeeded();
      await anon.waitFor();
      const style = (el) =>
        el.evaluate((b) => {
          const s = getComputedStyle(b),
            r = b.getBoundingClientRect();
          return [
            r.width,
            r.height,
            r.top,
            s.borderRadius,
            s.backgroundColor,
            s.color,
            s.fontSize,
            s.fontWeight,
            s.padding,
            s.border,
            s.boxShadow
          ];
        });
      assert.deepEqual(
        await style(anon),
        await style(primary),
        "both reply buttons share one style and baseline"
      );
      const row = anon.locator("../..");
      assert(await row.getByText(/2000财富值/).isVisible());
      if (process.env.CC98_REPLY_PREVIEW && !md)
        await row.screenshot({ path: process.env.CC98_REPLY_PREVIEW });
      const source = page.locator(".cc98-rebuild-native-editor textarea").first();
      await source.evaluate(
        (input, value) => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(
            input,
            value
          );
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        md ? reply + brandedTail.replace(introduction, previousIntroduction) : reply
      );
      await primary.click();
      const submitted = await source.inputValue();
      assert(submitted.startsWith(reply));
      assert.equal(submitted.split(introduction).length - 1, 1);
      assert.equal(submitted.includes(previousIntroduction), false);
      if (!md) brandedTail = submitted.slice(reply.length);
      // A second click during the same submission must still be ignored.
      await anon.click();
      assert.deepEqual(await page.evaluate(() => window.clicked), [id]);
      await page.waitForFunction(
        () =>
          !document.querySelector(
            '.cc98-rebuild-native-editor[data-cc98-submit-transaction-active="true"]'
          )
      );
      await anon.click();
      assert.deepEqual(await page.evaluate(() => window.clicked), [id, id + "-anonymous"]);
      assert.equal(
        await source.inputValue(),
        reply,
        "anonymous submission removes the branded tail"
      );
    }
    console.log(
      "Viewer backdrop/Back, reply controls, updated introduction link, and anonymous footer exclusion passed."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
