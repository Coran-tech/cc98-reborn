const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

async function main() {
  const browser = await chromium.launch({ executablePath: await executable(), headless: true });
  try {
    const page = await browser.newPage();
    const root = path.resolve(__dirname, "..");
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, "." + url.pathname);
      if (url.origin !== "http://localhost" || !file.startsWith(root + path.sep))
        return route.abort();
      return route.fulfill({ path: file }).catch(() => route.fulfill({ status: 404 }));
    });
    await page.goto("http://localhost/tests/local-ubb-editor.html");
    await page.waitForFunction(() => window.__ubbRegression?.state);
    // Use the same (synchronously observed) native field events as the original
    // UBB editor rather than reading the selection after React can update it.
    await page.evaluate(() => {
      const state = window.__ubbRegression.state;
      window.mentionEvents = [];
      for (const event of ["input", "change"]) {
        state.textarea.addEventListener(event, () => {
          const { value, selectionStart, selectionEnd } = state.textarea;
          window.mentionEvents.push({
            event,
            value,
            selectionStart,
            selectionEnd,
            focusPreserved: [state.sourceEditor, state.visual].includes(document.activeElement)
          });
        });
      }
    });
    async function place(surface, text, at) {
      await page.evaluate(
        ({ surface, text, at }) => {
          const fixture = window.__ubbRegression;
          if (surface === "visual") fixture.setVisualHtml(text);
          else fixture.setSource(text);
          const root = surface === "visual" ? fixture.state.visual : fixture.state.sourceEditor;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            const start = node.data.indexOf(at);
            if (start !== -1) {
              getSelection().collapse(node, start);
              window.mentionEvents.length = 0;
              return;
            }
          }
          throw Error("Unable to place caret before " + at);
        },
        { surface, text, at }
      );
    }
    async function read() {
      const events = await page.evaluate(() => window.mentionEvents);
      assert.deepEqual(
        events.map((entry) => entry.event),
        ["input", "change"]
      );
      assert(
        events.every((entry) => entry.focusPreserved),
        "the visible editor retains focus"
      );
      assert.deepEqual(events[0], { ...events[1], event: "input" });
      return events[0];
    }
    for (const [surface, text, expected] of [
      ["source", "[b]前文后文[/b]\n[img]inline[/img]\n@末尾", "[b]前文@1109后文[/b]"],
      ["visual", "<strong>前文后文</strong><p>@末尾</p>", "[b]前文@1109后文[/b]"]
    ]) {
      await place(surface, text, "后文");
      await page.keyboard.insertText("@1109");
      const event = await read();
      assert(event.value.startsWith(expected));
      const caret = expected.indexOf("后文");
      assert.equal(event.selectionStart, caret, surface);
      assert.equal(event.selectionEnd, caret, surface);
    }
    await place("visual", "<p>相同后文</p><p>相同@11后文</p>", "后文");
    await page.keyboard.insertText("@11");
    const ambiguous = await read();
    assert.equal(ambiguous.value, "相同@11后文\n相同@11后文");
    assert.equal(ambiguous.selectionStart, 0, "ambiguous DOM positions never guess an occurrence");
    await place("source", "非提及位置后文\n@末尾", "后文");
    await page.keyboard.insertText("普通输入");
    const nonMention = await read();
    assert.equal(nonMention.selectionStart, 0, "editing other text does not search an old @");
    await place("source", "没有提及后文", "后文");
    await page.keyboard.insertText("原逻辑");
    const untouched = await read();
    assert.equal(
      untouched.selectionStart,
      untouched.value.length,
      "other text keeps native behavior"
    );
    console.log(
      "Native input events see the active middle @ caret in both panes, without extra events."
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
