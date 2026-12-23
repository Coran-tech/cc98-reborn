// Native react-lazyload watches window, but the DM conversation scrolls independently.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const { frontendRoot } = require("./local-forum-path.cjs");
const vendor = path.join(frontendRoot, "node_modules");
const webpack = require(path.join(vendor, "webpack"));
const root = path.resolve(__dirname, "..");
const output = path.join(root, "outputs/private-message-images");
const build = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const gateway =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const fileProxy = "https://webvpn.zju.edu.cn/https/fixture-file";
const file = "https://file.cc98.org";

function chatFixture() {
  const React = require("react"),
    ReactDOM = require("react-dom"),
    Lazy = require("react-lazyload").default;
  const h = React.createElement;
  const pane = document.querySelector(".message-message-wContent");
  const photo = (id) =>
    h(
      Lazy,
      { height: 300, once: true, offset: 100 },
      h("img", { alt: id, src: "https://file.cc98.org/v4-upload/p/" + id + ".png?size=large" })
    );
  function show(id, reveal = false) {
    ReactDOM.render(
      h(
        "div",
        { key: id, className: "message-message-wc" },
        h("div", { style: { height: 2200 } }, "上方历史消息"),
        h(
          "div",
          { className: "message-message-wcReceiver" },
          h(
            "div",
            { className: "message-message-wcContent" },
            h(
              "div",
              { className: "message-message-wcText" },
              h(
                "article",
                null,
                photo(id),
                reveal
                  ? photo("hidden")
                  : h(
                      "button",
                      { className: "hiddenImage", onClick: () => show(id, true) },
                      "点击查看图片"
                    )
              )
            )
          )
        )
      ),
      pane
    );
  }
  window.openChat = (id) => {
    pane.scrollTop = 0;
    show(id);
  };
  document
    .querySelector("#contact_1002")
    .addEventListener("click", () => window.openChat("second"));
  window.openChat("first");
}

async function fixture() {
  await fs.mkdir(output, { recursive: true });
  const entry = path.join(output, "chat.js");
  await fs.writeFile(entry, "(" + chatFixture + ")();");
  await new Promise((resolve, reject) =>
    webpack(
      {
        mode: "production",
        entry,
        output: { path: output, filename: "thread.js" },
        resolve: { modules: [vendor] },
        optimization: { minimize: false },
        devtool: false
      },
      (error, stats) =>
        error || stats.hasErrors()
          ? reject(error || new Error(stats.toString("errors-only")))
          : resolve()
    )
  );
  return (await fs.readFile(path.join(__dirname, "private-message-sidebar.html"), "utf8"))
    .replace(/<script src="\/src\/[^"]+"><\/script>/g, "")
    .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "")
    .replace('<div class="fixture-layout">', '<div class="fixture-layout message-message">')
    .replace("</body>", '<script src="/thread.js"></script></body>');
}
async function run() {
  const html = await fixture();
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + build,
      "--load-extension=" + build,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1320, height: 950 }
  });
  try {
    await ctx.setOffline(true);
    const errors = [];
    const photos = [];
    await ctx.route(/^https?:/, (r) => {
      const u = new URL(r.request().url());
      if (r.request().isNavigationRequest() && u.pathname.endsWith("/message/message"))
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body:
            u.origin === new URL(gateway).origin
              ? html.replace("/uploads/avatar-", fileProxy + "/v4-upload/avatar-")
              : html
        });
      if (u.pathname === "/thread.js") return r.fulfill({ path: path.join(output, "thread.js") });
      if (u.pathname === "/tests/fixtures/native-forum.css")
        return r.fulfill({ path: path.join(root, u.pathname.slice(1)) });
      if (r.request().resourceType() === "image") {
        if (u.pathname.includes("/v4-upload/p/")) {
          photos.push(u.href);
          if (r.request().frame().url().startsWith(gateway) && u.origin === file) return r.abort();
          return r.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140"><rect width="320" height="140" fill="#abd0d3"/><circle cx="240" cy="40" r="20" fill="#ffebac"/><path d="M0 110L80 40L160 90L205 62L320 124V140H0Z" fill="#568582"/></svg>'
          });
        }
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>'
        });
      }
      return r.abort();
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
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = ctx.pages()[0];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
    for (const base of ["https://www.cc98.org", gateway]) {
      photos.length = 0;
      await page.goto(base + "/message/message?id=1001");
      const pane = page.locator("#cc98-comfort-app .message-message-wContent");
      await pane.waitFor();
      const expected = base === gateway ? fileProxy : file;
      async function scrollAndRead(id) {
        await pane.locator(".lazyload-placeholder").waitFor({ state: "attached" });
        const before = await page.evaluate(() => window.scrollY);
        await pane.evaluate((n) => {
          n.scrollTop = n.scrollHeight;
        });
        const picture = pane.locator('img[alt="' + id + '"]');
        await picture.waitFor({ state: "attached" });
        await picture.evaluate((img) => img.decode());
        assert.equal(
          await picture.getAttribute("src"),
          expected + "/v4-upload/p/" + id + ".png?size=large"
        );
        assert.equal(await page.evaluate(() => window.scrollY), before);
        const onScreen = await picture.evaluate(async (img) => {
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const bounds = img.closest(".message-message-wContent").getBoundingClientRect();
          const rect = img.getBoundingClientRect();
          return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom;
        });
        assert.ok(onScreen, id + " photo must remain in the visible chat pane");
        assert.ok(!photos.some((url) => url.includes("hidden.png")));
      }
      await scrollAndRead("first");
      await page.locator("#contact_1002 .message-message-person").click();
      await scrollAndRead("second");
      assert.equal(await pane.locator('img[alt="first"]').count(), 0);
      await pane.screenshot({
        path: path.join(output, base === gateway ? "vpn.png" : "direct.png")
      });
      await pane.locator(".hiddenImage").click();
      await pane.locator('img[alt="hidden"]').evaluate((img) => img.decode());
      assert.equal(await pane.locator("img").count(), 2);
      assert.equal(photos.filter((url) => url.startsWith(expected + "/")).length, 3);
      console.log(base, "active thread, switch, hidden image, scroll and images OK");
    }
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
