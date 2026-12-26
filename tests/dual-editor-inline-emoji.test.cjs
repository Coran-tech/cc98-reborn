const assert = require("node:assert/strict");
const path = require("node:path");

const repo = path.resolve(process.env.CC98_REBORN_TEST_ROOT || path.join(__dirname, ".."));
const { chromium } = require(require.resolve("playwright", { paths: [repo] }));
const { executable } = require(path.join(repo, "tests/new-topics-virtual.test.cjs"));
const origin = "http://127.0.0.1:8765";
const staged = process.env.CC98_INLINE_EMOJI_CONTENT;

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = path.resolve(repo, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(`${path.resolve(repo)}${path.sep}`)) return route.abort();
      try {
        return await route.fulfill({
          path: staged && url.pathname === "/src/content.js" ? staged : file
        });
      } catch {
        return route.fulfill({ status: 404, body: "Not found" });
      }
    });
    await page.goto(origin + "/tests/local-ubb-editor.html");
    await page.waitForFunction(() => Boolean(window.__ubbRegression?.state));

    const snapshot = () =>
      page.evaluate(() => {
        const { visual, textarea, sourceEditor } = window.__ubbRegression.state;
        const selection = window.getSelection();
        return {
          source: textarea.value,
          sourceDisplay: getProfileSignatureSourceText(sourceEditor),
          chips: Array.from(visual.querySelectorAll("[data-cc98-ubb-emotion-tag]"), (chip) => ({
            tag: chip.dataset.cc98UbbEmotionTag,
            editable: chip.contentEditable,
            loaded: Boolean(chip.querySelector("img")?.naturalWidth)
          })),
          html: visual.innerHTML,
          anchorNode: selection.anchorNode?.nodeName,
          anchorOffset: selection.anchorOffset
        };
      });
    const seed = (value, after = null, selector = null) =>
      page.evaluate(
        ({ value, after, selector }) => {
          const { textarea, visual } = window.__ubbRegression.state;
          textarea.value = value;
          textarea.dispatchEvent(new Event("input", { bubbles: true }));
          visual.focus();
          const range = document.createRange();
          const root = selector ? visual.querySelector(selector) : visual;
          if (after === null) {
            range.selectNodeContents(root);
            range.collapse(false);
          } else {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              const at = node.data.indexOf(after);
              if (at >= 0) {
                range.setStart(node, at + after.length);
                range.collapse(true);
                break;
              }
            }
            if (!node) throw Error("fixture caret anchor missing: " + after);
          }
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        },
        { value, after, selector }
      );
    const type = (text) => page.keyboard.type(text);
    const check = async (source, tags) => {
      const actual = await snapshot();
      assert.equal(actual.source, source, JSON.stringify(actual));
      assert.equal(actual.sourceDisplay, source, JSON.stringify(actual));
      assert.deepEqual(
        actual.chips.map(({ tag }) => tag),
        tags,
        JSON.stringify(actual)
      );
      assert.ok(
        actual.chips.every(({ editable }) => editable === "false"),
        JSON.stringify(actual)
      );
      return actual;
    };

    await seed("甲乙", "甲");
    await type("[ac01");
    await check("甲[ac01乙", []);
    await type("]");
    await check("甲[ac01]乙", ["ac01"]);
    await page.waitForFunction(
      () => window.__ubbRegression.state.visual.querySelector("img")?.naturalWidth > 0
    );
    await page.keyboard.press("Control+z");
    await check("甲[ac01乙", []);
    await page.keyboard.press("Control+y");
    await check("甲[ac01]乙", ["ac01"]);
    await page.keyboard.insertText("丙");
    await check("甲[ac01]丙乙", ["ac01"]);

    await seed("");
    await page.keyboard.insertText("[AC01]");
    await type("[cc9801]");
    await check("[AC01][cc9801]", ["AC01", "cc9801"]);
    await type("[ac99]");
    await check("[AC01][cc9801][ac99]", ["AC01", "cc9801"]);

    await seed("[b]粗体[/b][img]/images/ac/01.png[/img]末尾", "粗");
    await page.evaluate(() => {
      window.beforeInlineImage = window.__ubbRegression.state.visual.querySelector(
        '[data-cc98-ubb-tag="img"]'
      );
    });
    await type("[ac01]");
    await check("[b]粗[ac01]体[/b][img]/images/ac/01.png[/img]末尾", ["ac01"]);
    assert.equal(
      await page.evaluate(
        () =>
          window.beforeInlineImage ===
          window.__ubbRegression.state.visual.querySelector('[data-cc98-ubb-tag="img"]')
      ),
      true
    );

    await seed("[b]粗体[/b][img]/images/ac/01.png[/img]末尾", "粗体");
    await type("[ac01");
    await page.keyboard.press("Control+z");
    const boldNativeUndo = await snapshot();
    await page.keyboard.press("Control+y");
    const boldEdge = await snapshot();
    await type("]");
    const boldWithEmoji = boldEdge.source.replace("[ac01", "[ac01]");
    await check(boldWithEmoji, ["ac01"]);
    await page.keyboard.press("Control+z");
    await check(boldEdge.source, []);
    await page.keyboard.press("Control+z");
    await check(boldNativeUndo.source, []);
    await page.keyboard.press("Control+y");
    await check(boldEdge.source, []);
    await page.keyboard.press("Control+y");
    await check(boldWithEmoji, ["ac01"]);
    await page.keyboard.insertText("续");
    await check(boldWithEmoji.replace("[ac01]", "[ac01]续"), ["ac01"]);

    await seed("[code]文字[/code]", "文字", '[data-cc98-local-ubb-tag="code"]');
    await type("[ac01]");
    await check("[code]文字[ac01][/code]", []);

    await seed("甲乙", "甲");
    const devtools = await context.newCDPSession(page);
    await devtools.send("Input.imeSetComposition", {
      text: "p",
      selectionStart: 1,
      selectionEnd: 1
    });
    await devtools.send("Input.imeSetComposition", {
      text: "拼",
      selectionStart: 1,
      selectionEnd: 1
    });
    await devtools.send("Input.insertText", { text: "拼" });
    await check("甲拼乙", []);
    await type("[ac01]");
    await check("甲拼[ac01]乙", ["ac01"]);

    await seed("甲乙", "甲");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.evaluate(() => navigator.clipboard.writeText("[ac01]"));
    await page.keyboard.press("Control+v");
    await check("甲[ac01]乙", []);
    await page.keyboard.press("Control+z");
    await check("甲乙", []);
    await seed("第一段\n[align=center]第二段[/align]");
    await page.evaluate(() => {
      const { sourceEditor } = window.__ubbRegression.state;
      sourceEditor.focus();
      const start = getProfileSignatureSourceText(sourceEditor).indexOf("center");
      restoreProfileSignatureSourceSelection(sourceEditor, { start, end: start + 6 });
    });
    await page.keyboard.insertText("right");
    await check("第一段\n[align=right]第二段[/align]", []);
    await page.evaluate(() => {
      const { visual } = window.__ubbRegression.state;
      visual.focus();
      const walker = document.createTreeWalker(visual, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.data.includes("第二段")) continue;
        window.getSelection().collapse(node, node.data.indexOf("第二段") + 3);
        break;
      }
    });
    await page.keyboard.insertText("！");
    await check("第一段\n[align=right]第二段！[/align]", []);
    await page.keyboard.press("Control+z");
    await check("第一段\n[align=right]第二段[/align]", []);
    await page.keyboard.press("Control+z");
    await check("第一段\n[align=center]第二段[/align]", []);
    assert.equal(await page.evaluate(() => window.getSelection().toString()), "center");
    await page.keyboard.press("Control+y");
    await check("第一段\n[align=right]第二段[/align]", []);
    await page.keyboard.press("Control+Shift+z");
    await check("第一段\n[align=right]第二段！[/align]", []);
    await seed("");
    const trigger = page.locator("#native-editor .ubb-emoji-button").first();
    await trigger.click();
    assert(
      await page.evaluate(() =>
        document.activeElement.matches(".cc98-rebuild-message-emoji-tab.is-active")
      )
    );
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    assert(await trigger.evaluate((button) => document.activeElement === button));
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    assert(
      await page.evaluate(() => document.activeElement.matches(".cc98-rebuild-message-emoji-tab"))
    );
    const tabCount = await page
      .locator("#native-editor .cc98-rebuild-message-emoji-tab:visible")
      .count();
    for (let i = 1; i < tabCount; i++) await page.keyboard.press("Tab");
    assert(
      await page.evaluate(() =>
        document.activeElement.matches(".cc98-rebuild-message-emoji-option")
      )
    );
    await page.keyboard.press("Enter");
    assert.match(
      await page.locator("#native-editor .cc98-rebuild-dual-ubb-meta").first().textContent(),
      /1 表情/
    );
    assert.equal((await snapshot()).chips.length, 1);
    assert.deepEqual(errors, []);
    console.log(
      "Inline UBB: manual closure, live native source, undo/redo, caret, case, consecutive/unknown codes, formatting/image identity, code blocks, IME, paste: passed."
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
