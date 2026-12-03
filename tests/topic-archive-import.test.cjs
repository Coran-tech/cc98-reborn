"use strict";
// Real store, fresh Chromium profile, no forum credentials or network needed.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { createWriter } = require("../popup/archive-zip.js");
const id = "12345555-1111-4444-8888-000000000000",
  other = id.replace(/^1/, "2");
const source = "https://file.cc98.org/v4-upload/doc.md";
const note = "# 离线附件";
async function zipFor(id, corrupt, captureMode) {
  const zip = createWriter(),
    pages = captureMode === "first-post" ? [1] : [1, 119],
    topicId = "12345";
  await zip.add(
    "snapshot.json",
    JSON.stringify({
      version: 1,
      id,
      topicId,
      title: "迁移回归",
      url: "https://www.cc98.org/topic/12345",
      owner: "123456",
      status: captureMode ? "complete" : "partial",
      ...(captureMode ? { captureMode } : {}),
      expectedPages: 119,
      startedAt: 1,
      completedAt: 2,
      includeFiles: true,
      failures: captureMode ? [] : [{ page: 2, error: "未保存" }],
      error: "",
      revision: 3,
      updatedAt: 4
    })
  );
  const bytes = Buffer.byteLength(note);
  await zip.add("media/000001.txt", note);
  await zip.add(
    "resources.json",
    JSON.stringify([
      { url: source, path: "media/000001.txt", mime: "text/plain", bytes, kind: "file" }
    ])
  );
  await zip.add(
    "export.json",
    JSON.stringify({
      format: "cc98-reborn-archive-zip",
      version: 1,
      snapshotId: id,
      pageCount: pages.length,
      recordCount: pages.length,
      assetCount: 1,
      assetBytes: bytes
    })
  );
  for (const page of pages) {
    const record = {
      topicId,
      user: "测试",
      floor: (page - 1) * 10 + 1,
      contentHtml: "<p>已恢复的楼层</p>",
      metrics: { likes: 0 },
      signatureHtml: "<p>签名</p>",
      references: []
    };
    await zip.add(
      "pages/page-" + String(page).padStart(6, "0") + ".json",
      JSON.stringify({
        key: [id, page],
        snapshotId: corrupt && page === 119 ? other : id,
        page,
        records: [record],
        capturedAt: 3
      })
    );
  }
  return Buffer.from(await zip.finish().arrayBuffer());
}

(async () => {
  const ext = process.env.CC98_TEST_EXTENSION || path.resolve(__dirname, "../dist/chrome-mv3");
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.CC98_CHROMIUM_PATH || chromium.executablePath(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext]
  });
  try {
    await context.setOffline(true);
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    const page = await context.newPage();
    await page.goto(new URL("popup/archive.html", worker.url()).href);
    const file = (name, buffer) => ({ name, mimeType: "application/zip", buffer });
    const good = await zipFor(id, false);
    const broken = await zipFor(other, false);
    const firstByte = broken.indexOf(Buffer.from(note));
    assert(firstByte >= 0);
    broken[firstByte] ^= 1;
    const mismatch = await zipFor(other, false);
    // A valid-CRC ZIP fails on its final JSON page, after other stores received writes.
    const invalidPage = await zipFor(id.replace(/^1/, "3"), true);
    await page
      .locator("#archive-import-files")
      .setInputFiles([
        file("original.zip", good),
        file("corrupt.zip", broken),
        file("invalid-page.zip", invalidPage)
      ]);
    await page
      .locator("#archive-import-report")
      .filter({ hasText: "已导入 1 份存档 · 2 份未导入" })
      .waitFor();
    assert.match(await page.locator("#archive-import-errors").innerText(), /校验失败/);
    assert.match(await page.locator("#archive-import-errors").innerText(), /不完整的存档页/);
    await page.locator(".archive-row-title").filter({ hasText: "迁移回归" }).first().click();
    await page.locator(".archive-post").getByText("已恢复的楼层").waitFor();
    assert(await page.locator("#archive-update").isEnabled());
    assert.equal(
      await page.locator("#archive-pagination .archive-page-total").textContent(),
      "已存 2 / 119 页"
    );
    await page.locator("#archive-pagination").getByRole("button", { name: "下一页" }).click();
    await page.locator('.archive-post[data-floor="1181"]').waitFor();
    await page.locator("#archive-back").click();
    await page
      .locator("#archive-import-files")
      .setInputFiles([file("duplicate.zip", good), file("new.zip", mismatch)]);
    await page
      .locator("#archive-import-report")
      .filter({ hasText: "已导入 1 份存档 · 1 份同编号存档已存在，未覆盖" })
      .waitFor();
    const restored = await page.evaluate(
      async ({ id, source }) => {
        const req = (r) =>
          new Promise((res, rej) => {
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
          });
        const db = await req(indexedDB.open("cc98-reborn-topic-archives"));
        try {
          const tx = db.transaction(["snapshots", "assets", "pages"]);
          const [s, a, p, sc, ac, pc] = await Promise.all([
            req(tx.objectStore("snapshots").get(id)),
            req(tx.objectStore("assets").get([id, source])),
            req(tx.objectStore("pages").get([id, 119])),
            ...["snapshots", "assets", "pages"].map((n) => req(tx.objectStore(n).count()))
          ]);
          return {
            owner: s.owner,
            revision: s.revision,
            partial: s.status,
            failed: s.failures[0].page,
            floor: p.records[0].floor,
            note: await a.blob.text(),
            counts: [sc, ac, pc]
          };
        } finally {
          db.close();
        }
      },
      { id, source }
    );
    assert.deepEqual(restored, {
      owner: "123456",
      revision: 3,
      partial: "partial",
      failed: 2,
      floor: 1181,
      note,
      counts: [2, 2, 4]
    });
    // Intentional subsets keep their exact saved floors/pages and never become
    // full-update candidates on restore. Older backups of this topic stay separate.
    await page
      .locator("#archive-import-files")
      .setInputFiles([
        file("first-post.zip", await zipFor(id.replace(/^1/, "5"), false, "first-post")),
        file("first-post-hot.zip", await zipFor(id.replace(/^1/, "6"), false, "first-post-hot")),
        file("invalid-scope.zip", await zipFor(id.replace(/^1/, "7"), false, "unknown"))
      ]);
    await page
      .locator("#archive-import-report")
      .filter({ hasText: "已导入 2 份存档 · 1 份未导入" })
      .waitFor();
    assert.match(await page.locator("#archive-import-errors").innerText(), /不支持的帖子存档范围/);
    await page.getByText("主楼和十大", { exact: true }).waitFor();
    assert.equal(await page.locator(".archive-row").count(), 4);
    for (const [label, pages] of [
      ["主楼", ["1"]],
      ["主楼和十大", ["1", "119"]]
    ]) {
      const row = page
        .locator(".archive-row")
        .filter({ has: page.getByText(label, { exact: true }) });
      assert.equal(await row.getByRole("button", { name: "更新备份", exact: true }).count(), 0);
      await row.locator(".archive-row-title").click();
      await page.locator('.archive-post[data-floor="1"]').waitFor();
      assert((await page.locator("#archive-meta").textContent()).startsWith(label + " · 已保存"));
      assert(await page.locator("#archive-update").isHidden());
      assert(await page.locator("#archive-source").isVisible());
      const pagination = page.locator("#archive-pagination");
      assert.deepEqual(await pagination.locator("[data-page]").allTextContents(), pages);
      assert.equal(
        await pagination.locator(".archive-page-total").textContent(),
        `已存 ${pages.length} 楼 · 涉及 ${pages.length} 页`
      );
      if (pages.length > 1) {
        await pagination.getByRole("button", { name: "下一页", exact: true }).click();
        await page.locator('.archive-post[data-floor="1181"]').waitFor();
        const download = page.waitForEvent("download");
        await page.locator("#archive-export-zip").click();
        assert.match(
          (await fs.readFile(await (await download).path())).toString("utf8"),
          /"captureMode": "first-post-hot"/
        );
      }
      await page.locator("#archive-back").click();
      await page.locator("#archive-library").waitFor();
    }
    assert.equal(await page.getByRole("button", { name: "更新备份", exact: true }).count(), 2);
    // Interrupted captures may have no readable pages; preserve metadata and
    // failure reasons and keep the ordinary offline HTML control disabled.
    const emptyId = id.replace(/^1/, "4"),
      empty = createWriter();
    await empty.add(
      "snapshot.json",
      JSON.stringify({
        version: 1,
        id: emptyId,
        topicId: "12346",
        title: "仅元数据",
        url: "https://www.cc98.org/topic/12346",
        owner: "123456",
        status: "error",
        expectedPages: 1,
        startedAt: 1,
        completedAt: 2,
        includeFiles: false,
        failures: [{ page: 1, error: "读取中断" }],
        error: "读取中断"
      })
    );
    await empty.add("resources.json", "[]");
    await empty.add(
      "export.json",
      JSON.stringify({
        format: "cc98-reborn-archive-zip",
        version: 1,
        snapshotId: emptyId,
        pageCount: 0,
        recordCount: 0,
        assetCount: 0,
        assetBytes: 0
      })
    );
    await page
      .locator("#archive-import-files")
      .setInputFiles(file("interrupted.zip", Buffer.from(await empty.finish().arrayBuffer())));
    await page.locator(".archive-row-title").filter({ hasText: "仅元数据" }).click();
    assert(await page.locator("#archive-export").isDisabled());
    const downloading = page.waitForEvent("download");
    await page.locator("#archive-export-zip").click();
    const reexport = await downloading;
    assert.match((await fs.readFile(await reexport.path())).toString("utf8"), /index\.html/);
    await page.locator("#archive-back").click();
    if (process.env.CC98_IMPORT_SCREENSHOT) {
      await page.setViewportSize({ width: 375, height: 720 });
      await page.screenshot({ path: process.env.CC98_IMPORT_SCREENSHOT });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    if (process.env.CC98_LARGE_ARCHIVE_FIXTURE) {
      await fs.access(process.env.CC98_LARGE_ARCHIVE_FIXTURE);
      await page
        .locator("#archive-import-files")
        .setInputFiles(process.env.CC98_LARGE_ARCHIVE_FIXTURE);
      await page.waitForFunction(() => !document.querySelector("#archive-import").disabled, null, {
        timeout: 180000
      });
      assert.equal(
        await page.locator("#archive-import-report").innerText(),
        "已导入 1 份存档",
        await page.locator("#archive-import-errors").innerText()
      );
      await page
        .locator(".archive-row")
        .filter({ hasText: "1182 楼" })
        .locator(".archive-row-title")
        .click();
      await page.locator('.archive-post[data-floor="1"]').waitFor();
      await page
        .locator("#archive-pagination")
        .getByRole("button", { name: "第 119 页", exact: true })
        .click();
      await page.locator('.archive-post[data-floor="1182"]').waitFor();
    }
    console.log(
      "Passed ZIP restore, scoped snapshots and viewer, media bytes, partial/owner metadata, multi-file, duplicate conflict and atomic rollback."
    );
  } finally {
    await context.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
