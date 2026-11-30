const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? "chromium" : "msedge",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true
  });
  try {
    const root = path.resolve(__dirname, "..");
    const page = await browser.newPage();
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, "." + url.pathname);
      if (url.origin !== "http://localhost" || !file.startsWith(root + path.sep))
        return route.abort();
      try {
        await route.fulfill({ path: file });
      } catch {
        await route.fulfill({ status: 404 });
      }
    });
    await page.goto("http://localhost/tests/local-ubb-editor.html");
    const result = await page.evaluate(() => {
      const el = document.createElement("pre"),
        gutter = document.createElement("div");
      document.body.append(el, gutter);
      el.contentEditable = "true";
      el.style.width = "400px";
      const draw = (s, preserve = false) => {
        renderEditableProfileSignatureSource(el, s, preserve);
        renderDualUbbLogicalLineGutter(gutter, el, s);
        const fresh = document.createElement("pre");
        renderEditableProfileSignatureSource(fresh, s);
        if (el.innerHTML !== fresh.innerHTML || getProfileSignatureSourceText(el) !== s)
          throw Error("Incremental output differs from fresh highlighting for " + s.slice(0, 100));
      };
      const input =
        Array.from({ length: 100 }, (_, i) => "[img]https://test.invalid/" + i + ".png[/img]").join(
          "\n"
        ) + "\n[b]text\nline[/b]";
      draw(input);
      const first = Array.from(el.children);
      const numbers = Array.from(gutter.children);
      const tokens = Array.from(
        first[100].querySelectorAll(".cc98-rebuild-profile-signature-syntax-token")
      );
      let measured = 0;
      const original = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = function (...args) {
        if (
          this.classList.contains("cc98-rebuild-profile-signature-syntax-line") &&
          this.parentNode === el
        )
          measured++;
        return original.apply(this, args);
      };
      el.focus();
      const offset = input.indexOf("text") + 2;
      restoreProfileSignatureSourceSelection(el, { start: offset, end: offset });
      document.execCommand("insertText", false, "字");
      draw(input.replace("text", "te字xt"), true);
      const info = {
        allRows: first.every((line, i) => el.children[i] === line),
        tokens: tokens.every((t) => t.isConnected),
        numbers: numbers.every((line, i) => gutter.children[i] === line),
        caret: getProfileSignatureSourceSelection(el).end,
        expected: offset + 1,
        measured
      };
      draw(input.replace("[b]text", "[b][i]text").replace("line[/b]", "line[/i][/b]"));
      draw("same\nsame\nend");
      const line0 = el.firstElementChild;
      // A split at a duplicate boundary changes a cached line, even when a
      // text-only prefix/suffix comparison would call both rows unchanged.
      const text = line0.querySelector(".cc98-rebuild-profile-signature-syntax-plain").firstChild;
      text.appendData("\nsame");
      draw("same\nsame\nsame\nend");
      const sources = [
        "[b]a\n[i]b\n[/b]c",
        "[u]a\n[i]b\n[/b]c",
        "[b]a\n[/b]\n[ac01]",
        "\n\n",
        "",
        "last"
      ];
      for (const src of sources) draw(src);
      HTMLElement.prototype.getBoundingClientRect = original;
      return info;
    });
    assert.ok(result.allRows && result.tokens && result.numbers, JSON.stringify(result));
    assert.equal(result.caret, result.expected);
    assert.equal(result.measured, 1);
    console.log(
      "source-highlight: 100 untouched image lines retained; one line measured; caret, UBB pair colors, row splits and empty source verified"
    );
  } finally {
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
