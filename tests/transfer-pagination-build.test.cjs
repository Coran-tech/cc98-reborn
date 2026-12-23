// Offline built-extension check with an actual Ant Design v3 pager in a native user-center shell.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = path.resolve(process.env.CC98_REBORN_TEST_ROOT || path.join(__dirname, ".."));
const fromRepo = createRequire(path.join(root, "package.json"));
const { chromium } = fromRepo("playwright");
const { executable } = fromRepo("./tests/new-topics-virtual.test.cjs");
const { frontendRoot } = fromRepo("./tests/local-forum-path.cjs");
const args = process.argv.slice(2);
const baseline = args.includes("--baseline");
const build = path.resolve(
  args.find((arg) => !arg.startsWith("--")) || path.join(root, "dist/chrome-mv3")
);
const output = process.env.CC98_TRANSFER_PAGER_EVIDENCE;
const origin = "https://www.cc98.org";
const url = origin + "/usercenter/transferwealth";
const vendor = path.join(frontendRoot, "node_modules");
const files = {
  "/fixtures/react.js": path.join(vendor, "react/umd/react.production.min.js"),
  "/fixtures/react-dom.js": path.join(vendor, "react-dom/umd/react-dom.production.min.js"),
  "/fixtures/moment.js": path.join(vendor, "moment/min/moment.min.js"),
  "/fixtures/antd.js": path.join(vendor, "antd/dist/antd.min.js"),
  "/tests/fixtures/native-forum.css": path.join(root, "tests/fixtures/native-forum.css")
};

function bootNativePagination() {
  const { React, ReactDOM, antd } = window;
  const state = (window.__transferPagination = {
    page: 1,
    revision: 0,
    changes: [],
    replace() {
      state.revision++;
      render();
    }
  });
  const host = document.getElementById("fixture-pager-host");
  function render() {
    document.getElementById("fixture-record-page").textContent = `转账记录 · 第 ${state.page} 页`;
    ReactDOM.render(
      React.createElement(antd.Pagination, {
        key: state.revision,
        current: state.page,
        total: 170,
        pageSize: 10,
        onChange(next) {
          state.changes.push(next);
          state.page = next;
          render();
        }
      }),
      host
    );
  }
  render();
  ReactDOM.render(
    React.createElement(antd.Pagination, { total: 30, pageSize: 10 }),
    document.getElementById("fixture-unrelated-pager")
  );
}

async function fixtureHTML() {
  const shell = await fs.readFile(path.join(root, "tests/user-settings-page.html"), "utf8");
  return (
    shell.split("  <script>")[0].replace(
      /<section class="user-center-exact">.*?<\/section>/,
      `<div class="user-center-transfer-wealth"><h2>转账</h2>
      <form><div class="transfer-wealth-input"><p>收款人</p><input name="user-names" type="text"></div>
      <div class="transfer-wealth-input"><p>金额</p><input type="text" name="wealth"></div>
      <div class="transfer-wealth-input"><p>理由</p><input type="text" name="reason"></div>
      <button type="button">转账</button></form>
      <div class="transfer-records"><h2>转账记录</h2><p id="fixture-record-page"></p>
      <div id="fixture-pager-host"></div></div></div>
      <div id="fixture-unrelated-pager"></div>`
    ) +
    `<script src="/fixtures/react.js"></script><script src="/fixtures/react-dom.js"></script><script src="/fixtures/moment.js"></script><script src="/fixtures/antd.js"></script><script>(${bootNativePagination})()</script></body></html>`
  );
}

async function main() {
  const fixture = await fixtureHTML();
  const manifest = JSON.parse(await fs.readFile(path.join(build, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  await Promise.all(Object.values(files).map((file) => fs.access(file)));
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--load-extension=${build}`,
      `--disable-extensions-except=${build}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1440, height: 960 },
    locale: "zh-CN",
    reducedMotion: "reduce"
  });
  const report = {
    build,
    version: manifest.version,
    baseline,
    layouts: {},
    errors: [],
    actions: []
  };
  let page;
  try {
    if (output) await fs.mkdir(output, { recursive: true });
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const candidate = new URL(route.request().url());
      if (candidate.protocol === "chrome-extension:") return route.continue();
      if (candidate.origin !== origin) return route.abort();
      if (candidate.href === url)
        return route.fulfill({ body: fixture, contentType: "text/html; charset=utf-8" });
      if (!Object.hasOwn(files, candidate.pathname)) return route.abort();
      return route.fulfill({
        path: files[candidate.pathname],
        contentType: candidate.pathname.endsWith(".css")
          ? "text/css; charset=utf-8"
          : "text/javascript; charset=utf-8"
      });
    });
    await context.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem("userInfo", 'obj-{"id":12345,"name":"测试用户"}');
    });
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 12000 }));
    assert.equal(
      await worker.evaluate(() => chrome.runtime.getManifest().version),
      manifest.version
    );
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          themeMode: "dark",
          themeStyle: "modern",
          themePalette: "teal",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: 12345,
          userName: "测试用户",
          boundAt: Date.now()
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const changeTheme = (themeMode, themeStyle) =>
      worker.evaluate(
        async ({ themeMode, themeStyle }) => {
          const { cc98ComfortSettings } = await chrome.storage.local.get("cc98ComfortSettings");
          await chrome.storage.local.set({
            cc98ComfortSettings: { ...cc98ComfortSettings, themeMode, themeStyle }
          });
        },
        { themeMode, themeStyle }
      );
    page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror", (error) => report.errors.push(error.message));
    await page.goto(url);
    const records = page.locator("#cc98-comfort-app .transfer-records");
    const pager = records.locator(".ant-pagination");
    const item = (number) => pager.locator(`.ant-pagination-item-${number}`);
    const arrow = (kind) => pager.locator(`.ant-pagination-${kind}`);
    const next = arrow("next"),
      previous = arrow("prev");
    await pager.waitFor();
    const state = () => page.evaluate(() => window.__transferPagination);
    const waitForPage = async (value) => {
      await page.waitForFunction((value) => window.__transferPagination.page === value, value);
      assert.equal(
        (await pager.locator(".ant-pagination-item-active").textContent()).trim(),
        String(value)
      );
      assert.equal(
        await records.locator("#fixture-record-page").textContent(),
        `转账记录 · 第 ${value} 页`
      );
      assert.equal(page.url(), url, "native pagination must keep the transfer route");
    };

    async function measure(name, { ascii = false, dark = false, narrow = false } = {}) {
      // Ant v3 animates a few of its controls through a theme change. Wait for
      // the current CSS transitions rather than measuring a fractional radius.
      await pager.evaluate(async (element) => {
        element.getBoundingClientRect();
        const transitions = element
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation.playState !== "finished" &&
              Number.isFinite(animation.effect?.getTiming().iterations)
          );
        await Promise.allSettled(transitions.map((animation) => animation.finished));
      });
      const data = await pager.evaluate((element) => {
        const rect = (el) => {
          const { x, y, right, width, height } = el.getBoundingClientRect();
          return { x, y, right, width, height };
        };
        const box = (node) => {
          const isArrow = node.matches(".ant-pagination-prev, .ant-pagination-next");
          const face = isArrow ? node.querySelector(".ant-pagination-item-link") : node;
          const fg = face.querySelector(":scope > a") || face;
          const css = getComputedStyle(face),
            text = getComputedStyle(fg);
          const ellipsis = face.querySelector(".ant-pagination-item-ellipsis");
          let ellipsisInk = null;
          if (ellipsis && Number(getComputedStyle(ellipsis).opacity) > 0.5) {
            const range = document.createRange();
            range.selectNodeContents(ellipsis);
            ellipsisInk = rect(range);
          }
          return {
            title: node.getAttribute("title"),
            label: node.textContent.trim(),
            active: node.classList.contains("ant-pagination-item-active"),
            disabled: node.classList.contains("ant-pagination-disabled"),
            jump: node.matches(".ant-pagination-jump-prev, .ant-pagination-jump-next"),
            isArrow,
            face: face.tagName,
            rect: rect(node),
            ellipsisInk,
            background: css.backgroundColor,
            foreground: text.color,
            border: css.borderTopColor,
            radius: css.borderTopLeftRadius,
            shadow: css.boxShadow,
            cursor: css.cursor
          };
        };
        return {
          viewport: innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          pager: rect(element),
          pagerScrollWidth: element.scrollWidth,
          controls: [...element.children].filter((node) => node.getClientRects().length).map(box),
          unrelatedBackground: getComputedStyle(
            document.querySelector("#fixture-unrelated-pager .ant-pagination-item")
          ).backgroundColor,
          display: getComputedStyle(element).display
        };
      });
      report.layouts[name] = data;
      if (output) await pager.screenshot({ path: path.join(output, `${name}.png`) });
      const idle = data.controls.find(
        (control) => !control.isArrow && !control.active && !control.jump
      );
      const active = data.controls.find((control) => control.active);
      const arrows = data.controls.filter((control) => control.isArrow);
      assert(idle && active && arrows.length === 2);
      if (baseline) {
        assert.equal(idle.background, "rgb(255, 255, 255)");
        assert(arrows.every((arrow) => arrow.background === "rgb(255, 255, 255)"));
        return;
      }
      if (dark) {
        assert.notEqual(idle.background, "rgb(255, 255, 255)");
        assert(arrows.every((arrow) => arrow.background !== "rgb(255, 255, 255)"));
      }
      assert(
        active.background !== idle.background ||
          active.border !== idle.border ||
          active.shadow !== idle.shadow,
        `${name}: selected page has a visibly distinct treatment`
      );
      assert(
        data.controls.every((control) =>
          ascii ? parseFloat(control.radius) === 0 : parseFloat(control.radius) > 0
        ),
        `${name}: rounded modern or square ASCII controls`
      );
      assert.equal(
        data.unrelatedBackground,
        "rgb(255, 255, 255)",
        "pagination outside transfer records is unchanged"
      );
      assert(
        data.documentWidth <= data.viewport + 1 && data.pagerScrollWidth <= data.pager.width + 1,
        `${name}: no page-wide or pager-local horizontal overflow`
      );
      assert(
        data.controls.every(
          (control) =>
            control.rect.x >= data.pager.x - 1 && control.rect.right <= data.pager.right + 1
        ),
        `${name}: all controls are inside the track`
      );
      for (const jump of data.controls.filter((control) => control.jump && control.ellipsisInk)) {
        const item = jump.rect,
          ink = jump.ellipsisInk;
        assert(
          ink.x >= item.x - 1 && ink.right <= item.right + 1,
          `${name}: ellipsis stays inside ${jump.title}`
        );
        assert(
          Math.abs(ink.x + ink.width / 2 - item.x - item.width / 2) <= 2,
          `${name}: ellipsis is centered inside ${jump.title}`
        );
      }
      if (narrow)
        assert(
          new Set(data.controls.map((control) => Math.round(control.rect.y))).size > 1,
          "an extended set of pages has room to wrap on a phone"
        );
    }

    await waitForPage(1);
    if (baseline) {
      await item(5).click();
      await waitForPage(5);
      await measure("old-dark-white", { dark: true });
    } else {
      const clickDisabled = async (arrow, expected) => {
        assert.match(await arrow.getAttribute("class"), /\bant-pagination-disabled\b/);
        await arrow.scrollIntoViewIfNeeded();
        const rect = await arrow.boundingBox();
        await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
        await waitForPage(expected);
      };
      await clickDisabled(previous, 1);
      assert.deepEqual((await state()).changes, []);
      await item(3).locator("a").click();
      await waitForPage(3);
      await next.locator(".ant-pagination-item-link").click();
      await waitForPage(4);
      await previous.locator(".ant-pagination-item-link").click();
      await waitForPage(3);

      const oldPager = await pager.elementHandle();
      await page.evaluate(() => window.__transferPagination.replace());
      assert(
        await oldPager.evaluate((node) => !node.isConnected),
        "React replaced the complete native pager DOM"
      );
      await item(5).press("Enter");
      await waitForPage(5);
      await page.mouse.move(3, 3);
      await page.locator("body").evaluate((node) => node.ownerDocument.activeElement.blur());
      await measure("modern-dark", { dark: true });
      assert.deepEqual((await state()).changes, [3, 4, 3, 5]);

      await changeTheme("light", "modern");
      await page.waitForFunction(
        () => document.documentElement.dataset.cc98ComfortTone === "light"
      );
      await measure("modern-light");
      const findCurrent = (name) => report.layouts[name].controls.find((control) => control.active);
      assert.notEqual(
        findCurrent("modern-dark").background,
        findCurrent("modern-light").background
      );
      await changeTheme("dark", "ascii");
      await page.setViewportSize({ width: 360, height: 940 });
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.cc98ComfortTone === "dark" &&
          document.documentElement.dataset.cc98ComfortStyle === "ascii"
      );
      await measure("ascii-narrow", { dark: true, ascii: true, narrow: true });
      const jump = pager.locator(".ant-pagination-jump-next");
      await jump.hover();
      await page.waitForFunction(() => {
        const jump = document.querySelector(".transfer-records .ant-pagination-jump-next");
        return (
          Number(getComputedStyle(jump.querySelector(".ant-pagination-item-link-icon")).opacity) >
            0.98 &&
          Number(getComputedStyle(jump.querySelector(".ant-pagination-item-ellipsis")).opacity) <
            0.02
        );
      });
      await jump.click();
      await waitForPage(10);
      await item(17).locator("a").click();
      await waitForPage(17);
      await clickDisabled(next, 17);
      report.actions = (await state()).changes;
      assert.deepEqual(report.actions, [3, 4, 3, 5, 10, 17]);
    }
    assert.deepEqual(report.errors, []);
    console.log(
      `Transfer record pager ${baseline ? "old white backgrounds reproduced" : "verified: native controls/replacement, keyboard, light/dark and narrow ASCII"}.`
    );
  } catch (error) {
    report.failure = error.stack;
    if (page && output)
      await page
        .screenshot({
          path: path.join(output, baseline ? "baseline-failure.png" : "candidate-failure.png")
        })
        .catch(() => {});
    throw error;
  } finally {
    if (output)
      await fs.writeFile(
        path.join(output, baseline ? "baseline.json" : "candidate.json"),
        JSON.stringify(report, null, 2) + "\n"
      );
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
