// Exercise the rendered CC98 UBB DOM, including real capture and both export formats.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const { unpackZip } = require("./archive-zip-core.test.cjs");
const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const output = path.resolve(__dirname, "../outputs/topic-archive/ubb");
const topic = "https://www.cc98.org/topic/100";
const paragraphs = "清晨从玉泉出发，沿湖向北。\n\n    第二段保留缩进。";
const fixture = `<!doctype html><meta charset="utf-8"><title>离线阅读 - CC98论坛</title>
<div id="root"><header class="topBar"><span class="topBarUserName">测试用户</span></header>
<div class="topicInfo-info"><h1 id="essay1">周末环湖记</h1><button class="followTopic">收藏</button>
<div class="reply" data-floor="1"><span class="reply-floor">1</span><a href="/user/id/12345">测试用户</a>
<div class="reply-content"><div class="substance"><article style="white-space: pre-wrap; width:100%"><span style="text-align:center"><div><span style="font-weight:bold"><span style="font-size:1.5rem"><span style="color:rgb(42,157,143)">周末环湖记</span></span></span></div></span>${paragraphs}
<span style="text-decoration:line-through">计划骑行</span>　<span style="text-decoration:underline">改为步行</span>　<i>路线如下：</i>
<div style="background-color:rgb(245,250,255);border:1px solid #ccc">沿途有两处补给点。\n过桥后向右转。</div><table class="UBBTableTag"><tbody><tr><th rowspan="2">路线</th><td colspan="2">玉泉 → 湖滨</td></tr><tr><td>起点</td><td>终点</td></tr></tbody></table>
<span style="font-family:Consolas">UBB:</span><div class="ubb-code"><ol><li>[b]sample[/b]</li><li>    return 1</li></ol></div>同行者<div style="display:inline"><img src="/static/images/ac/01.png" alt="[ac01]"></div>已到达
<span style="position:fixed;font-size:999px;z-index:20;display:none">不可隐藏</span></article></div></div>
<div class="signature"><article style="white-space:pre-wrap"><span style="text-align:right"><div>沿途所见，皆是风景。</div></span></article></div>
<div class="comment1">发表于 2026-10-28 12:00:00</div></div></div></div>`;

async function checkReader(page) {
  const post = page.locator(".archive-post");
  await post.waitFor();
  const title = post.getByText("周末环湖记", { exact: true });
  const styles = (item, names) =>
    item.evaluate((el, props) => props.map((name) => getComputedStyle(el)[name]), names);
  const text = await post.innerText();
  assert(text.includes(paragraphs));
  assert.deepEqual(await styles(title, ["fontSize", "fontWeight", "color", "textAlign"]), [
    "24px",
    "700",
    "rgb(42, 157, 143)",
    "center"
  ]);
  assert.deepEqual(await styles(post.getByText("计划骑行"), ["textDecorationLine"]), [
    "line-through"
  ]);
  assert.deepEqual(await styles(post.getByText("改为步行"), ["textDecorationLine"]), ["underline"]);
  assert.deepEqual(await styles(post.getByText("UBB:", { exact: true }), ["fontFamily"]), [
    "Consolas"
  ]);
  assert.deepEqual(await styles(post.getByText("沿途所见，皆是风景。"), ["textAlign"]), ["right"]);
  assert.equal(await post.locator("blockquote").innerText(), "沿途有两处补给点。\n过桥后向右转。");
  assert.equal(await post.locator("th[rowspan='2'],td[colspan='2']").count(), 2);
  assert(text.includes("[b]sample[/b]\n    return 1"));
  assert.equal(
    await post
      .locator(
        "[style*=position],[style*=z-index],[style*='999px'],[style*=none],[data-cc98-archive-style]"
      )
      .count(),
    0
  );
  const emoji = post.locator("img.archive-emoji");
  await emoji.evaluate((img) => img.decode());
  assert.match(await post.innerText(), /同行者已到达/);
  assert.ok(await post.evaluate((el) => el.scrollWidth <= el.clientWidth));
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + extension, "--disable-extensions-except=" + extension],
    viewport: { width: 1200, height: 940 }
  });
  const errors = [];
  try {
    await ctx.setOffline(true);
    ctx.on("page", (p) => {
      p.on("pageerror", (err) => errors.push(err.message));
      p.on("console", (msg) => {
        if (/content security policy|applying inline style/i.test(msg.text()))
          errors.push(msg.text());
      });
    });
    await ctx.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin + url.pathname === topic)
        return route.fulfill({ contentType: "text/html", body: fixture });
      if (url.pathname === "/static/images/ac/01.png")
        return route.fulfill({ path: path.join(extension, "images/ac/01.png") });
      return route.abort();
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          themeStyle: "modern",
          themeMode: "light",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 12345, userName: "测试用户" }
      })
    );
    await ctx.addInitScript(() => {
      if (location.protocol === "https:")
        localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}');
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(topic);
    await page.locator(".cc98-topic-archive-entry").first().click();
    await page.getByRole("radio", { name: "只存档主楼", exact: true }).check();
    await page.getByRole("button", { name: "开始存档", exact: true }).click();
    await page.locator(".cc98-topic-archive-status").filter({ hasText: "存档完成" }).waitFor();
    const opening = ctx.waitForEvent("page");
    await page.getByRole("button", { name: "查看存档", exact: true }).click();
    const archive = await opening;
    await archive.locator(".archive-post").screenshot({ path: path.join(output, "reader.png") });
    await checkReader(archive);
    const download = async (id) => {
      const pending = archive.waitForEvent("download");
      await archive.locator(id).click();
      return (await pending).path();
    };
    const html = path.join(output, "offline.html");
    await fs.copyFile(await download("#archive-export"), html);
    const entries = unpackZip(await fs.readFile(await download("#archive-export-zip")));
    for (const [file, data] of entries)
      if (/^(?:index\.html|style\.css|media\/\d+\.png)$/.test(file)) {
        await fs.mkdir(path.dirname(path.join(output, file)), { recursive: true });
        await fs.writeFile(path.join(output, file), data);
      }
    const offline = await ctx
      .browser()
      .newContext({ offline: true, viewport: { width: 420, height: 900 } });
    try {
      const reader = await offline.newPage();
      reader.on("request", (req) => {
        if (/^https?:/.test(req.url())) errors.push(req.url());
      });
      for (const file of [html, path.join(output, "index.html")]) {
        await reader.goto(pathToFileURL(file).href);
        await checkReader(reader);
      }
      await reader.locator(".archive-post").screenshot({ path: path.join(output, "zip.png") });
    } finally {
      await offline.close();
    }
    assert.deepEqual(errors, []);
    console.log("UBB archive: capture, reader, offline HTML and extracted ZIP passed");
  } finally {
    await ctx.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
