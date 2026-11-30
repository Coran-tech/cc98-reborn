const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { listFixture, postFixture } = require("./new-topics-virtual.test.cjs");

const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const settingsKey = "cc98ComfortSettings",
  privacyKey = "cc98RebornQuestionPrivacyAccepted:v1";
const directTopic = 7000001,
  drawerTopic = 7000000;
const topicUrl = (id) => origin + "/topic/" + id + "/1";
const selector = ".cc98-rebuild-post[data-post-floor='1'] .cc98-question-action";
const settings = (enabled) => ({
  enabled: true,
  rebuildUi: true,
  topicDrawerEnabled: true,
  questionMarkEnabled: enabled,
  previsitFirstPageForTopicImages: false,
  prewarmPostImages: false
});

async function expectCount(owner, number, mine) {
  await owner.waitForFunction(
    ({ selector, number, mine }) => {
      const button = document.querySelector(selector);
      return (
        !!document.querySelector(".cc98-question-notice") ||
        (button &&
          !button.disabled &&
          button.getAttribute("aria-pressed") === String(mine) &&
          button.querySelector(".cc98-question-count")?.textContent === String(number))
      );
    },
    { selector, number, mine }
  );
  assert.equal(
    await owner
      .locator(".cc98-question-notice")
      .allTextContents()
      .then((a) => a.join("; ")),
    ""
  );
}

async function main() {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`
    ],
    viewport: { width: 1400, height: 850 }
  });
  try {
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const { origin: host, pathname, protocol } = new URL(route.request().url());
      if (protocol === "chrome-extension:") return route.continue();
      if (host !== origin) return route.abort();
      const body =
        pathname === "/newTopics"
          ? listFixture(2)
          : /^\/topic\/700000[01](?:\/1)?$/.test(pathname)
            ? postFixture()
            : null;
      return body
        ? route.fulfill({ contentType: "text/html; charset=utf-8", body })
        : route.abort();
    });
    await context.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem(
          "userInfo",
          "obj-" + JSON.stringify({ id: 795406, name: "LocalTester" })
        );
    });

    await worker.evaluate(async (defaults) => {
      await chrome.storage.local.set({
        cc98ComfortSettings: defaults,
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: "795406",
          userName: "LocalTester",
          boundAt: 42
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      });
      await chrome.storage.session.set({
        "cc98RebornQuestionSession:v1": {
          token: "fixture-only",
          bindingEpoch: 42,
          expiresAt: Date.now() + 60000
        }
      });
      // Stub only the external service at its HTTP boundary. All privacy, settings,
      // account/document checks, batching and storage are the production worker.
      const votes = new Set();
      globalThis.__questionRequests = [];
      globalThis.fetch = async (input, init) => {
        const url = new URL(input);
        if (url.origin !== "https://question.coranqwq.xyz") throw new Error("offline test");
        const body = JSON.parse(init.body);
        globalThis.__questionRequests.push({ path: url.pathname, body });
        if (
          init.method !== "POST" ||
          new Headers(init.headers).get("Authorization") !== "Bearer fixture-only"
        )
          return Response.json({ error: "invalid synthetic session" }, { status: 401 });
        const key = (floor) => body.topicId + ":" + floor;
        const state = (floor) => ({
          count: Number(votes.has(key(floor))),
          mine: votes.has(key(floor))
        });
        if (url.pathname === "/api/questions/batch")
          return Response.json({
            items: Object.fromEntries(body.floors.map((f) => [f, state(f)]))
          });
        if (url.pathname === "/api/questions/toggle") {
          const k = key(body.floor);
          if (votes.has(k)) votes.delete(k);
          else votes.add(k);
          return Response.json(state(body.floor));
        }
        throw new Error("unexpected call to synthetic question service: " + url.pathname);
      };
    }, settings(false));
    const requests = () => worker.evaluate(() => globalThis.__questionRequests);
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(topicUrl(directTopic));
    await page.locator(".cc98-rebuild-post").first().waitFor();
    assert.equal(await page.locator(selector).count(), 0);
    await worker.evaluate(
      ([key, value]) => chrome.storage.local.set({ [key]: value }),
      [settingsKey, settings(true)]
    );
    const action = page.locator(selector);
    await action.click();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal((await requests()).length, 0, "no calls before consent");
    assert.deepEqual(await worker.evaluate((key) => chrome.storage.local.get(key), privacyKey), {});
    await action.click();
    await page.getByRole("button", { name: "同意并继续", exact: true }).click();
    await expectCount(page, 1, true);
    assert.equal(
      (await worker.evaluate((key) => chrome.storage.local.get(key), privacyKey))[privacyKey],
      true
    );
    await action.click();
    await expectCount(page, 0, false);
    assert.deepEqual(
      (await requests()).filter((r) => r.path.endsWith("/toggle")).map((r) => r.body),
      [
        { topicId: directTopic, floor: 1 },
        { topicId: directTopic, floor: 1 }
      ]
    );
    assert(
      (await requests()).some(
        (r) =>
          r.path.endsWith("/batch") &&
          r.body.topicId === directTopic &&
          r.body.floors.join(",") === "1"
      )
    );

    await page.goto(origin + "/newTopics");
    const link = page.locator("#cc98-comfort-app a.cc98-rebuild-card-title").first();
    await link.click();
    const frame = await (
      await page.locator(".cc98-topic-drawer-frame").elementHandle()
    ).contentFrame();
    await expectCount(frame, 0, false);
    await frame.locator(selector).click();
    await expectCount(frame, 1, true);
    assert.equal(page.url(), origin + "/newTopics");
    assert.deepEqual((await requests()).filter((r) => r.path.endsWith("/toggle")).at(-1).body, {
      topicId: drawerTopic,
      floor: 1
    });
    await page.getByRole("button", { name: "关闭帖子侧窗", exact: true }).click();

    // Same-document navigation: the sending content script was originally injected on the list.
    await page.evaluate(
      ({ href, html }) => {
        history.pushState({}, "", href);
        const doc = new DOMParser().parseFromString(html, "text/html");
        document.querySelector("#root").replaceChildren(...doc.querySelector("#root").childNodes);
        dispatchEvent(new PopStateEvent("popstate"));
      },
      { href: topicUrl(directTopic), html: postFixture() }
    );
    await expectCount(page, 0, false);
    const count = (await requests()).length;
    await page.evaluate(() =>
      localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 795407, name: "OtherTester" }))
    );
    await action.click();
    await page
      .locator(".cc98-question-notice")
      .filter({ hasText: "当前网页账号与已绑定 OpenID 不一致" })
      .waitFor();
    assert.equal(
      (await requests()).length,
      count,
      "a mismatched account must not contact the service"
    );
    await worker.evaluate(
      ([key, value]) => chrome.storage.local.set({ [key]: value }),
      [settingsKey, settings(false)]
    );
    await action.waitFor({ state: "detached" });
    console.log(
      "Built extension: question consent, counts, undo, drawer, SPA, account mismatch and disabled state passed offline."
    );
  } finally {
    await context.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
