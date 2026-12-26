// The forum reuses a tab-local responseState when there are no new notifications.
// A reload alone must not restore replies that belonged to the previous account.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const ext = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const direct = "https://www.cc98.org";
const vpn =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const first = { id: 12001, name: "测试甲" };
const second = { id: 12002, name: "测试乙" };

function responseState({ name }) {
  return (
    "obj-" + JSON.stringify({ data: [{ topicTitle: name + "的主题" }], from: 1, totalPage: 1 })
  );
}

function messages(profile, directVisit) {
  return `<!doctype html><meta charset="utf-8"><title>我的消息 - CC98论坛</title>
    <div id="root">
      <header class="topBar"><div class="topBarRight"><div class="topBarUserInfo">
        <div class="topBarUserName">${profile.name}</div>
      </div></div></header>
      <div class="message-root"><div class="message"><div class="message-title">我的消息</div>
        <div class="message-content">
          <div class="message-nav"><a class="active" href="/message/response">回复我的</a></div>
          <div class="message-right"><div class="message-response">
            <div class="message-response-box"><div class="message-response-box-middle">
              <div class="message-response-box-middle-content"><article></article></div>
            </div></div>
          </div></div>
        </div>
      </div></div>
    </div>
    <script>
      document.querySelector(".topBarUserName").__reactFiber$fixture = {
        stateNode: { handleMouseEvent(){}, logOff(){}, props: { showCardUser:true, userInfo:${JSON.stringify(profile)} } }
      };
      let state = ${JSON.stringify(responseState(profile))};
      if (${directVisit}) {
        const cached = sessionStorage.getItem("responseState");
        if (cached) state = cached;
        else sessionStorage.setItem("responseState", state);
      }
      window.firstReply = JSON.parse(state.slice(4)).data[0].topicTitle;
      document.querySelector(".message-response article").textContent =
        "同学在《" + window.firstReply + "》中回复了你。";
    </script>`;
}

async function verify(context, worker, base, legacy = false) {
  const url = base + "/message/response";
  const login = base + "/logOn";
  const page = await context.newPage();
  const other = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(6000);
  const html = "text/html; charset=utf-8";
  const visits = [];
  let current = legacy ? second : first;
  await page.route(url, async (route) => {
    visits.push(current.id);
    await worker.evaluate(
      ({ id, name }) =>
        chrome.storage.local.set({
          "cc98RebornOpenIdBinding:v1": { bound: true, userId: String(id), userName: name }
        }),
      current
    );
    await route.fulfill({ contentType: html, body: messages(current, base === direct) });
  });
  const loginPage = (route) => route.fulfill({ contentType: html, body: "<p>登录</p>" });
  const keep = { draft: "unrelated" };
  if (base === vpn) {
    keep.responseState = "other-app";
    keep.__9_responseState = responseState({ name: "另一租户" });
  }
  const setUser = (user) =>
    other.evaluate((profile) => {
      const gateway = location.hostname === "webvpn.zju.edu.cn";
      if (gateway) localStorage.setItem("__vpn_www.cc98.org", '{"uuid":5}');
      localStorage.setItem(gateway ? "__5_userInfo" : "userInfo", "obj-" + JSON.stringify(profile));
    }, user);

  if (legacy) {
    // Upgrade path: this tab already has an unowned A cache but is now signed in as B.
    await page.route(login, loginPage);
    await page.goto(login);
    await page.evaluate(
      ({ profile, stale, keep }) => {
        Object.assign(sessionStorage, keep, { responseState: stale });
        localStorage.setItem("userInfo", "obj-" + JSON.stringify(profile));
      },
      { profile: current, stale: responseState(first), keep }
    );
  } else {
    await other.route(login, loginPage);
    await other.goto(login);
    await setUser(first);
  }
  await page.goto(url);
  const list = page.locator('#cc98-comfort-app[data-page-kind="message"] .message-response');
  if (!legacy) {
    const previous = list.getByText(first.name + "的主题");
    await previous.waitFor();
    const peers =
      base === direct ? { atState: responseState(first), systemState: responseState(first) } : {};
    await page.evaluate(
      (seed) => {
        Object.assign(sessionStorage, seed);
      },
      { ...keep, ...peers }
    );
    await setUser({ ...first, postCount: 5 });
    if (base === vpn) {
      // A different WebVPN site must not invalidate CC98's message list.
      await other.evaluate(() =>
        localStorage.setItem("userInfo", 'obj-{"id":99,"name":"其他网站"}')
      );
    }
    await page.waitForLoadState("networkidle");
    assert.deepEqual(visits, [first.id], "A profile update must not refresh the message list");
    assert(await previous.isVisible());
    if (base === direct) {
      for (const [key, value] of Object.entries({
        ...peers,
        responseState: responseState(first)
      })) {
        assert.equal(
          await page.evaluate((key) => sessionStorage.getItem(key), key),
          value,
          `A same-UID profile update must preserve ${key}`
        );
      }
      // A pending notification callback can write A's results after the switch,
      // just before the new page commits. Reproduce it deterministically.
      await page.evaluate(() => {
        const stale = sessionStorage.getItem("responseState");
        window.addEventListener("pagehide", () => sessionStorage.setItem("responseState", stale), {
          once: true
        });
      });
    }

    current = second;
    await Promise.all([
      page.waitForEvent("domcontentloaded"),
      setUser(second).then(() => page.bringToFront())
    ]);
  }
  assert.equal(
    await page.evaluate(() => window.firstReply),
    second.name + "的主题",
    "The old cache must be discarded before the native app's first render"
  );
  await list.getByText(second.name + "的主题").waitFor();
  await page.waitForLoadState("networkidle");
  assert.equal(await page.getByText(first.name + "的主题").count(), 0);
  assert.deepEqual(visits, legacy ? [second.id] : [first.id, second.id], "No reload loops");
  const expected =
    base === direct
      ? { ...keep, responseState: responseState(second), atState: null, systemState: null }
      : keep;
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(await page.evaluate((key) => sessionStorage.getItem(key), key), value, key);
  }
  assert.equal(page.url(), url);
  assert.deepEqual(errors, []);
  await other.close();
  await page.close();
}

async function main() {
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: await executable(),
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + ext, "--disable-extensions-except=" + ext]
  });
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) =>
      route.request().url().startsWith("chrome-extension:") ? route.continue() : route.abort()
    );
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: { enabled: true, rebuildUi: true, themeMode: "dark" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    await verify(context, worker, direct, true);
    for (const base of [direct, vpn]) await verify(context, worker, base);
    console.log(
      "Message account isolation: legacy cache, direct and WebVPN cross-tab switches passed."
    );
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
