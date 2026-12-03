const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.join(__dirname, "..");
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const profilePath = "/usercenter";
const favoritesPath = "/usercenter/myfavorites/order/2/group/9/1";
const transferPath = "/usercenter/transferwealth";
const stats = [
  ["性别", "男"],
  ["发帖数", "812"],
  ["财富值", "291304"],
  ["粉丝数", "15"],
  ["威望", "1"],
  ["风评", "9"],
  ["注册时间", "2025-08-27 23:01"],
  ["最后登录", "2026-11-30 03:09"]
];
const profile = `<div class="user-avatar">
  <img width="360" height="360" class="user-avatar-img" src="/avatar.svg" alt="头像">
  <div class="user-badge"><span>测试头衔</span></div>
</div>
<div class="user-profile">
  <div id="userId"><p>测试用户 <span>注册用户</span></p>
    <div class="row"><span class="ant-tag-has-color">收到的赞</span><span class="board-head-information">1954</span></div>
    <a href="/message/message"><button>私信</button></a>
  </div>
  <div id="userGenderAndBirthday">${stats
    .map(([label, value]) => `<p><span class="user-profile-info">${label}</span>${value}</p>`)
    .join("")}</div>
  <div class="user-description"><article><span class="fixture-signature-decoration" style="display:inline-block;padding:2px 8px;border:1px solid currentColor;border-radius:9px">签名测试</span></article></div>
</div>`;
const transfer = `<div class="user-center-transfer-wealth">
  <h2>转账</h2>
  <form><div class="transfer-wealth-input"><p>收款人</p><input name="user-names" type="text"></div>
    <div class="transfer-wealth-input"><p>金额</p><input type="text" name="wealth"></div>
    <div class="transfer-wealth-input"><p>理由</p><input type="text" name="reason"></div>
    <div class="transfer-wealth-input transfer-wealth-tips"><p>说明</p><ul>
      <li>转账手续费从转账金额中收取，因此对方实际收到的金额会少于您输入的金额。</li>
    </ul></div>
    <button type="submit">转账</button>
  </form>
  <p class="transfer-wealth-info"></p>
  <div class="transfer-records">
    <h2>转账记录</h2>
    <div class="transfer-record-filter">
      <div class="ant-select ant-select-enabled transfer-record-type">
        <div class="ant-select-selection ant-select-selection--single" role="combobox" tabindex="0" aria-haspopup="listbox" aria-expanded="false">
          <div class="ant-select-selection__rendered"><div class="ant-select-selection-selected-value">全部</div></div>
          <span class="ant-select-arrow" aria-hidden="true">⌄</span>
        </div>
      </div>
      <input class="transfer-record-username" type="text" name="record-username" placeholder="按对方用户名筛选（可空）">
      <button class="transfer-record-search" type="button">查询</button>
    </div>
    <p class="transfer-record-tip">暂无转账记录</p>
  </div>
</div>
<style>
  .user-center-body .user-center-router .user-center-transfer-wealth .transfer-records { margin-top:2.5rem; padding-top:1.5rem; }
  .user-center-body .user-center-router .user-center-transfer-wealth .transfer-record-filter { display:flex; align-items:center; margin-bottom:.5rem; }
  .user-center-body .user-center-router .user-center-transfer-wealth .transfer-record-type { width:7.5rem; flex-shrink:0; }
  .user-center-body .user-center-router .user-center-transfer-wealth .transfer-record-username { width:18rem; height:2rem; margin-left:1rem; }
  .user-center-body .user-center-router .user-center-transfer-wealth .transfer-record-search { height:2rem; min-width:4.5rem; margin-left:1rem; }
</style>
<script>
  const filter = document.querySelector(".transfer-record-filter");
  const username = filter.querySelector("input");
  const query = () => { document.querySelector(".transfer-record-tip").textContent = username.value || "暂无转账记录"; };
  filter.querySelector("button").addEventListener("click", query);
  username.addEventListener("keypress", (event) => { if (event.key === "Enter") query(); });
  const form = document.querySelector(".user-center-transfer-wealth form");
  form.dataset.submits = "0";
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    form.dataset.submits = String(Number(form.dataset.submits) + 1);
    // Stand in for React's form onSubmit. Never perform a network transfer.
    form.dataset.submittedNames = JSON.stringify([...new Set(form.elements["user-names"].value.trim().split(/\\s+/u))]);
    form.dataset.submittedAmount = form.elements["wealth"].value;
    form.dataset.submittedReason = form.elements["reason"].value;
  });
  form.addEventListener("input", (event) => {
    if (event.target.name === "user-names") form.dataset.lastRecipient = event.target.value;
    if (event.target.name === "user-names" || event.target.name === "wealth") {
      const names = [...new Set(form.elements["user-names"].value.trim().split(/\\s+/u).filter(Boolean))];
      const amount = Number(form.elements["wealth"].value);
      const net = amount - Math.max(Math.floor(amount * 0.1), 10);
      form.parentElement.querySelector(".transfer-wealth-info").textContent = names.length && amount >= 10
        ? "共将扣除" + amount * names.length + "个财富值，" + names.join("与") + "将" + (names.length > 1 ? "各" : "") + "收到" + net + "个财富值"
        : "";
    }
  });
</script>`;

const directoryUsers = [
  { id: 2110, name: "精确用户" },
  { id: 51, name: "甲联系人" },
  { id: 52, name: "2110优先" },
  { id: 53, name: "乙粉丝" }
];
const firstMatches = [
  ...Array.from({ length: 9 }, (_, i) => ({ id: 6000 + i, name: "2110同学" + i })),
  directoryUsers[2]
];
const moreMatches = [firstMatches[0], { id: 7000, name: "2110后页" }];

async function checkRecipientPicker(page, app, screenshotDir, searches) {
  const form = app.locator(".user-center-transfer-wealth form");
  const field = form.locator("input[name=user-names]");
  const picker = page.getByRole("listbox", { name: "选择收款人" });
  await field.click();
  for (const label of ["最近私信", "我的关注", "我的粉丝"])
    await picker.getByRole("group", { name: label }).waitFor();
  await field.press("Enter");
  await picker.waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "");
  assert.equal(await form.getAttribute("data-submits"), "0");

  await field.fill("已有甲 2110多余 已有乙");
  await field.evaluate((input) => {
    const caret = "已有甲 2110".length;
    input.setSelectionRange(caret, caret);
  });
  const options = picker.getByRole("option");
  await picker.getByRole("group", { name: "优先匹配" }).waitFor();
  assert.match(await options.nth(0).innerText(), /精确用户/);
  assert.match(await options.nth(1).innerText(), /2110优先/);
  assert.equal(await picker.locator("[aria-selected=true]").count(), 0);
  assert.deepEqual(searches, [0], "the recipient picker does not load extra pages on its own");
  if (screenshotDir)
    await picker.screenshot({ path: path.join(screenshotDir, "transfer-recipient.png") });
  await field.press("ArrowDown");
  await field.press("Enter");
  await picker.waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), "已有甲 精确用户 已有乙");
  assert.equal(await form.getAttribute("data-last-recipient"), "已有甲 精确用户 已有乙");

  await field.fill("已有甲 2110");
  await picker.getByText("已加载 10 / 12 条匹配").waitFor();
  await picker.evaluate((panel) => {
    panel.scrollTop = panel.scrollHeight;
  });
  const retry = picker.getByRole("button", { name: "重试" });
  await retry.waitFor();
  await picker.evaluate((panel) => {
    panel.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true }));
  });
  assert.deepEqual(searches, [0, 0, 10], "403 requires an explicit retry");
  await retry.click();
  await picker.getByText("已加载 12 / 12 条匹配").waitFor();
  assert.deepEqual(searches, [0, 0, 10, 10]);
  assert.equal(await options.count(), 12, "repeat IDs are not added again");
  await picker.getByRole("option", { name: /2110后页/ }).click();
  assert.equal(await field.inputValue(), "已有甲 2110后页 ");
  assert.equal(await form.getAttribute("data-submits"), "0");
  await form.locator("input[name=wealth]").fill("100");
  await picker.waitFor({ state: "detached" });
}

async function checkMultipleRecipients(page, app, screenshotDir) {
  const form = app.locator(".user-center-transfer-wealth form");
  const names = form.locator('input[name="user-names"]');
  const amount = form.locator('input[name="wealth"]');
  const reason = form.locator('input[name="reason"]');
  const submit = form.getByRole("button", { name: "转账", exact: true });
  const picker = page.getByRole("listbox", { name: "选择收款人" });
  const option = (name) => picker.getByRole("option").filter({ hasText: name });
  const count = (n) => form.getByText(new RegExp("^" + n + "\\s*/\\s*10(?:\\s*人)?$"));
  await reason.fill("仅用于离线测试");
  await amount.fill("100");
  await names.fill("");
  await names.focus();
  await option("甲联系人").click();
  assert.equal(await names.inputValue(), "甲联系人 ");
  await count(1).waitFor();
  await form.getByText("金额", { exact: true }).waitFor();
  const previous = option("甲联系人");
  await previous.getByText("已添加", { exact: true }).waitFor();
  assert.equal(await previous.getAttribute("aria-disabled"), "true");
  await previous.click({ force: true });
  assert.equal(await names.inputValue(), "甲联系人 ");
  // Keyboard navigation must skip that disabled first contact.
  await names.press("ArrowDown");
  await names.press("Enter");
  assert.equal(await names.inputValue(), "甲联系人 2110优先 ");
  await option("乙粉丝").click();
  await count(3).waitFor();
  await amount.focus();
  await picker.waitFor({ state: "detached" });
  await form.getByText("每人金额", { exact: true }).waitFor();
  assert.equal(await form.getAttribute("data-submits"), "0", "choosing users never sends money");
  // Only the host explains the cost. Its live estimate stays visible after picking three users.
  await app
    .locator(".transfer-wealth-info")
    .filter({ hasText: "共将扣除300个财富值，甲联系人与2110优先与乙粉丝将各收到90个财富值" })
    .waitFor();
  await form.getByText("转账手续费从转账金额中收取", { exact: false }).waitFor();
  assert.equal(await form.getByText(/3\s*人\s*×|含手续费|另加手续费/).count(), 0);
  if (screenshotDir)
    await form.screenshot({ path: path.join(screenshotDir, "transfer-multiple.png") });

  const ten = Array.from({ length: 10 }, (_, i) => "收款方" + (i + 1));
  await names.fill(ten.slice(0, 9).join(" ") + " ");
  await option("乙粉丝").click();
  const full = [...ten.slice(0, 9), "乙粉丝"].join(" ") + " ";
  assert.equal(await names.inputValue(), full);
  await count(10).waitFor();
  await picker.waitFor({ state: "detached" });
  // Filling a partial name in the middle of a full list edits that slot instead of adding an 11th.
  await names.evaluate((input) => {
    const start = input.value.indexOf("收款方5");
    input.setSelectionRange(start, start + "收款方5".length);
  });
  await page.keyboard.insertText("2110");
  await option("精确用户").click();
  assert.equal(await names.inputValue(), full.replace("收款方5", "精确用户"));
  await count(10).waitFor();

  const twelve = [...ten, "十一", "十二"].join(" ");
  await names.press("ControlOrMeta+a");
  // Insert the whole payload in one edit, like paste, without touching the system clipboard.
  await page.keyboard.insertText(twelve);
  await form.getByText(/已输入\s*12\s*人[，,]\s*最多\s*10\s*人/).waitFor();
  assert.equal(await names.inputValue(), twelve, "over-limit text must remain editable in full");
  await submit.evaluate((button) => button.click());
  await amount.press("Enter");
  await form.evaluate((node) => node.requestSubmit());
  assert.equal(await form.getAttribute("data-submits"), "0", "block every native submit path");

  await names.fill("甲联系人  乙粉丝 甲联系人 ");
  await count(2).waitFor();
  await submit.click();
  assert.equal(await form.getAttribute("data-submits"), "1", "a corrected list can submit again");
  assert.deepEqual(JSON.parse(await form.getAttribute("data-submitted-names")), [
    "甲联系人",
    "乙粉丝"
  ]);
  assert.equal(await form.getAttribute("data-submitted-amount"), "100");
  assert.equal(await form.getAttribute("data-submitted-reason"), "仅用于离线测试");
  await names.fill("甲联系人");
  await amount.focus();
  await form.getByText("金额", { exact: true }).waitFor();
  assert.equal(await form.getByText(/人 ×/).isVisible(), false);
}

async function checkTransferFilter(page, app, screenshotDir, worker, searches) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await worker.evaluate(async () => {
    const { cc98ComfortSettings: settings } = await chrome.storage.local.get("cc98ComfortSettings");
    await chrome.storage.local.set({
      cc98ComfortSettings: { ...settings, themeStyle: "modern", themeMode: "dark" }
    });
  });
  await page.goto(origin + transferPath);
  const filter = app.locator(".transfer-record-filter");
  await filter.waitFor({ state: "visible" });
  await page.waitForFunction(
    () => !document.documentElement.hasAttribute("data-cc98-rebuild-transition-veil")
  );
  await checkRecipientPicker(page, app, screenshotDir, searches);
  await checkMultipleRecipients(page, app, screenshotDir);
  const layout = () =>
    filter.evaluate((bar) => {
      const { left, right } = bar.getBoundingClientRect();
      return Array.from(
        bar.querySelectorAll(".ant-select-selection, .transfer-record-username, button"),
        (control) => {
          const rect = control.getBoundingClientRect();
          return {
            height: rect.height,
            x: rect.left,
            y: rect.top,
            right: rect.right,
            radius: getComputedStyle(control).borderTopLeftRadius,
            fits: rect.left >= left - 1 && rect.right <= right + 1
          };
        }
      );
    });
  const desktop = await layout();
  assert.equal(desktop.length, 3);
  const rootFont = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).fontSize)
  );
  assert.ok(
    desktop.every(
      (control) => Math.abs(control.height - 2.375 * rootFont) < 1 && control.radius === "10px"
    ),
    JSON.stringify(desktop)
  );
  assert.ok(desktop.every((control) => Math.abs(control.y - desktop[0].y) < 1 && control.fits));
  assert.ok(desktop[1].x - desktop[0].right >= 9 && desktop[2].x - desktop[1].right >= 9);
  assert.notEqual(
    await app
      .locator(".user-center-transfer-wealth button[type=submit]")
      .evaluate((button) => getComputedStyle(button).backgroundColor),
    await filter
      .locator(".transfer-record-search")
      .evaluate((button) => getComputedStyle(button).backgroundColor),
    "the separate transfer form is not styled as a record filter"
  );
  const input = filter.getByPlaceholder("按对方用户名筛选（可空）");
  await input.fill("测试用户");
  await filter.getByRole("button", { name: "查询" }).click();
  assert.equal(await app.locator(".transfer-record-tip").textContent(), "测试用户");
  await input.fill("回车筛选");
  await input.press("Enter");
  assert.equal(await app.locator(".transfer-record-tip").textContent(), "回车筛选");
  await input.clear();
  const search = filter.getByRole("button", { name: "查询" });
  await search.click();
  await search.blur();
  if (screenshotDir)
    await filter
      .locator("..")
      .screenshot({ path: path.join(screenshotDir, "transfer-reborn.png") });
  await page.setViewportSize({ width: 430, height: 900 });
  const narrow = await layout();
  assert.ok(
    narrow[1].y > narrow[0].y && Math.abs(narrow[1].y - narrow[2].y) < 1,
    JSON.stringify(narrow)
  );
  assert.ok(narrow.every((control) => control.fits));
  if (screenshotDir)
    await filter
      .locator("..")
      .screenshot({ path: path.join(screenshotDir, "transfer-reborn-narrow.png") });
  await page.setViewportSize({ width: 320, height: 900 });
  await worker.evaluate(async () => {
    const { cc98ComfortSettings: settings } = await chrome.storage.local.get("cc98ComfortSettings");
    await chrome.storage.local.set({
      cc98ComfortSettings: { ...settings, themeStyle: "ascii", themeMode: "light" }
    });
  });
  await page
    .locator('html[data-cc98-comfort-style="ascii"][data-cc98-comfort-tone="light"]')
    .waitFor();
  await page.waitForFunction(() => {
    const selection = document.querySelector(".transfer-record-type .ant-select-selection");
    // Ant Select animates its border through the theme switch.
    return selection && getComputedStyle(selection).borderTopLeftRadius === "0px";
  });
  const compact = await layout();
  assert.ok(
    compact.every((control) => control.fits && control.radius === "0px"),
    JSON.stringify(compact)
  );
  assert.ok(compact[0].y < compact[1].y && compact[1].y < compact[2].y, JSON.stringify(compact));
  if (screenshotDir)
    await filter.locator("..").screenshot({ path: path.join(screenshotDir, "transfer-ascii.png") });
}

async function checkProfileCorners(app, ascii) {
  const selectors = [
    ".cc98-rebuild-profile-hero .user-avatar-img",
    ".cc98-rebuild-profile-badge-panel",
    ".cc98-rebuild-profile-badge-item",
    "#userId > p:first-child > span",
    ".cc98-rebuild-profile-message-button",
    ".cc98-rebuild-profile-stat-card:not(.cc98-rebuild-profile-stat-long)",
    ".cc98-rebuild-profile-stat-register-time",
    ".cc98-rebuild-profile-stat-last-login"
  ];
  for (const selector of selectors) {
    const radii = await app.locator(selector).evaluateAll((elements) =>
      elements.flatMap((element) => {
        const style = getComputedStyle(element);
        return [
          style.borderTopLeftRadius,
          style.borderTopRightRadius,
          style.borderBottomRightRadius,
          style.borderBottomLeftRadius
        ];
      })
    );
    assert.ok(radii.length, selector);
    assert.ok(
      radii.every((radius) => (ascii ? radius === "0px" : parseFloat(radius) > 0)),
      `${selector} (${ascii ? "ASCII" : "Reborn"}): ${radii.join(", ")}`
    );
  }
  assert.equal(
    await app
      .locator(".fixture-signature-decoration")
      .evaluate((element) => getComputedStyle(element).borderTopLeftRadius),
    "9px",
    "the user's signature formatting remains intact"
  );
}

function avatarGeometry(image) {
  const { width, height } = image.getBoundingClientRect();
  const style = getComputedStyle(image);
  return { width, height, radius: style.borderRadius };
}

async function checkAvatarRemount(app, radius) {
  const avatar = app.locator(".user-center-exact > .user-avatar");
  // The native router can reuse its outer container and replace just its profile content.
  // Read the inserted avatar before Reborn's asynchronous stabilizer can decorate it.
  const first = await avatar.evaluate((oldAvatar, markup) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    const newAvatar = template.content.querySelector(".user-avatar");
    oldAvatar.replaceWith(newAvatar);
    const image = newAvatar.querySelector(".user-avatar-img");
    const { width, height } = image.getBoundingClientRect();
    return {
      width,
      height,
      radius: getComputedStyle(image).borderRadius,
      decorated: newAvatar.classList.contains("cc98-rebuild-profile-hero")
    };
  }, profile);
  const decorated = app.locator(".cc98-rebuild-profile-hero .user-avatar-img");
  await decorated.waitFor({ state: "visible" });
  const settled = await decorated.evaluate(avatarGeometry);
  const geometry = { width: 160, height: 160, radius };
  assert.deepEqual(
    { first, settled },
    { first: { ...geometry, decorated: false }, settled: geometry },
    "the avatar should have the same size and shape before and after the native remount settles"
  );
}

async function main() {
  const fixture = await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8");
  const render = (inner) =>
    fixture
      .replace(
        /<section class="user-center-exact">.*?<\/section>/,
        `<section class="user-center-exact"><h2>个人主页</h2>${inner}</section>`
      )
      .split("  <script>")[0] + "</body></html>";
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce"
  });
  const errors = [];
  const groupRequests = [];
  const searches = [];
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin === "https://api.cc98.org" && url.pathname === "/me/favorite-topic-group") {
        groupRequests.push(route.request().method());
        return route.fulfill({
          headers: { "access-control-allow-origin": origin },
          json: { errorCode: 0, data: [{ id: 9, name: "验证分组", count: 1 }] }
        });
      }
      if (url.origin === "https://api.cc98.org") {
        const headers = {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "authorization"
        };
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        switch (url.pathname) {
          case "/message/recent-contact-users":
            return route.fulfill({ headers, json: [{ userId: 51, time: "2026-12-02" }] });
          case "/me/followee":
            return route.fulfill({ headers, json: [52] });
          case "/me/follower":
            return route.fulfill({ headers, json: [53] });
          case "/user/basic": {
            const ids = url.searchParams.getAll("id").map(Number);
            return route.fulfill({
              headers,
              json: directoryUsers.filter(({ id }) => ids.includes(id))
            });
          }
          case "/user/search": {
            if (url.searchParams.get("keyword") !== "2110")
              return route.fulfill({ headers, json: { from: 0, count: 0, data: [] } });
            const from = Number(url.searchParams.get("from"));
            searches.push(from);
            if (from === 10 && searches.filter((offset) => offset === 10).length === 1)
              return route.fulfill({ status: 403, headers, json: {} });
            return route.fulfill({
              headers,
              json: { from, count: 12, data: from === 0 ? firstMatches : moreMatches }
            });
          }
          default:
            if (url.pathname.startsWith("/user/name/"))
              return route.fulfill({ status: 404, headers });
        }
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/avatar.svg")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360"><rect width="360" height="360" fill="#4f839a"/></svg>'
        });
      if (url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
      if ([profilePath, favoritesPath, transferPath].includes(url.pathname))
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: render(
            url.pathname === profilePath
              ? profile
              : url.pathname === transferPath
                ? transfer
                : '<div class="user-post-operator"></div>'
          )
        });
      return route.abort();
    });
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 8000 }));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          themeMode: "dark",
          themeStyle: "modern",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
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
      localStorage.setItem("accessToken", "str-Bearer fixture");
    });
    const page = context.pages()[0] || (await context.newPage());
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("[CC98 Reborn] rebuild failed"))
        errors.push(message.text());
    });
    await page.goto(origin + profilePath);
    const app = page.locator("#cc98-comfort-app");
    await app
      .locator(".cc98-rebuild-profile-hero")
      .waitFor({ state: "visible", timeout: 8000 })
      .catch((error) => {
        throw new Error(errors.join("\n") || error.message, { cause: error });
      });
    await app.locator(".cc98-rebuild-profile-badge-panel").waitFor({ state: "visible" });
    assert.equal(await app.locator(".cc98-rebuild-profile-stat-card").count(), stats.length + 1);
    assert.equal(await app.locator("#userId > p .cc98-rebuild-profile-message-action").count(), 1);
    assert.equal(await app.locator("[data-favorite-share-open]").count(), 0);
    assert.equal(
      await app.locator(".user-avatar-img").evaluate((img) => img.getBoundingClientRect().width),
      160
    );
    await page.waitForFunction(
      () => !document.documentElement.hasAttribute("data-cc98-rebuild-transition-veil")
    );

    await checkAvatarRemount(app, "50%");
    await checkProfileCorners(app, false);
    const screenshotDir = process.env.CC98_PROFILE_SCREENSHOTS;
    if (screenshotDir)
      await page.screenshot({
        path: path.join(screenshotDir, "profile-reborn.png"),
        animations: "disabled"
      });
    await worker.evaluate(async () => {
      const { cc98ComfortSettings: settings } =
        await chrome.storage.local.get("cc98ComfortSettings");
      await chrome.storage.local.set({
        cc98ComfortSettings: { ...settings, themeStyle: "ascii" }
      });
    });
    await page
      .locator('html[data-cc98-comfort-style="ascii"][data-cc98-comfort-tone="dark"]')
      .waitFor();
    await checkAvatarRemount(app, "0px");
    await checkProfileCorners(app, true);
    if (screenshotDir)
      await page.screenshot({
        path: path.join(screenshotDir, "profile-ascii.png"),
        animations: "disabled"
      });
    await page.setViewportSize({ width: 430, height: 900 });
    await worker.evaluate(async () => {
      const { cc98ComfortSettings: settings } =
        await chrome.storage.local.get("cc98ComfortSettings");
      await chrome.storage.local.set({
        cc98ComfortSettings: { ...settings, themeStyle: "ascii", themeMode: "light" }
      });
    });
    await page
      .locator('html[data-cc98-comfort-style="ascii"][data-cc98-comfort-tone="light"]')
      .waitFor();
    assert.equal(await app.locator(".cc98-rebuild-profile-stat-last-login").count(), 1);
    await checkProfileCorners(app, true);
    if (screenshotDir)
      await page.screenshot({
        path: path.join(screenshotDir, "profile-ascii-narrow.png"),
        animations: "disabled"
      });

    await page.goto(origin + favoritesPath);
    const share = app.getByRole("button", { name: "分享收藏夹", exact: true });
    await share.waitFor({ state: "visible", timeout: 8000 });
    assert.equal(await share.count(), 1);
    await share.click();
    const dialog = page.getByRole("dialog", { name: "分享收藏夹" });
    await dialog.waitFor({ state: "visible" });
    await dialog
      .locator('[data-favorite-share="export-group"] option[value="9"]')
      .waitFor({ state: "attached", timeout: 6000 });
    assert.deepEqual(groupRequests, ["GET"]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await checkTransferFilter(page, app, screenshotDir, worker, searches);
    assert.deepEqual(errors, []);
    console.log(
      "Built extension: profile, favorites, recipient suggestions, multi-recipient transfers and transfer filters work."
    );
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
