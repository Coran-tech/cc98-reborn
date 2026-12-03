// Real MV3, synthetic same-account forum and transport. No real account or signup writes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");
const origin = "https://www.cc98.org";
const vpn =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const vpnApi =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421f1e748d22433310830079bab";
const extension = path.resolve(
  process.argv[2] || path.join(__dirname, "../dist/chrome-mv3-chrome-store")
);
const output = process.argv[3];
const pageSelector = ".cc98-rebuild-signin-page";
const settingsKey = "cc98ComfortSettings";
const bindingKey = "cc98RebornOpenIdBinding:v1";
const prefKey = "cc98RebornAutoSignIn:v1:";
const account = (uid) => ({
  bound: true,
  uid: String(uid),
  userId: String(uid),
  userName: "合成账号"
});
const result =
  '<div class="row">你已经连续签到了463天</div><div class="row">上次签到时间是2026-12-02 10:10:25</div><div class="row">获得财富值1048</div>';

function fixture(base, uid, signed, home = false) {
  const header =
    '<div class="headerShell headerShell-mainPage"><div class="header"></div><div class="topBar-mainPage"><div class="topBarRow"><div class="topBarRight"><div class="topBarUserInfo"><a class="topBarUserCenter-mainPage" href="' +
    base +
    "/user/id/" +
    uid +
    '"><span class="topBarUserName">合成账号</span></a></div></div></div></div></div>';
  const rewards = Array.from(
    { length: 5 },
    (_, i) =>
      '<div class="row">第 ' +
      (i + 1) +
      (i === 4 ? " 天及以后：" : " 天：") +
      (600 + i * 100) +
      " 到 " +
      (1200 + i * 200) +
      " 论坛财富值</div>"
  ).join("");
  const days = Array.from({ length: 31 }, (_, i) => {
    let tag = "&nbsp;",
      cls = "",
      checked = "";
    if (i === 0 || (i === 1 && signed)) {
      tag = i === 0 ? "+1427" : "+1048";
      checked = " cc98-calendar-cell-checked";
    }
    if (i === 1 && !signed) {
      tag = "未";
      cls = " calendar-not-signin-tag";
    }
    return (
      '<div class="cc98-calendar-cell' +
      checked +
      '">' +
      (i + 1) +
      '<div class="cc98-signin-info calendar-tag' +
      cls +
      '">' +
      tag +
      "</div></div>"
    );
  }).join("");
  const current = signed
    ? result
    : '<div class="row">你今天还未签到</div><div style="margin-top:1.5rem"><div class="ubb-editor"></div><div class="row" style="margin-bottom:1.25rem"><button id="post-topic-button" class="button blue">签到</button></div></div>';
  const calendar =
    '<div style="min-height:700px;margin-top:40px"><div class="cc98-calendar-header">补签卡：4张<div><button class="ant-btn" id="makeup">补签一次</button></div></div><div class="cc98-calendar-picker"><input class="ant-input" aria-label="选择月份" value="2026-12"><div class="ant-btn-group"><button class="ant-btn" id="prev">上月</button><button class="ant-btn" id="next" disabled>下月</button></div><div class="cc98-calendar-picker-info">可追溯范围：2016年06月 - 2026年12月</div></div><div class="cc98-calendar"><div class="cc98-calendar-header" style="display:grid">' +
    Array.from("一二三四五六日", (d) => "<div>周" + d + "</div>").join("") +
    '</div><div class="cc98-calendar-body">' +
    days +
    "</div></div></div>";
  const body = home
    ? '<div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div></div></div>'
    : '<div class="sign-in"><div class="row">论坛签到</div><div class="row">每个用户每天可以签到一次，并获得论坛财富值奖励。</div><div class="column">' +
      rewards +
      '</div><div id="native-sign-state"' +
      (signed ? "" : ' class="column"') +
      ">" +
      current +
      "</div>" +
      calendar +
      "</div>";
  return (
    '<!doctype html><html><head><meta charset="utf-8"><title>CC98 论坛</title><style>.row{display:flex}.column{display:flex;flex-direction:column}.header{min-height:30px}.sign-in{width:1140px;background:#fff;padding:2rem}.cc98-calendar-header,.cc98-calendar-picker,.cc98-calendar{border:1px solid #ddd;padding:16px}</style></head><body><div id="root">' +
    header +
    '<div class="main-container">' +
    body +
    '</div></div><script>document.querySelector(".topBarUserName").__reactFiber$fixture={stateNode:{handleMouseEvent(){},logOff(){},props:{userInfo:{id:' +
    JSON.stringify(uid) +
    ',name:"合成账号"}}}};const s=document.querySelector("#native-sign-state");const b=document.querySelector("#post-topic-button");if(b)b.onclick=()=>{s.className="";s.innerHTML=' +
    JSON.stringify(result) +
    '};const prev=document.querySelector("#prev");if(prev)prev.onclick=()=>{document.querySelector("input[aria-label=选择月份]").value="2026-11";document.querySelector("#next").disabled=false};const next=document.querySelector("#next");if(next)next.onclick=()=>{document.querySelector("input[aria-label=选择月份]").value="2026-12";next.disabled=true};const makeup=document.querySelector("#makeup");if(makeup)makeup.onclick=()=>{makeup.parentElement.parentElement.firstChild.textContent="补签卡：3张"};</script></body></html>'
  );
}

async function main() {
  if (output) fs.mkdirSync(output, { recursive: true });
  const context = await chromium.launchPersistentContext("", {
    executablePath: await executable(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ],
    viewport: { width: 1360, height: 900 }
  });
  const signed = new Set(),
    requests = [],
    unexpectedPosts = [];
  try {
    await context.setOffline(true);
    await context.addInitScript(
      ({ origin, vpn }) => {
        if (location.origin !== origin && !location.href.startsWith(vpn + "/")) return;
        const uid = new URL(location.href).searchParams.get("uid") || "51001";
        const tokenPart = (value) => btoa(JSON.stringify(value)).replace(/=/g, "");
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const token = tokenPart({ alg: "none" }) + "." + tokenPart({ sub: uid, exp }) + ".fixture";
        const prefix = location.href.startsWith(vpn + "/") ? "__17_" : "";
        if (prefix) localStorage.setItem("__vpn_www.cc98.org", '{"uuid":17}');
        localStorage.setItem(prefix + "accessToken", "str-Bearer " + token);
        localStorage.setItem(prefix + "accessToken_expirationTime", String(exp));
        localStorage.setItem(
          prefix + "userInfo",
          "obj-" + JSON.stringify({ id: uid, name: "合成账号" })
        );
      },
      { origin, vpn }
    );
    await context.route(/^https?:\/\//, async (route) => {
      const request = route.request(),
        url = request.url(),
        target = new URL(url);
      if (url === "https://api.cc98.org/me/signin" || url === vpnApi + "/me/signin") {
        const cors = {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Headers": "authorization,content-type",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
        };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        const authorization = request.headers().authorization || "";
        const claims = JSON.parse(Buffer.from(authorization.split(".")[1], "base64").toString());
        requests.push({ method: request.method(), uid: claims.sub, vpn: url.startsWith(vpnApi) });
        if (request.method() === "POST") {
          assert.equal(request.postData(), '""');
          signed.add(claims.sub);
        }
        return route.fulfill({ headers: cors, json: { hasSignedInToday: signed.has(claims.sub) } });
      }
      const base = url.startsWith(vpn + "/") ? vpn : target.origin === origin ? origin : null;
      const match = base && /^\/(signin)?\/?(?:\?.*)?$/i.test(url.slice(base.length));
      if (request.isNavigationRequest() && match) {
        const uid = target.searchParams.get("uid") || "51001";
        return route.fulfill({
          contentType: "text/html",
          body: fixture(base, uid, signed.has(uid), !target.pathname.endsWith("/signin"))
        });
      }
      if (request.method() === "POST") unexpectedPosts.push(url);
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const set = (values) => worker.evaluate((items) => chrome.storage.local.set(items), values);
    await set({
      [settingsKey]: { enabled: true, rebuildUi: true, themeStyle: "modern", themeMode: "dark" },
      [bindingKey]: account(51001)
    });
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(origin + "/signin");
    const app = page.locator(pageSelector);
    const toggle = app.getByRole("switch", { name: "打开论坛时自动签到" });
    await toggle.waitFor();
    await page.waitForFunction(
      () => !document.querySelector(".cc98-rebuild-auto-signin input")?.disabled
    );
    assert.equal(await toggle.isChecked(), false);
    assert.equal(await page.getByText("正在等待页面内容", { exact: true }).count(), 0);
    const rules = app.locator("details.cc98-rebuild-signin-rules");
    assert.equal(await rules.evaluate((el) => el.open), false);
    await rules.locator("summary").click();
    assert.equal(await rules.locator("dd").count(), 5);
    assert.equal(await rules.locator("dd").last().innerText(), "1000 到 2000 论坛财富值");
    await rules.locator("summary").click();
    assert.equal(await app.getByRole("button", { name: "下月" }).isDisabled(), true);
    await app.getByRole("button", { name: "上月" }).click();
    assert.equal(await app.getByRole("textbox", { name: "选择月份" }).inputValue(), "2026-11");
    await app.getByRole("button", { name: "下月" }).click();
    assert.equal(await app.getByRole("textbox", { name: "选择月份" }).inputValue(), "2026-12");
    const blank = app.locator(".cc98-rebuild-signin-empty-tag").first();
    assert.equal(await blank.evaluate((el) => getComputedStyle(el).visibility), "hidden");
    await app.locator("#post-topic-button").click();
    await app.locator(".cc98-rebuild-signin-result").waitFor();
    await app.getByRole("button", { name: "补签一次" }).click();
    assert.match(await app.locator(".cc98-rebuild-signin-calendar").innerText(), /补签卡：3张/);
    assert.deepEqual(requests, []);
    if (output) await app.screenshot({ path: path.join(output, "signin-reborn-dark.png") });

    await page.reload();
    await toggle.check();
    await app.getByText("今天已自动签到").waitFor();
    assert.deepEqual(
      requests.map((item) => item.method),
      ["GET", "POST", "GET"]
    );
    await app.getByRole("button", { name: "刷新记录" }).click();
    await app.locator(".cc98-rebuild-signin-result").waitFor();
    assert.deepEqual(
      requests.map((item) => item.method),
      ["GET", "POST", "GET"]
    );
    await set({
      [settingsKey]: { enabled: true, rebuildUi: true, themeStyle: "ascii", themeMode: "light" }
    });
    await page.setViewportSize({ width: 390, height: 850 });
    await page.waitForFunction(() => document.documentElement.dataset.cc98ComfortStyle === "ascii");
    const grid = app.locator(".cc98-calendar");
    assert.equal(await grid.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    assert.equal(
      await app
        .locator(".cc98-calendar-cell")
        .first()
        .evaluate((el) => getComputedStyle(el).borderRadius),
      "0px"
    );
    if (output) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({
        path: path.join(output, "signin-ascii-light-narrow.png"),
        fullPage: true
      });
    }

    // Detach the first account before switching the extension binding.
    await page.goto("about:blank");
    await set({ [bindingKey]: account(51002), [prefKey + "51002"]: true });
    await page.goto(vpn + "/?uid=51002");
    await page.bringToFront();
    await page.waitForFunction(() => document.documentElement.classList.contains("cc98-comfort"));
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("WebVPN automatic sign-in did not complete")),
        12000
      );
      const timer = setInterval(() => {
        if (requests.filter((item) => item.uid === "51002").length < 3) return;
        clearTimeout(timeout);
        clearInterval(timer);
        resolve();
      }, 100);
      timeout.unref();
      timer.unref();
    });
    assert.deepEqual(
      requests.filter((item) => item.uid === "51002").map((item) => [item.method, item.vpn]),
      [
        ["GET", true],
        ["POST", true],
        ["GET", true]
      ]
    );
    assert.deepEqual(unexpectedPosts, []);
    console.log(
      "Sign-in layout, native controls, default-off auto sign-in, daily dedupe, account isolation and direct/WebVPN signed flow passed."
    );
  } finally {
    await context.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
