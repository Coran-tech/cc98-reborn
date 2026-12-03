// Run against a built extension; the forum, images and submit value are entirely local.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const topic = origin + "/topic/7100321";
const media = (i) => "https://file.cc98.org/editor-test/" + i + ".gif";
const tag = (i) => "[img]" + media(i) + "[/img]";
const sampleImage = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
const lineSelector = ".cc98-rebuild-profile-signature-syntax-line";
const baseline = process.argv.includes("--baseline"); // Report the behavior of a pre-optimization build.
const shots = process.env.CC98_EDITOR_SCREENSHOTS;
const urls = (s) => [...s.matchAll(/\[img\]([^[]+)\[\/img\]/g)].map((m) => m[1]);
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b),
    m = Math.floor(sorted.length / 2);
  return (sorted[m] + sorted[(sorted.length - 1) >> 1]) / 2;
};

async function run() {
  const controls = await fs.readFile(path.join(__dirname, "vote-editor.html"), "utf8");
  const toolbar = controls.slice(
    controls.indexOf('<div class="ubb-buttons">'),
    controls.indexOf('<div class="ubb-extend"')
  );
  const doc =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>编辑器图片回归 - CC98论坛</title><link id="mainStylesheet" rel="stylesheet" href="/native.css"></head><body><div id="root"><header class="topBar"><span class="topBarUserName">测试用户</span></header><section class="topicInfo-info"><h1 id="essay1">编辑器图片回归</h1><button class="followTopic">收藏</button></section><div class="reply" id="post-1" data-floor="1"><span class="reply-floor">#1</span><a href="/user/id/100">测试</a><div class="reply-content"><div class="substance"><article>离线</article></div></div><div class="comment1">发表于 2026-11-20 12:00:00</div></div><div id="sendTopicInfo"><div class="ubb-editor">' +
    toolbar +
    '<div class="ubb-extend" style="height:0"></div><textarea id="text"></textarea><input type="file" id="ubbFileUpload" hidden><div class="ubb-emoji" style="height:0"></div></div><button id="post-topic-button">发表回复</button></div></div></body></html>';
  // Start the scroll case on a fresh topic so the real reader also enhances its own image.
  const mixed =
    Array.from(
      { length: 48 },
      (_, i) => "第" + i + "行：" + (i === 14 ? "可换行".repeat(70) : "文字") + tag(i)
    ).join("\n") + "\n作者写的加载中，末尾";
  let initialNative = "";
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + extension, "--disable-extensions-except=" + extension],
    viewport: { width: 1440, height: 900 }
  });
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.protocol === "chrome-extension:") return r.continue();
      if (u.href === topic)
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body: doc
            .replace(
              '<textarea id="text"></textarea>',
              '<textarea id="text">' + initialNative + "</textarea>"
            )
            .replace(
              "<article>离线</article>",
              '<article>离线<img src="' + media("reader") + '"></article>'
            )
        });
      if (u.href === origin + "/native.css")
        return r.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (u.href === "https://file.cc98.org/editor-test/preview.jpg")
        return r.fulfill({
          contentType: "image/jpeg",
          path: path.join(__dirname, "../images/avatar/avatar.jpg")
        });
      if (u.origin === "https://file.cc98.org" && u.pathname.startsWith("/editor-test/"))
        return r.fulfill({ contentType: "image/gif", body: sampleImage });
      return r.abort();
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
          themeStyle: "modern",
          themeMode: "dark",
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
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(topic);
    const editor = page.locator("#cc98-comfort-app .cc98-rebuild-native-editor");
    const visual = editor.locator(".cc98-rebuild-dual-ubb-visual");
    const source = editor.locator(".cc98-rebuild-dual-ubb-source");
    await source.waitFor();
    async function seed(text) {
      await editor.locator("#text").evaluate((n, s) => {
        n.value = s;
        n.dispatchEvent(new Event("input", { bubbles: true }));
      }, text);
      await page.waitForFunction(() =>
        document.querySelector(".cc98-rebuild-dual-ubb-source").textContent.includes("末尾")
      );
    }
    async function caret(el, needle, advance = needle.length) {
      await el.evaluate(
        (n, [needle, advance]) => {
          n.focus({ preventScroll: true });
          const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            const i = w.currentNode.data.indexOf(needle);
            if (i < 0) continue;
            const selection = getSelection(),
              range = document.createRange();
            range.setStart(w.currentNode, i + advance);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
            return;
          }
          throw Error("Cannot place caret on " + needle);
        },
        [needle, advance]
      );
    }
    const upper = await visual.elementHandle(),
      lower = await source.elementHandle();
    for (const count of [0, 100])
      for (const [surface, el] of [
        ["source", source],
        ["visual", visual]
      ]) {
        const template =
          Array.from({ length: 100 }, (_, i) => (count ? tag(i) : "x".repeat(tag(i).length))).join(
            "\n"
          ) + "\n末尾";
        await seed(template);
        await page.waitForFunction(({ v, n }) => v.querySelectorAll("img").length === n, {
          v: upper,
          n: count
        });
        await caret(el, "末尾");
        const samples = await el.evaluate(
          async (active, { visual, source, lines, count }) => {
            const rows = [];
            const settle = () =>
              new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            await settle();
            for (let i = 0; i < 8; i++) {
              const imgs = [...visual.querySelectorAll("img")],
                allLines = [...source.querySelectorAll(lines)],
                untouched = allLines.slice(0, -1);
              const start = performance.now();
              if (!document.execCommand("insertText", false, "字"))
                throw Error("insertText failed");
              const elapsed = performance.now() - start;
              // Read native submission value in the same task, before any deferred repaint.
              const val = active
                .closest(".cc98-rebuild-native-editor")
                .querySelector("textarea").value;
              if (!val.endsWith("末尾" + "字".repeat(i + 1)))
                throw Error("stale native value: " + val.slice(-80));
              if ((val.match(/\[img\]/g) || []).length !== count) throw Error("image tags lost");
              await settle();
              const newImages = [...visual.querySelectorAll("img")],
                newLines = new Set(source.querySelectorAll(lines));
              rows.push({
                ms: elapsed,
                n: newImages.length,
                retained: imgs.filter((img, j) => newImages[j] === img).length,
                lines: untouched.length,
                stable: untouched.filter((n) => newLines.has(n)).length
              });
            }
            return rows;
          },
          { visual: upper, source: lower, lines: lineSelector, count }
        );
        const s = {
          count,
          surface,
          medianMs: +median(samples.map((v) => v.ms)).toFixed(2),
          minMs: +Math.min(...samples.map((v) => v.ms)).toFixed(2),
          maxMs: +Math.max(...samples.map((v) => v.ms)).toFixed(2),
          minRetained: Math.min(...samples.map((v) => v.retained)),
          minStableLines: Math.min(...samples.map((v) => v.stable))
        };
        console.log(s);
        for (const m of samples) {
          assert.equal(m.n, count);
          if (!baseline && count) {
            assert.equal(m.retained, count, "unedited images");
            assert.ok(m.lines >= 100);
            assert.equal(m.stable, m.lines, "unaffected UBB lines");
          }
        }
        if (count)
          assert.deepEqual(
            urls(await editor.locator("#text").inputValue()),
            Array.from({ length: 100 }, (_, i) => media(i))
          );
      }

    const rich =
      "[b]跨行\n颜色[/b]\n[quote][i]引用[/i][/quote]\n[url=https://www.cc98.org/topic/2]" +
      tag(0) +
      "[/url]\n" +
      tag(1) +
      "\n" +
      tag(1) +
      "\n左端右端末尾";
    await seed(rich);
    await caret(source, "左端");
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "p", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.imeSetComposition", { text: "拼", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.insertText", { text: "拼" });
    await caret(visual, "左端拼");
    await page.keyboard.insertText("音");
    const read = () => editor.locator("#text").inputValue();
    const value = await read();
    assert.ok(
      value.includes("左端拼音右端末尾"),
      "fast pane switch and IME must not lose or duplicate text"
    );
    assert.deepEqual(urls(value), [media(0), media(1), media(1)]);
    const anchor = visual.locator('a[href$="/topic/2"] img');
    assert.equal(await anchor.count(), 1, "linked image still editable");
    assert.match(value, /\[quote\][\s\S]*\[i\]引用\[\/i\][\s\S]*\[\/quote\]/);
    await caret(source, "左端");
    page.once("dialog", (d) => d.accept(media(150)));
    await editor.getByTitle("插入图片", { exact: true }).click();
    assert.ok(
      (await read()).includes("左端" + tag(150) + "拼音右端"),
      "insert image at saved selection"
    );
    // The browser, rather than a synthetic InputEvent sequence, owns the undo stack.
    await seed("可撤销末尾");
    await caret(visual, "末尾");
    await page.keyboard.insertText("编辑");
    assert.equal(await read(), "可撤销末尾编辑");
    await page.keyboard.press("Control+z");
    assert.equal(await read(), "可撤销末尾");

    if (!baseline) {
      const toolbar = editor.locator(".cc98-rebuild-dual-ubb-toolbar-actions");
      assert.equal(await toolbar.locator("button").filter({ hasText: "旧预览" }).count(), 0);
      await toolbar.getByTitle("同步上下编辑区并重新渲染", { exact: true }).click();
      assert.equal(await read(), "可撤销末尾");
      assert.ok((await visual.innerText()).includes("可撤销末尾"));
      assert.equal(await toolbar.getByRole("button").count(), 1, "only sync remains");
      assert.equal(await toolbar.locator(".cc98-local-syntax-experimental-badge").count(), 0);
      initialNative = mixed;
      await page.reload();
      await source.waitFor();
      await visual.locator("img").first().waitFor();
      await page
        .locator('#cc98-comfort-app .cc98-rebuild-image-frame img[src*="editor-test/reader"]')
        .first()
        .waitFor();
      const frames = () =>
        page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        );
      const geometry = () =>
        editor.evaluate((ed) => {
          const src = ed.querySelector(".cc98-rebuild-dual-ubb-source"),
            g = ed.querySelector(".cc98-rebuild-dual-ubb-source-gutter"),
            l = src.querySelectorAll(".cc98-rebuild-profile-signature-syntax-line")[14];
          return {
            width: src.clientWidth,
            source: src.scrollTop,
            gutter: g.scrollTop,
            visual: ed.querySelector(".cc98-rebuild-dual-ubb-visual").scrollTop,
            h: l.getBoundingClientRect().height,
            gh: g.children[14].getBoundingClientRect().height
          };
        });
      await caret(visual, "末尾");
      await source.evaluate((n) => (n.scrollTop = 240));
      await frames();
      const initial = await geometry();
      await page.keyboard.insertText("甲");
      await frames();
      assert.equal(
        await read(),
        mixed + "甲",
        "reader chrome must not add text or newlines to the submitted UBB"
      );
      assert.equal(
        await visual.locator(".cc98-rebuild-image-frame,.cc98-rebuild-image-status").count(),
        0
      );
      const first = await geometry();
      assert.ok(
        initial.source > 0 && Math.abs(first.source - initial.source) <= 1,
        "inactive source scroll was preserved"
      );
      assert.ok(Math.abs(first.gutter - first.source) <= 1);
      await caret(source, "末尾甲");
      await visual.evaluate((n) => (n.scrollTop = 320));
      await frames();
      const second = await geometry();
      await page.keyboard.insertText("乙");
      await frames();
      assert.equal(await read(), mixed + "甲乙");
      assert.ok(
        second.visual > 0 && Math.abs((await geometry()).visual - second.visual) <= 1,
        "inactive visual scroll was preserved"
      );
      await page.setViewportSize({ width: 720, height: 900 });
      await page.waitForFunction(
        ({ startHeight, startWidth }) => {
          const s = document.querySelector(".cc98-rebuild-dual-ubb-source"),
            g = document.querySelector(".cc98-rebuild-dual-ubb-source-gutter");
          const h = s
            .querySelectorAll(".cc98-rebuild-profile-signature-syntax-line")[14]
            .getBoundingClientRect().height;
          return (
            s.clientWidth < startWidth &&
            h > startHeight &&
            Math.abs(h - g.children[14].getBoundingClientRect().height) <= 1
          );
        },
        { startHeight: initial.h, startWidth: initial.width }
      );
      const narrow = await geometry();
      await source.evaluate((n) => {
        n.style.setProperty("font-size", "24px", "important");
        n.style.setProperty("line-height", "38px", "important");
      });
      await page.keyboard.insertText("丙");
      await frames();
      const larger = await geometry();
      assert.ok(
        larger.h > narrow.h && Math.abs(larger.h - larger.gh) <= 1,
        "gutter follows new font metrics"
      );
      await source.evaluate((n) => {
        n.style.removeProperty("font-size");
        n.style.removeProperty("line-height");
      });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    if (shots) {
      const photo = "https://file.cc98.org/editor-test/preview.jpg";
      await seed("[b]相册草稿[/b]\n正在编辑图片说明。\n[img]" + photo + "[/img]\n末尾");
      await visual.locator("img").first().scrollIntoViewIfNeeded();
      await visual
        .locator("img")
        .first()
        .evaluate((img) => img.decode());
      await visual.evaluate((el) => {
        el.scrollTop = 0;
      });
      await fs.mkdir(shots, { recursive: true });
      await editor.scrollIntoViewIfNeeded();
      await editor.screenshot({
        path: path.join(shots, "dual-editor.png"),
        animations: "disabled"
      });
    }
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
