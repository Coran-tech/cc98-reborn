const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");
const root = path.resolve(process.env.CC98_EDITOR_TEST_ROOT || path.join(__dirname, ".."));
const { chromium } = createRequire(path.join(root, "package.json"))("playwright");
const candidate = process.env.CC98_TABLE_CANDIDATE;
const output = process.env.CC98_TABLE_TEST_OUTPUT || path.join(root, "outputs/table-merge");
const origin = "http://127.0.0.1:8765";

async function executable() {
  if (process.env.CC98_CHROMIUM) return process.env.CC98_CHROMIUM;
  if (process.env.LOCALAPPDATA) {
    const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
    const names = await fs.readdir(cache).catch(() => []);
    for (const name of names
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort()
      .reverse()) {
      const file = path.join(cache, name, "chrome-win64/chrome.exe");
      try {
        await fs.access(file);
        return file;
      } catch (_) {}
    }
  }
  const bundled = chromium.executablePath();
  try {
    await fs.access(bundled);
    return bundled;
  } catch (_) {}
  throw new Error(
    "Chromium is required for the UBB table regression. Install Playwright Chromium or set CC98_CHROMIUM."
  );
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: await executable()
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 980 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const staged = candidate && /^\/src\/extended-ubb\.(?:js|css)$/.test(url.pathname);
      const file = staged
        ? path.join(candidate, path.basename(url.pathname))
        : path.resolve(root, "." + decodeURIComponent(url.pathname));
      if (!staged && !file.startsWith(root + path.sep)) return route.abort();
      try {
        await route.fulfill({ path: file });
      } catch {
        await route.fulfill({ status: 404, body: "" });
      }
    });
    await page.goto(origin + "/tests/local-ubb-editor.html");
    await page.waitForFunction(() => window.__ubbRegression?.state);
    const controls = page.locator("#native-editor .cc98-local-table-edit");
    const merge = controls.getByRole("button", { name: "合并单元格", exact: true });
    const split = controls.getByRole("button", { name: "拆分起始格", exact: true });
    const panel = page.locator("#native-editor .cc98-local-syntax-popover");
    const trigger = page.locator("#native-editor .cc98-local-syntax-trigger");
    async function applyAndReopen(button) {
      await button.click();
      assert.equal(await panel.isVisible(), false, "Successful edits close the popover");
      assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      const caret = await page.evaluate(() => {
        const { state } = window.__ubbRegression;
        const selection = window.getSelection();
        const node = selection?.anchorNode;
        const cell = (node instanceof Element ? node : node?.parentElement)?.closest("td, th");
        return (
          document.activeElement === state.visual &&
          state.visual.contains(cell) &&
          selection.isCollapsed
        );
      });
      assert.equal(caret, true, "The edited cell keeps the visual caret");
      await trigger.click();
      assert.equal(await panel.isVisible(), true);
      assert.equal(
        await controls.getByLabel("起始格").inputValue(),
        await controls.getByLabel("结束格").inputValue()
      );
    }
    async function load(source, first = 0, last = first) {
      await page.evaluate(
        ({ source, first, last }) => {
          const { state, editor } = window.__ubbRegression;
          delete editor.__cc98WysiwygLogicalSelection;
          state.textarea.value = source;
          state.refreshFromNative(false);
          const table = state.visual.querySelector("table");
          const cells = table
            ? [...table.rows]
                .filter((row) => row.closest("table") === table)
                .flatMap((row) => [...row.cells])
            : [];
          const range = document.createRange();
          if (cells.length) {
            range.setStart(cells[first], 0);
            range.setEnd(cells[last], cells[last].childNodes.length);
          } else {
            range.selectNodeContents(state.visual);
            range.collapse(true);
          }
          state.visual.focus();
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          state.activeSurface = "visual";
          state.rememberSelection();
          editor.querySelector(".cc98-local-syntax-popover").hidden = true;
        },
        { source, first, last }
      );
      await page.locator("#native-editor .cc98-local-syntax-trigger").click();
      await controls.waitFor();
    }
    async function read() {
      return page.evaluate(() => {
        const { state } = window.__ubbRegression;
        const table = state.visual.querySelector("table");
        return {
          source: state.textarea.value,
          lower: getProfileSignatureSourceText(state.sourceEditor),
          serialized: serializeProfileSignatureWysiwyg(state.visual),
          rows: table
            ? [...table.rows].map((row) =>
                [...row.cells].map((cell) => ({
                  tag: cell.tagName,
                  span: [cell.rowSpan, cell.colSpan],
                  text: cell.textContent
                }))
              )
            : [],
          strong: table?.querySelectorAll("strong").length,
          quotes: table?.querySelectorAll("blockquote").length,
          emoji: table?.querySelectorAll("[data-cc98-ubb-emotion-tag]").length
        };
      });
    }
    await load("[url=https://www.cc98.org/board/184]论坛指南[/url] 测试");
    await page.evaluate(() => {
      document.documentElement.dataset.cc98ComfortTone = "dark";
      document.documentElement.style.setProperty("--cc98-comfort-link", "#72d6ee");
    });
    const preview = page.locator("#native-editor .cc98-rebuild-dual-ubb-visual a").first();
    assert.deepEqual(
      await preview.evaluate((el) => [
        getComputedStyle(el).color,
        getComputedStyle(el).textDecorationLine
      ]),
      ["rgb(114, 214, 238)", "underline"]
    );
    const grid = panel.locator(".cc98-local-table-grid");
    await grid.locator("button").first().focus();
    await page.keyboard.press("Tab");
    assert.equal(await panel.locator(".cc98-local-table-size").innerText(), "1 × 2");
    await page.keyboard.press("ArrowDown");
    assert.equal(await panel.locator(".cc98-local-table-size").innerText(), "2 × 2");
    assert.equal(await grid.locator(".is-selected").count(), 4);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    assert.deepEqual(
      (await read()).rows.map((row) => row.length),
      [1, 1]
    );
    await page.evaluate(() => {
      document.documentElement.dataset.cc98ComfortTone = "light";
      document.documentElement.style.removeProperty("--cc98-comfort-link");
    });
    await load("plain");
    assert.equal(await merge.isDisabled(), true);
    assert.equal(await split.isDisabled(), true);
    const source =
      "[table][tr][th][b]A[/b][/th][th]B[/th][th]C[/th][/tr][tr][td][quote]D[/quote][/td][td][ac01][/td][td]F[/td][/tr][tr][td]G[/td][td]H[/td][td]I[/td][/tr][/table]";
    await load(source, 0, 4);
    assert.equal(await controls.getByLabel("起始格").inputValue(), "0");
    assert.equal(await controls.getByLabel("结束格").inputValue(), "4");
    await applyAndReopen(merge);
    let value = await read();
    assert.deepEqual(
      value.rows.map((r) => r.length),
      [2, 1, 3]
    );
    assert.deepEqual(value.rows[0][0].span, [2, 2]);
    assert.equal(value.strong, 1);
    assert.equal(value.quotes, 1);
    assert.equal(value.emoji, 1);
    assert.ok(value.source.includes("[th=2,2]"));
    for (const tag of ["[b]A[/b]", "[quote]D[/quote]", "[ac01]"])
      assert.ok(value.source.includes(tag));
    assert.equal(value.lower, value.source);
    assert.equal(value.serialized, value.source);
    await applyAndReopen(split);
    value = await read();
    assert.deepEqual(
      value.rows.map((r) => r.length),
      [3, 3, 3]
    );
    assert.ok(value.rows.flat().every((cell) => cell.span[0] === 1 && cell.span[1] === 1));
    assert.equal(value.strong, 1);
    assert.equal(value.quotes, 1);
    assert.equal(value.emoji, 1);
    assert.equal(value.rows[0][2].text, "C");
    assert.equal(value.rows[1][2].text, "F");
    assert.equal(value.rows[2][0].text, "G");
    assert.equal(value.lower, value.source);
    assert.equal(value.serialized, value.source);
    // A rectangle cutting through a pre-existing span must fail before any mutation.
    const overlap =
      "[table][tr][td]A[/td][td]B[/td][td]C[/td][/tr][tr][td]D[/td][td=1,2]E[/td][/tr][tr][td]F[/td][td]G[/td][td]H[/td][/tr][/table]";
    await load(overlap, 0, 6);
    const before = await read();
    await merge.click();
    assert.equal(await panel.isVisible(), true, "Rejected edits keep the error visible");
    assert.deepEqual(await read(), before);
    assert.match(await controls.locator(".cc98-local-table-hint").innerText(), /穿过已有合并格/);
    // Extend the endpoint and reuse an entire spanning cell safely.
    await controls.getByLabel("结束格").selectOption("7");
    await applyAndReopen(merge);
    value = await read();
    assert.deepEqual(
      value.rows.map((r) => r.length),
      [1, 0, 0]
    );
    assert.deepEqual(value.rows[0][0].span, [3, 3]);
    assert.equal(value.rows[0][0].text, "ABCDEFGH");
    assert.equal(value.lower, value.source);
    // Source round trip must preserve empty rows spanned by the merged cell.
    await load(value.source, 0);
    assert.deepEqual(
      (await read()).rows.map((r) => r.length),
      [1, 0, 0]
    );
    await applyAndReopen(split);
    value = await read();
    assert.deepEqual(
      value.rows.map((r) => r.length),
      [3, 3, 3]
    );
    assert.equal(value.rows[0][0].text, "ABCDEFGH");
    assert.equal(value.lower, value.source);
    // The explicit start/end controls also work without a browser multi-cell selection.
    await load(source, 4);
    await controls.getByLabel("起始格").selectOption("3");
    await controls.getByLabel("结束格").selectOption("5");
    await applyAndReopen(merge);
    assert.deepEqual((await read()).rows[1][0].span, [1, 3]);
    // All content is retained when the selection is reversed in the two controls.
    await load(source, 0);
    await controls.getByLabel("起始格").selectOption("8");
    await controls.getByLabel("结束格").selectOption("0");
    await applyAndReopen(merge);
    assert.deepEqual((await read()).rows[0][0].span, [3, 3]);
    const nested =
      "[table][tr][td][table][tr][td][b]nested[/b][/td][/tr][/table][/td][td]outer[/td][/tr][/table]";
    await load(nested, 0, 1);
    await applyAndReopen(merge);
    value = await read();
    assert.ok(value.source.includes("[td=1,2][table][tr][td][b]nested[/b][/td][/tr][/table]"));
    assert.ok(value.source.includes("outer"));
    assert.equal(value.lower, value.source);
    assert.equal(value.serialized, value.source);
    await applyAndReopen(split);
    value = await read();
    assert.deepEqual(
      value.rows[0].map((cell) => cell.span),
      [
        [1, 1],
        [1, 1]
      ]
    );
    assert.ok(value.source.includes("[table][tr][td][b]nested[/b][/td][/tr][/table]"));
    // Native label rules must not paint a white backing behind themed text.
    await page.addStyleTag({
      content: ".ubb-editor label { background: white !important; color: #eee !important; }"
    });
    for (const tone of ["light", "dark"]) {
      await page.evaluate((tone) => {
        document.documentElement.dataset.cc98ComfortTone = tone;
        document.documentElement.style.setProperty(
          "--cc98-comfort-text",
          tone === "dark" ? "#e8eeeb" : "#24302d"
        );
      }, tone);
      for (const label of await controls.locator(".cc98-local-table-range-label").all()) {
        const style = await label.evaluate((node) => ({
          background: getComputedStyle(node).backgroundColor,
          color: getComputedStyle(node).color
        }));
        assert.equal(style.background, "rgba(0, 0, 0, 0)");
        assert.equal(style.color, tone === "dark" ? "rgb(232, 238, 235)" : "rgb(36, 48, 45)");
      }
    }
    await fs.mkdir(output, { recursive: true });
    await controls.screenshot({ path: path.join(output, "table-edit-wide.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#native-editor .cc98-local-syntax-trigger").click();
    await page.locator("#native-editor .cc98-local-syntax-trigger").click();
    await controls.scrollIntoViewIfNeeded();
    const box = await controls.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, "Controls fit a narrow screen");
    for (const field of [controls.getByLabel("起始格"), controls.getByLabel("结束格")]) {
      const fieldBox = await field.boundingBox();
      assert.ok(fieldBox.width > 80 && fieldBox.x + fieldBox.width <= 390);
    }
    await controls.screenshot({ path: path.join(output, "table-edit-narrow.png") });
    assert.deepEqual(errors, []);
    console.log(
      "Table editing passed: rectangular selection, content/UBB preservation, safe overlap rejection, existing spans, splitting, source round trip, and narrow controls."
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
