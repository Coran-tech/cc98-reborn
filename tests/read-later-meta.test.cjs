"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 760, height: 920 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("https://forum.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<html class="cc98-comfort"><main id="cc98-comfort-app" class="cc98-rebuild-shell" data-page-kind="readLater"></main></html>'
      })
    );
    await page.goto("https://forum.test/#cc98-reborn-read-later");
    await page.evaluate(() => {
      const event = { addListener() {} };
      window.chrome = {
        runtime: { getManifest: () => ({ version: "test" }), onMessage: event },
        storage: { onChanged: event }
      };
    });
    for (const name of ["theme-tokens.css", "styles.css"])
      await page.addStyleTag({ path: path.join(__dirname, "../src", name) });
    for (const name of ["theme-core.js", "content.js"])
      await page.addScriptTag({ path: path.join(__dirname, "../src", name) });
    assert.deepEqual(errors, []);
    await page.evaluate(() => {
      lastSettings = { ...DEFAULT_SETTINGS, themeMode: "dark" };
      CC98RebornThemeCore.apply(document.documentElement, lastSettings);
      const addedAt = new Date(2026, 11, 23, 16, 5).getTime();
      const data = [
        parseTopicMetaText("13 1 最后回复: 测试用户 0分钟前").hoverMeta,
        "最后回复：昨天 23:04 回复数：0 浏览数：1.2万",
        "时间: 今天 14:42 浏览数: 500 最后回复: 同学",
        "最后回复: 2026-12-23 14:05:00 同学 回复数: 3",
        "日期: 2026-12-01 摘要: 这段摘要中有最后回复: 0分钟前",
        "最后回复0分钟前 回复数1 浏览13"
      ].map((meta, i) =>
        Object.freeze({
          key: "topic:" + (100 + i),
          href: "https://www.cc98.org/topic/" + (100 + i),
          title: "话题 " + i,
          meta,
          addedAt: i === 5 ? 0 : addedAt,
          readAt: i === 0 ? addedAt + 60000 : 0
        })
      );
      readReadLaterItems = () => [...data];
      renderReadLaterPage(document.querySelector("main"));
    });
    const rows = await page.locator(".cc98-rebuild-read-later-item").evaluateAll((cards) =>
      cards.map((card) => ({
        title: card.querySelector(".cc98-rebuild-card-title").textContent,
        right: card.querySelector(".cc98-rebuild-read-later-item-actions").getBoundingClientRect()
          .right,
        fields: [...card.querySelectorAll("dl > div")].map((pair) =>
          [...pair.children].map((el) => el.textContent)
        )
      }))
    );
    const fields = (n) => rows.find((row) => row.title === "话题 " + n).fields;
    assert.equal(
      new Set(rows.map((row) => row.right)).size,
      1,
      "aligned actions with or without history"
    );
    const stamp = ["加入时快照", "2026-12-23 16:05"];
    assert.deepEqual(fields(0).slice(0, -1), [
      stamp,
      ["最后回复", "测试用户"],
      ["回复数", "1"],
      ["浏览数", "13"]
    ]);
    assert.equal(fields(0).at(-1)[0], "阅读");
    assert.deepEqual(fields(1), [stamp, ["回复数", "0"], ["浏览数", "1.2万"]]);
    assert.deepEqual(fields(2), [stamp, ["浏览数", "500"], ["最后回复", "同学"]]);
    assert.deepEqual(fields(3)[1], ["最后回复", "2026-12-23 14:05:00 同学"]);
    assert.deepEqual(fields(4), [
      ["摘要", "这段摘要中有最后回复: 0分钟前"],
      ["加入", "2026-12-23 16:05"]
    ]);
    assert.deepEqual(fields(5), [
      ["加入时快照", "时间未知"],
      ["回复数", "1"],
      ["浏览", "13"]
    ]);
    if (process.env.CC98_READ_LATER_SCREENSHOT)
      await page.screenshot({ path: process.env.CC98_READ_LATER_SCREENSHOT, fullPage: true });
    assert.deepEqual(errors, []);
    console.log("Read-later snapshot cards: six metadata variants passed");
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
