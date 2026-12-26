const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const direct = "https://www.cc98.org";
const vpn =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const account = {
  id: 12345,
  name: "测试用户",
  postCount: 123456,
  followCount: 0,
  fanCount: 16,
  popularity: -3
};
const routes = ["/usercenter/myposts", "/usercenter/myfollowings", "/usercenter/myfans"];

// Native ConfigAvatar's controls and ConfigSignature are mounted in one SPA commit.
const config =
  '<div class="user-center-config"><div><h2>修改头像</h2>' +
  '<div class="user-center-config-avatar"><img src="/avatar.svg" width="240" height="240"><div>' +
  '<button id="chooseDefaultAvatar">选择论坛头像</button><div><input type="file" id="uploadAvatar" hidden>' +
  '<label for="uploadAvatar"><p>选择本地图片</p></label><p></p><button class="config-submit-button" style="display:none">提交</button></div></div>' +
  '<div class="user-center-config-avatar-preview" style="z-index:-1"><div><canvas></canvas><div id="selector"></div>' +
  '<div id="cover"></div><span id="resize"></span></div><img></div><div></div><div style="display:none"></div></div></div><hr>' +
  '<div><h2>修改签名档</h2><div class="user-center-config-signature"><textarea id="signature">[b]签名[/b]</textarea></div></div></div>';

async function testConfig(page) {
  const router = page.locator("#cc98-comfort-app .user-center-router");
  await router.waitFor();
  const first = await router.evaluate(async (node, markup) => {
    history.pushState(null, "", "/usercenter/config");
    for (const link of document.querySelectorAll("#userCenterNavigation a")) {
      link.classList.toggle("user-center-navigation-active", link.pathname === location.pathname);
    }
    node.innerHTML = markup;
    await new Promise(requestAnimationFrame);
    const avatar = node.querySelector(".user-center-config-avatar");
    const img = avatar.querySelector("img").getBoundingClientRect();
    return {
      mode: avatar.dataset.avatarMode,
      width: img.width,
      height: img.height,
      toolbar: node.querySelectorAll(".cc98-profile-toolbar").length,
      signature: node.querySelector(".cc98-rebuild-dual-ubb-visual")?.textContent,
      source: node.querySelector("#signature").value
    };
  }, config);
  assert.deepEqual(
    first,
    { mode: "idle", width: 64, height: 64, toolbar: 1, signature: "签名", source: "[b]签名[/b]" },
    "first frame after switching tabs"
  );
  // Subsequent menu tests must target the new route, not the previous header
  // being replaced after the native page commit measured above.
  await page.waitForFunction(
    () => document.querySelector("#cc98-comfort-app")?.dataset.routeKey === location.href
  );
  await router.locator(".cc98-rebuild-dual-ubb-source").waitFor();
  assert.equal(await router.locator(".cc98-profile-toolbar").count(), 1);
}

async function main() {
  const dir = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: await executable(),
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + dir, "--disable-extensions-except=" + dir]
  });
  try {
    await context.setOffline(true);
    const skeleton = (await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8"))
      .split("  <script>")[0]
      .replace(
        '<span class="topBarUserName">测试用户</span>',
        '<div class="topBarUserInfo"><div class="topBarUserImg"><img src="/avatar.svg"></div><div class="topBarUserName">测试用户</div></div>'
      )
      .replace('<textarea id="native-profile-draft">个人主页草稿</textarea>', "");
    const markup =
      skeleton +
      '<script>const label = document.querySelector(".topBarUserName");label.__reactFiber$fixture = {stateNode:{handleMouseEvent(){},logOff(){},props:{showCardUser:true,userInfo:{id:12345,name:"测试用户"}}}};</script></body></html>';
    await context.addInitScript((profile) => {
      if (!["www.cc98.org", "webvpn.zju.edu.cn"].includes(location.hostname)) return;
      if (location.hostname === "webvpn.zju.edu.cn") {
        localStorage.setItem("__vpn_www.cc98.org", '{"uuid":5}');
        localStorage.setItem("__5_userInfo", "obj-" + JSON.stringify(profile));
        localStorage.setItem("userInfo", 'obj-{"id":99,"name":"其他网站","postCount":999}');
      } else localStorage.setItem("userInfo", "obj-" + JSON.stringify(profile));
    }, account);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.pathname.endsWith("/native-forum.css"))
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if (url.pathname.endsWith("/avatar.svg"))
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#698aa2"/><circle cx="55" cy="50" r="29" fill="#e1eddb"/></svg>'
        });
      if ([direct, vpn].some((base) => url.href.startsWith(base + "/usercenter")))
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: markup });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    const settings = (changes) =>
      worker.evaluate(
        (patch) =>
          chrome.storage.local.set({
            cc98ComfortSettings: {
              enabled: true,
              rebuildUi: true,
              themeStyle: "modern",
              themeMode: "dark",
              ...patch
            },
            "cc98RebornOpenIdBinding:v1": {
              bound: true,
              userId: "12345",
              userName: "测试用户",
              boundAt: Date.now()
            },
            "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
          }),
        changes
      );
    await settings({});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(6000);
    const menu = page.locator("#cc98-comfort-app .cc98-rebuild-account-stats:visible");
    const panel = menu.locator("..");
    const checkBounds = async (width, height) => {
      const box = await panel.boundingBox();
      assert(
        box &&
          box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= width &&
          box.y + box.height <= height,
        `Account menu outside ${width}x${height}: ${JSON.stringify(box)}`
      );
    };
    const open = async () => {
      await page.locator("#cc98-comfort-app .topBarUserImg").hover();
      await menu.waitFor();
      await menu.evaluate(async (n) => {
        await document.fonts.ready;
        await Promise.allSettled(
          n.parentElement.getAnimations().map((animation) => animation.finished)
        );
      });
    };
    const shot = async (name) => {
      if (process.env.CC98_PROFILE_PREVIEW)
        await page.screenshot({ path: path.join(process.env.CC98_PROFILE_PREVIEW, name + ".png") });
    };
    for (const [base, width, options, height = 880] of [
      [direct, 1360, {}],
      [direct, 843, {}, 934], // The account wraps to the left below the search bar.
      [direct, 360, {}, 550],
      [direct, 390, { themeStyle: "ascii" }],
      [direct, 1360, { themeMode: "light", stickyTopbar: false }],
      [vpn, 1360, {}]
    ]) {
      await settings(options);
      await page.setViewportSize({ width, height });
      await page.goto(base + "/usercenter");
      const sticky = options.stickyTopbar !== false;
      if (base === direct && sticky) {
        await testConfig(page);
        await shot("profile-" + width);
      }
      await open();
      await menu.getByText("123456", { exact: true }).waitFor();
      assert.deepEqual(await menu.locator("strong").allTextContents(), ["123456", "0", "16", "-3"]);
      assert.deepEqual(await menu.locator(":scope > * > span").allTextContents(), [
        "发帖数",
        "关注数",
        "粉丝数",
        "风评"
      ]);
      assert.deepEqual(
        await menu.locator("a").evaluateAll((links) => links.map((n) => n.href)),
        routes.map((p) => base + p)
      );
      await shot("menu-" + width + "-" + (sticky ? "top" : "nonsticky"));
      await checkBounds(width, height);
      const fits = await menu.evaluate((n) => {
        const r = n.getBoundingClientRect();
        return (
          r.left >= 0 &&
          r.right <= innerWidth &&
          [...n.children].every((el) => el.scrollWidth <= el.clientWidth + 1) &&
          [...n.querySelectorAll("strong")].every(
            (el) => el.offsetHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1
          )
        );
      });
      assert(fits, "visible stats fit " + width + "px");
      // A short viewport may need internal scrolling. Check reachability without logging out.
      await panel.getByRole("button", { name: "退出登录" }).click({ trial: true });
      if (base === direct && width === 1360 && sticky) {
        const change = async (v) =>
          page.evaluate((record) => {
            localStorage.setItem("userInfo", "obj-" + JSON.stringify(record));
            dispatchEvent(new StorageEvent("storage", { key: "userInfo" }));
          }, v);
        await change({ ...account, fanCount: null });
        assert.deepEqual(await menu.locator("strong").allTextContents(), [
          "123456",
          "0",
          "—",
          "-3"
        ]);
        await change({ id: 435, name: "用户乙", postCount: 93 });
        // A changed UID retires the entire old menu until the forum header agrees.
        const refresh = page.getByRole("button", { name: "刷新账号" });
        await refresh.waitFor();
        assert.equal(
          await page.locator("#cc98-comfort-app .cc98-rebuild-account-stats").count(),
          0
        );
        await change(account);
        await page.reload();
        await open();
        await menu.getByText("123456", { exact: true }).waitFor();
      }
      await menu.getByRole("link", { name: /粉丝数/ }).click();
      await page.waitForURL(base + "/usercenter/myfans");
      if (!sticky) {
        // The compact split-view menu must fit even when sticky navigation is off.
        await page.evaluate(() => {
          const root = document.documentElement;
          root.classList.add("cc98-topic-drawer-split", "cc98-topic-drawer-open");
          root.style.setProperty("--cc98-drawer-width", "1040px");
        });
        await open();
        await shot("menu-split-nonsticky");
        await checkBounds(320, height);
      }
    }
    for (const i of [0, 1]) {
      await open();
      await menu.locator("a").nth(i).press("Enter");
      await page.waitForURL(vpn + routes[i]);
    }
    await settings({ enabled: false });
    await page.locator("#cc98-comfort-app").waitFor({ state: "detached" });
    assert.equal(await page.locator(".cc98-rebuild-account-stats").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "Profile first paint and signed-in menu: direct, WebVPN, keyboard links, wrapped and short windows, narrow ASCII, non-sticky split view and account isolation passed."
    );
  } finally {
    await context.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
