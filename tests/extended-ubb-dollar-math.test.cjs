const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = path.resolve(process.env.CC98_REBORN_REPO || path.join(__dirname, ".."));
const sourceRoot = path.resolve(process.env.CC98_REBORN_MATH_SOURCE || path.join(root, "src"));
const { chromium } = createRequire(path.join(root, "package.json"))("playwright");
const origin = "http://127.0.0.1:8765";
const fixtureURL = `${origin}/tests/local-ubb-editor.html`;
const contextSourceFiles = new Set(["content.js", "extended-ubb.js", "extended-ubb.css"]);
const rawAttribute = "data-cc98-local-ubb-source";

async function main() {
  const fixture = (await fs.readFile(path.join(root, "tests/local-ubb-editor.html"), "utf8"))
    .replace("</head>", '<link rel="stylesheet" href="/src/vendor/katex/katex.min.css" /></head>')
    .replace(
      '<script src="/src/extended-ubb.js">',
      '<script src="/src/vendor/katex/katex.min.js"></script><script src="/src/extended-ubb.js">'
    );
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1180, height: 900 },
      reducedMotion: "reduce"
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.href === fixtureURL)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture });
      const relative = `.${decodeURIComponent(url.pathname)}`;
      let target = path.resolve(root, relative);
      if (!target.startsWith(root + path.sep)) return route.abort();
      if (url.pathname.startsWith("/src/") && contextSourceFiles.has(url.pathname.slice(5))) {
        target = path.join(sourceRoot, url.pathname.slice(5));
      }
      try {
        return await route.fulfill({ path: target });
      } catch {
        return route.fulfill({ status: 404, body: "Not found" });
      }
    });
    await page.goto(fixtureURL);
    await page.waitForFunction(() =>
      Boolean(window.__ubbRegression?.state && window.katex?.render)
    );
    const inspect = (data) =>
      page.evaluate(
        ({ data, rawAttribute }) => {
          const api = window.CC98RebornExtendedUbb;
          return data.map((source) => {
            const rendered = api.render(source);
            return {
              shouldHandle: api.shouldHandle(source),
              hasDollarMath: api.hasDollarMath(source),
              inlineDetection: hasInlineUbbFormatting(source),
              content: rendered.textContent,
              math: [...rendered.querySelectorAll(".cc98-local-experimental-math")].map((el) => ({
                display: Boolean(el.querySelector(".katex-display")),
                tex: el.querySelector('annotation[encoding="application/x-tex"]')?.textContent,
                raw: el.getAttribute(rawAttribute),
                editable: el.contentEditable
              }))
            };
          });
        },
        { data, rawAttribute }
      );

    const examples = [
      [String.raw`$\sum_{i=0}^5i$`, String.raw`\sum_{i=0}^5i`, false],
      [String.raw`$$\sum_{i=0}^5i$$`, String.raw`\sum_{i=0}^5i`, true],
      [String.raw`$\sqrt[3]{x}$`, String.raw`\sqrt[3]{x}`, false],
      [String.raw`$\text{价}\ \$5$`, String.raw`\text{价}\ \$5`, false],
      ["$3.14$", "3.14", false],
      ["$$\nx^2+y^2\n$$", "\nx^2+y^2\n", true]
    ];
    const rendered = await inspect(examples.map((entry) => entry[0]));
    for (let index = 0; index < examples.length; index++) {
      const [raw, tex, display] = examples[index];
      const item = rendered[index];
      assert(item.shouldHandle && item.hasDollarMath && item.inlineDetection, raw);
      assert.deepEqual(item.math, [{ raw, tex, display, editable: "false" }], raw);
    }

    const literals = [
      "普通文字",
      "$5",
      "前者 $5，后者 $10.50",
      "$5 and $10",
      "价格$5元，或$10元",
      String.raw`\$x\$ 和 \$$y\$$`,
      "式子未闭合：$x",
      "$x\ny$",
      "$$$x$$$",
      "$ x $",
      "$$ $$",
      "https://example.test/media?id=$x$",
      "www.example.test/$x$",
      "[img]https://example.test/$x$[/img]",
      '[audio,title="$x$"]https://example.test/$y$.wav[/audio]'
    ];
    for (const [index, item] of (await inspect(literals)).entries()) {
      assert.equal(item.shouldHandle, false, literals[index]);
      assert.equal(item.hasDollarMath, false, literals[index]);
      assert.equal(item.math.length, 0, literals[index]);
    }
    const protectedBlocks = [
      "code",
      "md",
      "noubb",
      "img",
      "upload",
      "audio",
      "mp3",
      "video",
      "bili",
      "bilibili"
    ]
      .map((tag) => `[${tag}]https://example.test/$private$[/${tag}]`)
      .join("");
    const [protectedItem, mixedItem, incompleteItem, taggedItem] = await inspect([
      protectedBlocks,
      `${protectedBlocks}价钱$5元，$x^2$`,
      "[code]暂未写完 [b]$x$[/b]",
      String.raw`[m]x[/m][math]\sum_{i=0}^5i[/math]`
    ]);
    assert(!protectedItem.hasDollarMath && !protectedItem.math.length);
    assert.deepEqual(
      mixedItem.math.map((x) => x.raw),
      ["$x^2$"]
    );
    assert(!incompleteItem.hasDollarMath && !incompleteItem.math.length);
    assert.deepEqual(
      taggedItem.math.map(({ tex, display }) => [tex, display]),
      [
        ["x", false],
        [String.raw`\sum_{i=0}^5i`, true]
      ]
    );

    const upper = page.locator("#native-editor .cc98-rebuild-dual-ubb-visual");
    const lower = page.locator("#native-editor .cc98-rebuild-dual-ubb-source");
    const native = page.locator("#native-editor textarea");
    const formulas = upper.locator(".cc98-local-experimental-math-dollar");
    const updateLower = (value) =>
      page.evaluate((value) => {
        const fixture = window.__ubbRegression;
        fixture.setSource(value);
        fixture.state.sourceEditor.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertText" })
        );
      }, value);
    const exact = "前缀$$\n\\sum_{i=0}^{5}i\n$$中间$x+1$末尾";
    await updateLower(exact);
    assert.equal(await formulas.count(), 2);
    assert.equal(await formulas.first().evaluate((el) => getComputedStyle(el).display), "block");
    assert.equal(await formulas.last().evaluate((el) => getComputedStyle(el).display), "inline");
    await upper.evaluate((el) => {
      el.focus();
      const last = el.lastChild;
      const range = new Range();
      range.setStart(last, last.textContent.length);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await page.keyboard.insertText("续写");
    assert.equal(
      await native.inputValue(),
      exact + "续写",
      "upper edit preserves formulas' exact delimiters, payload and surrounding line breaks"
    );
    assert.equal(
      await lower.evaluate((node) => getProfileSignatureSourceText(node)),
      exact + "续写"
    );

    const imageAndText = "[img=1]https://example.test/hidden.png[/img]前$x";
    await updateLower(imageAndText);
    assert.equal(await formulas.count(), 0);
    await updateLower(imageAndText + "$");
    assert.equal(
      await formulas.count(),
      1,
      "the image-oriented text patch cannot skip a new formula"
    );
    assert.equal(await formulas.first().getAttribute(rawAttribute), "$x$");
    await updateLower(imageAndText.replace("前$", String.raw`前\$`) + "$");
    assert.equal(
      await formulas.count(),
      0,
      "an escape before an existing formula turns it back into text"
    );
    assert.deepEqual(errors, []);
    if (process.env.CC98_REBORN_MATH_SCREENSHOT) {
      await updateLower(exact);
      await page
        .locator("#native-editor .cc98-rebuild-native-dual-ubb-workspace")
        .screenshot({ path: process.env.CC98_REBORN_MATH_SCREENSHOT });
    }
    console.log(
      "Dollar formulas: KaTeX inline/display, protected literals, source re-render and exact visual round trip passed."
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
