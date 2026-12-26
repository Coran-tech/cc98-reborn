const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const { native, png } = require("./topic-archive.test.cjs");

const root = path.resolve(__dirname, "..");
const extension = process.env.CC98_TEST_EXTENSION || path.join(root, "dist/cc98-reborn-beta");
const origin = "https://www.cc98.org";
const output = path.join(root, "outputs/topic-pager");

function fixture(current) {
  const forum = native(current)
    .replace(/<video\b[^>]*>[\s\S]*?<\/video>/g, "")
    .replace(
      '<button class="followTopic">',
      '<button class="followTopic">分享帖子链接</button><button id="native-favorite" class="followTopic">'
    )
    .replace("</ul>", '<li><a href="/topic/100/13">13</a></li></ul>');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>分页测试 - CC98论坛</title></head><body>
    <div id="root"><header class="topBar"><span class="topBarUserName">测试用户</span></header><div class="topicInfo-info">${forum}</div></div>
    <script>window.favoriteClicks = 0; document.querySelector('#native-favorite').onclick = () => window.favoriteClicks++;</script></body></html>`;
}

function appearance(locator) {
  return locator.evaluate((el) => {
    const cs = getComputedStyle(el);
    return Object.fromEntries(
      [
        "height",
        "color",
        "backgroundColor",
        "borderTopColor",
        "borderTopWidth",
        "borderTopStyle",
        "borderRadius",
        "padding",
        "fontFamily",
        "fontSize",
        "fontWeight",
        "lineHeight",
        "outlineColor",
        "outlineWidth",
        "outlineStyle",
        "outlineOffset"
      ].map((k) => [k, cs[k]])
    );
  });
}

async function assertLayout(pager, style, narrow) {
  const layout = await pager.evaluate((bar) => {
    const bounds = bar.getBoundingClientRect();
    const controls = [...bar.querySelectorAll("a, button, input, .cc98-rebuild-page-gap")]
      .filter((el) => el.getClientRects().length)
      .map((el) => {
        const { left, right, top, width, height } = el.getBoundingClientRect();
        return {
          label: el.textContent.trim(),
          left,
          right,
          top,
          width,
          height,
          radius: getComputedStyle(el).borderRadius
        };
      });
    return {
      controls,
      left: bounds.left,
      right: bounds.right,
      scroll: bar.scrollWidth - bar.clientWidth,
      documentOverflow: document.documentElement.scrollWidth - innerWidth
    };
  });
  assert(layout.scroll <= 1, `pager overflows by ${layout.scroll}px`);
  assert(layout.documentOverflow <= 1, "no page-level horizontal scroll");
  assert(
    layout.controls.every((c) => c.left >= layout.left - 1 && c.right <= layout.right + 1),
    "controls visible without horizontal scrolling"
  );
  if (narrow)
    assert(new Set(layout.controls.map((c) => Math.round(c.top))).size > 1, "controls wrap");
  const numbers = layout.controls.filter((c) => /^\d+$/.test(c.label));
  assert(numbers.some((c) => c.label === "13") && numbers.some((c) => c.label === "3"));
  for (const c of numbers) {
    if (style === "modern") {
      assert(
        Math.abs(c.width - numbers[0].width) < 1 && Math.abs(c.height - numbers[0].height) < 1,
        "matching boxes for single/double digits and current page"
      );
      assert.equal(c.radius, numbers[0].radius);
      assert(parseFloat(c.radius) > 0);
    } else assert.equal(c.radius, "0px");
  }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(extension, "manifest.json"), "utf8"));
  const beta = /^beta\s/i.test(manifest.version_name || "");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 850 },
    reducedMotion: "reduce"
  });
  try {
    const errors = [],
      unexpected = [];
    await ctx.setOffline(true);
    await ctx.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "测试用户" }));
    });
    await ctx.route("**/*", async (route) => {
      const u = new URL(route.request().url());
      if (u.protocol === "chrome-extension:") return route.continue();
      // The real background worker checks this project for updates on startup.
      if (u.href === "https://api.github.com/repos/Coran-tech/cc98-reborn/releases/latest")
        return route.fulfill({
          json: {
            tag_name: "v" + manifest.version,
            html_url: "https://github.com/Coran-tech/cc98-reborn/releases/tag/v" + manifest.version
          }
        });
      const topic = u.origin === origin && u.pathname.match(/^\/topic\/100(?:\/(\d+))?$/);
      if (topic && route.request().resourceType() === "document")
        return route.fulfill({ contentType: "text/html", body: fixture(Number(topic[1] || 1)) });
      if (route.request().resourceType() === "image")
        return route.fulfill({ contentType: "image/png", body: png });
      unexpected.push(u.href);
      return route.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() => {
      globalThis.toolbarArchiveWrites = [];
      chrome.runtime.onMessage.addListener((m) => {
        if (/^CC98_ARCHIVE_(?:BEGIN|RESOURCE|PAGE)/.test(m.type))
          globalThis.toolbarArchiveWrites.push(m.type);
      });
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    const pagers = page.locator("#cc98-comfort-app .cc98-rebuild-pager"),
      pager = pagers.first();
    const search = pager.locator(".cc98-topic-search-entry"),
      archive = pager.locator(".cc98-topic-archive-entry");
    for (const themeStyle of ["modern", "ascii"]) {
      for (const themeMode of ["light", "dark"]) {
        await worker.evaluate(
          async (settings) => {
            await chrome.storage.local.set({
              cc98ComfortSettings: {
                enabled: true,
                rebuildUi: true,
                prewarmPostImages: false,
                previsitFirstPageForTopicImages: false,
                ...settings
              },
              "cc98RebornOpenIdBinding:v1": {
                bound: true,
                userId: "12345",
                userName: "测试用户",
                boundAt: Date.now()
              }
            });
          },
          { themeStyle, themeMode }
        );
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.goto(origin + "/topic/100/3");
        await archive.waitFor();
        assert.equal(await pagers.count(), 2);
        const pageInput = pager.locator(".cc98-rebuild-page-jump input");
        await pageInput.fill("14");
        assert.equal(await pageInput.evaluate((input) => input.validity.rangeOverflow), true);
        await pageInput.fill("3");
        assert.deepEqual(
          await pager.locator(".cc98-rebuild-pager-action:visible").allTextContents(),
          ["复制本页链接", "复制分享文案", "全文搜索", "存档本帖", "收藏"]
        );
        assert.equal(await pagers.locator(".cc98-topic-live-entry").count(), beta ? 2 : 0);
        assert.equal(await pagers.locator(".cc98-topic-live-entry:visible").count(), 0);
        if (beta)
          assert(
            await pagers.locator(".cc98-topic-live-entry").evaluateAll((all) =>
              all.every((el) => {
                el.focus();
                return !el.getClientRects().length && document.activeElement !== el;
              })
            )
          );
        await page.mouse.move(0, 0);
        await page.evaluate(() => document.activeElement.blur());
        const base = await appearance(search);
        assert.deepEqual(await appearance(archive), base);
        if (themeStyle === "ascii") assert.equal(base.borderRadius, "0px");
        await search.hover();
        await page.waitForTimeout(250);
        const hover = await appearance(search);
        await archive.hover();
        await page.waitForTimeout(250);
        assert.deepEqual(await appearance(archive), hover);
        await page.mouse.move(0, 0);
        await page.keyboard.press("Tab");
        await search.focus();
        await page.waitForTimeout(250);
        assert(await search.evaluate((el) => el.matches(":focus-visible")));
        const focus = await appearance(search);
        await archive.focus();
        await page.waitForTimeout(250);
        assert(await archive.evaluate((el) => el.matches(":focus-visible")));
        assert.deepEqual(await appearance(archive), focus);
        await page.evaluate(() => document.activeElement.blur());
        await assertLayout(pager, themeStyle, false);
        await pager.screenshot({ path: path.join(output, `${themeStyle}-${themeMode}.png`) });
        await page.setViewportSize({ width: 390, height: 850 });
        for (const bar of await pagers.all()) await assertLayout(bar, themeStyle, true);
        await pager.screenshot({
          path: path.join(output, `${themeStyle}-${themeMode}-narrow.png`)
        });
      }
    }
    await archive.click();
    assert(await page.locator(".cc98-topic-archive-dialog").isVisible());
    assert.equal(await page.locator(".cc98-topic-search-dialog").count(), 0);
    await page
      .locator(".cc98-topic-archive-dialog")
      .getByRole("button", { name: "关闭", exact: true })
      .click();
    await search.click();
    assert(await page.locator(".cc98-topic-search-dialog").isVisible());
    await page.keyboard.press("Escape");
    await pager.locator(".cc98-rebuild-topic-favorite-action").click();
    await page.waitForFunction(() => window.favoriteClicks === 1);
    assert.deepEqual(await worker.evaluate(() => globalThis.toolbarArchiveWrites), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    console.log(
      "PASS: packaged topic pager, four themes, wrapping, archive/search/favorite and hidden follow."
    );
  } finally {
    await ctx.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
