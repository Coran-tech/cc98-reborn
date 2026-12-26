// Browser acceptance for the actual MV3 candidate, using synthetic CC98 markup.
// No user profile, live forum access, posting, or transfer is needed.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");

const repo = path.resolve(process.env.CC98_TEST_REPO || path.join(__dirname, ".."));
const localRequire = createRequire(path.join(repo, "package.json"));
const { chromium } = localRequire("playwright");
const { PNG } = localRequire("pngjs");
const { listFixture, postFixture, executable } = localRequire(
  "./tests/new-topics-virtual.test.cjs"
);
const ext = path.resolve(process.argv[2] || path.join(repo, "dist/chrome-mv3-chrome-store"));
const screenshots = path.resolve(
  process.argv[3] || path.join(repo, "tmp", "onboarding-guide-verification")
);
const inviteKey = "cc98RebornOnboardingInvite:v1";
const progressKey = "cc98RebornOnboardingProgress:v1";
const direct = "https://www.cc98.org";
const vpnOrigin = "https://webvpn.zju.edu.cn";
const vpnMount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const vpn = vpnOrigin + vpnMount;
const unrelated = vpnOrigin + "/https/synthetic-non-cc98-service";
const guideQuery = "?cc98RebornGuide=1";
const sections = new Set((process.env.CC98_ONBOARDING_ONLY || "").split(",").filter(Boolean));
// To exercise the real storage carried over by a same-ID update, pass the
// unpacked 1.0.0 store package and select the store-upgrade section.
const upgradeFrom = process.env.CC98_ONBOARDING_UPGRADE_FROM;
const previousProgress = { "full:reading": { index: 2, completed: true } };
const firstTopic = 7000000;
const entries = [
  "校园摄影：从图书馆走到湖边",
  "安静的自习角落",
  "周末展览与讲座",
  "最近看过的一本书",
  "傍晚在操场散步",
  "和你分享最近喜欢的歌",
  "社团活动的幕后故事",
  "一张舒服的书桌",
  "身边很小的快乐",
  "想学一点照片整理"
].map((title, i) => ({ title, id: firstTopic + i, boardId: 81, boardName: "校园生活" }));

function html(body, title = "CC98论坛") {
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    title +
    '</title></head><body><div id="root">' +
    body +
    "</div></body></html>"
  );
}

function nativeTop(base, signedIn = false) {
  const entry = signedIn
    ? '<div class="topBarUserInfo"><a class="topBarUserName" href="' +
      base +
      '/user/id/795406">独立测试账号</a></div>'
    : '<div class="topBarText"><a href="' +
      base +
      '/logOn">登录</a><a href="' +
      base +
      '/register">注册</a></div>';
  return (
    '<div class="headerShell headerShell-mainPage"><div class="header"></div><div class="topBar-mainPage"><div class="topBarRow"><a class="topBarCC98" href="' +
    base +
    '/">CC98</a><div class="topBarRight">' +
    entry +
    "</div></div></div></div>"
  );
}

function homeFixture(base, signedIn = false) {
  return html(
    nativeTop(base, signedIn) +
      '<div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div>' +
      entries
        .map(
          ({ id, title, boardName, boardId }) =>
            '<div class="mainPageListRow"><div class="mainPageListBoardName"><a href="' +
            base +
            "/board/" +
            boardId +
            '">[' +
            boardName +
            ']</a></div><div class="mainPageListTitle"><a href="' +
            base +
            "/topic/" +
            id +
            '/1">' +
            title +
            "</a></div></div>"
        )
        .join("") +
      "</div></div>"
  );
}

function guardedFixture(base) {
  return html(
    nativeTop(base, true) +
      '<form><label>用户名<input autocomplete="username" id="fixture-user"></label><label>密码<input type="password"></label></form>'
  );
}

function rewriteLinks(markup, base) {
  return markup.replace(/href="\/(?!\/)/g, 'href="' + base + "/");
}

function guide(page, name) {
  return page
    .locator(
      "[data-cc98-guide][data-guide-screen='" +
        name +
        "'],[data-cc98-guide] [data-guide-screen='" +
        name +
        "']"
    )
    .first();
}

async function chromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const installed = chromium.executablePath();
  if (
    await fs.access(installed).then(
      () => true,
      () => false
    )
  )
    return installed;
  if (process.platform === "win32") return executable();
  throw Error("Install Playwright Chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.");
}

function step(page, id) {
  return page
    .locator(
      "[data-cc98-guide][data-guide-step='" +
        id +
        "'],[data-cc98-guide] [data-guide-step='" +
        id +
        "']"
    )
    .first();
}

function button(scope, name) {
  return scope.getByRole("button", { name }).first();
}

async function expectBulletList(screen, count, first) {
  const items = screen.locator("ul.cc98-guide-list > li");
  await items.first().waitFor();
  assert.equal(await items.count(), count, "each point is a separate list item");
  assert.equal(await items.first().textContent(), first);
}

async function expectHidden(loc, msg) {
  await loc.waitFor({ state: "hidden" });
  assert.equal(await loc.isVisible(), false, msg);
}

async function expectChoiceInsets(screen) {
  const panel = screen.locator(".cc98-guide-panel");
  const rows = await panel.evaluate((el) => {
    const bounds = el.getBoundingClientRect();
    const panelStyle = getComputedStyle(el);
    const contentLeft = bounds.left + el.clientLeft + parseFloat(panelStyle.paddingLeft);
    const contentRight =
      bounds.left + el.clientLeft + el.clientWidth - parseFloat(panelStyle.paddingRight);
    return Array.from(el.querySelectorAll('[data-guide-button="choice"]'), (row) => {
      const rect = row.getBoundingClientRect();
      return {
        title: row.querySelector(".cc98-guide-choice-title").textContent,
        leftDelta: rect.left - contentLeft,
        rightDelta: rect.right - contentRight,
        boxSizing: getComputedStyle(row).boxSizing
      };
    });
  });
  assert(rows.length > 0, "guide should have at least one choice");
  for (const row of rows) {
    assert(
      Math.abs(row.leftDelta) <= 1 && Math.abs(row.rightDelta) <= 1,
      "choice must span the panel content without eating into either inset: " + JSON.stringify(row)
    );
  }
}

async function run() {
  await fs.mkdir(screenshots, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(ext, "manifest.json"), "utf8"));
  const sourceManifest = JSON.parse(await fs.readFile(path.join(repo, "manifest.json"), "utf8"));
  const nativeCss = await fs.readFile(path.join(repo, "tests/fixtures/native-forum.css"), "utf8");
  const nativeBoxSizing = nativeCss.match(
    /^\*,\s*\*::before,\s*\*::after\s*\{[^}]*\bbox-sizing:\s*content-box;[^}]*\}/m
  )?.[0];
  assert(nativeBoxSizing, "expected the site-wide box-sizing reset from the native forum fixture");
  assert.equal(
    manifest.version,
    sourceManifest.version,
    "verification must use the current project's candidate"
  );
  assert(!manifest.permissions?.includes("activeTab"), "guide must not restore activeTab");
  const executablePath = await chromiumExecutable();
  const launch = async (bundle, profile = "") => {
    const context = await chromium.launchPersistentContext(profile, {
      headless: true,
      executablePath,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        "--load-extension=" + bundle,
        "--disable-extensions-except=" + bundle,
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--no-proxy-server",
        "--disable-quic"
      ],
      locale: "zh-CN",
      viewport: { width: 1280, height: 800 }
    });
    await context.setOffline(true);
    return context;
  };
  const getWorker = async (context) =>
    context.serviceWorkers()[0] || context.waitForEvent("serviceworker", { timeout: 15000 });
  const requestUpgrade = sections.has("store-upgrade");
  if (requestUpgrade) {
    assert(upgradeFrom, "supply CC98_ONBOARDING_UPGRADE_FROM for this section");
  }
  const scratch = requestUpgrade
    ? await fs.mkdtemp(path.join(screenshots, "store-upgrade-"))
    : null;
  const cleanup = async () => {
    if (!scratch) return;
    assert.equal(path.dirname(scratch), screenshots);
    await fs.rm(scratch, { recursive: true, force: true });
  };
  let context, previousId;
  try {
    if (scratch) {
      const profile = path.join(scratch, "profile");
      const installed = path.join(scratch, "extension");
      const metadata = path.join(installed, "manifest.json");
      await fs.cp(path.resolve(upgradeFrom), installed, { recursive: true });
      const previousManifest = JSON.parse(await fs.readFile(metadata, "utf8"));
      assert.equal(previousManifest.version, "1.0.0");
      assert.equal(
        previousManifest.key,
        manifest.key,
        "store packages must have the same identity"
      );
      const previous = await launch(installed, profile);
      try {
        const worker = await getWorker(previous);
        previousId = new URL(worker.url()).host;
        const pending = await worker.evaluate(async (key) => {
          for (let i = 0; i < 30; i++) {
            if ((await chrome.storage.local.get(key))[key] === true) return true;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          return false;
        }, inviteKey);
        assert.equal(pending, true, "an unopened 1.0.0 install has a legacy pending invitation");
        await worker.evaluate((values) => chrome.storage.local.set(values), {
          [progressKey]: previousProgress
        });
      } finally {
        await previous.close();
      }
      await fs.cp(ext, installed, { recursive: true });
      // An unpacked browser restart preserves the actual extension storage,
      // but does not require the Chrome Store to deliver an update event.
      context = await launch(installed, profile);
    } else {
      context = await launch(ext);
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  const report = {
    passed: false,
    version: manifest.version,
    offline: true,
    checks: [],
    failures: [],
    screenshots: []
  };
  let lastPage;
  let forceDrawerBinding = false;
  const seenMutations = [];
  try {
    await context.route("**/*", async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.protocol === "chrome-extension:") return route.continue();
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) {
        seenMutations.push(req.method() + " " + u.origin + u.pathname);
        return route.abort();
      }
      const base =
        u.origin === direct
          ? direct
          : u.origin === vpnOrigin &&
              (u.pathname === vpnMount || u.pathname.startsWith(vpnMount + "/"))
            ? vpn
            : null;
      const routePath = base && (u.origin + u.pathname).slice(base.length);
      if (req.resourceType() === "image" && base)
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#326b9b"/></svg>'
        });
      if (u.origin === "https://api.cc98.org" && u.pathname === "/config/index") {
        return route.fulfill({
          headers: { "access-control-allow-origin": direct },
          json: {
            onlineUserCount: 67,
            hotTopic: entries.map((t, i) => ({ ...t, replyCount: i + 3, hitCount: 241 - i * 17 }))
          }
        });
      }
      if (req.resourceType() !== "document") return route.abort();
      let body;
      if (u.href.startsWith(unrelated + "/"))
        body = '<!doctype html><meta charset="utf-8"><main id="unrelated">另一 WebVPN 站点</main>';
      else if (routePath === "/" || routePath === "")
        body = homeFixture(base, u.searchParams.has("blocked"));
      else if (routePath === "/newTopics") body = rewriteLinks(listFixture(12), base);
      else if (/^\/topic\/\d+(?:\/\d+)?\/?$/.test(routePath || ""))
        body = rewriteLinks(
          forceDrawerBinding
            ? postFixture()
            : postFixture().replace(
                '<a class="topBarUserName" href="/user/id/795406">LocalTester</a>',
                '<div class="topBarText"><a href="/logOn">登录</a><a href="/register">注册</a></div>'
              ),
          base
        );
      else if (routePath?.toLowerCase() === "/logon") body = guardedFixture(base);
      else if (routePath?.toLowerCase().startsWith("/usercenter"))
        body = rewriteLinks(
          (await fs.readFile(path.join(repo, "tests/user-settings-page.html"), "utf8")).replace(
            /<script>[\s\S]*?<\/script>/,
            ""
          ),
          base
        );
      if (!body) return route.abort();
      return route.fulfill({ contentType: "text/html; charset=utf-8", body });
    });
    await context.addInitScript(() => {
      if (location.hostname !== "www.cc98.org" || window.top !== window) return;
      if (!new URLSearchParams(location.search).has("blocked")) {
        localStorage.removeItem("accessToken");
        localStorage.removeItem("accessToken_expirationTime");
        localStorage.removeItem("userInfo");
        return;
      }
      localStorage.setItem("accessToken", "str-Bearer offline-onboarding-fixture");
      localStorage.setItem(
        "accessToken_expirationTime",
        String(Math.floor(Date.now() / 1000) + 900)
      );
      localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"独立测试账号"}');
    });

    const worker = await getWorker(context);
    const fixtureSettings = {
      enabled: true,
      rebuildUi: true,
      themeStyle: "modern",
      themeMode: "dark",
      themePalette: "teal",
      homeHotOnly: true,
      prewarmPostImages: false,
      previsitFirstPageForTopicImages: false,
      replyRebornTail: false,
      openLinksInNewTab: false,
      topicDrawerEnabled: true
    };
    const set = (data) => worker.evaluate((obj) => chrome.storage.local.set(obj), data);
    const read = (key) =>
      worker.evaluate((k) => chrome.storage.local.get(k).then((v) => v[k]), key);
    const extensionOrigin = "chrome-extension://" + new URL(worker.url()).host;
    const shot = async (page, name) => {
      const dest = path.join(screenshots, name + ".png");
      // Native rebuild's full-viewport transition veil sits above the guide.
      // Wait until it is actually removed rather than recording an empty frame.
      await page.locator("html[data-cc98-rebuild-transition-veil]").waitFor({ state: "detached" });
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      );
      const buffer = await page.screenshot({ path: dest, animations: "disabled" });
      const raster = PNG.sync.read(buffer);
      const samples = new Set();
      for (let i = 0; i + 2 < raster.data.length && samples.size < 64; i += 116) {
        samples.add((raster.data[i] << 16) | (raster.data[i + 1] << 8) | raster.data[i + 2]);
      }
      assert(samples.size >= 64, "screenshot missed the actual rendered guide: " + name);
      report.screenshots.push(dest);
    };
    const page = async (base = direct, mode = "") => {
      const p = await context.newPage();
      lastPage = p;
      p.setDefaultTimeout(10000);
      await p.goto(base + "/" + mode, { waitUntil: "domcontentloaded" });
      await p
        .locator('#cc98-comfort-app [data-home-section-kind="hot"] a.cc98-rebuild-card-title')
        .first()
        .waitFor();
      return p;
    };
    const check = async (id, action) => {
      if (sections.size && !sections.has(id)) return;
      const startedWith = new Set(context.pages());
      try {
        await action();
        report.checks.push(id);
        console.log("ok:", id);
      } catch (error) {
        const failure = { id, error: error.stack || String(error) };
        if (lastPage && !lastPage.isClosed()) {
          await lastPage
            .screenshot({
              path: path.join(screenshots, "failure-" + id + ".png"),
              animations: "disabled"
            })
            .catch(() => {});
          failure.guideMarkup = await lastPage
            .locator("[data-cc98-guide]")
            .first()
            .evaluate((n) => n.outerHTML.slice(0, 12500), undefined, { timeout: 1000 })
            .catch(() => null);
        }
        report.failures.push(failure);
        console.error("failed:", id, error.message);
      } finally {
        await Promise.all(
          context
            .pages()
            .filter((p) => !startedWith.has(p))
            .map((p) => p.close())
        );
      }
    };
    const openEdition = async (p, label) => {
      const chooser = guide(p, "chooser");
      await chooser.waitFor();
      await button(chooser, label).click();
    };
    await set({ cc98ComfortSettings: fixtureSettings });
    if (requestUpgrade) {
      await check("store-upgrade", async () => {
        assert.equal(new URL(worker.url()).host, previousId);
        assert.equal(
          await worker.evaluate(() => chrome.runtime.getManifest().version),
          manifest.version
        );
        assert.equal(await read(inviteKey), true, "legacy pending state was genuinely persisted");
        const p = await page();
        await p.locator("html[data-cc98-rebuild-transition-veil]").waitFor({ state: "detached" });
        await p.waitForTimeout(850);
        assert.equal(
          await p.locator("[data-cc98-guide]").count(),
          0,
          "legacy pending invite is ignored"
        );
        await set({ [inviteKey]: "1.0.0" });
        await p.reload();
        await p.locator('#cc98-comfort-app [data-home-section-kind="hot"]').waitFor();
        await p.locator("html[data-cc98-rebuild-transition-veil]").waitFor({ state: "detached" });
        await p.waitForTimeout(850);
        assert.equal(
          await p.locator("[data-cc98-guide]").count(),
          0,
          "older version markers are ignored too"
        );
        assert.deepEqual(await read(progressKey), previousProgress);
        const settings = await context.newPage();
        try {
          await settings.goto(extensionOrigin + "/" + manifest.action.default_popup);
          await settings.locator("#openOnboardingGuide").click();
          await guide(p, "chooser").waitFor();
        } finally {
          await settings.close();
        }
      });
      assert.deepEqual(report.failures, [], "store upgrade acceptance failed");
      report.passed = true;
      return;
    }
    if (sections.has("fixture")) {
      const p = await page();
      await p.locator('[data-home-section-kind="hot"] a.cc98-rebuild-card-title').first().click();
      await p.locator(".cc98-topic-drawer-ready").waitFor();
      await p
        .frameLocator(".cc98-topic-drawer-frame")
        .locator(".cc98-rebuild-post")
        .first()
        .waitFor();
      console.log("ok: synthetic home and real drawer fixture");
      report.checks.push("fixture");
      report.passed = true;
      return;
    }
    if (sections.has("fixture-guards")) {
      const proxy = await page(vpn);
      await proxy.close();
      const p = await context.newPage();
      lastPage = p;
      p.setDefaultTimeout(10000);
      await p.goto(direct + "/?blocked=1");
      await p.locator(".cc98-rebuild-openid-bind-overlay").waitFor();
      console.log("ok: synthetic WebVPN forum and OpenID gate fixtures");
      report.checks.push("fixture-guards");
      report.passed = true;
      return;
    }
    await check("fresh-install-and-skip", async () => {
      // Verify actual runtime.onInstalled wrote the marker; do not seed it.
      for (let i = 0; i < 30 && (await read(inviteKey)) !== manifest.version; i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(
        await read(inviteKey),
        manifest.version,
        "fresh installation should put the invitation in pending state"
      );
      const p = await page();
      const invite = guide(p, "invite");
      await invite.waitFor();
      assert.equal(
        await invite.getByText(`CC98 Reborn · ${manifest.version}`, { exact: true }).count(),
        1
      );
      assert.equal(
        await invite.getByRole("heading").innerText(),
        "Ciallo～ (∠・ω< )⌒★\n欢迎来到 Reborn！",
        "the welcome title renders the emoticon and welcome on separate lines"
      );
      await expectBulletList(invite, 3, "带你快速逛一遍新界面和几个超顺手的小工具");
      const primaryBg = await button(invite, "开始逛逛").evaluate(
        (el) => getComputedStyle(el).backgroundColor
      );
      const quietBg = await button(invite, "先跳过").evaluate(
        (el) => getComputedStyle(el).backgroundColor
      );
      assert.notEqual(
        primaryBg,
        quietBg,
        "the invitation CTA has the current theme's accent treatment"
      );
      await shot(p, "01-first-visit");
      await button(invite, "先跳过").click();
      await expectHidden(invite, "skip closes the invitation");
      await p.reload();
      await p.locator("#cc98-comfort-app").waitFor();
      await expectHidden(invite, "skip survives reload");
      assert.notEqual(await read(inviteKey), manifest.version, "skip consumes pending state");
      await p.close();
    });
    await check("fresh-install-late-first-home-spa", async () => {
      // Previous check covers a genuine onInstalled; explicitly seed only a fresh pending invite here.
      await set({ [inviteKey]: manifest.version });
      const p = await context.newPage();
      lastPage = p;
      p.setDefaultTimeout(10000);
      await p.goto(direct + "/topic/" + firstTopic + "/1", { waitUntil: "domcontentloaded" });
      await p.locator("#cc98-comfort-app .cc98-rebuild-post").first().waitFor();
      // This is actual elapsed time: Playwright's page clock does not control MV3 isolated timers.
      await p.waitForTimeout(10500);
      const invite = guide(p, "invite");
      assert.equal(await invite.count(), 0, "the welcome is not shown on a topic route");
      await p.evaluate((markup) => {
        const native = new DOMParser().parseFromString(markup, "text/html").querySelector("#root");
        window.__onboardingFixtureSameDocument = true;
        history.pushState({ synthetic: true }, "", "/");
        document.querySelector("#root").replaceChildren(...native.children);
      }, homeFixture(direct));
      await p.waitForURL(direct + "/");
      assert.equal(
        await p.evaluate(() => window.__onboardingFixtureSameDocument),
        true,
        "the test must exercise same-document navigation rather than a fresh injection"
      );
      await p
        .locator('#cc98-comfort-app [data-home-section-kind="hot"] a.cc98-rebuild-card-title')
        .first()
        .waitFor();
      await invite.waitFor();
      await shot(p, "09-first-home-after-spa");
      await p.close();
    });
    await set({ [inviteKey]: false });
    await check("quick-replay-through-completion", async () => {
      const p = await page(direct, guideQuery);
      const chooser = guide(p, "chooser");
      await chooser.waitFor();
      assert.equal(
        await chooser.getByRole("heading").textContent(),
        "想怎么逛？选个舒服的节奏吧～"
      );
      await p.addStyleTag({ content: nativeBoxSizing });
      await expectChoiceInsets(chooser);
      assert.equal(
        await button(chooser, /老用户速通/).evaluate((el) => getComputedStyle(el).display),
        "grid",
        "edition title and description are arranged on separate lines"
      );
      await shot(p, "02-choose-edition");
      await openEdition(p, /老用户速通/);
      const overview = guide(p, "overview");
      await overview.waitFor();
      await overview
        .getByText("老熟人就不绕弯子啦，这几个新入口超好用：", { exact: true })
        .waitFor();
      const summary = await overview.innerText();
      for (const term of ["刷新", "草稿", "存档"])
        assert(summary.includes(term), "quick overview omits a confirmed change: " + term);
      await shot(p, "03-quick-look");
      await button(overview, "带我逐个认位置").click();
      await step(p, "drawer").waitFor();
      await button(guide(p, "step"), "下一步").click();
      await step(p, "drafts").waitFor();
      await button(guide(p, "step"), "下一步").click();
      await step(p, "archive").waitFor();
      await button(guide(p, "step"), "看完啦").click();
      await expectHidden(guide(p, "step"), "quick edition completes after its three steps");
      const completed = guide(p, "complete");
      await expectBulletList(completed, 2, "这一段已经完成啦！");
      await shot(p, "10-quick-complete");
      await button(completed, "愉快冲浪去").click();
      await expectHidden(completed, "the finish action closes the guide");
      await p.close();
    });
    await check("editor-in-reader", async () => {
      const p = await page(direct, guideQuery);
      await p.setViewportSize({ width: 1024, height: 640 });
      await openEdition(p, /日常顺手路线/);
      await p.locator('[data-home-section-kind="hot"] a.cc98-rebuild-card-title').first().click();
      await step(p, "drawer").waitFor();
      const child = p.frameLocator(".cc98-topic-drawer-frame");
      await child.locator(".cc98-rebuild-post").first().waitFor();
      await button(guide(p, "step"), "下一步").click();
      await step(p, "topic-search").waitFor();
      await button(guide(p, "step"), "下一步").click();
      await step(p, "read-later").waitFor();
      await button(guide(p, "step"), "下一步").click();
      await step(p, "appearance").waitFor();
      await button(guide(p, "step"), "看完啦").click();
      await button(guide(p, "complete"), /顺便看看双区编辑器/).click();
      await step(p, "dual-editor").waitFor();
      const editor = child.locator(".cc98-rebuild-native-dual-ubb-workspace").first();
      await editor.waitFor();
      await editor.evaluate((el) => {
        const spacer = document.createElement("div");
        spacer.style.height = "1000px";
        el.before(spacer);
        window.scrollTo(0, 0);
      });
      await button(guide(p, "step"), "帮我定位").click();
      await p.locator('[data-guide-step="dual-editor"][data-guide-target="visible"]').waitFor();
      const h = await p.locator("[data-guide-spotlight]").boundingBox();
      assert(h.height > 210, "The guide should reveal more than the editor header");
      const panel = await p.locator(".cc98-guide-panel").boundingBox();
      assert(panel.x + panel.width < h.x, "the guide should stay beside the editor");
      await shot(p, "editor-position");
      const parentTop = await p.evaluate(() => scrollY);
      const y = await editor.evaluate(() => scrollY);
      await p.mouse.move(h.x + h.width * 0.8, h.y + h.height / 2);
      await p.mouse.wheel(0, -100);
      await p.waitForFunction(
        (at) => document.querySelector(".cc98-topic-drawer-frame").contentWindow.scrollY < at,
        y
      );
      assert.equal(await p.evaluate(() => scrollY), parentTop);
      await p.close();
    });
    await check("standard-real-title-and-drawer", async () => {
      const p = await page(direct, guideQuery);
      await openEdition(p, /日常顺手路线/);
      const initial = step(p, "open-topic");
      await initial.waitFor();
      await expectBulletList(initial, 2, "直接点一下高亮的帖子标题");
      const spotlight = p.locator("[data-guide-spotlight]");
      await spotlight.waitFor();
      await shot(p, "04-spotlight-real-topic");
      const candidates = p.locator('[data-home-section-kind="hot"] a.cc98-rebuild-card-title');
      const first = candidates.first();
      const secondBox = await candidates.nth(1).boundingBox();
      assert(secondBox, "the non-highlighted card is visible behind the mask");
      await p.mouse.click(secondBox.x + 1, secondBox.y + secondBox.height / 2);
      assert.equal(
        await p.locator(".cc98-topic-drawer-ready").count(),
        0,
        "the mask blocks non-target actions"
      );
      await first.click();
      const drawer = p.locator(".cc98-topic-drawer-ready");
      await drawer.waitFor();
      await step(p, "drawer").waitFor();
      await p
        .frameLocator(".cc98-topic-drawer-frame")
        .locator(".cc98-rebuild-post")
        .first()
        .waitFor();
      await shot(p, "05-spotlight-drawer");
      await button(guide(p, "step"), "下一步").click();
      const topicSearch = step(p, "topic-search");
      await topicSearch.waitFor();
      const code = topicSearch.locator("ul.cc98-guide-list li code");
      assert.deepEqual(await code.allTextContents(), ["[ac01]"], "the emoji code is inline code");
      assert(
        !(await topicSearch.locator("ul.cc98-guide-list").textContent()).includes("`"),
        "inline code does not leak literal backticks"
      );
      const child = p.frameLocator(".cc98-topic-drawer-frame");
      await p.locator('[data-guide-step="topic-search"][data-guide-target="visible"]').waitFor();
      await shot(p, "06-spotlight-in-frame");
      await child.getByRole("button", { name: "全文搜索", exact: true }).first().click();
      const search = child.locator(".cc98-topic-search-dialog");
      await search.waitFor();
      const collapsed = guide(p, "collapsed");
      await collapsed.waitFor({ state: "attached" });
      await expectHidden(collapsed, "the search dialog yields focus without an overlaid guide");
      assert(
        await search.getByRole("button", { name: "开始搜索" }).isVisible(),
        "preview does not start a search"
      );
      await search.getByRole("button", { name: "关闭搜索窗口" }).click();
      await button(collapsed, "继续引导").click();
      await step(p, "read-later").waitFor();
      await p.keyboard.press("Escape");
      await expectHidden(guide(p, "step"), "Escape leaves the guide");
      assert(await drawer.isVisible(), "the guide must not close the reader's real drawer");
      assert.deepEqual(
        await read("cc98ComfortSettings"),
        fixtureSettings,
        "guide changed browsing preferences"
      );
      await p.close();
    });
    await check("full-chapters-pause-resume", async () => {
      await set({
        cc98ComfortSettings: { ...fixtureSettings, themeStyle: "ascii", themeMode: "light" }
      });
      const p = await page(direct, guideQuery);
      await p.emulateMedia({ reducedMotion: "reduce" });
      await openEdition(p, /全功能按章翻/);
      const menu = guide(p, "chapters");
      await menu.waitFor();
      await p.addStyleTag({ content: nativeBoxSizing });
      await expectChoiceInsets(menu);
      for (const title of [
        "外观与浏览",
        "看帖与看图",
        "收藏与备份",
        "发帖与编辑",
        "私信与用户",
        "签到与赠米",
        "本地屏蔽规则"
      ])
        assert(await button(menu, new RegExp(title)).isVisible(), "missing chapter: " + title);
      const radius = await button(menu, /外观与浏览/).evaluate(
        (el) => getComputedStyle(el).borderTopLeftRadius
      );
      assert.equal(radius, "0px", "ASCII chapter choices follow the square controls theme");
      assert.equal(
        await button(menu, /外观与浏览/).evaluate((el) => getComputedStyle(el).display),
        "grid",
        "chapter title and description are arranged on separate lines"
      );
      await shot(p, "07-ASCII-full-menu");
      await button(menu, /签到与赠米/).click();
      await step(p, "auto-sign-in").waitFor();
      await button(guide(p, "step"), "下一步").click();
      await step(p, "bulk-gift").waitFor();
      const collapsed = guide(p, "collapsed");
      await button(guide(p, "step"), "先收起").click();
      await collapsed.waitFor();
      await p.reload();
      await collapsed.waitFor();
      await button(collapsed, "继续引导").click();
      await step(p, "bulk-gift").waitFor();
      assert(await read(progressKey), "full chapter should save local progress");
      await button(guide(p, "step"), "看完啦").click();
      const completed = guide(p, "complete");
      await completed.waitFor();
      await button(completed, "回章节目录").click();
      await menu.waitFor();
      await button(menu, /签到与赠米.*已看完 ✓/).waitFor();
      assert.deepEqual(seenMutations, [], "navigating guidance should not mutate the forum");
      await p.close();
    });
    await check("settings-hydration", async () => {
      const preferences = {
        ...fixtureSettings,
        themeMode: "dark",
        themePalette: "custom",
        themeCustomPrimary: "#eeff55",
        themeCustomSecondary: "#45ddff",
        openLinksInNewTab: true
      };
      await set({ cc98ComfortSettings: preferences });
      const settings = await context.newPage();
      lastPage = settings;
      await settings.addInitScript(() => {
        if (location.protocol !== "chrome-extension:") return;
        const area = chrome.storage.local;
        const read = area.get.bind(area);
        let first = true;
        Object.defineProperty(area, "get", {
          value: async (key) => {
            if (key === "cc98ComfortSettings" && first) {
              first = false;
              await new Promise((resolve) => {
                window.finishRead = resolve;
              });
              throw new Error("Offline delayed read failed");
            }
            return read(key);
          }
        });
      });
      await settings.goto(extensionOrigin + "/" + manifest.action.default_popup);
      await settings.getByText("正在读取插件设置…").waitFor();
      assert.equal(await settings.locator("input, #themeCurrentTone").count(), 0);
      await settings.evaluate(() => window.finishRead());
      await settings.getByRole("button", { name: "重试" }).click();
      await settings.locator("#themeCustomControls").waitFor();
      assert.equal(await settings.locator("html").getAttribute("data-cc98-comfort-tone"), "dark");
      assert.deepEqual(await read("cc98ComfortSettings"), preferences);
      await settings.close();
    });
    await check("settings-reopen", async () => {
      await set({ cc98ComfortSettings: fixtureSettings });
      const p = await page();
      const settings = await context.newPage();
      lastPage = settings;
      await settings.goto(extensionOrigin + "/" + manifest.action.default_popup);
      const replay = settings.locator("#openOnboardingGuide");
      await replay.waitFor();
      async function launchFromSettings(base) {
        const [opened] = await Promise.all([context.waitForEvent("page"), replay.click()]);
        await guide(opened, "chooser").waitFor();
        assert.equal(opened.url(), base + "/");
        assert.equal(await opened.locator("[data-cc98-rebuild-transition-veil]").count(), 0);
        assert.equal(await opened.locator(".cc98-guide-opening").count(), 0);
        assert(!settings.isClosed(), "settings remains available");
        assert.equal(await guide(p, "chooser").count(), 0, "existing reading tab is untouched");
        return opened;
      }
      const opened = await launchFromSettings(direct);
      await openEdition(opened, /全功能按章翻/);
      await button(guide(opened, "chapters"), /看帖与看图/).click();
      await button(guide(opened, "choose-topic"), "收起，去选帖").click();
      await guide(opened, "collapsed").waitFor();
      await opened.close();
      const proxy = await page(vpn);
      await settings.goto(
        extensionOrigin + "/" + manifest.action.default_popup + "?forum=" + encodeURIComponent(vpn)
      );
      const openedProxy = await launchFromSettings(vpn);
      assert.equal(await guide(proxy, "chooser").count(), 0, "existing WebVPN tab is untouched");
      await openedProxy.close();
      await proxy.close();
      lastPage = settings;
      await set({ cc98ComfortSettings: { ...fixtureSettings, enabled: false } });
      await settings.getByText("先把插件打开，才能看新手引导哦。", { exact: true }).waitFor();
      assert(
        await replay.isDisabled(),
        "replay is explicitly unavailable while the master switch is off"
      );
      await set({ cc98ComfortSettings: fixtureSettings });
      await settings.close();
      await p.close();
    });
    await check("webvpn-route-and-narrow", async () => {
      await set({ cc98ComfortSettings: { ...fixtureSettings, themeStyle: "ascii" } });
      const ignored = await context.newPage();
      lastPage = ignored;
      await ignored.goto(unrelated + "/" + guideQuery);
      await ignored.locator("#unrelated").waitFor();
      await ignored.waitForTimeout(450);
      assert.equal(
        await ignored.locator("[data-cc98-guide]").count(),
        0,
        "unrelated WebVPN mount is excluded"
      );
      await ignored.close();
      const p = await page(vpn, guideQuery);
      await p.setViewportSize({ width: 390, height: 844 });
      const chooser = guide(p, "chooser");
      await chooser.waitFor();
      await p.addStyleTag({ content: nativeBoxSizing });
      await expectChoiceInsets(chooser);
      await shot(p, "08-ASCII-narrow-WebVPN-fixture");
      assert(await button(chooser, /全功能按章翻/).isVisible());
      async function expectViewportFit(screen) {
        const panel = screen.locator(".cc98-guide-panel");
        const rect = await panel.boundingBox();
        assert(
          rect &&
            rect.x >= 0 &&
            rect.y >= 0 &&
            rect.x + rect.width <= 391 &&
            rect.y + rect.height <= 845,
          "guide card should stay inside a narrow viewport: " + JSON.stringify(rect)
        );
        assert(
          await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
          "guide content should not scroll horizontally"
        );
      }
      await expectViewportFit(chooser);
      await openEdition(p, /日常顺手路线/);
      const narrowStep = step(p, "open-topic");
      await expectBulletList(narrowStep, 2, "直接点一下高亮的帖子标题");
      await shot(p, "11-ASCII-narrow-step");
      await expectViewportFit(narrowStep);
      await p.close();
    });
    await check("login-and-openid-priority", async () => {
      await set({ cc98ComfortSettings: fixtureSettings });
      const p = await context.newPage();
      lastPage = p;
      await p.goto(direct + "/logOn" + guideQuery);
      await p.locator("#fixture-user").waitFor({ state: "attached" });
      await p.waitForTimeout(650);
      assert.equal(
        await p.locator("[data-cc98-guide]").count(),
        0,
        "manual guide does not cover /logOn"
      );
      await p.goto(direct + "/?blocked=1&cc98RebornGuide=1");
      const binding = p.locator(".cc98-rebuild-openid-bind-overlay");
      await binding.waitFor();
      await expectHidden(guide(p, "chooser"), "OpenID binding takes precedence over the guide");
      await p.close();
    });
    await check("nested-openid-yields-and-resumes", async () => {
      forceDrawerBinding = true;
      try {
        await set({ cc98ComfortSettings: fixtureSettings });
        const p = await page(direct, guideQuery);
        await openEdition(p, /日常顺手路线/);
        await step(p, "open-topic").waitFor();
        await p.locator('[data-home-section-kind="hot"] a.cc98-rebuild-card-title').first().click();
        const child = p.frameLocator(".cc98-topic-drawer-frame");
        const binding = child.locator(".cc98-rebuild-openid-bind-overlay");
        await binding.waitFor();
        await expectHidden(guide(p, "step"), "nested OpenID takes priority over the parent guide");
        // Simulate only the release of the offline gate; no actual authorization/token/credential.
        await set({
          "cc98RebornOpenIdBinding:v1": { bound: true, userId: 795406, userName: "LocalTester" }
        });
        await binding.waitFor({ state: "hidden" });
        await step(p, "drawer").waitFor();
        assert(
          await p.locator(".cc98-topic-drawer-ready").isVisible(),
          "the reader stays open as the guide resumes"
        );
        await p.close();
      } finally {
        forceDrawerBinding = false;
      }
    });
    assert.deepEqual(seenMutations, [], "test interacted with no mutating endpoints");
    assert.deepEqual(
      report.failures.map((f) => f.id),
      [],
      "browser acceptance checks failed"
    );
    report.passed = true;
  } catch (e) {
    report.error = e.stack || String(e);
    report.mutatingRequests = seenMutations;
    if (lastPage && !lastPage.isClosed()) {
      await lastPage
        .screenshot({ path: path.join(screenshots, "failure.png"), animations: "disabled" })
        .catch(() => {});
      report.guideMarkup = await lastPage
        .locator("[data-cc98-guide]")
        .first()
        .evaluate((n) => n.outerHTML.slice(0, 12500), undefined, { timeout: 1000 })
        .catch(() => null);
    }
    throw e;
  } finally {
    await context.close();
    await fs.writeFile(path.join(screenshots, "acceptance.json"), JSON.stringify(report, null, 2));
    await cleanup();
  }
}

run().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
