const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const origin = "https://www.cc98.org",
  api = "https://api.cc98.org";
const user = "12345",
  now = Date.now(),
  minute = 60000,
  day = minute * 1440;
const utc = (ms) => new Date(ms).toISOString();
const rows = Array.from({ length: 16 }, (_, i) => ({
  userId: 1001 + i,
  time: utc(now - (i === 1 ? 15 * minute : i === 2 ? 2 * day : i === 3 ? 92 * day : minute * 8))
}));
rows[4].time = null;
const baseSettings = {
  enabled: true,
  rebuildUi: true,
  prewarmPostImages: false,
  previsitFirstPageForTopicImages: false
};

async function main() {
  const doc = (await fs.readFile(path.join(__dirname, "private-message-sidebar.html"), "utf8"))
    .replace(/<script src="\/src\/[^"]+"><\/script>/g, "")
    .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "")
    .replace('<div class="fixture-layout">', '<div class="fixture-layout message-message">');
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1400, height: 950 }
  });
  let batchStatus = 200;
  const requests = [],
    errors = [];
  try {
    await ctx.setOffline(true);
    await ctx.route("**/*", async (r) => {
      const u = new URL(r.request().url());
      if (u.protocol === "chrome-extension:") return r.continue();
      if (u.origin === api && u.pathname === "/message/recent-contact-users") {
        const from = Number(u.searchParams.get("from")),
          size = Number(u.searchParams.get("size"));
        requests.push([from, size]);
        assert.equal(r.request().method(), "GET");
        return r.fulfill({
          status: batchStatus,
          json: rows.slice(from, from + size),
          headers: { "access-control-allow-origin": "*" }
        });
      }
      if (u.origin === api && u.pathname.startsWith("/message/user"))
        throw new Error("Unexpected per-chat request");
      if (u.origin === origin && u.pathname === "/message/message")
        return r.fulfill({
          contentType: "text/html; charset=utf-8",
          body: !u.searchParams.has("stale")
            ? doc
            : doc.replace(
                "</body>",
                "<script>document.querySelectorAll('#contact-list > [id^=contact_]:not(#contact_1001)').forEach(r=>r.remove());document.querySelector('#contact_1001 .message-message-pMessage article').textContent='刚收到的新消息';</script></body>"
              )
        });
      if (u.origin === origin && u.pathname === "/tests/fixtures/native-forum.css")
        return r.fulfill({ path: path.join(root, u.pathname.slice(1)) });
      if (u.origin === origin && /\.(?:png|svg)$/.test(u.pathname))
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="#8eabaa"/></svg>'
        });
      return r.abort();
    });
    await ctx.addInitScript(
      ([user, time]) => {
        if (location.origin !== "https://www.cc98.org") return;
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: user, name: "测试用户" }));
        localStorage.setItem("accessToken", "str-Bearer fixture");
        sessionStorage.setItem(
          "recentContact",
          "obj-" +
            JSON.stringify([
              {
                id: 1001,
                lastContent: "收到，谢谢！",
                message: [{ senderId: 1001, receiverId: 12345, content: "收到，谢谢！", time }]
              }
            ])
        );
      },
      [user, utc(now - 2 * minute)]
    );
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(
      (s) =>
        chrome.storage.local.set({
          cc98ComfortSettings: s,
          "cc98RebornOpenIdBinding:v1": {
            bound: true,
            userId: "12345",
            userName: "测试用户",
            boundAt: Date.now()
          },
          "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
        }),
      baseSettings
    );
    const page = ctx.pages()[0];
    page.setDefaultTimeout(5500);
    page.on("pageerror", (e) => errors.push(e.message));
    const stamp = (id) => page.locator("#contact_" + id + " time.cc98-dm-contact-time");
    const show = async (id, text) => {
      await page.waitForFunction(
        ([id, text]) => document.querySelector("#contact_" + id + " time")?.textContent === text,
        [id, text]
      );
    };
    const screenshots = process.env.CC98_DM_SCREENSHOTS;
    if (screenshots) await fs.mkdir(screenshots, { recursive: true });
    for (const [style, tone] of [
      ["modern", "light"],
      ["ascii", "dark"]
    ]) {
      const start = requests.length;
      await worker.evaluate(
        (settings) => chrome.storage.local.set({ cc98ComfortSettings: settings }),
        { ...baseSettings, themeStyle: style, themeMode: tone }
      );
      await page.goto(origin + "/message/message?id=1001");
      await show(1002, "15分钟前");
      await show(1001, "2分钟前");
      assert.match(await stamp(1003).innerText(), /^周[日一二三四五六] \d\d:\d\d$/);
      assert.match(await stamp(1004).innerText(), /^\d\d-\d\d \d\d:\d\d$/);
      assert.match(await stamp(1004).getAttribute("title"), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
      assert.equal(await stamp(1005).count(), 0);
      const row = page.locator("#contact_1002");
      await row.hover();
      const rects = await row.evaluate((r) =>
        [
          r.querySelector("time"),
          r.querySelector(".message-message-pName"),
          r.querySelector(".message-counterPerson"),
          r.querySelector(".cc98-message-pin")
        ].map((e) => e.getBoundingClientRect().toJSON())
      );
      const [t, ...other] = rects;
      for (const b of other)
        assert(
          !(
            b.left < t.right - 1 &&
            b.right > t.left + 1 &&
            b.top < t.bottom - 1 &&
            b.bottom > t.top + 1
          ),
          "time overlaps name/unread/pin " + JSON.stringify(rects)
        );
      await row.locator(".cc98-message-pin").click();
      await row.locator('[aria-pressed="true"]').waitFor();
      assert.equal(await page.evaluate(() => __sidebarFixture.switched), 0);
      if (screenshots)
        await page
          .locator(".message-message-people")
          .screenshot({ path: path.join(screenshots, style + "-" + tone + ".png") });
      await row.locator(".cc98-message-pin").click();
      await page.locator("#more-control").click();
      await stamp(1013).waitFor();
      assert.deepEqual(
        requests.slice(start),
        [
          [0, 12],
          [12, 4]
        ],
        "one aggregate request per new range, none for pin"
      );
      await row.locator(".message-message-pName").click();
      assert.equal(await page.evaluate(() => __sidebarFixture.selected), 1002);
      // A native message event: same preview can be sent again. Recover the exact newer
      // timestamp from the native session cache without polling or fetching this person's history.
      await page.evaluate(
        (time) => {
          sessionStorage.setItem(
            "recentContact",
            "obj-" +
              JSON.stringify([
                {
                  id: 1002,
                  lastContent: "新的回复",
                  message: [{ senderId: 12345, receiverId: 1002, content: "新的回复", time }]
                }
              ])
          );
          document.querySelector("#contact_1002 .message-message-pMessage article").textContent =
            "新的回复";
          document.querySelector(".message-message-wContent article").textContent = "新的回复";
        },
        utc(now - 4000)
      );
      await show(1002, "刚刚");
      assert.equal(requests.length - start, 2);
      // A contact preview changed without a usable cached message. Refresh once using
      // the aggregate response instead of stamping the card with the wall-clock time.
      const old = rows[2].time;
      rows[2].time = utc(now - 5 * minute);
      await page
        .locator("#contact_1003 .message-message-pMessage article")
        .evaluate((e) => (e.textContent = "另一个会话的最近消息"));
      await show(1003, "5分钟前");
      assert.deepEqual(requests.slice(start + 2), [[0, 16]]);
      rows[2].time = old;
    }
    // The cached first message and cached lastContent agree with one another, but the
    // live row has newer content. This also has to work when it is the only contact.
    const start = requests.length;
    rows[0].time = utc(now - 3000);
    await page.goto(origin + "/message/message?stale=1");
    await show(1001, "刚刚");
    assert.deepEqual(requests.slice(start), [[0, 1]]);
    batchStatus = 503;
    const failed = page.waitForResponse(
      (r) => r.url().startsWith(api + "/message/recent-contact-users") && r.status() === 503
    );
    await page.goto(origin + "/message/message?stale=2");
    await failed;
    assert.equal(
      await stamp(1001).count(),
      0,
      "inconsistent native cache must not mask a failed request"
    );
    assert.deepEqual(errors, []);
    console.log(
      "Built DM timestamps: recent-contact batches, native event updates, pin/unread geometry and both themes passed."
    );
  } finally {
    await ctx.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
