// Offline fixture: all formatter actions run in the real packaged MV3 extension.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const root = path.resolve(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const url = origin + "/message/message?id=1001";
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>';
const actions = new Map([
  ["粗体", ["bold", "B"]],
  ["斜体", ["italic", "I"]],
  ["下划线", ["underline", "U"]],
  ["删除线", ["strikethrough", "S"]],
  ["左对齐", ["align-left", "[L]"]],
  ["居中", ["align-center", "[C]"]],
  ["右对齐", ["align-right", "[R]"]],
  ["插入链接", ["link", "[URL]"]],
  ["插入视频", ["video", "[VID]"]],
  ["插入 Bilibili 视频", ["tv-play", "[BV]"]],
  ["插入音频", ["music", "[~]"]],
  ["预览", ["eye", "[T]"]],
  ["应用当前字号", ["text-size", "[Sz]"]],
  ["取消颜色", ["remove-color", "Ax"]]
]);

async function main() {
  const fixture = (await fs.readFile(path.join(__dirname, "private-message-sidebar.html"), "utf8"))
    .replace(/<script src="\/src\/[^"]+"><\/script>/g, "")
    .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "")
    .replace('<div class="fixture-layout">', '<div class="fixture-layout message-message">');
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1320, height: 950 }
  });
  try {
    await context.setOffline(true);
    await context.route(/^https?:\/\//, (route) => {
      const u = new URL(route.request().url());
      if (u.origin === origin && u.pathname === "/message/message") {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture });
      }
      if (u.origin === origin && u.pathname === "/tests/fixtures/native-forum.css") {
        return route.fulfill({ path: path.join(root, u.pathname.slice(1)) });
      }
      if (u.origin === origin && /\.(?:png|svg)$/.test(u.pathname)) {
        return route.fulfill({ contentType: "image/svg+xml", body: svg });
      }
      return route.abort();
    });
    await context.addInitScript(() => {
      if (location.hostname === "www.cc98.org") {
        localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}');
      }
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    const saveSettings = (themeStyle, themeMode) =>
      worker.evaluate(
        ({ themeStyle, themeMode }) =>
          chrome.storage.local.set({
            cc98ComfortSettings: {
              enabled: true,
              rebuildUi: true,
              prewarmPostImages: false,
              previsitFirstPageForTopicImages: false,
              themeStyle,
              themeMode
            },
            "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: "测试用户" }
          }),
        { themeStyle, themeMode }
      );
    const page = context.pages()[0];
    const shots = process.env.CC98_DM_FORMAT_SCREENSHOTS;
    if (shots) await fs.mkdir(shots, { recursive: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    for (const [themeStyle, themeMode, width] of [
      ["modern", "dark", 1320],
      ["modern", "light", 390],
      ["ascii", "dark", 1320]
    ]) {
      await saveSettings(themeStyle, themeMode);
      await page.setViewportSize({ width, height: 950 });
      await page.goto(url);
      const composer = page.locator(".cc98-dm-composer");
      const showToolbar = composer.getByRole("button", { name: "格式", exact: true });
      const toolbar = composer.locator(".cc98-rebuild-message-editor-toolbar");
      await showToolbar.waitFor();
      assert.equal(await toolbar.isVisible(), false);
      await showToolbar.click();
      await toolbar.waitFor();
      assert.equal(await showToolbar.getAttribute("aria-expanded"), "true");
      for (const [label, [name, glyph]] of actions) {
        const button = toolbar.getByRole("button", { name: label, exact: true });
        assert.equal(await button.getAttribute("data-icon"), name);
        const icon = button.locator("svg.cc98-icon");
        assert.equal(await icon.getAttribute("aria-hidden"), "true");
        assert.equal(await icon.getAttribute("stroke"), "currentColor");
        if (themeStyle === "ascii") {
          assert.equal(await icon.isVisible(), false);
          assert.equal(
            await button.evaluate((node) => getComputedStyle(node, "::before").content),
            JSON.stringify(glyph)
          );
        } else {
          assert.equal(await icon.isVisible(), true);
          assert.equal(await button.textContent(), "");
        }
      }
      const colorButton = toolbar.getByRole("button", { name: "应用当前颜色", exact: true });
      assert.equal(await colorButton.locator("[data-icon=baseline] svg").count(), 1);
      assert(await colorButton.locator(".cc98-rebuild-color-swatch").isVisible());
      assert(await toolbar.getByRole("combobox", { name: "选择字号", exact: true }).isVisible());
      assert(await toolbar.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
      if (shots) {
        await toolbar.screenshot({ path: path.join(shots, `${themeStyle}-${themeMode}.png`) });
      }

      const textarea = composer.getByRole("textbox", { name: "私信内容" });
      await textarea.fill("格式回归");
      await textarea.evaluate((node) => node.select());
      await toolbar.getByRole("button", { name: "粗体", exact: true }).click();
      assert.equal(await textarea.inputValue(), "[b]格式回归[/b]");
      const previewButton = toolbar.getByRole("button", { name: "预览", exact: true });
      const preview = composer.locator(".cc98-rebuild-message-editor-preview");
      await previewButton.click();
      await preview.waitFor();
      assert.equal(await preview.textContent(), "格式回归");
      assert.equal(await previewButton.getAttribute("aria-pressed"), "true");
      await showToolbar.click();
      assert.equal(await preview.isVisible(), false);
      await showToolbar.click();
      assert.equal(await previewButton.getAttribute("aria-pressed"), "false");
      await toolbar.getByRole("button", { name: "选择颜色", exact: true }).click();
      const colorPopup = page.locator(".cc98-rebuild-color-popover:not([hidden])");
      await colorPopup.waitFor();
      await colorPopup.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal(await textarea.inputValue(), "[b]格式回归[/b]");
      console.log(`Private-message formatting (${themeStyle}/${themeMode}, ${width}px) passed.`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
