const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 700 } });
    const root = path.resolve(__dirname, "..");
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
      if (url.origin !== "http://127.0.0.1:8765" || !file.startsWith(`${root}${path.sep}`)) {
        return route.abort();
      }
      try {
        await route.fulfill({ path: file });
      } catch {
        await route.fulfill({ status: 404, body: "Not found" });
      }
    });
    await page.goto("http://127.0.0.1:8765/tests/local-ubb-editor.html");
    await page.waitForFunction(() => Boolean(window.__ubbRegression?.state));
    await page.evaluate(() => {
      document.querySelector("main").id = "cc98-comfort-app";
      const filler = document.createElement("div");
      filler.style.height = "1000px";
      document.body.prepend(filler);
      document.body.append(filler.cloneNode());
      const button = document.querySelector("#native-editor .ubb-buttons .ubb-emoji-button");
      window.scrollTo(0, button.getBoundingClientRect().top + scrollY - 570);
    });
    const before = await page.evaluate(() => document.documentElement.scrollHeight);
    const trigger = page.locator("#native-editor .ubb-buttons .ubb-emoji-button");
    const panel = page.locator("#native-editor > .cc98-rebuild-editor-emoji-panel");
    const triggerBox = await trigger.boundingBox();
    await page.mouse.move(
      triggerBox.x + triggerBox.width / 2,
      triggerBox.y + triggerBox.height / 2
    );
    await page.mouse.down();
    assert(await panel.isHidden(), "pressing the button must not change layout before click");
    await page.mouse.up();
    assert(await panel.isVisible(), "the first complete click opens the panel");
    const opened = await page.evaluate(() => {
      const panel = document.querySelector("#native-editor > .cc98-rebuild-editor-emoji-panel");
      const rect = panel.getBoundingClientRect();
      const anchor = document
        .querySelector("#native-editor .ubb-buttons .ubb-emoji-button")
        .getBoundingClientRect();
      return {
        hidden: panel.hidden,
        position: getComputedStyle(panel).position,
        left: rect.left,
        width: rect.width,
        top: rect.top,
        bottom: rect.bottom,
        anchorLeft: anchor.left,
        anchorTop: anchor.top,
        scrollHeight: document.documentElement.scrollHeight,
        spacer: getComputedStyle(document.querySelector("main"), "::after").content
      };
    });
    assert.equal(opened.hidden, false);
    assert.equal(opened.position, "fixed");
    assert.ok(opened.width <= 520, JSON.stringify(opened));
    assert.ok(Math.abs(opened.left - opened.anchorLeft) <= 1, JSON.stringify(opened));
    assert.ok(Math.abs(opened.anchorTop - opened.bottom - 8) <= 1, JSON.stringify(opened));
    assert.ok(opened.top >= 0 && opened.bottom <= 700, JSON.stringify(opened));
    assert.ok(Math.abs(opened.scrollHeight - before) <= 2, JSON.stringify({ before, opened }));
    assert.equal(opened.spacer, "none");
    const tabs = panel.locator(".cc98-rebuild-message-emoji-tab:visible");
    const measureTabs = () =>
      tabs.evaluateAll((buttons) =>
        buttons.map((button) => {
          const { x, y, width } = button.getBoundingClientRect();
          return { x, y, width };
        })
      );
    const assertEqualWidth = (rects) =>
      assert(
        rects.every((rect) => Math.abs(rect.width - rects[0].width) <= 1),
        JSON.stringify(rects)
      );
    const desktopTabs = await measureTabs();
    assert.equal(desktopTabs.length, 7);
    assert(
      desktopTabs.every(({ y }) => y === desktopTabs[0].y),
      "desktop tabs occupy one row"
    );
    assertEqualWidth(desktopTabs);
    const favorites = panel.locator("[data-emoji-key='image-favorites']");
    await favorites.evaluate((tab) => {
      tab.hidden = true;
    });
    const sixTabs = await measureTabs();
    assert.equal(sixTabs.length, 6);
    assertEqualWidth(sixTabs);
    assert(sixTabs[0].width > desktopTabs[0].width, "hidden favorites leaves no empty column");
    await favorites.evaluate((tab) => {
      tab.hidden = false;
    });
    await page.evaluate(() => window.scrollBy(0, 160));
    await page.waitForFunction((previousAnchorTop) => {
      const panel = document.querySelector("#native-editor > .cc98-rebuild-editor-emoji-panel");
      const anchor = document.querySelector("#native-editor .ubb-buttons .ubb-emoji-button");
      const panelRect = panel.getBoundingClientRect();
      const anchorRect = anchor.getBoundingClientRect();
      const gap = Math.max(anchorRect.top - panelRect.bottom, panelRect.top - anchorRect.bottom);
      return Math.abs(anchorRect.top - previousAnchorTop) > 1 && Math.abs(gap - 8) <= 1;
    }, opened.anchorTop);
    const afterScroll = await page.evaluate(() => {
      const rect = document
        .querySelector("#native-editor > .cc98-rebuild-editor-emoji-panel")
        .getBoundingClientRect();
      const anchor = document
        .querySelector("#native-editor .ubb-buttons .ubb-emoji-button")
        .getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        gap: Math.max(anchor.top - rect.bottom, rect.top - anchor.bottom),
        scrollHeight: document.documentElement.scrollHeight
      };
    });
    assert.ok(afterScroll.top >= 0 && afterScroll.bottom <= 700, JSON.stringify(afterScroll));
    assert.ok(Math.abs(afterScroll.gap - 8) <= 1, JSON.stringify(afterScroll));
    assert.ok(
      Math.abs(afterScroll.scrollHeight - before) <= 2,
      JSON.stringify({ before, afterScroll })
    );
    await page.setViewportSize({ width: 360, height: 640 });
    await page.waitForFunction(() => {
      const panel = document.querySelector("#native-editor > .cc98-rebuild-editor-emoji-panel");
      const { left, right, top, bottom } = panel.getBoundingClientRect();
      return !panel.hidden && left >= 0 && right <= 360 && top >= 0 && bottom <= 640;
    });
    const narrow = await page.evaluate(() => {
      const rect = document
        .querySelector("#native-editor > .cc98-rebuild-editor-emoji-panel")
        .getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    assert.ok(
      narrow.left >= 0 && narrow.right <= 360 && narrow.top >= 0 && narrow.bottom <= 640,
      JSON.stringify(narrow)
    );
    const narrowTabs = await measureTabs();
    assert.equal(narrowTabs.length, 7);
    assert(new Set(narrowTabs.map(({ y }) => y)).size > 1, "tabs wrap within the narrow picker");
    assertEqualWidth(narrowTabs);
    await panel.getByRole("button", { name: "图片收藏", exact: true }).click();
    assert.ok(
      await panel
        .getByRole("button", { name: "图片收藏", exact: true })
        .evaluate((tab) => tab.classList.contains("is-active")),
      "wrapped categories remain clickable"
    );
    await panel.getByRole("button", { name: "AC娘", exact: true }).click();
    const firstEmoji = panel.getByRole("button", { name: "AC娘 1", exact: true });
    await firstEmoji.click();
    await page.waitForFunction(() => __ubbRegression.state.textarea.value.includes("[ac01]"));
    assert(
      await panel.isHidden(),
      "the original editor still inserts and dismisses the shared panel"
    );
    await page.evaluate(() => {
      document.querySelector("#native-editor").classList.remove("cc98-rebuild-emoji-panel-open");
      document.querySelector("#native-editor > .cc98-rebuild-editor-emoji-panel").hidden = true;
      for (const className of [
        "cc98-rebuild-color-button-open",
        "cc98-rebuild-font-size-button-open"
      ]) {
        document.documentElement.classList.add(className);
        assertNoSpacer(className);
        document.documentElement.classList.remove(className);
      }
      function assertNoSpacer(className) {
        if (getComputedStyle(document.querySelector("main"), "::after").content !== "none") {
          throw new Error(`${className} added a page-end spacer`);
        }
      }
    });
    await trigger.click();
    await panel.getByRole("button", { name: "AC娘", exact: true }).click();
    const columns = [];
    for (const scale of [70, 200, 300]) {
      await page.evaluate((emojiScale) => applySettings({ ...lastSettings, emojiScale }), scale);
      const layout = await firstEmoji.evaluate((button) => {
        const grid = button.parentElement;
        const image = button.querySelector("img");
        const imageRect = image.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        return {
          width: imageRect.width,
          height: imageRect.height,
          fontSize: parseFloat(getComputedStyle(image).fontSize),
          buttonWidth: buttonRect.width,
          buttonHeight: buttonRect.height,
          columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
          scrollWidth: grid.scrollWidth,
          clientWidth: grid.clientWidth,
          scrollHeight: grid.scrollHeight,
          clientHeight: grid.clientHeight
        };
      });
      const expected = (2.2 * scale * layout.fontSize) / 100;
      assert(
        Math.abs(layout.width - expected) < 1,
        `emoji width at ${scale}%: ${JSON.stringify(layout)}`
      );
      assert(
        Math.abs(layout.height - expected) < 1,
        `emoji height at ${scale}%: ${JSON.stringify(layout)}`
      );
      assert(layout.buttonWidth > layout.width && layout.buttonHeight > layout.height);
      assert(layout.scrollWidth <= layout.clientWidth + 1, "grid fits the narrow panel");
      if (scale === 300)
        assert(layout.scrollHeight > layout.clientHeight, "large emoji grid scrolls");
      columns.push(layout.columns);
    }
    assert(
      columns[0] > columns[1] && columns[1] > columns[2],
      `grid adapts column count: ${columns}`
    );
    await firstEmoji.click();
    await panel.waitFor({ state: "hidden" });
    console.log("editor popup: anchored layout, live emoji sizing and insertion passed");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
