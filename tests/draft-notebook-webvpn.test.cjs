// The real WebVPN URL and two isolated browser worlds, with a local native
// menu fixture. No access tokens, personal posts or remote requests.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const core = require("../src/draft-notebook-core.js");
const root = path.resolve(__dirname, "..");
const dist = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const base =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + dist, "--disable-extensions-except=" + dist]
  });
  try {
    await ctx.setOffline(true);
    const html = (await fs.readFile(path.join(__dirname, "theme-page.html"), "utf8"))
      .replace(
        /<script src="\/src\/[^"]+"><\/script>|<link rel="stylesheet" href="\/src\/[^"]+">/g,
        ""
      )
      .replace(
        '<div class="topBar">',
        '<div class="topBar"><div class="topBarRight"><div class="topBarUserInfo"><div class="topBarUserName">测试姓名</div></div><div class="topBarUserCenter"><a href="' +
          base +
          '/usercenter">个人中心</a></div></div>'
      )
      .replace(
        /<textarea id="theme-draft">[^<]*<\/textarea>/,
        '<textarea id="theme-draft"></textarea>'
      )
      .replace(
        "</body>",
        `<script>
        const label = document.querySelector(".topBarUserName");
        const accountMenu = {handleMouseEvent(){},logOff(){},props:{showCardUser:true, userInfo:{name:"测试姓名",id:101}}};
        label.__reactFiber$fixture = {return:{stateNode:accountMenu}};
        window.setForumOwner = (id) => { accountMenu.props.userInfo = {name:"测试姓名",id}; };
      </script></body>`
      );
    await ctx.route(/^https?:\/\//, (r) =>
      r
        .request()
        .url()
        .startsWith(base + "/topic/")
        ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html })
        : r.abort()
    );
    const w = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const mark = "已存在的长期草稿";
    const manualA = core.key("101", "manual"),
      manualB = core.key("102", "manual");
    await w.evaluate(
      ({ manualA, mark }) =>
        chrome.storage.local.set({
          cc98ComfortSettings: {
            enabled: true,
            rebuildUi: true,
            themeStyle: "modern",
            themeMode: "light"
          },
          "cc98RebornOpenIdBinding:v1": { bound: true, userId: 101, userName: "测试姓名" },
          [manualA]: [
            {
              id: "11111111-2222-4333-8444-555555555555",
              doc: "reply:74",
              title: "",
              content: mark,
              at: 1000
            }
          ]
        }),
      { manualA, mark }
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      localStorage.setItem("userInfo", 'obj-{"id":333,"name":"另一个代理网站的资料"}');
      for (const [uid, content] of [
        [101, "旧版单份草稿"],
        [333, "不属于当前用户的单份草稿"]
      ]) {
        const key = "cc98RebornDraft:v1:uid:" + uid + ":reply:75";
        localStorage.setItem(key, JSON.stringify({ key, content, title: "", updatedAt: 1000 }));
      }
    });
    await page.goto(base + "/topic/75/1");
    const bar = page.locator(".cc98-rebuild-editor-draftbar").first(),
      panel = bar.locator(".cc98-notebook-panel"),
      button = (name) => bar.getByRole("button", { name, exact: true });
    await button("草稿本").click();
    await button("手动保存").click();
    await panel.getByText(mark, { exact: true }).waitFor();
    const source = page.locator(".cc98-rebuild-dual-ubb-source").first();
    await button("恢复草稿").click();
    assert.equal(await page.locator("#theme-draft").inputValue(), "旧版单份草稿");
    await source.fill("");
    await button("恢复").click();
    assert.equal(await page.locator("#theme-draft").inputValue(), mark);
    await source.fill("VPN 新回复");
    await button("保存草稿").click();
    await bar.getByText("已存入手动草稿本", { exact: true }).waitFor();
    const stored = await w.evaluate(
      (k) => chrome.storage.local.get(k),
      [manualA, core.key("101", "reply:75"), core.key("333", "manual")]
    );
    assert(stored[manualA].some((x) => x.content === "VPN 新回复"));
    assert.equal(stored[core.key("333", "manual")], undefined);
    await button("草稿本").click();
    await button("自动历史").click();
    await panel.getByText("VPN 新回复", { exact: true }).waitFor();
    await page.evaluate(() => window.setForumOwner(102));
    await button("保存草稿").click();
    await bar
      .getByText(/已切换账号/)
      .first()
      .waitFor();
    assert.equal(
      (await w.evaluate((k) => chrome.storage.local.get(k), manualB))[manualB],
      undefined
    );
    await source.fill("");
    await source.fill("B 的手动稿");
    await button("保存草稿").click();
    await bar.getByText("已存入手动草稿本", { exact: true }).waitFor();
    const b = (await w.evaluate((k) => chrome.storage.local.get(k), manualB))[manualB];
    assert.deepEqual(
      b.map((x) => x.content),
      ["B 的手动稿"]
    );
    console.log(
      "WebVPN: native header UID, existing manual restore, canonical topic autosave and same-name account isolation passed."
    );
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
