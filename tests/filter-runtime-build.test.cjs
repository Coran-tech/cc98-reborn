// Run against the WXT-built/repackaged extension: node tests/filter-runtime-build.test.cjs [extension directory]
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const root = process.env.CC98_REBORN_SOURCE || path.resolve(__dirname, "..");
const { chromium } = require(require.resolve("playwright", { paths: [root] }));
const { executable, listFixture, postFixture } = require(
  path.join(root, "tests/new-topics-virtual.test.cjs")
);

const origin = "https://www.cc98.org";
const extension = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const url = origin + "/topic/7000000/1";
const newTopics = origin + "/newTopics";
const previews = process.env.CC98_FILTER_PREVIEWS;
const failedBody = "模拟工作线程错误";
const fixtureError = "Fixture error: this regex verdict is unavailable";
const quote =
  '<div style="background-color:#f5faff;border:1px solid #ccc;max-height:800px;overflow-y:auto">bundle-regex-hit（仅在旧式引用内）</div>';
const posts = [
  "<p>正常发言：正则不命中。</p>",
  "<p>正则命中：bundle-regex-hit。</p>",
  quote + "<p>旧式引用之外的正文。</p>",
  "<p>语义命中：bundle-semantic-hit。</p>",
  "<p>" + failedBody + "，即使正文包含 bundle-regex-hit，也应保持可见。</p>"
];
const html = postFixture().replace(/<div class="reply".+?(?=<div class="pagination">)/, (row) =>
  posts
    .map((post, index) => {
      const floor = String(index + 1);
      return row
        .replace("reply70000001", "reply7000000" + floor)
        .replace('data-floor="1"', 'data-floor="' + floor + '"')
        .replace('class="reply-floor">1', 'class="reply-floor">' + floor)
        .replace(/<article>.+?<\/article>/, "<article>" + post + "</article>");
    })
    .join("")
);

function holdRegexReplies(failedText, error) {
  // Run only in the copied extension's sandboxed detector iframe. The actual
  // worker still evaluates the rule; keep its replies pending on demand.
  const jobs = new Map();
  const held = [];
  const workerPost = Worker.prototype.postMessage;
  const reply = MessagePort.prototype.postMessage;
  let holding = true;
  Worker.prototype.postMessage = function (message, ...args) {
    jobs.set(message.id, message.text);
    return workerPost.call(this, message, ...args);
  };
  MessagePort.prototype.postMessage = function (result, ...args) {
    if (!jobs.has(result.id)) return reply.call(this, result, ...args);
    if (jobs.get(result.id).includes(failedText)) result = { id: result.id, index: -1, error };
    jobs.delete(result.id);
    if (holding) held.push({ port: this, result, args });
    else return reply.call(this, result, ...args);
  };
  window.__cc98FilterFixture = {
    get heldCount() {
      return held.length;
    },
    release() {
      holding = false;
      for (const { port, result, args } of held.splice(0)) reply.call(port, result, ...args);
    }
  };
}

async function browserWithHeldFilterReplies() {
  const temp = await fs.realpath(os.tmpdir());
  const scratch = await fs.mkdtemp(path.join(temp, "cc98-pending-filter-"));
  const cleanup = async () => {
    const resolved = await fs.realpath(scratch);
    assert.equal(path.dirname(resolved), temp);
    assert(path.basename(resolved).startsWith("cc98-pending-filter-"));
    await fs.rm(resolved, { recursive: true, force: true });
  };
  try {
    await fs.cp(extension, scratch, { recursive: true });
    const bridge = path.join(scratch, "src/content-filter-frame.js");
    const realBridge = await fs.readFile(bridge, "utf8");
    await fs.writeFile(
      bridge,
      "(" +
        holdRegexReplies +
        ")(" +
        JSON.stringify(failedBody) +
        "," +
        JSON.stringify(fixtureError) +
        ");\n" +
        realBridge
    );
    const context = await chromium.launchPersistentContext("", {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
      headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        "--load-extension=" + scratch,
        "--disable-extensions-except=" + scratch,
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--no-proxy-server"
      ],
      viewport: { width: 1300, height: 870 }
    });
    return { context, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function getContentWorld(context, page) {
  const cdp = await context.newCDPSession(page);
  const ids = new Set();
  cdp.on("Runtime.executionContextCreated", ({ context: realm }) => {
    if (realm.auxData?.type === "isolated") ids.add(realm.id);
  });
  cdp.on("Runtime.executionContextsCleared", () => ids.clear());
  await cdp.send("Runtime.enable");
  return async () => {
    for (const contextId of ids) {
      const evalInWorld = async (fn, input) => {
        const response = await cdp.send("Runtime.evaluate", {
          contextId,
          expression: "(" + fn + ")(" + JSON.stringify(input) + ")",
          returnByValue: true
        });
        if (response.exceptionDetails) throw new Error(response.result.description);
        return response.result.value;
      };
      if (await evalInWorld(() => Boolean(globalThis.CC98RebornContentFilter)).catch(() => false)) {
        return evalInWorld;
      }
    }
    throw new Error("Packaged CC98 content world missing");
  };
}

async function checkBodyVerdicts(surface, label) {
  const app = surface.locator("#cc98-comfort-app");
  const floor = (index) => app.locator('.cc98-rebuild-post[data-post-floor="' + index + '"]');
  const blocked = app.locator(".cc98-rebuild-blocked");
  const previewPage = surface.page?.() ?? surface;
  const detector = surface.locator("#cc98-content-filter-frame");
  await detector.waitFor({ state: "attached", timeout: 10000 });
  const frame = await (await detector.elementHandle()).contentFrame();
  await frame.waitForFunction(
    (count) => window.__cc98FilterFixture?.heldCount >= count,
    posts.length,
    { timeout: 10000 }
  );

  // Actual verdicts exist, but none has reached the page.
  await app.waitFor({ timeout: 10000 });
  assert.equal(await blocked.count(), 0, "no post folds while content rules are checking");
  for (let i = 1; i <= posts.length; ++i) {
    assert.ok(await floor(i).isVisible(), "rule evaluation must not hide floor " + i);
  }
  assert.doesNotMatch(await app.innerText(), /正在检查内容规则/);
  if (previews) await previewPage.screenshot({ path: path.join(previews, label + "-pending.png") });

  await frame.evaluate(() => window.__cc98FilterFixture.release());
  await blocked.filter({ hasText: "内容规则：/bundle-regex-hit/i" }).waitFor({ timeout: 10000 });
  assert.equal(await floor(2).count(), 0, "only the confirmed regex match is folded");
  assert.equal(await blocked.count(), 1);
  for (const i of [1, 3, 4, 5]) {
    assert.ok(
      await floor(i).isVisible(),
      "nonmatch, quoted match or worker error must not hide " + i
    );
  }
  if (previews) await previewPage.screenshot({ path: path.join(previews, label + "-settled.png") });
}

async function main() {
  if (previews) await fs.mkdir(previews, { recursive: true });
  const { context, cleanup } = await browserWithHeldFilterReplies();
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      if (route.request().url().startsWith("chrome-extension://")) return route.continue();
      if (route.request().url() === url && route.request().isNavigationRequest()) {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      }
      if (route.request().url() === newTopics && route.request().isNavigationRequest()) {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: listFixture(12) });
      }
      return route.abort();
    });
    await context.addInitScript(() => {
      if (location.origin !== "https://www.cc98.org" || window !== window.top) return;
      localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"LocalTester"}');
      localStorage.setItem("accessToken", "str-Bearer offline-filter-fixture");
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: 795406,
          userName: "LocalTester",
          boundAt: 42
        }
      })
    );
    const settings = {
      enabled: true,
      rebuildUi: true,
      prewarmPostImages: false,
      previsitFirstPageForTopicImages: false,
      topicDrawerEnabled: true,
      openLinksInNewTab: false,
      themeStyle: "modern",
      themeMode: "dark",
      blockedContentRules: JSON.stringify(["/bundle-regex-hit/i"])
    };
    const setSettings = (value) =>
      worker.evaluate(
        (settings) => chrome.storage.local.set({ cc98ComfortSettings: settings }),
        value
      );
    await setSettings(settings);
    const page = await context.newPage();
    const getWorld = await getContentWorld(context, page);
    await page.goto(url);
    await page.bringToFront();
    const app = page.locator("#cc98-comfort-app");
    await app.waitFor({ timeout: 10000 });
    const evaluate = await getWorld();
    const floor = (index) => app.locator('.cc98-rebuild-post[data-post-floor="' + index + '"]');
    const blocked = app.locator(".cc98-rebuild-blocked");

    await checkBodyVerdicts(page, "topic");
    const regexWorker = await evaluate(() => ({
      status: globalThis.CC98RebornContentFilter.status(),
      errors: globalThis.CC98RebornContentFilter.errors()
    }));
    assert.equal(regexWorker.status.pending, 0);
    assert.ok(regexWorker.status.bodyEntries > 0);
    assert.deepEqual(regexWorker.errors, [fixtureError]);
    const ownText = await evaluate(
      (markup) => globalThis.CC98RebornContentFilter.ownText({ contentHtml: markup }),
      quote + '<div style="font-weight:bold">正文样式保留</div><p>纯正文</p>'
    );
    assert.match(ownText, /正文样式保留\s+纯正文/);
    assert.doesNotMatch(ownText, /仅在旧式引用内/);

    const list = await context.newPage();
    await list.goto(newTopics);
    await list.locator('a.cc98-rebuild-card-title[href*="/topic/7000000/1"]').first().click();
    const drawerFrame = list.locator(".cc98-topic-drawer-frame");
    await drawerFrame.waitFor();
    const drawer = await (await drawerFrame.elementHandle()).contentFrame();
    await checkBodyVerdicts(drawer, "drawer");
    await list.close();
    await page.bringToFront();

    // Replace only the optional local-model reply. The extension still owns
    // settings, account detection, queuing, quote extraction, and DOM refresh.
    const semantic = {
      ...settings,
      blockedContentRules: "[]",
      semanticFilterEnabled: true,
      semanticFilterModel: "cold",
      semanticFilterThreshold: 0.8
    };
    await evaluate((testSettings) => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      globalThis.__cc98SemanticRequests = [];
      const signature = globalThis.CC98RebornSemanticFilterCore.signature(testSettings);
      chrome.runtime.sendMessage = (message, callback) => {
        if (!["CC98_SEMANTIC_ANALYZE", "CC98_SEMANTIC_CANCEL"].includes(message?.type)) {
          return typeof callback === "function" ? original(message, callback) : original(message);
        }
        const analyze = message.type === "CC98_SEMANTIC_ANALYZE";
        if (analyze) globalThis.__cc98SemanticRequests.push(message.text);
        const response = analyze
          ? {
              ok: true,
              requestId: message.requestId,
              configSignature: signature,
              result: {
                schemaVersion: 1,
                results: [
                  {
                    model: "cold",
                    truncated: false,
                    toxicityScore: message.text.includes("bundle-semantic-hit") ? 0.95 : 0.1
                  }
                ]
              }
            }
          : { ok: true };
        if (typeof callback === "function") queueMicrotask(() => callback(response));
        return Promise.resolve(response);
      };
    }, semantic);
    await setSettings(semantic);
    try {
      await blocked
        .filter({ hasText: "语义规则（实验性）：攻击性 95%" })
        .waitFor({ timeout: 10000 });
    } catch (error) {
      const state = await evaluate(() => ({
        status: globalThis.CC98RebornSemanticFilter.status(),
        requests: globalThis.__cc98SemanticRequests
      }));
      throw new Error(`${error.message}\nSemantic fixture state: ${JSON.stringify(state)}`, {
        cause: error
      });
    }
    assert.equal(await floor(4).count(), 0, "matching semantic result replaces the visible post");
    assert.ok(await floor(1).isVisible());
    assert.ok(await floor(3).isVisible());
    const requests = await evaluate(() => globalThis.__cc98SemanticRequests);
    assert.ok(
      requests.some(
        (text) => text.includes("旧式引用之外的正文") && !text.includes("bundle-regex-hit")
      )
    );

    // A synthetic account transition on the same route must discard a warm
    // verdict rather than reuse a guest-scoped entry for both accounts.
    const before = await evaluate(() =>
      globalThis.CC98RebornSemanticFilter.reason({
        type: "post",
        text: "语义命中：bundle-semantic-hit。"
      })
    );
    assert.match(before, /语义规则/);
    const result = await evaluate(() => {
      for (const link of document.querySelectorAll(".topBarUserName[href*='/user/id/795406']")) {
        link.href = "/user/id/795407";
        link.textContent = "SecondLocalTester";
      }
      localStorage.setItem("userInfo", JSON.stringify({ id: 795407, name: "SecondLocalTester" }));
      return globalThis.CC98RebornSemanticFilter.reason({
        type: "post",
        text: "语义命中：bundle-semantic-hit。"
      });
    });
    assert.equal(result, "", "previous account's finished verdict must not cross accounts");
    console.log(
      "WXT filter runtime: direct topic and topic drawer stay visible while verdicts are pending; confirmed hit, nonmatch, worker error, quotes, and semantic cache verified offline"
    );
  } finally {
    try {
      await context.close();
    } finally {
      await cleanup();
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
