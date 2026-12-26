// Real MV3 browser regression; both the native forum HTML and the next page are local fixtures.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = path.resolve(process.env.CC98_REBORN_TEST_ROOT || path.join(__dirname, ".."));
const requireRepo = createRequire(path.join(root, "package.json"));
const { chromium } = requireRepo("playwright");
const { executable, postFixture } = requireRepo("./tests/new-topics-virtual.test.cjs");
const flags = process.argv.slice(2);
const baseline = flags.includes("--baseline");
const extension = path.resolve(
  flags.find((arg) => !arg.startsWith("--")) || path.join(root, "dist/chrome-mv3")
);
const output = process.env.CC98_DRAWER_LOAD_EVIDENCE;
const origin = "https://www.cc98.org";
const search = `${origin}/search?keyword=drawer-loading&boardId=0`;
const firstId = 7000000;
const initialCount = 28;
const nextCount = 8;
const listTitles = "#cc98-comfort-app .cc98-rebuild-card-title[href*='/topic/']";
const drawer = ".cc98-topic-drawer-panel";
const frame = "iframe.cc98-topic-drawer-frame";

function startNativeFixture(firstId, initialCount, delayedButton) {
  const list = document.querySelector(".focus-topic-topicArea");
  const more = document.getElementById("focus-topic-getMore");
  const probe = (window.__drawerMainLoadFixture = {
    armed: false,
    clicks: 0,
    requests: 0,
    appended: 0,
    pokes: [],
    scrolls: [],
    fixtureError: ""
  });
  const makeRow = (index) => {
    const row = document.createElement("div");
    row.className = "focus-topic";
    row.innerHTML =
      `<a class="focus-topic-left" href="/user/id/10000">Synthetic User</a>` +
      `<a class="focus-topic-title" href="/topic/${firstId + index}/1">模拟搜索结果 ${String(index + 1).padStart(2, "0")}</a>` +
      `<div class="focus-topic-info"><span>今天 08:20</span><span>${index < initialCount ? 41 : 9000}</span><span>最后回复：Local</span></div>` +
      `<a class="focus-topic-right" href="/board/81">校园生活</a>`;
    return row;
  };
  const appendRows = (offset, size) => {
    const fragment = document.createDocumentFragment();
    for (let index = offset; index < offset + size; index++) fragment.append(makeRow(index));
    list.append(fragment);
  };
  appendRows(0, initialCount);
  if (delayedButton) more.style.display = "none";
  probe.revealButton = () => {
    probe.revealedAt = performance.now();
    more.style.display = "";
  };
  const snap = () => ({
    time: performance.now(),
    y: scrollY,
    height: document.documentElement.scrollHeight,
    viewport: innerHeight
  });
  addEventListener(
    "scroll",
    (event) => {
      if (event.isTrusted && event.target === document) probe.scrolls.push(snap());
      if (!event.isTrusted && event.target === window) probe.pokes.push(snap());
    },
    { capture: true, passive: true }
  );
  more.addEventListener("click", async () => {
    if (!probe.armed) return;
    probe.clicks++;
    if (probe.requests) return;
    probe.requests++;
    probe.clickedAt = performance.now();
    try {
      const { count } = await fetch("/fixtures/next-search-page.json").then((response) =>
        response.json()
      );
      appendRows(initialCount, count);
      probe.appended += count;
    } catch (error) {
      probe.fixtureError = error.message;
    }
  });
  probe.openModal = () => {
    const dialog = document.createElement("div");
    dialog.id = "native-test-modal";
    dialog.className = "ant-modal-wrap";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.style.cssText =
      "position:fixed;left:20px;top:20px;width:250px;height:90px;background:#24292f;color:white;z-index:99999;pointer-events:none";
    dialog.textContent = "原站模态对话框";
    document.body.append(dialog);
  };
}

function searchFixture(delayedButton) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>合成搜索 - CC98论坛</title></head>
    <body><div id="root"><header class="topBar"><a href="/">CC98</a><div class="topBarRight"><a class="topBarUserName" href="/user/id/795406">LocalTester</a></div></header>
    <div class="focus-topic-topicArea"></div><button id="focus-topic-getMore" type="button">更多</button></div>
    <script>(${startNativeFixture})(${firstId},${initialCount},${delayedButton})</script></body></html>`;
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(extension, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--load-extension=${extension}`,
      `--disable-extensions-except=${extension}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1440, height: 920 },
    reducedMotion: "reduce"
  });
  const report = { extension, version: manifest.version, baseline, scenarios: {}, errors: [] };
  let page, activeCase;
  try {
    await context.setOffline(true);
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/search") {
        return route.fulfill({
          body: searchFixture(activeCase.delayedButton),
          contentType: "text/html; charset=utf-8"
        });
      }
      if (url.pathname === "/fixtures/next-search-page.json") {
        activeCase.responses++;
        await new Promise((resolve) => setTimeout(resolve, 220));
        return route.fulfill({ json: { count: nextCount } });
      }
      if (url.pathname === `/topic/${firstId}/1` || url.pathname === `/topic/${firstId}`) {
        activeCase.topicLoads++;
        return route.fulfill({ body: postFixture(), contentType: "text/html; charset=utf-8" });
      }
      return route.abort();
    });
    await context.addInitScript(() => {
      if (location.origin === "https://www.cc98.org") {
        localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"LocalTester"}');
      }
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    assert.equal(
      await worker.evaluate(() => chrome.runtime.getManifest().version),
      manifest.version
    );
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          topicDrawerEnabled: true,
          openLinksInNewTab: false,
          themeStyle: "modern",
          themeMode: "dark",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false,
          semanticFilterEnabled: false
        },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: 795406,
          userName: "LocalTester",
          boundAt: 42
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );

    async function scrollLeftTo(distance) {
      const { delta, previousScrolls } = await page.evaluate(
        (distance) => ({
          delta: document.documentElement.scrollHeight - innerHeight - distance - scrollY,
          previousScrolls: window.__drawerMainLoadFixture.scrolls.length
        }),
        distance
      );
      assert(delta > 1, `expected a nonzero downward wheel distance, found ${delta}`);
      await page.mouse.move(240, 680);
      // Overshoot the bottom so Chromium clamps even if showing the native
      // button changes document height a few pixels before the wheel arrives.
      await page.mouse.wheel(0, delta + (distance === 0 ? 96 : 0));
      await page.waitForFunction(
        ({ distance, previousScrolls }) =>
          window.__drawerMainLoadFixture.scrolls
            .slice(previousScrolls)
            .some(
              ({ y, height, viewport }) =>
                Math.abs(height - viewport - y - distance) <= (distance === 0 ? 16 : 3)
            ),
        { distance, previousScrolls },
        { timeout: 2500 }
      );
    }

    async function state() {
      return page.evaluate(
        ({ listTitles, drawer, frame }) => {
          const probe = window.__drawerMainLoadFixture;
          const currentDrawer = document.querySelector(drawer);
          const currentFrame = document.querySelector(frame);
          return {
            nativeRows: document.querySelectorAll("#root .focus-topic-topicArea > .focus-topic")
              .length,
            rebuiltRows: document.querySelectorAll(listTitles).length,
            appUrl: location.href,
            y: scrollY,
            drawerOpen: Boolean(currentDrawer?.getClientRects().length),
            sameDrawer: window.__drawerFixtureIdentity?.drawer === currentDrawer,
            sameFrame: window.__drawerFixtureIdentity?.frame === currentFrame,
            sameChildView:
              window.__drawerFixtureIdentity?.childView === currentFrame?.contentDocument,
            modalOpen: Boolean(
              document.getElementById("native-test-modal")?.getClientRects().length
            ),
            ...Object.fromEntries(
              Object.entries(probe).filter(([, value]) => typeof value !== "function")
            )
          };
        },
        { listTitles, drawer, frame }
      );
    }

    const scenarios = [
      { key: "drawer", withDrawer: true },
      { key: "trailing", delayedButton: true },
      ...(!baseline
        ? [
            { key: "native-modal", withDrawer: true, modal: true },
            { key: "sorted", sorted: true }
          ]
        : [])
    ];
    for (const scenario of scenarios) {
      activeCase = { ...scenario, responses: 0, topicLoads: 0 };
      page = await context.newPage();
      page.setDefaultTimeout(4000);
      page.on("pageerror", (error) => report.errors.push(error.message));
      await page.goto(search);
      const first = page.locator(listTitles).first();
      const newTitle = page.locator(listTitles).filter({ hasText: "模拟搜索结果 29" });
      await first.waitFor();
      assert.equal(await page.locator(listTitles).count(), initialCount);
      if (scenario.sorted)
        await page.locator(".cc98-rebuild-search-sort-select select").selectOption("views-desc");
      if (scenario.withDrawer) {
        await first.click();
        await page.locator(".cc98-topic-drawer-ready").waitFor({ timeout: 10000 });
        await page
          .frameLocator(frame)
          .locator('[data-post-floor="1"] .cc98-rebuild-post-body')
          .waitFor();
        await page.evaluate(
          ({ drawer, frame }) => {
            const child = document.querySelector(frame);
            window.__drawerFixtureIdentity = {
              drawer: document.querySelector(drawer),
              frame: child,
              childView: child.contentDocument
            };
          },
          { drawer, frame }
        );
      }
      // Start from a settled search route, not one still receiving initial
      // route refreshes that could independently re-render a newly added row.
      await page.waitForFunction(() => performance.now() >= 2650);
      if (scenario.modal) await page.evaluate(() => window.__drawerMainLoadFixture.openModal());
      const before = await state();
      await page.evaluate(() => {
        window.__drawerMainLoadFixture.armed = true;
      });

      let earlyPoke;
      if (scenario.delayedButton) {
        await scrollLeftTo(700);
        await page.waitForFunction(
          (previousPokes) => window.__drawerMainLoadFixture.pokes.length > previousPokes,
          before.pokes.length
        );
        const near = await state();
        assert.equal(near.clicks, 0, "the early scroll pokes while the load control is absent");
        earlyPoke = near.pokes.at(-1);
        await page.evaluate(() => window.__drawerMainLoadFixture.revealButton());
      }
      await scrollLeftTo(0);

      if (!scenario.delayedButton || !baseline) {
        await page.waitForFunction(() => window.__drawerMainLoadFixture.appended > 0);
      }
      if (scenario.modal) {
        await page.waitForTimeout(540);
        const guarded = await state();
        assert(guarded.modalOpen);
        assert.equal(guarded.nativeRows, initialCount + nextCount);
        assert.equal(
          guarded.rebuiltRows,
          initialCount,
          "real visible modal still protects the list"
        );
        await page.locator("#native-test-modal").evaluate((node) => node.remove());
      }
      if (baseline) {
        await page.waitForTimeout(2140);
      } else {
        await newTitle.waitFor();
        await page.waitForFunction(
          (expected) =>
            document.querySelectorAll("#cc98-comfort-app .cc98-rebuild-card-title[href*='/topic/']")
              .length === expected,
          initialCount + nextCount
        );
        if (scenario.delayedButton) await page.waitForTimeout(1320);
        if (scenario.sorted) {
          await page.waitForTimeout(1400);
          assert.match(await first.innerText(), /29$/);
          assert.match(await page.locator(".cc98-search-update").innerText(), /上方新增 8 条/);
          assert(
            await page
              .locator(listTitles)
              .last()
              .evaluate((el) => el.getBoundingClientRect().top < innerHeight)
          );
        }
      }
      const result = {
        before,
        after: await state(),
        served: activeCase.responses,
        topicNavigations: activeCase.topicLoads
      };
      report.scenarios[scenario.key] = result;
      assert.equal(result.after.fixtureError, "");
      assert(
        result.after.scrolls.length > before.scrolls.length,
        "a genuine left-hand wheel scroll occurred"
      );
      assert.equal(result.after.appUrl, before.appUrl);
      if (scenario.withDrawer) {
        assert(
          result.after.drawerOpen &&
            result.after.sameDrawer &&
            result.after.sameFrame &&
            result.after.sameChildView,
          "the open panel, iframe and its document were not rebuilt"
        );
        assert.equal(
          result.topicNavigations,
          1,
          "only the initial drawer visit reached its HTML fixture"
        );
      }
      if (scenario.delayedButton) {
        const bottom = result.after.scrolls.find(
          (scroll) => scroll.time >= result.after.revealedAt
        );
        assert(
          earlyPoke && bottom && bottom.time - earlyPoke.time < 1200,
          "the real bottom event falls in the native poke cooldown"
        );
      }
      if (baseline && scenario.withDrawer) {
        assert.equal(result.after.nativeRows, initialCount + nextCount);
        assert.equal(
          result.after.rebuiltRows,
          initialCount,
          "old side drawer left the rendered results stale"
        );
        assert.equal(result.served, 1);
      } else if (baseline && scenario.delayedButton) {
        assert.equal(
          result.after.clicks,
          0,
          "old cooldown swallowed the last scroll with no follow-up"
        );
        assert.equal(result.after.rebuiltRows, initialCount);
        assert.equal(result.served, 0);
      } else {
        assert.equal(result.after.nativeRows, initialCount + nextCount);
        assert.equal(result.after.rebuiltRows, initialCount + nextCount);
        assert.equal(result.after.clicks, 1);
        assert.equal(result.after.requests, 1);
        assert.equal(result.served, 1);
      }
      if (output && scenario.key === "drawer" && !baseline) {
        await page.evaluate(() => {
          window.__drawerMainLoadFixture.armed = false;
        });
        await newTitle.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(output, "drawer-main-load.png") });
      }
      await page.close();
      page = null;
    }
    assert.deepEqual(report.errors, []);
  } catch (error) {
    report.failure = error.stack;
    if (page && activeCase)
      report.last = await page
        .evaluate(() => ({
          url: location.href,
          y: scrollY,
          native: document.querySelectorAll("#root .focus-topic").length,
          rebuilt: document.querySelectorAll("#cc98-comfort-app .cc98-rebuild-card-title").length,
          probe: window.__drawerMainLoadFixture
        }))
        .catch(() => ({}));
    throw error;
  } finally {
    if (output) {
      await fs.mkdir(output, { recursive: true });
      await fs.writeFile(
        path.join(output, baseline ? "baseline.json" : "candidate.json"),
        JSON.stringify(report, null, 2) + "\n"
      );
    }
    await context.close();
  }
  console.log(
    `Drawer main load ${baseline ? "baseline reproduced" : "verified"}: ${Object.entries(
      report.scenarios
    )
      .map(
        ([key, result]) =>
          `${key} native=${result.after.nativeRows} rebuilt=${result.after.rebuiltRows} requests=${result.served}`
      )
      .join("; ")}`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
