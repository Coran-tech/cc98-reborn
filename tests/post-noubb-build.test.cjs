// Offline MV3 test: pair the forum's rendered DOM with the original UBB captured by the fetch monitor.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable, postFixture } = require("./new-topics-virtual.test.cjs");
const build = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const topic = "https://www.cc98.org/topic/7000000/1";
const endpoint = "https://www.cc98.org/Topic/7000000/post?from=0&size=10";
const url = "https://www.cc98.org/topic/6726862";
const real = "https://file.cc98.org/v4-upload/p/hidden.png";
const literal = "https://file.cc98.org/v4-upload/p/sample.png";
const example = "[img=1]<图片链接>[/img]";
const brand = "CC98 Reborn";
const colors = [
  "eb2f96",
  "de2f9d",
  "d02fa3",
  "c32faa",
  "",
  "b52fb0",
  "a82eb7",
  "9a2ebd",
  "8d2ec4",
  "7f2eca",
  "722ed1"
];
const colored = (render) =>
  [...brand].map((ch, i) => (colors[i] ? render(ch, colors[i]) : ch)).join("");
const before = "by the way, 可以通过 ";
const after = "的语法来折叠图片，这样可以手动选择打开或者不打开";

const cases = [
  {
    // Clipboard copies of the upper editor can contain zero-width spaces around UBB tags.
    content: (
      "mmlz[ac07]\n" +
      before +
      "[noubb]" +
      example +
      "[/noubb]" +
      after +
      "\n[align=right]——来自「[url=" +
      url +
      "]" +
      colored((ch, c) => "[color=#" + c + "]" + ch + "[/color]") +
      "[/url]」[/align]"
    ).replace(/\[[^\]]+\]/g, "\u200b$&\u200b"),
    html:
      'mmlz<img src="/static/images/ac/07.png" alt="[ac07]"><br>' +
      before +
      "<code>[img=1]&lt;图片链接&gt;[/img]</code>" +
      after +
      '<div style="text-align:right">——来自「<a href="' +
      url +
      '">' +
      colored((ch, c) => '<span style="color:#' + c + '">' + ch + "</span>") +
      "</a>」</div>"
  },
  {
    // A valid URL inside a literal is still not the source for an adjacent folded image.
    content: `[noubb][img=1]${literal}[/img][/noubb]\n[img=1]${real}[/img]`,
    html: `<code>[img=1]${literal}[/img]</code><div class="hiddenImage">点击查看图片</div>`
  }
];
const posts = cases.map(({ content }, i) => ({
  id: 70000001 + i,
  floor: i + 1,
  contentType: 0,
  content
}));
function fixture() {
  const base = postFixture();
  const reply = base.slice(
    base.indexOf('<div class="reply"'),
    base.indexOf('<div class="pagination"')
  );
  const rows = cases
    .map(({ html }, i) =>
      reply
        .replace("reply70000001", "reply" + posts[i].id)
        .replace('data-floor="1"', 'data-floor="' + posts[i].floor + '"')
        .replace('class="reply-floor">1', 'class="reply-floor">' + posts[i].floor)
        .replace(/<article>.*?<\/article>/, "<article>" + html + "</article>")
    )
    .join("");
  return base
    .replace(reply, rows)
    .replace("</body>", '<script>fetch("' + endpoint + '").then(r=>r.json())</script></body>');
}

async function run() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + build,
      "--load-extension=" + build,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1350, height: 1000 }
  });
  try {
    await context.setOffline(true);
    const images = [];
    await context.route(/^https?:/, (route) => {
      const request = route.request();
      if (request.url() === topic && request.isNavigationRequest())
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture() });
      if (request.url() === endpoint) return route.fulfill({ json: posts });
      if (request.resourceType() === "image") {
        if (!request.url().endsWith("/static/images/ac/07.png")) images.push(request.url());
        if (request.url() === real || request.url().endsWith("/static/images/ac/07.png"))
          return route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#b0d3d6"/></svg>'
          });
      }
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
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
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 795406, userName: "LocalTester" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = context.pages()[0];
    page.setDefaultTimeout(7000);
    await page.goto(topic);
    const body = (floor) =>
      page
        .locator('#cc98-comfort-app [data-post-floor="' + floor + '"] .cc98-rebuild-post-body')
        .first();
    const first = body(1),
      second = body(2);
    const button = second.locator(".cc98-rebuild-hidden-image-button[data-cc98-direct-image-src]");
    await button.waitFor(); // Requires the actual raw snapshot; DOM alone has no URL.
    if (process.env.CC98_NOUBB_PREVIEW) {
      await first.screenshot({ path: process.env.CC98_NOUBB_PREVIEW, animations: "disabled" });
    }
    assert.equal(await first.locator("code").innerText(), example);
    assert.equal(await first.locator('img[alt="[ac07]"]').count(), 1);
    const link = first.locator(`a[href="${url}"]`);
    assert.equal(await link.innerText(), brand);
    assert.equal(await link.locator("span[style]").count(), 10);
    assert.equal(await first.locator("img").count(), 1, "only the emoticon should be rendered");
    assert.equal(
      await first
        .locator(".cc98-rebuild-restored-media, .cc98-rebuild-hidden-image-button")
        .count(),
      0
    );
    assert.equal(await second.locator("code").innerText(), `[img=1]${literal}[/img]`);
    assert.equal(await second.locator("img").count(), 0, "real image stays folded until clicked");
    assert.equal(await button.getAttribute("data-cc98-direct-image-src"), real);
    assert.deepEqual(images, []);
    await button.click();
    await second.locator("img").evaluate((img) => img.decode());
    assert.deepEqual(images, [real], "only the manually revealed image may be requested");
    console.log("NoUBB image examples remain literal; neighboring folded image opens on demand.");
  } finally {
    await context.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
