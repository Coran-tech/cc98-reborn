"use strict";
// Optional browser regression: pnpm build && node tests/draft-notebook-extension.test.cjs
// Uses Playwright's disposable Chromium profile, offline forum fixtures and the real MV3 build.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const notebook = require("../src/draft-notebook-core.js");
const repo = path.resolve(__dirname, "..");
const dist = path.resolve(process.argv[2] || path.join(repo, "dist/chrome-mv3"));
const site = "https://www.cc98.org";
const ownerA = "12345",
  ownerB = "98765",
  name = "同名测试账号";
const prefix = "cc98RebornNotebook:v1:",
  manual = prefix + ownerA + ":manual";
const auto = prefix + ownerA + ":vote:758",
  other = prefix + ownerA + ":vote:759";
const mark = "长期手动保存的原版 UBB · [b]记录[/b]",
  version = (n) => "独立编辑步骤 #" + n + " 结束";
async function until(description, fn, seconds = 9) {
  const t = Date.now();
  let value;
  do {
    value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 70));
  } while (Date.now() - t < seconds * 1000);
  throw Error(description + "（超时）");
}
async function run() {
  await fs.access(path.join(dist, "manifest.json"));
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-background-networking",
      "--disable-extensions-except=" + dist,
      "--load-extension=" + dist
    ],
    viewport: { width: 1200, height: 850 },
    locale: "zh-CN"
  });
  const events = [];
  ctx.on("page", (page) => page.on("pageerror", (error) => events.push(error.message)));
  try {
    await ctx.setOffline(true);
    // This fixture also serves legacy non-extension tests; only the native forum markup and
    // its inline simulator belong here. All extension scripts/styles must come from dist.
    const fixture = async (file) =>
      (await fs.readFile(path.join(repo, "tests", file), "utf8"))
        .replace(/<script src="\/src\/[^"]+"><\/script>/g, "")
        .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "");
    const html = await fixture("vote-editor.html");
    const replyHtml = (await fixture("theme-page.html"))
      .replace(
        "</head>",
        '<link id="mainStylesheet" rel="stylesheet" href="/tests/fixtures/native-forum.css"></head>'
      )
      .replace(
        /<textarea id="theme-draft">[^<]*<\/textarea>/,
        '<textarea id="native-content"></textarea>'
      );
    await ctx.route(/^https?:\/\//, async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === site && url.pathname === "/topic/7654000/1") {
        const md = replyHtml.replace(
          /<div class="ubb-editor">[\s\S]*?<\/textarea>\s*<\/div>/,
          '<div class="react-mde"><div class="mde-text"><div class="public-DraftEditor-content" contenteditable="true" role="textbox"></div></div></div>'
        );
        return route.fulfill({ contentType: "text/html", body: md });
      }
      if (url.origin === site && url.pathname.startsWith("/editor/"))
        return route.fulfill({ contentType: "text/html", body: html });
      if (url.origin === site && /^\/topic\/\d+/.test(url.pathname))
        return route.fulfill({ contentType: "text/html", body: replyHtml });
      if (url.origin === site && url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(repo, "tests/fixtures/native-forum.css") });
      return route.abort();
    });
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 10000 }));
    const popupUrl = worker.url().replace(/\/[^/]*$/, "/popup.html");
    const get = (key) => worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
    const put = (data) => worker.evaluate((values) => chrome.storage.local.set(values), data);
    await put({
      cc98ComfortSettings: { enabled: true, themeStyle: "modern", themeMode: "light" },
      "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: name }
    });
    let page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    let approveRestore = true;
    page.on("dialog", (dialog) => (approveRestore ? dialog.accept() : dialog.dismiss()));
    await page.addInitScript(
      ({ ownerA, name }) => {
        if (location.hostname === "www.cc98.org" && !localStorage.getItem("userInfo"))
          localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: Number(ownerA), name }));
      },
      { ownerA, name }
    );
    const gotoBoard = async (id) => {
      await page.goto(site + "/editor/postVoteTopic/" + id);
      await page.locator(".cc98-rebuild-dual-ubb-source").first().waitFor();
    };
    const source = page.locator(".cc98-rebuild-dual-ubb-source").first();
    const bar = page.locator(".cc98-rebuild-editor-draftbar").first();
    const restored = bar.getByText("已恢复到编辑框，尚未发表", { exact: true });
    const panel = bar.locator(".cc98-notebook-panel");
    async function show(label) {
      if (!(await panel.isVisible()))
        await bar.getByRole("button", { name: "草稿本", exact: true }).click();
      await panel.getByRole("button", { name: label, exact: true }).click();
    }
    const row = (txt) => panel.locator(".cc98-notebook-row").filter({ hasText: txt });
    const readNative = () => page.locator("#native-content").inputValue();
    const write = async (value) => {
      await source.fill(value);
      await until("双区编辑器同步正文 " + value, async () => (await readNative()) === value);
    };
    await gotoBoard(758);
    await write(mark);
    await bar.getByRole("button", { name: "保存草稿", exact: true }).click();
    await until("手动稿写入 " + manual, async () =>
      (await get(manual))?.some((s) => s.content === mark)
    );
    // Shared titles should not hide the changed body in the automatic revision list.
    await page.locator("#native-title").fill("同一标题下的不同版本");
    for (let i = 1; i <= 60; i++) await write(version(i));
    await until("第60步持久化", async () => {
      const book = await get(auto);
      return book && notebook.unpack(book).at(-1)?.content === version(60);
    });
    await show("自动历史");
    await row(version(60)).waitFor();
    assert.equal(await panel.locator(".cc98-notebook-row").count(), 51);
    assert.equal(await row(version(10)).count(), 1);
    assert.equal(await row(version(9)).count(), 0);
    await gotoBoard(759);
    await write("属于另一版面的草稿");
    await until("另一个版面的独立草稿", async () => await get(other));
    await show("自动历史");
    await row("属于另一版面的草稿").waitFor();
    assert.equal(await row(version(60)).count(), 0);
    const sources = panel.getByRole("combobox", { name: "草稿来源" });
    assert.equal(await sources.inputValue(), "vote:759");
    await sources.selectOption("vote:758");
    await row(version(10)).waitFor();
    assert.equal(await panel.locator(".cc98-notebook-row").count(), 51);
    assert.equal(
      await readNative(),
      "属于另一版面的草稿",
      "browsing another history doesn't edit the destination"
    );
    // A saved reply is usable from a different topic even after a full reload;
    // choosing it changes neither the topic being edited nor its origin notebook.
    const firstTopic = "6508511",
      secondTopic = "6508512",
      oldReply = "甲帖专用回复 [b]原版[/b]",
      currentReply = "乙帖已有的回复";
    const replyKey = (id) => notebook.key(ownerA, "reply:" + id);
    await page.goto(site + "/topic/" + firstTopic + "/1");
    await source.waitFor();
    await write(oldReply);
    await until("原帖回复已持久化", async () => {
      const b = await get(replyKey(firstTopic));
      return b && notebook.unpack(b).at(-1)?.content === oldReply;
    });
    const savedFirst = await get(replyKey(firstTopic));
    await page.goto(site + "/topic/" + secondTopic + "/1");
    await source.waitFor();
    await write(currentReply);
    await until("目标帖已有回复已持久化", async () => {
      const b = await get(replyKey(secondTopic));
      return b && notebook.unpack(b).at(-1)?.content === currentReply;
    });
    await page.reload();
    await source.waitFor();
    await write(currentReply);
    await show("自动历史");
    await row(currentReply).first().waitFor();
    assert.equal(await sources.inputValue(), "reply:" + secondTopic);
    await sources.selectOption("reply:" + firstTopic);
    await row(oldReply).waitFor();
    assert.match(await sources.locator("option:checked").innerText(), new RegExp(firstTopic));
    assert.equal(await readNative(), currentReply);
    await page.setViewportSize({ width: 390, height: 780 });
    const sourceFits = await sources.evaluate((el) => {
      const control = el.getBoundingClientRect(),
        panel = el.closest(".cc98-notebook-panel").getBoundingClientRect();
      return (
        el.clientWidth > 32 && control.left >= panel.left - 1 && control.right <= panel.right + 1
      );
    });
    assert(sourceFits, "source picker stays inside the draft panel at 390px");
    if (process.env.CC98_NOTEBOOK_SCREENSHOT)
      await bar.screenshot({ path: process.env.CC98_NOTEBOOK_SCREENSHOT, animations: "disabled" });
    await page.setViewportSize({ width: 1200, height: 850 });
    approveRestore = false;
    await row(oldReply).getByRole("button", { name: "恢复", exact: true }).click();
    assert.equal(await readNative(), currentReply, "cancel preserves the current reply");
    approveRestore = true;
    await row(oldReply).getByRole("button", { name: "恢复", exact: true }).click();
    await until("从另一帖子恢复到当前回复框", async () => (await readNative()) === oldReply);
    await until("目标帖保留替换前后的版本", async () => {
      const b = await get(replyKey(secondTopic)),
        states = b && notebook.unpack(b);
      return states?.at(-1).content === oldReply && states.some((s) => s.content === currentReply);
    });
    assert.equal(new URL(page.url()).pathname, "/topic/" + secondTopic + "/1");
    assert.deepEqual(
      await get(replyKey(firstTopic)),
      savedFirst,
      "cross-topic restore leaves the source unchanged"
    );
    await restored.waitFor();
    await page.locator(".cc98-rebuild-dual-ubb-visual").first().fill("继续编辑回复");
    await restored.waitFor({ state: "hidden" });
    await gotoBoard(758);
    await page.reload();
    await show("自动历史");
    await row(version(10)).waitFor();
    await row(version(10)).getByRole("button", { name: "恢复", exact: true }).click();
    await until("50 步前的正文还原到编辑框", async () => (await readNative()) === version(10));
    await until("还原在源码区可见", async () => (await source.innerText()).includes(version(10)));
    await restored.waitFor();
    await source.fill("");
    await restored.waitFor({ state: "hidden" });
    await show("手动保存");
    await row(mark).waitFor();
    await page.setViewportSize({ width: 390, height: 780 });
    const bounds = await bar.evaluate((n) => ({
      width: n.clientWidth,
      scroll: n.scrollWidth,
      rows: getComputedStyle(n.querySelector(".cc98-notebook-rows")).overflow,
      panel: n.querySelector(".cc98-notebook-panel").getBoundingClientRect().width
    }));
    assert(bounds.scroll <= bounds.width + 1, "草稿栏自身水平溢出 " + JSON.stringify(bounds));
    await page.setViewportSize({ width: 1200, height: 850 });
    await page.evaluate(
      ({ ownerB, name }) =>
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: Number(ownerB), name })),
      { ownerB, name }
    );
    await put({
      "cc98RebornOpenIdBinding:v1": { bound: true, userId: Number(ownerB), userName: name }
    });
    await page.reload();
    await show("手动保存");
    await panel.locator(".cc98-notebook-empty").waitFor();
    assert.equal(await row(mark).count(), 0);
    await show("自动历史");
    assert.equal(await row(version(10)).count(), 0);
    assert.equal(
      await panel
        .locator(
          'option[value="reply:6508511"],option[value="reply:6508512"],option[value="vote:759"]'
        )
        .count(),
      0,
      "another UID's sources are not listed"
    );
    await write("同名第二账号独有");
    await bar.getByRole("button", { name: "保存草稿", exact: true }).click();
    await until("同名不同 UID 分开持久化", async () =>
      (await get(prefix + ownerB + ":manual"))?.some((s) => s.content === "同名第二账号独有")
    );
    // Close the forum tab before migration: the popup must work without a logged-in site tab.
    await page.close();
    const popup = await ctx.newPage();
    await popup.goto(popupUrl);
    popup.setDefaultTimeout(10000);
    // Capture the actual exported blob without opening a native file picker.
    await popup.evaluate(() => {
      chrome.downloads.download = (opts, cb) => {
        fetch(opts.url)
          .then((r) => r.text())
          .then((t) => {
            window.__uiBackup = t;
            cb(18);
          });
      };
    });
    await popup.getByRole("button", { name: "备份设置", exact: true }).click();
    const text = await until("设置界面导出", () => popup.evaluate(() => window.__uiBackup));
    const backup = JSON.parse(text);
    assert(backup.data[manual].some((s) => s.content === mark));
    assert(backup.data[auto]);
    assert(backup.data[other]);
    assert(backup.data[prefix + ownerB + ":manual"]);
    assert(!text.includes("cc98RebornOpenIdBinding"));
    await worker.evaluate(() => chrome.storage.local.clear());
    assert(!(await get(manual)));
    await popup.locator('input[type="file"]').setInputFiles({
      name: "notebook.json",
      mimeType: "application/json",
      buffer: Buffer.from(text)
    });
    await popup.getByRole("button", { name: "确认导入", exact: true }).click();
    await until("已清空的扩展重新导入数据", async () =>
      (await get(manual))?.some((s) => s.content === mark)
    );
    assert.deepEqual(await get(manual), backup.data[manual]);
    assert.deepEqual(await get(auto), backup.data[auto]);
    assert.deepEqual(await get(other), backup.data[other]);
    assert.deepEqual(
      await get(prefix + ownerB + ":manual"),
      backup.data[prefix + ownerB + ":manual"]
    );
    assert.equal(await get("cc98RebornOpenIdBinding:v1"), undefined);
    await put({ "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: name } });
    page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on("dialog", (dialog) => dialog.accept());
    await page.addInitScript(
      ({ ownerA, name }) => {
        if (location.hostname === "www.cc98.org")
          localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: Number(ownerA), name }));
      },
      { ownerA, name }
    );
    await page.goto(site + "/editor/postVoteTopic/759");
    const restoredBar = page.locator(".cc98-rebuild-editor-draftbar").first();
    await restoredBar.getByRole("button", { name: "草稿本", exact: true }).click();
    await restoredBar.getByRole("button", { name: "手动保存", exact: true }).click();
    const preserved = restoredBar.locator(".cc98-notebook-row").filter({ hasText: mark });
    await preserved.getByRole("button", { name: "恢复", exact: true }).click();
    await until(
      "导入后在另一版面取用长期手动草稿",
      async () => (await page.locator("#native-content").inputValue()) === mark
    );
    await restoredBar.getByRole("button", { name: "草稿本", exact: true }).click();
    await restoredBar.getByRole("button", { name: "手动保存", exact: true }).click();
    await preserved.getByRole("button", { name: "删除", exact: true }).click();
    await until("手动删除生效", async () => !(await get(manual)).some((s) => s.content === mark));
    assert.deepEqual(
      await get(prefix + ownerB + ":manual"),
      backup.data[prefix + ownerB + ":manual"]
    );
    await page.goto(site + "/topic/7654001/1");
    await page.locator(".cc98-rebuild-dual-ubb-source").first().focus();
    for (const [key, value] of [
      ["x", "x"],
      ["Control+z", ""],
      ["Control+y", "x"]
    ]) {
      await page.keyboard.press(key);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      assert.equal(await readNative(), value);
      assert.equal(
        (await page.locator(".cc98-rebuild-dual-ubb-visual").first().textContent()).replace(
          /[\u200b\uFEFF]/g,
          ""
        ),
        value
      );
    }
    // A tab can stay open during a same-name account change elsewhere.
    // Neither Undo nor Redo may feed the former user's text to the next notebook.
    const switchAccount = async (uid) => {
      await put({
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: Number(uid), userName: name }
      });
      await page.evaluate(
        ({ uid, name }) => {
          const newValue = "obj-" + JSON.stringify({ id: Number(uid), name });
          localStorage.setItem("userInfo", newValue);
          dispatchEvent(new StorageEvent("storage", { key: "userInfo", newValue }));
        },
        { uid, name }
      );
    };
    const replySource = page.locator(".cc98-rebuild-dual-ubb-source").first();
    await replySource.fill("上个账号的回复");
    await replySource.fill("");
    assert.equal(await readNative(), "");
    await switchAccount(ownerB);
    await replySource.press("Control+z");
    assert.equal(await readNative(), "", "undo restored the previous account's text");
    await replySource.press("Control+y");
    assert.equal(await readNative(), "");
    await replySource.fill("当前账号的回复");
    await replySource.press("Control+z");
    assert.equal(await readNative(), "");
    await replySource.press("Control+y");
    assert.equal(await readNative(), "当前账号的回复");
    await switchAccount(ownerA);
    await replySource.fill("");
    await replySource.press("Control+z");
    assert.equal(await readNative(), "", "clearing residual text leaked it into undo");
    await page.reload();
    const replyVisual = page.locator(".cc98-rebuild-dual-ubb-visual").first();
    await replyVisual.focus();
    await page.keyboard.insertText("已撤销");
    await replyVisual.press("Control+z");
    assert.equal(await readNative(), "");
    await replySource.press("x");
    await replySource.press("Control+z");
    assert.equal(await readNative(), "");
    await replySource.press("Control+z");
    assert.equal(await readNative(), "", "source undo replayed a discarded visual edit");
    await page.goto(site + "/topic/7654000/1");
    const mdBox = page.locator(".cc98-rebuild-native-editor .public-DraftEditor-content");
    await mdBox.waitFor();
    const mdActions = page.locator(".cc98-markdown-drafts");
    const saveMd = mdActions.getByRole("button", { name: "保存草稿", exact: true });
    await saveMd.waitFor();
    const guarded = () =>
      page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
    assert.equal(await guarded(), false);
    await mdBox.click();
    await page.keyboard.insertText("# 标题 **内容**");
    assert.equal(await guarded(), true);
    await saveMd.click();
    await page.getByText(/Markdown 草稿已保存/).waitFor();
    const mdKey = "cc98RebornMarkdownDraft:v1:" + ownerA + ":reply:7654000";
    assert.equal((await get(mdKey)).content, "# 标题 **内容**");
    assert.equal(await guarded(), false);
    await mdBox.fill("");
    assert.equal(await guarded(), false);
    await mdBox.fill("# 新标题 **内容**");
    await mdBox.evaluate(
      (el) =>
        (el.closest(".mde-text").outerHTML =
          '<div class="mde-preview"><div class="mde-preview-content"><h1>标题</h1></div></div>')
    );
    assert.equal(await guarded(), true);
    await saveMd.click();
    await page.getByText(/Markdown 草稿已保存/).waitFor();
    assert.equal((await get(mdKey)).content, "# 新标题 **内容**");
    await page.evaluate(() => localStorage.clear());
    assert.equal(await guarded(), false);
    await page.reload();
    await mdBox.waitFor();
    // Simulate the Draft.js paste contract. Only plain text reaches the model.
    await mdBox.evaluate((box) =>
      box.addEventListener("paste", (event) => {
        event.preventDefault();
        box.textContent = event.clipboardData.getData("text/plain");
      })
    );
    await mdActions.getByRole("button", { name: "恢复草稿" }).click();
    await page.getByText(/Markdown 草稿已恢复/).waitFor();
    assert.equal(await mdBox.textContent(), "# 新标题 **内容**");
    assert.equal(await guarded(), false);
    await mdBox.evaluate((box) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "# 仅粘贴");
      box.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData })
      );
    });
    assert.equal(await mdBox.textContent(), "# 仅粘贴");
    assert.equal(await guarded(), true, "Draft.js paste without input did not guard reload");
    await mdBox.fill("尚未保存的修改");
    const prompt = page.waitForEvent("dialog", { predicate: (d) => d.type() === "beforeunload" });
    await Promise.all([prompt, page.reload()]);
    await saveMd.waitFor();
    assert.equal(await guarded(), false);
    await page.evaluate(
      ({ ownerB, name }) => {
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: Number(ownerB), name }));
      },
      { ownerB, name }
    );
    await mdActions.getByRole("button", { name: "恢复草稿" }).click();
    assert.equal(await mdBox.textContent(), "");
    assert.deepEqual(events, [], "The real extension and fixture should not raise page errors");
    console.log(
      "Draft notebook: 50-step history, cross-topic restore, mixed-pane undo, account isolation, Markdown paste guard, narrow layout, manual drafts and settings restore passed."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
