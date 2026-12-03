// Actual MV3 against intercepted, synthetic CC98 pages and API. No live transfers.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const root = path.resolve(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3-chrome-store"));
const output = process.argv[3];
const direct = "https://www.cc98.org";
const api = "https://api.cc98.org";
const vpn =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const vpnApi =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421f1e748d22433310830079bab";
const transferPath = "/usercenter/transferwealth";
const id = 6370001;
const self = 12345;
const displayName = "测试用户";
const reasons = ["离线整帖赠米验证", "离线余额赠米验证", "离线部分成功验证"];
const authors = [
  5010,
  5011,
  5012,
  5011,
  5901,
  5902,
  self,
  5013,
  5014,
  5015,
  5016,
  5017,
  5018,
  5019,
  5020,
  5021,
  5022
];
const nameOf = (uid) => (uid === self ? displayName : `米友${uid}`);
const posts = authors.map((userId, index) => ({
  id: id * 100 + index,
  topicId: id,
  floor: index + 1,
  userId,
  userName: "旧名" + userId,
  isAnonymous: index === 4,
  isDeleted: index === 5,
  isMe: userId === self,
  content: "仅供离线测试",
  contentType: 0
}));

const form = `<div class="user-center-transfer-wealth"><h2>转账</h2>
  <form data-native-submits="0">
    <div class="transfer-wealth-input"><p>收款人</p><input name="user-names" type="text"></div>
    <div class="transfer-wealth-input"><p>金额</p><input name="wealth" type="text"></div>
    <div class="transfer-wealth-input"><p>理由</p><input name="reason" type="text"></div>
    <button type="submit">转账</button>
  </form>
  <p class="transfer-wealth-info"></p>
  <div class="transfer-records"><h2>转账记录</h2></div>
</div>`;

async function specimen() {
  const fixture = await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8");
  return (
    fixture
      .replace(
        /<section class="user-center-exact">.*?<\/section>/,
        `<section class="user-center-exact">${form}</section>`
      )
      .replace(
        /<header class="topBar">.*?<\/header>/,
        `<header class="topBar"><div class="topBarRight"><div class="topBarUserInfo"><a href="/user/id/${self}"><span class="topBarUserName">${displayName}</span></a></div></div></header>`
      )
      .split("  <script>")[0] +
    `<script>
      const form = document.querySelector(".user-center-transfer-wealth form");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        form.dataset.nativeSubmits = String(1 + Number(form.dataset.nativeSubmits));
      });
      document.querySelector(".topBarUserName").__reactFiber$fixture = {
        stateNode: {
          handleMouseEvent() {}, logOff() {},
          props: { userInfo: { id: ${self}, name: "${displayName}" } }
        }
      };
    </script></body></html>`
  );
}

function isKeyword(request, pathname) {
  return request instanceof URL && request.pathname.toLowerCase() === pathname;
}

async function openDialog(page, url) {
  await page.goto(url);
  const native = page.locator("#cc98-comfort-app .user-center-transfer-wealth > form");
  const names = native.locator('input[name="user-names"]');
  const launcher = native.getByRole("button", { name: "批量赠米", exact: true });
  await launcher.waitFor();
  assert.equal(await launcher.evaluate((button) => button.getAttribute("type")), "button");
  await names.fill("保留这个收款人");
  await native.locator('input[name="wealth"]').fill("23");
  await native.locator('input[name="reason"]').fill("原生表单草稿");
  await launcher.click();
  const dialog = page.getByRole("dialog", { name: "批量赠米", exact: true });
  await dialog.waitFor();
  return { dialog, native, names };
}

async function fillPlan(dialog, { topic, topicHintId, scope, mode, value, repeat, reason, count }) {
  await dialog.getByLabel("帖子 ID 或链接").fill(topic);
  if (topicHintId) await dialog.getByText("已识别帖子 #" + topicHintId, { exact: true }).waitFor();
  await dialog.getByLabel("收款范围").selectOption(scope);
  if (count != null) await dialog.getByLabel("人数").fill(String(count));
  await dialog.getByLabel("金额口径").selectOption(mode);
  await dialog.getByLabel("每笔金额").fill(String(value));
  if (repeat) await dialog.getByLabel("允许重复赠送").check();
  assert.equal(await dialog.getByLabel("包含主楼").isChecked(), false);
  await dialog.getByLabel("转账理由").fill(reason);
  await dialog.getByRole("button", { name: "预览发放名单" }).click();
  const reviewed = dialog.getByRole("checkbox", { name: "我已核对收款人和总扣除额" });
  const confirm = dialog.getByRole("button", { name: "确认发放" });
  await reviewed.waitFor();
  assert.equal(await reviewed.isChecked(), false);
  assert.equal(await confirm.isDisabled(), true);
  return { reviewed, confirm };
}

function assertAmount(summary, label, value) {
  assert.match(
    summary.replace(/[,，\u00a0\u202f\s]/g, ""),
    new RegExp(`${label}[^0-9]{0,9}${value}(?![0-9])`),
    summary
  );
}

async function assertReceiptButtons(controls, writes, count) {
  assert.equal(writes.length, count, "creating and reviewing a preview cannot initiate a transfer");
  await controls.reviewed.check();
  assert.equal(await controls.confirm.isEnabled(), true);
  assert.equal(writes.length, count, "checking the review box still cannot initiate a transfer");
  await controls.confirm.click();
}

async function main() {
  if (output) await fs.mkdir(output, { recursive: true });
  const pageHtml = await specimen();
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1440, height: 920 },
    reducedMotion: "reduce"
  });
  const writes = [];
  const offsets = [];
  const checkedIds = [];
  const faults = [];
  let balance = 5000;
  let partial = false;
  let putCountInFlight = 0;
  const settings = { enabled: true, themeStyle: "modern", themeMode: "dark" };
  try {
    await context.setOffline(true);
    await context.addInitScript(
      ({ direct, vpn, self, displayName }) => {
        const proxied = location.href.startsWith(vpn + "/");
        if (location.origin !== direct && !proxied) return;
        const prefix = proxied ? "__17_" : "";
        if (proxied) localStorage.setItem("__vpn_www.cc98.org", '{"uuid":17}');
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const encode = (value) => btoa(JSON.stringify(value)).replace(/=/g, "");
        const token =
          encode({ alg: "none" }) + "." + encode({ sub: String(self), exp }) + ".fixture";
        localStorage.setItem(prefix + "accessToken", "str-Bearer " + token);
        localStorage.setItem(prefix + "accessToken_expirationTime", String(exp));
        localStorage.setItem(
          prefix + "userInfo",
          "obj-" + JSON.stringify({ id: self, name: displayName })
        );
      },
      { direct, vpn, self, displayName }
    );
    await context.route(/^https?:\/\//, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const isVpn = request.url().startsWith(vpnApi + "/");
      const apiRequest = isVpn
        ? new URL(request.url().slice(vpnApi.length), api)
        : url.origin === api
          ? url
          : null;
      const headers = {
        "Access-Control-Allow-Origin": direct,
        "Access-Control-Allow-Headers": "authorization,content-type",
        "Access-Control-Allow-Methods": "GET,PUT,OPTIONS"
      };
      if (apiRequest && method === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (apiRequest) {
        const privateEndpoint = /^\/me(?:\/|$)/.test(apiRequest.pathname);
        if (privateEndpoint && !/^Bearer\s+\S+/.test(request.headers().authorization || "")) {
          faults.push("private endpoint missing fixture bearer");
          return route.fulfill({ status: 401, headers });
        }
        if (isKeyword(apiRequest, "/me") && method === "GET")
          return route.fulfill({ headers, json: { id: self, name: displayName, wealth: balance } });
        if (isKeyword(apiRequest, "/topic/" + id) && method === "GET")
          return route.fulfill({
            headers,
            json: { id, title: "合成赠米主题", replyCount: posts.length - 1 }
          });
        if (isKeyword(apiRequest, "/topic/" + id + "/post") && method === "GET") {
          const from = Number(apiRequest.searchParams.get("from"));
          const size = Number(apiRequest.searchParams.get("size"));
          offsets.push([from, size]);
          return route.fulfill({ headers, json: posts.slice(from, from + size) });
        }
        if (
          (isKeyword(apiRequest, "/user") || isKeyword(apiRequest, "/user/basic")) &&
          method === "GET"
        ) {
          const uids = apiRequest.searchParams.getAll("id").map(Number);
          checkedIds.push(...uids);
          return route.fulfill({
            headers,
            json: uids.map((uid) => ({ id: uid, name: nameOf(uid) }))
          });
        }
        if (isKeyword(apiRequest, "/me/transfer-wealth") && method === "PUT") {
          const body = request.postDataJSON();
          writes.push({ body, isVpn });
          if (++putCountInFlight > 1) faults.push("simultaneous transfer batches");
          if (body.userNames.length > 10 || new Set(body.userNames).size !== body.userNames.length)
            faults.push("unsupported recipient batch");
          const names = partial ? body.userNames.slice(0, 1) : body.userNames.toReversed();
          balance -= names.length * body.wealth;
          try {
            return await route.fulfill({ headers, json: names });
          } finally {
            putCountInFlight--;
          }
        }
      }
      if (!["GET", "HEAD"].includes(method))
        faults.push("unexpected write: " + method + " " + url.pathname);
      if (request.url() === direct + transferPath || request.url() === vpn + transferPath)
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: pageHtml });
      if (url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      return route.abort();
    });

    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(
      ({ settings, self, displayName }) =>
        chrome.storage.local.set({
          cc98ComfortSettings: settings,
          "cc98RebornOpenIdBinding:v1": {
            bound: true,
            userId: String(self),
            userName: displayName,
            boundAt: Date.now()
          },
          "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
        }),
      { settings, self, displayName }
    );
    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(18000);
    page.on("pageerror", (error) => faults.push(error.message));
    const first = await openDialog(page, direct + transferPath);
    const full = await fillPlan(first.dialog, {
      topic: `【版面】标题 ${direct}/topic/${id} 复制本链接到浏览器或者打开【CC98】微信小程序查看~`,
      topicHintId: id,
      scope: "all",
      mode: "net",
      value: 100,
      repeat: true,
      reason: reasons[0]
    });
    const plan = await first.dialog.innerText();
    assertAmount(plan, "总扣除(?:额)?", 1443);
    assert.match(plan, /合成赠米主题/);
    assert.match(plan, /#2 米友5011/);
    assert.doesNotMatch(plan, /旧名/);
    const darkContrast = await first.dialog
      .locator(".cc98-bulk-gift-batches h4")
      .first()
      .evaluate((header) => {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext("2d");
        function luma(color) {
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => {
            const v = value / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const fg = luma(getComputedStyle(header).color);
        const bg = luma(getComputedStyle(header.closest("dialog")).backgroundColor);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      });
    assert.ok(darkContrast >= 4.5, "dark batch heading contrast: " + darkContrast);
    assert.deepEqual(offsets, [
      [0, 10],
      [10, 10]
    ]);
    assert.ok(!checkedIds.some((uid) => [self, 5010, 5901, 5902].includes(uid)));
    if (output)
      await first.dialog.screenshot({ path: path.join(output, "preview-reborn-dark.png") });
    await full.reviewed.evaluate((field) => {
      field.checked = false;
      field.click();
      field.checked = true;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.equal(await full.confirm.isDisabled(), true, "script-generated approval must not count");
    await full.confirm.evaluate((button) =>
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
    );
    assert.equal(writes.length, 0);
    await full.reviewed.evaluate((field) => {
      field.checked = false;
    });
    await full.reviewed.check();
    assert.equal(await full.confirm.isEnabled(), true);
    await full.confirm.evaluate((button) => button.click());
    assert.equal(
      await full.confirm.isEnabled(),
      true,
      "a synthetic send click must not start execution"
    );
    assert.equal(writes.length, 0);
    await full.confirm.click();
    await first.dialog
      .getByText(/发放完成/)
      .first()
      .waitFor();
    assert.equal(balance, 5000 - 1443);
    assert.ok(writes.length > 1);
    assert.deepEqual(
      writes.flatMap(({ body }) => body.userNames).sort(),
      [5011, 5011, 5012, 5013, 5014, 5015, 5016, 5017, 5018, 5019, 5020, 5021, 5022]
        .map(nameOf)
        .sort()
    );
    assert.ok(
      writes.every(({ body, isVpn }) => !isVpn && body.wealth === 111 && body.reason === reasons[0])
    );
    assert.equal(await first.names.inputValue(), "保留这个收款人");
    assert.equal(await first.native.locator('input[name="wealth"]').inputValue(), "23");
    assert.equal(await first.native.locator('input[name="reason"]').inputValue(), "原生表单草稿");
    assert.equal(await first.native.getAttribute("data-native-submits"), "0");
    const fullBatches = writes.length;

    // The same account and binding go through the isolated WebVPN storage partition.
    await page.goto("about:blank");
    balance = 205;
    await worker.evaluate(
      (settings) => chrome.storage.local.set({ cc98ComfortSettings: settings }),
      {
        ...settings,
        themeStyle: "ascii",
        themeMode: "light"
      }
    );
    await page.setViewportSize({ width: 390, height: 820 });
    const second = await openDialog(page, vpn + transferPath);
    const budget = await fillPlan(second.dialog, {
      topic: String(id),
      scope: "budget",
      mode: "gross",
      value: 100,
      reason: reasons[1]
    });
    const box = await second.dialog.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 820,
      JSON.stringify(box)
    );
    assertAmount(await second.dialog.innerText(), "总扣除(?:额)?", 200);
    const corners = await second.dialog.evaluate((dialog) =>
      [
        dialog,
        ...dialog.querySelectorAll(".cc98-bulk-gift-amounts > div, .cc98-bulk-gift-batches, button")
      ].map((node) => getComputedStyle(node).borderTopLeftRadius)
    );
    assert.ok(corners.length > 6);
    assert.ok(
      corners.every((radius) => radius === "0px"),
      "ASCII: " + corners.join(", ")
    );
    if (output)
      await second.dialog.screenshot({ path: path.join(output, "preview-ascii-light-narrow.png") });
    await assertReceiptButtons(budget, writes, fullBatches);
    await second.dialog
      .getByText(/发放完成/)
      .first()
      .waitFor();
    assert.deepEqual(writes.slice(fullBatches), [
      {
        isVpn: true,
        body: { userNames: [nameOf(5011), nameOf(5012)], wealth: 100, reason: reasons[1] }
      }
    ]);
    assert.equal(balance, 5);

    await page.goto("about:blank");
    balance = 5000;
    partial = true;
    await page.setViewportSize({ width: 1440, height: 920 });
    const third = await openDialog(page, direct + transferPath);
    const initialWrites = writes.length;
    const count = await fillPlan(third.dialog, {
      topic: String(id),
      scope: "first",
      mode: "gross",
      value: 160,
      count: 11,
      reason: reasons[2]
    });
    assertAmount(await third.dialog.innerText(), "总扣除(?:额)?", 1760);
    await assertReceiptButtons(count, writes, initialWrites);
    await third.dialog
      .getByText(/发放未全部完成/)
      .first()
      .waitFor();
    await page.waitForTimeout(1000);
    assert.equal(writes.length, initialWrites + 1, "a partial result must stop later batches");
    assert.equal(balance, 4840, "only the recipient on the success receipt was debited");
    assert.deepEqual(faults, []);
    console.log(
      "Bulk gift: offline MV3 verified preview-only reads, no implicit transfers, fee math, repeated recipients, safe batches, WebVPN balance limit, unchanged manual form, and partial-result stop."
    );
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
