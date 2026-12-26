const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { chromium } = require("playwright");

async function main() {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
    page.on("pageerror", (error) => errors.push(error.message));
    const root = path.resolve(__dirname, "..");
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
      if (url.origin !== "http://127.0.0.1:8765" || !file.startsWith(`${root}${path.sep}`))
        return route.abort();
      try {
        await route.fulfill({ path: file });
      } catch {
        await route.fulfill({ status: 404, body: "Not found" });
      }
    });
    await page.goto("http://127.0.0.1:8765/tests/local-ubb-editor.html");
    await page.waitForFunction(() => Boolean(window.__ubbRegression?.state));
    await page.evaluate(() => {
      const container = document.createElement("section");
      container.id = "message-test";
      container.className = "cc98-rebuild-native-message";
      const editor = document.createElement("div");
      editor.className = "cc98-rebuild-message-editor";
      const toolbar = document.createElement("div");
      toolbar.className = "cc98-rebuild-message-editor-toolbar";
      const textarea = document.createElement("textarea");
      textarea.className = "cc98-rebuild-message-editor-textarea";
      editor.append(toolbar, textarea);
      container.append(editor);
      document.querySelector("main").append(container);
      appendEditorColorSplitButton(editor, toolbar);
      window.__colorTestEditors = {
        native: window.__ubbRegression.editor,
        profile: document.querySelector("[data-cc98-profile-signature-editor='true']"),
        message: editor
      };
    });

    const panel = page.locator(".cc98-rebuild-color-popover:not([hidden])");
    const density = panel.getByRole("slider", { name: "渐变密度" });
    const sample = panel.locator(".cc98-rebuild-color-text-sample");
    const previewColor = () => sample.evaluate((node) => getComputedStyle(node).color);
    const previewRuns = () =>
      sample
        .locator("span")
        .evaluateAll((nodes) =>
          nodes.map((node) => [node.textContent, getComputedStyle(node).color])
        );
    async function select(kind, surface, value = "abcd") {
      await page.evaluate(
        ({ kind, surface, value }) => {
          const editor = window.__colorTestEditors[kind];
          const textarea = getNativeEditorTextarea(editor);
          clearEditorColorSelectionSnapshot(editor);
          delete editor.__cc98WysiwygLogicalSelection;
          delete editor.__cc98WysiwygRange;
          setNativeMessageInputValue(textarea, value);
          if (kind === "message") {
            textarea.focus();
            textarea.setSelectionRange(0, value.length);
          } else {
            const target = editor.querySelector(
              surface === "source"
                ? ".cc98-rebuild-dual-ubb-source"
                : ".cc98-rebuild-dual-ubb-visual"
            );
            target.focus();
            const range = document.createRange();
            range.selectNodeContents(target);
            window.getSelection().removeAllRanges();
            window.getSelection().addRange(range);
            editor.__cc98WysiwygRememberSelection();
          }
        },
        { kind, surface, value }
      );
    }
    const value = (kind) =>
      page.evaluate((kind) => getNativeEditorTextarea(window.__colorTestEditors[kind]).value, kind);
    async function swatches(scope) {
      return page.evaluate((scope) => {
        const read = (node) => {
          const style = getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return {
            color: style.backgroundColor,
            image: style.backgroundImage,
            size: style.backgroundSize,
            width: rect.width,
            height: rect.height
          };
        };
        const toolbar = document.querySelector(`${scope} .cc98-rebuild-color-swatch`);
        const dialog = document.querySelector(
          ".cc98-rebuild-color-popover:not([hidden]) .cc98-rebuild-color-popover-swatch"
        );
        return { toolbar: read(toolbar), dialog: dialog ? read(dialog) : null };
      }, scope);
    }
    async function sameSwatches(scope) {
      const result = await swatches(scope);
      for (const key of ["color", "image", "size"])
        assert.equal(result.toolbar[key], result.dialog[key], `Visible ${key} must agree`);
      assert.ok(
        result.toolbar.width > 0 && result.toolbar.height > 0,
        "The swatch must actually be visible"
      );
      const stops = await panel.locator(".cc98-rebuild-gradient-stop").evaluateAll((nodes) =>
        nodes.map((node) => {
          const color = node.style.getPropertyValue("--cc98-gradient-stop-color");
          const rgb = `rgb(${[1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)).join(", ")})`;
          return {
            actual: getComputedStyle(node).backgroundColor,
            expected: rgb,
            style: node.getAttribute("style")
          };
        })
      );
      for (const stop of stops)
        assert.equal(
          stop.actual,
          stop.expected,
          `Gradient stop must display its actual color: ${stop.style}`
        );
      return result;
    }

    let count = 0;
    for (const kind of ["native", "profile", "message"]) {
      const scope = {
        native: "#native-editor",
        profile: "#profile-router",
        message: "#message-test"
      }[kind];
      const open = () => page.locator(`${scope} .cc98-rebuild-color-chooser`).click();
      const apply = () => page.locator(`${scope} .cc98-rebuild-color-apply`).click();
      const expectedDefault = kind === "native" ? "#ff0000" : "#ff6666";
      await select(kind, "visual");
      const initial = (await swatches(scope)).toolbar;
      await apply();
      assert.equal(
        await value(kind),
        `[color=${expectedDefault}]abcd[/color]`,
        `${kind}: first click matches default swatch`
      );
      assert.equal((await swatches(scope)).toolbar.color, initial.color);
      count++;

      for (const surface of kind === "message" ? ["source"] : ["visual", "source"]) {
        await select(kind, surface);
        await open();
        assert.equal(
          await sample.textContent(),
          "abcd",
          `${kind}/${surface}: previews the selection`
        );
        await panel.locator(".cc98-rebuild-color-transparent").click();
        assert.equal(await previewColor(), "rgba(0, 0, 0, 0)");
        assert(await panel.getByText("文字不可见").isVisible());
        assert.equal(await value(kind), "abcd", "Preview does not change the draft");
        await sameSwatches(scope);
        await panel.locator(".cc98-rebuild-color-popover-ok").click();
        assert.equal(await value(kind), "[color=transparent]abcd[/color]");
        await select(kind, surface);
        await open();
        assert.equal(
          await panel.locator(".cc98-rebuild-color-transparent").getAttribute("aria-pressed"),
          "true"
        );
        await sameSwatches(scope);
        await panel.locator("[data-cc98-color-mode='gradient']").click();
        await panel.locator(".cc98-rebuild-gradient-preset").first().click();
        await density.press("Home");
        await density.press("ArrowRight");
        assert.equal(await density.inputValue(), "2");
        assert.equal(await density.getAttribute("aria-valuetext"), "2 字/次");
        assert.equal(
          await panel.locator(".cc98-rebuild-gradient-density-value").textContent(),
          "2 字/次"
        );
        assert.deepEqual(await previewRuns(), [
          ["ab", "rgb(255, 77, 79)"],
          ["cd", "rgb(250, 173, 20)"]
        ]);
        const gradient = (await sameSwatches(scope)).toolbar;
        assert.equal(
          gradient.size,
          "100% 100%",
          "Gradient must not retain the transparent checker tile size"
        );
        await panel.locator(".cc98-rebuild-color-popover-ok").click();
        const expected = "[color=#ff4d4f]ab[/color][color=#faad14]cd[/color]";
        assert.equal(
          await value(kind),
          expected,
          `${kind}/${surface}: confirmed gradient and density`
        );
        await select(kind, surface);
        await open();
        assert.equal(
          await panel
            .locator("[data-cc98-color-mode='gradient']")
            .evaluate((node) => node.classList.contains("is-active")),
          true
        );
        assert.equal(await density.inputValue(), "2");
        assert.deepEqual(
          (await sameSwatches(scope)).toolbar,
          gradient,
          "Reopening keeps the same visible gradient"
        );

        await panel.locator(".cc98-rebuild-color-popover-input").fill("#00ff00");
        await density.press("End");
        assert.equal(await density.getAttribute("aria-valuetext"), "10 字/次");
        assert.deepEqual(await previewRuns(), [["abcd", "rgb(0, 255, 0)"]]);
        await sameSwatches(scope);
        await panel.locator(".cc98-rebuild-color-popover-cancel").click();
        await select(kind, surface);
        await apply();
        assert.equal(
          await value(kind),
          expected,
          "Cancel must discard color-stop and density edits together"
        );

        await select(kind, surface);
        await open();
        await panel.locator("[data-cc98-color-mode='solid']").click();
        await panel.locator(".cc98-rebuild-color-popover-input").fill("#123456");
        assert.equal(await previewColor(), "rgb(18, 52, 86)");
        await panel.locator("[data-cc98-color-preset='#00a65a']").click();
        assert.equal(await previewColor(), "rgb(0, 166, 90)");
        assert.equal(
          await panel.locator(".cc98-rebuild-color-popover-input").inputValue(),
          "#00a65a"
        );
        await sameSwatches(scope);
        await panel.locator(".cc98-rebuild-color-popover-ok").click();
        assert.equal(await value(kind), "[color=#00a65a]abcd[/color]");
        await select(kind, surface);
        await open();
        await panel.locator(".cc98-rebuild-color-popover-input").fill("#ee7700");
        const keys = panel.locator(".cc98-rebuild-color-preset");
        await keys.first().focus();
        await page.keyboard.press("ArrowRight");
        assert.ok(await keys.nth(1).evaluate((node) => node === document.activeElement));
        await page.keyboard.press("Escape");
        assert.ok(
          await page
            .locator(scope + " .cc98-rebuild-color-chooser")
            .evaluate((el) => el === document.activeElement)
        );
        await select(kind, surface);
        await apply();
        assert.equal(await value(kind), "[color=#00a65a]abcd[/color]");
        count += 5;
      }

      if (kind === "native") {
        await page.evaluate(() => {
          const editor = window.__colorTestEditors.native;
          const button = editor.querySelector(".ubb-button-color");
          const replacement = document.createElement("div");
          replacement.className = "ubb-button ubb-button-color";
          replacement.innerHTML =
            '<span class="sp-replacer"><span class="sp-preview"><span class="sp-preview-inner" style="background-color:#123456"></span></span></span>';
          button.replaceWith(replacement);
          stabilizeEditorColorButton(editor);
        });
        await select(kind, "visual");
        await apply();
        assert.equal(
          await value(kind),
          "[color=#00a65a]abcd[/color]",
          "Native toolbar replacement preserves confirmed color"
        );
        count++;
      }

      await select(kind, "visual");
      await open();
      const red = panel.locator("input[type='number'][data-cc98-color-channel='r']");
      await red.fill("31.7");
      await panel.locator("input[type='number'][data-cc98-color-channel='g']").fill("64");
      await panel.locator("input[type='number'][data-cc98-color-channel='b']").fill("96");
      assert.equal(
        await panel.locator(".cc98-rebuild-color-popover-input").inputValue(),
        "#204060"
      );
      await sameSwatches(scope);
      await panel.locator(".cc98-rebuild-color-popover-input").fill("invalid");
      await panel.locator(".cc98-rebuild-color-popover-ok").click();
      assert.equal(
        await value(kind),
        "[color=#204060]abcd[/color]",
        "Invalid input must not corrupt the last valid color"
      );
      count++;

      await select(kind, "visual");
      await open();
      await panel.locator(".cc98-rebuild-color-popover-input").fill("#ee7700");
      await page.mouse.click(3, 3);
      assert.equal(await panel.count(), 0, "Clicking outside closes the picker");
      await apply();
      assert.equal(
        await value(kind),
        "[color=#204060]abcd[/color]",
        "Clicking outside discards draft color without losing the selection"
      );
      count++;

      await select(kind, "visual");
      await open();
      await panel.locator("[data-cc98-color-mode='gradient']").click();
      assert.equal(await panel.locator(".cc98-rebuild-color-presets").isVisible(), false);
      await panel.locator(".cc98-rebuild-gradient-preset").first().click();
      await panel.getByRole("button", { name: "添加色标", exact: true }).click();
      const handle = panel.locator(".cc98-rebuild-gradient-stop.is-active");
      await handle.focus();
      const start = parseFloat(await handle.getAttribute("title"));
      await page.keyboard.press("ArrowLeft");
      assert.equal(parseFloat(await handle.getAttribute("title")), start - 1);
      await page.keyboard.press("ArrowRight");
      assert.equal(parseFloat(await handle.getAttribute("title")), start);
      const handleRect = await handle.boundingBox();
      const trackRect = await panel.locator(".cc98-rebuild-gradient-track").boundingBox();
      await page.mouse.move(
        handleRect.x + handleRect.width / 2,
        handleRect.y + handleRect.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(
        trackRect.x + trackRect.width * 0.25,
        handleRect.y + handleRect.height / 2,
        { steps: 8 }
      );
      await page.mouse.up();
      assert.match(await handle.getAttribute("title"), /^25%/);
      await panel.locator(".cc98-rebuild-color-popover-input").fill("#abcdef");
      const draggedGradient = (await sameSwatches(scope)).toolbar;
      await panel.locator(".cc98-rebuild-color-popover-ok").click();
      const draggedValue = await value(kind);
      await select(kind, "visual");
      await open();
      assert.equal(await panel.locator(".cc98-rebuild-gradient-stop").count(), 3);
      assert.match(
        await panel.locator(".cc98-rebuild-gradient-stop.is-active").getAttribute("title"),
        /^25% · #ABCDEF$/
      );
      assert.deepEqual((await sameSwatches(scope)).toolbar, draggedGradient);
      await panel.getByRole("button", { name: "删除色标", exact: true }).click();
      await panel.locator(".cc98-rebuild-color-popover-cancel").click();
      await apply();
      assert.equal(
        await value(kind),
        draggedValue,
        "Cancelled stop removal must not mutate committed gradient"
      );
      count++;

      const reset = page.locator(`${scope} .cc98-rebuild-color-reset`);
      assert.equal(await reset.count(), 1, `${kind}: color toolbar exposes one reset button`);
      for (const surface of kind === "message" ? ["source"] : ["source", "visual"]) {
        const solid = "[color=#123456][font=Arial][b]leftRIGHTend[/b][/font][/color]";
        await select(kind, surface, solid);
        await page.evaluate(
          ({ kind, surface }) => {
            const editor = window.__colorTestEditors[kind];
            if (kind === "message") {
              const field = getNativeEditorTextarea(editor);
              const start = field.value.indexOf("RIGHT");
              field.setSelectionRange(start, start + 5);
            } else {
              const field = editor.querySelector(`.cc98-rebuild-dual-ubb-${surface}`);
              const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
              let node = walker.nextNode();
              while (node && !node.data.includes("RIGHT")) node = walker.nextNode();
              if (!node) throw new Error("Could not select the sample text");
              const start = node.data.indexOf("RIGHT");
              window.getSelection().setBaseAndExtent(node, start, node, start + 5);
              editor.__cc98WysiwygRememberSelection();
            }
          },
          { kind, surface }
        );
        await reset.click();
        const stack = [],
          formatted = [];
        for (const token of (await value(kind)).split(/(\[[^\]]+\])/).filter(Boolean)) {
          if (!token.startsWith("[")) {
            formatted.push([token, stack.includes("color=#123456")]);
            assert.ok(
              stack.includes("b") && stack.includes("font=Arial"),
              `${kind}/${surface}: bold and font must survive`
            );
          } else if (token.startsWith("[/")) {
            assert.equal(
              stack.pop()?.split("=")[0],
              token.slice(2, -1),
              `${kind}/${surface}: UBB tags must stay properly nested`
            );
          } else stack.push(token.slice(1, -1));
        }
        assert.deepEqual(stack, []);
        assert.deepEqual(
          formatted,
          [
            ["left", true],
            ["RIGHT", false],
            ["end", true]
          ],
          `${kind}/${surface}: only selected text loses color`
        );
        assert.equal(await panel.count(), 0, "The shortcut must not open the picker");
        await select(
          kind,
          surface,
          "[size=5][color=#ff0000]ab[/color][color=#00ff00]cd[/color][/size]"
        );
        await reset.click();
        assert.equal(
          await value(kind),
          "[size=5]abcd[/size]",
          `${kind}/${surface}: reset also removes a gradient without changing the font size`
        );
        count += 2;
      }

      await select(kind, "source", "[color=#123456]abcd[/color]");
      await open();
      await panel.locator(".cc98-rebuild-color-clear").click();
      assert.equal(
        await value(kind),
        "abcd",
        "Clear color works in every editor, including plain-text private messages"
      );
      count++;
    }
    assert.deepEqual(errors, [], "No browser exceptions");
    const showGradient = async (scope) => {
      await page.locator(`${scope} .cc98-rebuild-color-chooser`).click();
      await panel.locator("[data-cc98-color-mode='gradient']").click();
    };
    const track = panel.locator(".cc98-rebuild-gradient-track");
    const routeButton = (name) => panel.getByRole("button", { name, exact: true });
    const gray = panel.locator(".cc98-rebuild-gradient-gray");
    const exactGradient = (middle) =>
      `[color=#6d28d9]甲[/color][color=${middle}]乙[/color][color=#fef3a5]丙[/color]`;
    for (const [kind, surface, scope, route, middle] of [
      ["native", "source", "#native-editor", "色相近路", "#fd727f"],
      ["native", "visual", "#native-editor", "色相远路", "#00bdc0"],
      ["profile", "source", "#profile-router", "色相远路", "#00bdc0"],
      ["profile", "visual", "#profile-router", "色相近路", "#fd727f"],
      ["message", "source", "#message-test", "色相近路", "#fd727f"]
    ]) {
      await select(kind, surface, "甲乙丙");
      await showGradient(scope);
      await routeButton("紫色到淡黄").click();
      await density.press("Home");
      await routeButton("直接混色").click();
      const direct = (await sameSwatches(scope)).toolbar.image;
      await routeButton(route).click();
      assert.equal(await routeButton(route).getAttribute("aria-pressed"), "true");
      const live = (await sameSwatches(scope)).toolbar.image;
      assert.notEqual(live, direct);
      assert.equal(await track.evaluate((node) => getComputedStyle(node).backgroundImage), live);
      if (!(await gray.isVisible())) await routeButton("灰度对照").click();
      const grayscale = await gray
        .locator(".cc98-rebuild-gradient-gray-track")
        .evaluate((node) => getComputedStyle(node).backgroundImage);
      const grayColors = [...grayscale.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)];
      assert(grayColors.length > 2 && grayColors.every(([, r, g, b]) => r === g && g === b));
      assert.equal(
        (await sameSwatches(scope)).toolbar.image,
        live,
        "Gray leaves the color swatch intact"
      );
      await panel.locator(".cc98-rebuild-color-popover-ok").click();
      assert.equal(await value(kind), exactGradient(middle));

      await select(kind, surface, "甲乙丙");
      await showGradient(scope);
      assert.equal(await routeButton(route).getAttribute("aria-pressed"), "true");
      await routeButton("直接混色").click();
      await panel.locator(".cc98-rebuild-color-popover-cancel").click();
      await select(kind, surface, "甲乙丙");
      await page.locator(`${scope} .cc98-rebuild-color-apply`).click();
      assert.equal(await value(kind), exactGradient(middle), "Cancel keeps the committed route");
    }
    await select("native", "visual", "[b]甲[/b][ac01]乙丙");
    await showGradient("#native-editor");
    await routeButton("色相远路").click();
    await panel.locator(".cc98-rebuild-color-popover-ok").click();
    assert.equal(
      await value("native"),
      "[b][color=#6d28d9]甲[/color][/b][ac01][color=#00bdc0]乙[/color][color=#fef3a5]丙[/color]",
      "Visual gradient preserves formatting and the selected inline emoji"
    );
    assert.deepEqual(errors, [], "No browser exceptions in gradient routes");
    await select("profile", "visual");
    await page.locator("#profile-router .cc98-rebuild-color-chooser").click();
    await panel.locator("[data-cc98-color-mode='gradient']").click();
    await routeButton("紫色到淡黄").click();
    if (!(await gray.isVisible())) await routeButton("灰度对照").click();
    await sameSwatches("#profile-router");
    await page.screenshot({ path: path.join(os.tmpdir(), "cc98-color-lifecycle-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.documentElement.dataset.cc98ComfortTheme = "night";
      document.documentElement.dataset.cc98ComfortTone = "dark";
    });
    await sameSwatches("#profile-router");
    await page.screenshot({ path: path.join(os.tmpdir(), "cc98-color-lifecycle-mobile.png") });
    await routeButton("色盘").click();
    const wheel = panel.locator(".cc98-rebuild-gradient-wheel");
    const markers = wheel.locator(".cc98-rebuild-gradient-wheel-marker");
    const positionAndColors = () =>
      panel
        .locator(".cc98-rebuild-gradient-stop")
        .evaluateAll((nodes) =>
          nodes.map((node) => [
            node.style.getPropertyValue("--cc98-gradient-stop-position"),
            node.style.getPropertyValue("--cc98-gradient-stop-color")
          ])
        );
    assert(await wheel.isVisible());
    assert(await track.isVisible(), "The position controls remain in the disc view");
    const initial = await positionAndColors();
    assert.equal(
      await markers
        .nth(1)
        .locator(".cc98-rebuild-gradient-wheel-marker-face")
        .evaluate((node) => getComputedStyle(node).backgroundColor),
      "rgb(254, 243, 165)",
      "The disc marker displays the actual stop color, not the theme button background"
    );
    const snapshotRoute = () =>
      wheel.locator(".cc98-rebuild-gradient-wheel-outline").getAttribute("d");
    await routeButton("直接混色").click();
    const directPath = await snapshotRoute();
    await routeButton("色相远路").click();
    assert.notEqual(await snapshotRoute(), directPath);
    assert.deepEqual(await positionAndColors(), initial, "Changing routes keeps both stops");
    await markers.nth(1).click();
    assert.equal(await markers.nth(1).getAttribute("aria-pressed"), "true");
    assert.deepEqual(await positionAndColors(), initial, "Selecting a point is not a color edit");
    await markers.nth(1).press("ArrowLeft");
    const edited = await positionAndColors();
    assert.deepEqual(
      edited.map(([position]) => position),
      initial.map(([position]) => position)
    );
    assert.notEqual(edited[1][1], initial[1][1]);
    await routeButton("色带").click();
    assert(!(await wheel.isVisible()));
    assert.deepEqual(await positionAndColors(), edited);
    await routeButton("色盘").click();
    await panel.locator(".cc98-rebuild-color-popover-cancel").click();
    await select("profile", "visual");
    await showGradient("#profile-router");
    assert.notDeepEqual(await positionAndColors(), edited, "Cancel discards disc edits");
    await routeButton("紫色到淡黄").click();
    await routeButton("色相近路").click();
    await page.screenshot({ path: path.join(os.tmpdir(), "cc98-color-wheel-mobile.png") });
    assert.deepEqual(errors, [], "No browser exceptions in the wheel interaction");
    await panel.locator(".cc98-rebuild-color-popover-cancel").click();

    await select("native", "visual", "甲乙丙");
    await showGradient("#native-editor");
    await routeButton("紫色到淡黄").click();
    await density.press("Home");
    await routeButton("色相近路").click();
    await routeButton("色盘").click();
    const readTrack = () => track.evaluate((node) => getComputedStyle(node).backgroundImage);
    const autoColor = await readTrack();
    const autoPath = await snapshotRoute();
    const autoText = await previewRuns();
    const baseStops = await positionAndColors();
    await routeButton("编辑曲线").click();
    const controls = wheel.locator(".cc98-rebuild-gradient-wheel-control");
    await controls.first().waitFor();
    const bend = async () => {
      for (let i = 0; i < 3; i++) await controls.first().press("Shift+ArrowLeft");
      for (let i = 0; i < 3; i++) await controls.last().press("Shift+ArrowUp");
    };
    await bend();
    assert.notEqual(await snapshotRoute(), autoPath);
    assert.notEqual(await readTrack(), autoColor);
    assert.notDeepEqual(await previewRuns(), autoText, "The text preview follows the edited curve");
    assert.deepEqual(await positionAndColors(), baseStops, "Curvature does not move color stops");
    await routeButton("重置本段").click();
    assert.equal(await snapshotRoute(), autoPath);
    assert.equal(await readTrack(), autoColor);
    await bend();
    const channelsAtMidpoint = (await readTrack()).match(/rgb\((\d+), (\d+), (\d+)\) 50%/);
    assert(channelsAtMidpoint, "The manually edited strip has a middle color");
    const middleHex =
      "#" +
      channelsAtMidpoint
        .slice(1)
        .map((component) => Number(component).toString(16).padStart(2, "0"))
        .join("");
    assert.notEqual(middleHex, "#fd727f");
    await page.screenshot({ path: path.join(os.tmpdir(), "cc98-gradient-curve-mobile.png") });
    await panel.locator(".cc98-rebuild-color-popover-ok").click();
    assert.equal(await value("native"), exactGradient(middleHex), "UBB uses the hand-edited curve");
    assert.deepEqual(errors, [], "No browser exceptions in the curve editor");
    console.log(
      `color-editor: ${count} lifecycle scenarios passed (native/profile/message, visible swatches and generated UBB)`
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
