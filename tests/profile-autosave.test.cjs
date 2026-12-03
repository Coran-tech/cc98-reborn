const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

// Replicate the native Config/ConfigOthers structure: the avatar has a different
// action despite sharing the profile submit button's class name.
const form = `<div class="user-center-config">
  <div class="user-center-config-avatar"><input type="password" aria-label="独立输入"><button class="config-submit-button">提交头像</button></div>
  <div><h2>修改签名档</h2><div class="user-center-config-signature"><textarea id="signature">原签名</textarea></div></div>
  <div class="user-center-config-others"><h2>其他设置</h2>
    <div class="config-gender"><select name="Gender"><option value="1">男</option><option value="0">女</option></select></div>
    <div class="config-text"><input name="QQ" type="text" value="123"></div>
    <div class="config-introduction"><p>个人简介：</p><div><textarea name="Introduction">原简介</textarea></div></div></div>
  <div class="config-submit"><h2>提交修改</h2><div class="config-buttons"><button class="config-submit-button" type="button">提交</button><button type="button">重置</button></div><p></p></div>
  <div id="fixture-blank" style="min-height:30px"></div></div>`;

async function main() {
  const origin = "https://www.cc98.org";
  const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
  const fixture =
    (await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8"))
      .split("  <script>")[0]
      .replace(/<section class="user-center-exact">.*?<\/section>/, form) + "</body></html>";
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 1000 }
  });
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin === origin && url.pathname === "/usercenter/config")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture });
      if (url.origin === origin && url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: { enabled: true, themeStyle: "modern", rebuildUi: true },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: "12345",
          userName: "测试用户",
          boundAt: Date.now()
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    await context.addInitScript(() => {
      if (location.origin !== "https://www.cc98.org") return;
      localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "测试用户" }));
    });
    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(6000);
    await page.goto(origin + "/usercenter/config?test=1");
    const config = page.locator("#cc98-comfort-app .user-center-config");
    const blank = config.locator("#fixture-blank"),
      nativeSave = config.locator(".config-submit .config-submit-button");
    const source = config.locator(".user-center-config-signature .cc98-rebuild-dual-ubb-source");
    const visual = config.locator(".config-introduction .cc98-rebuild-dual-ubb-visual");
    await source.waitFor();
    await visual.waitFor();
    for (const toolbar of [
      config.locator(".user-center-config-signature .cc98-profile-toolbar"),
      config.locator(".config-introduction .cc98-profile-toolbar")
    ]) {
      await toolbar.getByTitle("同步上下编辑区并重新渲染", { exact: true }).waitFor();
      assert.equal(await toolbar.locator("button").filter({ hasText: "旧预览" }).count(), 0);
    }
    await config.evaluate((config) => {
      const submit = config.querySelector(".config-submit button"),
        status = config.querySelector(".config-submit p");
      const fields = [
        ...config.querySelectorAll(
          "textarea#signature,textarea[name=Introduction],input[name=QQ],select[name=Gender]"
        )
      ];
      const values = Object.fromEntries(fields.map((f) => [f.name || f.id, f.value]));
      config.addEventListener("input", (e) => {
        if (fields.includes(e.target)) values[e.target.name || e.target.id] = e.target.value;
      });
      config.addEventListener("change", (e) => {
        if (fields.includes(e.target)) values[e.target.name || e.target.id] = e.target.value;
      });
      window.profileTest = { calls: [], avatars: 0, hold: false, fail: false, finish: null };
      const state = window.profileTest;
      config.querySelector(".user-center-config-avatar button").onclick = () => {
        state.avatars++;
      };
      submit.onclick = () => {
        state.calls.push({ ...values });
        if (!/^\d+$/.test(values.QQ)) {
          status.textContent = "请检查QQ是否正确";
          return;
        }
        submit.disabled = true;
        status.textContent = "修改中";
        state.finish = () => {
          submit.disabled = false;
          status.textContent = state.fail ? "500" : "修改成功";
          state.finish = null;
        };
        if (!state.hold) setTimeout(() => state.finish?.(), 15);
      };
    });
    const count = () => page.evaluate(() => window.profileTest.calls.length);
    const done = async (n) => {
      await page.waitForFunction(
        (n) => window.profileTest.calls.length === n && !window.profileTest.finish,
        n
      );
    };
    const set = (key, value) =>
      page.evaluate(([k, v]) => (window.profileTest[k] = v), [key, value]);
    await blank.click();
    assert.equal(await count(), 0);
    await source.fill("新签名");
    await visual.fill("新简介");
    await config
      .locator(".config-introduction .cc98-profile-toolbar button[title*='同步上下']")
      .click();
    await config.locator(".config-introduction button[title='选择颜色']").click();
    const picker = page.locator(".cc98-rebuild-color-popover:visible");
    await picker.waitFor();
    await picker.getByText("取消", { exact: true }).click();
    await config.locator("input[name=QQ]").click();
    await page.keyboard.press("Tab");
    assert.equal(
      await count(),
      0,
      "switching fields, toolbar/popover actions and tabbing must not save"
    );
    await blank.click();
    await done(1);
    assert.deepEqual(await page.evaluate(() => window.profileTest.calls[0]), {
      signature: "新签名",
      Introduction: "新简介",
      Gender: "1",
      QQ: "123"
    });
    await blank.click();
    assert.equal(await count(), 1);

    await config.locator("select[name='Gender']").selectOption("0");
    await nativeSave.click();
    await done(2);
    await blank.click();
    assert.equal(await count(), 2);
    await config.locator("input[type=password]").fill("local fixture only");
    await blank.click();
    assert.equal(await count(), 2);
    assert.equal(await page.evaluate(() => window.profileTest.avatars), 0);
    await source.fill("先改再还原");
    await source.fill("新签名");
    await blank.click();
    assert.equal(await count(), 2);
    const qq = config.locator("[name=QQ]");
    await qq.fill("no");
    await blank.click();
    await done(3);
    assert.equal(await config.locator(".config-submit p").textContent(), "请检查QQ是否正确");
    await qq.fill("456");
    await set("fail", true);
    await blank.click();
    await done(4);
    await set("fail", false);
    await blank.click();
    await done(5);
    await blank.click();
    assert.equal(await count(), 5);

    await set("hold", true);
    await source.fill("版本一");
    await blank.click();
    await blank.click();
    assert.equal(await count(), 6);
    await source.fill("版本二");
    await blank.click();
    assert.equal(await count(), 6);
    await set("hold", false);
    await page.evaluate(() => window.profileTest.finish());
    await done(7);
    assert.equal(await page.evaluate(() => window.profileTest.calls.at(-1).signature), "版本二");
    await blank.click();
    assert.equal(await count(), 7);
    console.log(
      "profile-autosave: native submit, editor selections, retries, concurrent changes and independent controls passed"
    );
  } finally {
    await context.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
