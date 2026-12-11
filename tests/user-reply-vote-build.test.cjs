// Exercise the built MV3 extension with native-style user-reply DOM and a synthetic topic.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = path.resolve(process.env.CC98_REBORN_TEST_ROOT || path.join(__dirname, ".."));
const fromRepo = createRequire(path.join(root, "package.json"));
const { chromium } = fromRepo("playwright");
const { executable, postFixture } = fromRepo("./tests/new-topics-virtual.test.cjs");
const build = path.resolve(process.argv[2] || path.join(root, "dist/chrome-mv3"));
const output = process.env.CC98_REPLY_VOTE_EVIDENCE;
const origin = "https://www.cc98.org";
const replies = `${origin}/usercenter/myposts/ishot/0/1`;
const topic = `${origin}/topic/7000000/1`;
const metaSelector = ".user-post-info";
const capsuleSelector = ".cc98-rebuild-vote-capsule.cc98-rebuild-reply-votes";
const countSelector = (kind) => `.cc98-rebuild-reply-vote-count[data-action-kind="${kind}"]`;

function bootReplies() {
  const date = "2026-10-13 13:43:36";
  const board = "校园生活与学习交流专区";
  function info(likes, dislikes) {
    const node = document.createElement("div");
    node.className = "user-post-info";
    node.innerHTML = `<a class="user-post-date">${date}</a><a class="user-post-like-count">赞：${likes}</a><a class="user-post-like-count">踩：${dislikes}</a><a class="user-post-board" href="/board/81">${board}</a>`;
    for (const count of node.querySelectorAll(".user-post-like-count")) {
      count.addEventListener("click", () => window.__voteFixture.nativeReplyCountClicks++);
    }
    return node;
  }
  window.__voteFixture = {
    nativeReplyCountClicks: 0,
    replaceInfo(id, likes, dislikes) {
      const previous = document.querySelector(`#${id} .user-post-info`);
      previous.replaceWith(info(likes, dislikes));
      return previous;
    }
  };
  for (const [id, text, likes, dislikes] of [
    ["zero", "这是我回复的第一条记录。", 0, 0],
    ["nonzero", "这条回复有独立的赞和踩计数。", 12, 3]
  ]) {
    const item = document.createElement("div");
    item.id = id;
    item.className = "user-post";
    const content = document.createElement("div");
    content.className = "user-post-content";
    content.innerHTML = `<p><a href="/topic/7000000/1#1">${text}</a></p>`;
    item.append(info(likes, dislikes), content);
    document.getElementById("fixture-posts").append(item);
  }
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(build, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  const baseReplies = await fs.readFile(path.join(root, "tests/user-reply-quotes.html"), "utf8");
  const fixtureReplies = baseReplies
    .replace(/<link rel="stylesheet" href="\/src\/[^"]+">/g, "")
    .replace(/<script>[\s\S]*?<\/script>/, `<script>(${bootReplies})()</script>`)
    .replace(/<script src="\/src\/[^"]+"><\/script>/g, "");
  const fixtureTopic = postFixture()
    .replace("</head>", '<link rel="stylesheet" href="/tests/fixtures/native-forum.css"></head>')
    .replace(
      '<div class="comment1">发表于 2026-10-17 08:20:11</div>',
      '<div class="comment1">发表于 2026-10-17 08:20:11</div><div class="reply-footer"><button id="native-like">赞 2</button><button id="native-dislike">踩 1</button></div>'
    )
    .replace(
      "</body>",
      '<script>window.__topicVotes=[]; for(const kind of ["like","dislike"]) document.getElementById("native-" + kind).addEventListener("click", () => __topicVotes.push(kind));</script></body>'
    );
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
    measurements: {},
    layoutFindings: [],
    errors: []
  };
  let page;
  try {
    if (output) await fs.mkdir(output, { recursive: true });
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "chrome-extension:") return route.continue();
      if (url.origin !== origin) return route.abort();
      if (url.pathname === new URL(replies).pathname || url.pathname === new URL(topic).pathname) {
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: url.pathname.includes("/usercenter/") ? fixtureReplies : fixtureTopic
        });
      }
      if (url.pathname === "/tests/fixtures/native-forum.css")
        return route.fulfill({
          path: path.join(root, "tests/fixtures/native-forum.css"),
          contentType: "text/css; charset=utf-8"
        });
      return route.abort();
    });
    await context.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"测试用户"}');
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
          themeMode: "dark",
          themeStyle: "modern",
          themePalette: "custom",
          themeCustomPrimary: "#eeff00",
          themeCustomSecondary: "#00aaaf",
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: 795406,
          userName: "测试用户",
          boundAt: 42
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const change = (patch) =>
      worker.evaluate(async (patch) => {
        const { cc98ComfortSettings } = await chrome.storage.local.get("cc98ComfortSettings");
        await chrome.storage.local.set({
          cc98ComfortSettings: { ...cc98ComfortSettings, ...patch }
        });
      }, patch);
    page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror", (error) => report.errors.push(error.message));
    await page.goto(replies);
    const info = (id) => page.locator(`#${id} ${metaSelector}`);
    const group = (id) => info(id).locator(capsuleSelector);
    async function assertCounts(id, expected) {
      await group(id).waitFor();
      assert.equal(await info(id).getByRole("group", { name: "赞和踩", exact: true }).count(), 1);
      assert.equal(await group(id).count(), 1);
      assert.equal(
        await group(id).locator("a[href], button, [tabindex]:not([tabindex='-1'])").count(),
        0
      );
      for (const [index, kind] of ["like", "dislike"].entries()) {
        const count = group(id).locator(countSelector(kind));
        assert.equal((await count.textContent()).trim(), String(expected[index]));
        assert.equal(
          await count.getAttribute("aria-label"),
          `${index === 0 ? "赞" : "踩"} ${expected[index]}`
        );
        assert.equal(await count.evaluate((node) => node.tabIndex), -1);
      }
      const native = info(id).locator("a.user-post-like-count");
      assert.deepEqual(
        await native.allTextContents(),
        expected.map((number, index) => `${index === 0 ? "赞" : "踩"}：${number}`)
      );
      assert(
        (await native.first().isHidden()) && (await native.last().isHidden()),
        "original React counters remain in DOM but are not painted twice"
      );
      assert.equal(await info(id).locator(".user-post-date").textContent(), "2026-10-13 13:43:36");
      assert.equal(await info(id).locator(".user-post-board").getAttribute("href"), "/board/81");
    }

    async function measure(id, name, { ascii = false, sameLine = false } = {}) {
      const data = await info(id).evaluate((meta, capsuleSelector) => {
        const group = meta.querySelector(capsuleSelector),
          counts = [...group.querySelectorAll(".cc98-rebuild-reply-vote-count")];
        const date = meta.querySelector(".user-post-date"),
          board = meta.querySelector(".user-post-board");
        const style = getComputedStyle(group);
        const rect = (node) => {
          const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
          return { x, y, width, height, right, bottom };
        };
        const sample = document.createElement("span");
        sample.style.backgroundColor = "var(--cc98-comfort-accent-2)";
        meta.append(sample);
        const tint = getComputedStyle(sample).backgroundColor;
        sample.remove();
        return {
          meta: rect(meta),
          date: rect(date),
          group: rect(group),
          board: rect(board),
          color: style.color,
          background: style.backgroundColor,
          radius: style.borderTopLeftRadius,
          tint,
          viewport: innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          counts: counts.map((node) => {
            const s = getComputedStyle(node),
              before = getComputedStyle(node, "::before");
            return {
              content: before.content,
              pseudoPresent: before.content !== "none",
              foreground: s.color,
              background: s.backgroundColor,
              borderLeft: s.borderLeftWidth,
              borderRight: s.borderRightWidth,
              borderInlineStart: s.borderInlineStartWidth,
              borderStyle: s.borderInlineStartStyle,
              hoverCursor: s.cursor,
              geometry: rect(node)
            };
          })
        };
      }, capsuleSelector);
      report.measurements[name] = data;
      assert.notEqual(data.background, data.tint, `${name} does not reuse the yellow-accent fill`);
      assert(
        data.counts.every(
          (count) => count.background !== data.tint && count.hoverCursor !== "pointer"
        )
      );
      assert.deepEqual(
        data.counts.map((count) => count.content.replace(/^['"]|['"]$/g, "")),
        ["▲", "▼"]
      );
      assert(
        data.counts.some(
          (count) => parseFloat(count.borderLeft) > 0 || parseFloat(count.borderRight) > 0
        ),
        "the counts have an internal divider"
      );
      assert.equal(parseFloat(data.radius) > 0, !ascii, `${name} respects the theme shape`);
      assert(data.documentWidth <= data.viewport + 1, `${name}: no horizontal page overflow`);
      for (const part of [data.date, data.group, data.board]) {
        assert(
          part.x >= data.meta.x - 1 && part.right <= data.meta.right + 1,
          `${name}: metadata fits its row`
        );
      }
      if (sameLine) {
        const middle = [data.date, data.group, data.board].map((part) => part.y + part.height / 2);
        if (Math.max(...middle) - Math.min(...middle) > 3) {
          report.layoutFindings.push(`${name}: metadata vertical midpoints differ: ${middle}`);
        }
        assert(
          data.date.right < data.group.x && data.group.right < data.board.x,
          `${name}: date, capsule and board order`
        );
      }
      if (output) await info(id).screenshot({ path: path.join(output, `${name}.png`) });
    }

    await assertCounts("zero", [0, 0]);
    await assertCounts("nonzero", [12, 3]);
    await measure("zero", "dark-modern", { sameLine: true });
    await group("zero").click();
    assert.equal(await page.evaluate(() => window.__voteFixture.nativeReplyCountClicks), 0);
    assert.equal(page.url(), replies);

    await page.evaluate(() => {
      window.__oldVoteMeta = window.__voteFixture.replaceInfo("nonzero", 1202, 13);
    });
    await group("nonzero").locator(countSelector("like")).filter({ hasText: "1202" }).waitFor();
    await assertCounts("nonzero", [1202, 13]);
    assert(await page.evaluate(() => !window.__oldVoteMeta.isConnected));

    await change({ themeMode: "light" });
    await page.waitForFunction(() => document.documentElement.dataset.cc98ComfortTone === "light");
    await measure("nonzero", "light-modern", { sameLine: true });
    assert.notEqual(
      report.measurements["dark-modern"].counts[0].foreground,
      report.measurements["light-modern"].counts[0].foreground,
      "count text follows light and dark theme colors"
    );
    await change({ themeMode: "dark", themeStyle: "ascii" });
    await page.setViewportSize({ width: 360, height: 900 });
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.cc98ComfortTone === "dark" &&
        document.documentElement.dataset.cc98ComfortStyle === "ascii"
    );
    await measure("nonzero", "dark-ascii-narrow", { ascii: true });

    await change({ enabled: false });
    await group("nonzero").waitFor({ state: "hidden" });
    const originals = info("nonzero").locator("a.user-post-like-count");
    await originals.first().waitFor();
    await originals.last().waitFor();
    assert.deepEqual(await originals.allTextContents(), ["赞：1202", "踩：13"]);
    await change({ enabled: true, themeStyle: "modern", themeMode: "dark" });
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(topic);
    const interactive = page.locator(
      "#cc98-comfort-app .cc98-rebuild-post-actions .cc98-rebuild-vote-capsule"
    );
    await interactive.waitFor();
    for (const kind of ["like", "dislike"]) {
      const button = interactive.locator(`button[data-action-kind="${kind}"]`);
      await button.click();
    }
    assert.deepEqual(await page.evaluate(() => window.__topicVotes), ["like", "dislike"]);
    assert.equal(await page.locator(capsuleSelector).count(), 0);
    report.topicVoteClicks = ["like", "dislike"];
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.layoutFindings, []);
    console.log(
      "My Replies vote capsule: zero/nonzero, native re-render, three layouts, disable fallback, and ordinary topic vote clicks passed."
    );
  } catch (error) {
    report.failure = error.stack;
    if (page && output)
      await page.screenshot({ path: path.join(output, "failure.png") }).catch(() => {});
    throw error;
  } finally {
    if (output)
      await fs.writeFile(
        path.join(output, "validation.json"),
        JSON.stringify(report, null, 2) + "\n"
      );
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
