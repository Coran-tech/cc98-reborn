// Offline MV3: board filters and limits, search scope, latest reply, joint reader history.
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");
const repo = path.resolve(process.env.CC98_TEST_REPO || path.join(__dirname, ".."));
const localRequire = createRequire(path.join(repo, "package.json"));
const { chromium } = localRequire("playwright");
const { postFixture, executable } = localRequire("./tests/new-topics-virtual.test.cjs");
const ext = path.resolve(process.argv[2] || path.join(repo, "dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const topic = "/topic/6758541/";
const board = "/board/105";
function html(body) {
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>CC98论坛</title>
    <div id="root"><div class="topBar-mainPage"><div class="topBarRow"><div class="topBarRight"><div class="topBarUserInfo"><a class="topBarUserName" href="/user/id/795406">LocalTester</a></div></div></div></div>${body}</div></html>`;
}
function boardHtml(page) {
  const rows = Array.from({ length: 20 }, (_, i) => {
    const id = i === 9 ? 6758541 : 7000100 + i;
    return `<div class="board-postItem-body"><div class="board-postItem-title"><a href="/topic/${id}/1">${i === 9 ? "glados" : "多线程环境下的异步消息处理和消息队列的实践"} · ${i + 1}</a> <a href="/topic/${id}/2">2</a></div><span class="board-postItem-userName">测试员</span></div>`;
  }).join("");
  return html(`<div class="board-body"><div class="board-head-body"><div class="board-head-name">编程技术</div>
    <div class="ant-collapse-content"><article><span style="color:#000077">版面标题</span><span style="color:#eeeeff">保持原色</span>
      <div style="overflow:auto;max-height:80px">${"<p>合成说明</p>".repeat(30)}</div>
    </article></div></div>
    <div class="board-postItem-head-option">全部</div><div class="board-postItem-head-option">精华</div>
    <div id="native"></div></div><script>
    const rows = ${JSON.stringify(rows)};
    function draw(best) {
      const n = ${page}, limit = best ? 43 : 696;
      const pager = '<ul class="board-pagination"><li>1</li><li>2</li><li>3</li><li>…</li><li>'+limit+'</li><li class="ant-pagination-options"><input></li></ul>';
      const items = best ? rows.replaceAll('/topic/7000', '/topic/8000') : rows;
      document.querySelector('#native').innerHTML = n > limit ? '' : pager+items.replace('glados', (best?'精华':'全部')+n+' glados')+pager;
    }
    document.querySelectorAll('.board-postItem-head-option').forEach((el,i)=>{
      el.onclick=()=>{
        if (i === 1 && location.search.includes('slow')) {
          el.setAttribute('aria-pressed', 'true');
          setTimeout(() => draw(true), 2200);
        } else draw(i===1);
      };
    });
    draw(false);</script>`);
}
function post(n) {
  return postFixture()
    .replace("合成内容。", '合成内容。<a href="/board/105/2">前往第二页版面</a>')
    .replaceAll("/topic/7000000/", topic)
    .replace('data-floor="1"', 'data-floor="' + (n * 10 - 9) + '"')
    .replace(
      '<span class="reply-floor">1</span>',
      '<span class="reply-floor">' + (n * 10 - 9) + "</span>"
    )
    .replace(
      '<a href="?page=1">1</a>',
      '<a href="' + topic + '1">1</a></li><li><a href="' + topic + '2">2</a>'
    );
}
const row = `<div class="focus-topic"><a class="focus-topic-title" href="${topic}1">离线测试主题</a>
  <a class="focus-topic-right" href="${board}">编程技术</a>
  <div class="focus-topic-info"><div><i class="fa fa-clock-o"></i>2009-06-09 21:12:20</div><div>35万</div>
  <div>最后回复：<a href="/user/name/Test">Test</a></div><div><a href="${topic}2#1">2026-12-26 13:48:32</a></div></div></div>`;
async function run() {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    viewport: { width: 1024, height: 640 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ]
  });
  try {
    await ctx.setOffline(true);
    await ctx.route(/^https?:/, (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin || r.request().resourceType() !== "document") return r.abort();
      const n = Number(u.pathname.split("/")[3] || 1);
      const body = u.pathname.startsWith(board)
        ? boardHtml(n)
        : u.pathname.startsWith(topic) || u.pathname === topic.slice(0, -1)
          ? post(n)
          : u.pathname === "/searchBoard"
            ? html(
                '<div class="focus-board-area"><a href="/board/105"><div class="focus-board">编程技术</div></a></div>'
              )
            : u.pathname === "/search"
              ? html(row)
              : u.pathname === "/focus/favorite"
                ? html(
                    `<div class="focus-root"><div class="focus"><div class="focus-nav"><a href="/focus/board">关注版面</a><a href="/focus/favorite">收藏更新</a></div><div class="focus-topic-topicArea">${row}</div></div></div>`
                  )
                : null;
      if (body === null) return r.abort();
      return r.fulfill({ body, contentType: "text/html; charset=utf-8" });
    });
    await ctx.addInitScript(() => {
      if (location.hostname === "www.cc98.org")
        localStorage.setItem("userInfo", 'obj-{"id":795406,"name":"LocalTester"}');
    });
    const sw =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 6000 }));
    await sw.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          topicDrawerEnabled: true,
          themeMode: "dark",
          themeStyle: "modern",
          openLinksInNewTab: false,
          prewarmPostImages: false,
          previsitFirstPageForTopicImages: false
        },
        "cc98RebornOpenIdBinding:v1": { bound: true, userId: 795406, userName: "LocalTester" },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const p = await ctx.newPage();
    // Keep the search fixture local even when the reader fetches another page.
    await p.route(origin + topic + "*", (r) => {
      if (r.request().resourceType() === "document") return r.fallback();
      const n = Number(new URL(r.request().url()).pathname.split("/")[3]) || 1;
      return r.fulfill({ body: post(n), contentType: "text/html; charset=utf-8" });
    });
    const capture = async (name) => {
      if (process.argv[3]) await p.screenshot({ path: path.join(process.argv[3], name + ".png") });
    };
    p.setDefaultTimeout(6500);
    const errors = [];
    if (process.env.CC98_NAV_TRACE) {
      p.on("framenavigated", (f) => console.log("nav", f.url()));
      p.on("pageerror", (e) => console.error(e.message));
      p.on("console", (m) => {
        if (m.type() === "error" && !m.text().includes("net::")) console.error(m.text());
      });
    }
    p.on("pageerror", (e) => errors.push(e.message));
    const active = p.locator(".cc98-rebuild-board-topic").nth(9);
    const title = active.locator(".cc98-rebuild-card-title");
    const input = p.locator(".cc98-rebuild-board-pager .cc98-rebuild-page-jump input");
    const checkBoard = async (filter, n) => {
      await title.waitFor();
      assert.match(await title.innerText(), new RegExp(filter + n));
      assert.equal(
        await p.locator(".cc98-rebuild-board-filter[aria-pressed=true]").textContent(),
        filter
      );
      const limit = filter === "精华" ? 43 : 696;
      for (const el of [input.first(), input.last()]) {
        assert.equal(await el.getAttribute("max"), String(limit));
        for (const test of [limit, limit + 1, 0, 9999]) {
          await el.fill(String(test));
          assert.equal(await el.evaluate((x) => x.checkValidity()), test === limit);
        }
      }
    };
    await p.goto(origin + board);
    const notice = p.locator(".cc98-rebuild-board-notice");
    await notice.locator("summary").click();
    await notice.getByText("展开全部").click();
    const dark = notice.getByText("版面标题");
    const color = () => dark.evaluate((el) => getComputedStyle(el).color);
    const original = await color();
    await notice.getByText("增强文字对比").click();
    assert.notEqual(await color(), original);
    assert.equal(
      await notice.getByText("保持原色").evaluate((el) => getComputedStyle(el).color),
      "rgb(238, 238, 255)"
    );
    await capture("contrast");
    await notice.getByText("查看原色").click();
    assert.equal(await color(), original);
    await notice.locator("summary").click();
    await checkBoard("全部", 1);
    await input.first().press("Enter");
    await p.locator(".cc98-rebuild-board-pager button").last().click();
    assert.equal(p.url(), origin + board);
    await p.locator(".cc98-rebuild-board-pager").first().getByText("2", { exact: true }).click();
    await checkBoard("全部", 2);
    await p.goBack();
    await checkBoard("全部", 1);
    await p.goForward();
    await checkBoard("全部", 2);
    await p.goBack();
    await checkBoard("全部", 1);
    await p.getByRole("button", { name: "精华", exact: true }).click();
    await checkBoard("精华", 1);
    await p.locator(".cc98-rebuild-board-pager").first().getByText("2", { exact: true }).click();
    await checkBoard("精华", 2);
    await p.reload();
    await checkBoard("精华", 2);
    await p.goBack();
    await checkBoard("精华", 1);
    await p.goBack();
    await checkBoard("全部", 1);
    await p.goForward();
    await checkBoard("精华", 1);
    await p.goForward();
    await checkBoard("精华", 2);
    await p.evaluate(() => window.scrollTo(0, 0));
    await capture("filter");
    console.log("Filter selection, limits and history passed");
    // The native filter can highlight before its results arrive, well after startup syncs.
    await p.goto(origin + board + "?rebornFilter=best&slow");
    await p.locator('.cc98-rebuild-board-topic a[href*="/topic/8000100/"]').first().waitFor();
    assert.equal(await p.locator(".cc98-rebuild-board-topic").count(), 20);
    await checkBoard("精华", 1);
    await p.evaluate(() => {
      document.activeElement.blur();
      window.scrollTo(0, 420);
    });
    const beforeAppend = await p.evaluate(() => scrollY);
    await p.evaluate(() => {
      const row = document.querySelector("#native .board-postItem-body");
      document
        .querySelector("#native .board-pagination:last-child")
        .insertAdjacentHTML("beforebegin", row.outerHTML.replaceAll("8000100", "8000200"));
    });
    await p.locator('.cc98-rebuild-board-topic a[href*="/topic/8000200/"]').first().waitFor();
    assert.equal(await p.locator(".cc98-rebuild-board-topic").count(), 21);
    assert.equal(await p.evaluate(() => scrollY), beforeAppend);
    await p.goto(origin + board + "/9999");
    await p.getByText("返回本版首页", { exact: true }).click();
    await title.waitFor();
    await title.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 488));
    const before = await p.evaluate(() => scrollY);
    const waitForReader = async (path) => {
      if (process.env.CC98_NAV_TRACE) console.log("expect", path);
      try {
        await p.waitForFunction(
          (url) =>
            document.querySelector(".cc98-topic-drawer-new-tab")?.href === url &&
            document.querySelector(".cc98-topic-drawer-ready .cc98-topic-drawer-frame")
              ?.contentWindow.location.href === url,
          origin + topic + path
        );
      } catch (e) {
        console.error(
          await p.evaluate(() => ({
            state: history.state,
            html: document
              .querySelector(".cc98-topic-drawer-frame")
              ?.contentDocument.body.innerText.slice(0, 250),
            ready: document.querySelector(".cc98-topic-drawer-layer")?.className,
            title: document.querySelector(".cc98-rebuild-board-topic")?.textContent
          }))
        );
        throw e;
      }
    };
    await title.click();
    await waitForReader("1");
    await p.mouse.move(815, 310);
    await capture("split");
    assert.equal(await title.getAttribute("aria-current"), "true");
    const splitHeader = p.locator("#cc98-comfort-app > .cc98-rebuild-topbar");
    assert((await p.evaluate(() => scrollY)) > 100, "the list is scrolled in split view");
    assert((await splitHeader.boundingBox()).y >= 0, "the split list retains the sticky header");
    assert(
      await title.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return (
          rect.bottom <= innerHeight &&
          rect.top >= document.querySelector(".cc98-rebuild-topbar").getBoundingClientRect().bottom
        );
      })
    );
    for (const stickyTopbar of [false, true]) {
      await sw.evaluate(async (stickyTopbar) => {
        const { cc98ComfortSettings } = await chrome.storage.local.get("cc98ComfortSettings");
        await chrome.storage.local.set({
          cc98ComfortSettings: { ...cc98ComfortSettings, stickyTopbar }
        });
      }, stickyTopbar);
      await p.waitForFunction(
        (expected) => document.documentElement.dataset.cc98ComfortStickyTopbar === expected,
        String(stickyTopbar)
      );
      assert.equal((await splitHeader.boundingBox()).y >= 0, stickyTopbar);
      assert.equal(await title.getAttribute("aria-current"), "true");
    }
    await p
      .frameLocator(".cc98-topic-drawer-frame")
      .getByRole("link", { name: "2", exact: true })
      .first()
      .click();
    await waitForReader("2");
    await p.goBack();
    await waitForReader("1");
    await p.goBack();
    await p.locator(".cc98-topic-drawer-frame").waitFor({ state: "detached" });
    if (process.env.CC98_NAV_TRACE)
      console.log("return position", before, await p.evaluate(() => scrollY));
    await p.waitForFunction((y) => Math.abs(scrollY - y) < 4, before);
    assert.equal(await title.getAttribute("aria-current"), null);
    await p.goForward();
    await waitForReader("1");
    await p.goForward();
    await waitForReader("2");
    await p.reload();
    await waitForReader("2");
    await p.keyboard.press("Escape");
    await p.locator(".cc98-topic-drawer-frame").waitFor({ state: "detached" });
    await p.reload();
    await title.waitFor();
    assert.equal(await p.locator(".cc98-topic-drawer-frame").count(), 0);
    await active.locator(".cc98-rebuild-board-topic-pages a").first().click();
    await waitForReader("2");
    assert.equal(p.url(), origin + board);
    await p.locator(".cc98-rebuild-board-pager").first().getByText("2", { exact: true }).click();
    await p.waitForURL(origin + board + "/2");
    await waitForReader("2");
    await checkBoard("全部", 2);
    await p.goBack();
    await waitForReader("2");
    await checkBoard("全部", 1);
    console.log("Split selection, Back/Forward, F5, Esc and page chip passed");
    await p.goto(origin + "/search?keyword=test&boardId=105");
    const scope = p.locator(".cc98-rebuild-search-scope");
    assert.equal(await scope.textContent(), "版内 · 编程技术");
    assert.equal(await p.locator(".cc98-rebuild-search-type").innerText(), "版内");
    await capture("scope");
    await p.setViewportSize({ width: 350, height: 330 });
    const compact = p.locator(".has-search-sort-controls details");
    await compact.locator("summary").waitFor();
    assert.equal(await compact.evaluate((el) => el.open), false);
    assert.equal(
      await p.locator(".cc98-rebuild-topbar").evaluate((el) => getComputedStyle(el).position),
      "sticky"
    );
    await capture("compact-search");
    await p.setViewportSize({ width: 1024, height: 640 });
    await p.goto(origin + "/search?keyword=test&boardId=81");
    assert.equal(await scope.textContent(), "版内 · 版面 #81");
    for (const keyword of ["编程", "编程技术"]) {
      await p.goto(origin + "/searchBoard?keyword=" + encodeURI(encodeURI(keyword)));
      await p.locator(".cc98-rebuild-board-search-feed a[href$='/board/105']").first().waitFor();
      await p.reload();
      assert.equal(await p.locator(".cc98-rebuild-search-type").innerText(), "版面");
      await p.locator(".cc98-rebuild-board-search-feed a[href$='/board/105']").first().waitFor();
    }
    await p.goto(origin + "/focus/favorite");
    const meta = p.locator(".cc98-rebuild-favorite-meta");
    assert.match(await meta.textContent(), /最近回复 2026-12-26 13:48:32 Test/);
    assert.match(await meta.textContent(), /发表于 2009-06-09/);
    await capture("favorite");
    await meta.getByText("查看最新回复").click();
    await waitForReader("2#1");
    await p.frameLocator(".cc98-topic-drawer-frame").getByText("前往第二页版面").first().click();
    await p.waitForURL(origin + board + "/2");
    await p.goBack();
    await waitForReader("2#1");
    console.log("Scoped search and latest reply passed");
    // With the first card in view at y=0, anchoring the card instead of the
    // page scrolls the taller split header above the viewport.
    await sw.evaluate(async () => {
      const { cc98ComfortSettings } = await chrome.storage.local.get("cc98ComfortSettings");
      await chrome.storage.local.set({
        cc98ComfortSettings: {
          ...cc98ComfortSettings,
          themeStyle: "ascii",
          fontScale: 110,
          homeHotOnly: true
        }
      });
    });
    const hot = Array.from({ length: 10 }, (_, i) => ({
      id: 6758541 + i,
      title: "测试话题 " + i,
      boardName: "校园信息",
      boardId: 81,
      replyCount: 45 - i,
      hitCount: 800
    }));
    await p.route(origin + "/", (r) =>
      r.fulfill({
        body: html(
          '<div class="mainPage"><div class="mainPageList"><div class="mainPageTitleText">热门话题</div>' +
            hot
              .map(
                (t) =>
                  `<div class="mainPageListRow"><div class="mainPageListBoardName"><a href="/board/81">[校园信息]</a></div><div class="mainPageListTitle"><a href="/topic/${t.id}/1">${t.title}</a></div></div>`
              )
              .join("") +
            "</div></div>"
        ),
        contentType: "text/html; charset=utf-8"
      })
    );
    await p.addInitScript((topics) => {
      if (location.origin === "https://www.cc98.org" && location.pathname === "/")
        localStorage.setItem(
          "cc98RebornHomeIndex:v1",
          JSON.stringify({
            hotTopic: topics,
            hotTopicRankable: true,
            checkedAt: Date.now(),
            onlineUserCount: 2242
          })
        );
    }, hot);
    await p.goto(origin + "/");
    const first = p.locator('[data-home-section-kind="hot"] .cc98-rebuild-card').first();
    await first.waitFor();
    await p.keyboard.press("Tab");
    for (const selector of [
      ".cc98-rebuild-chip",
      ".cc98-rebuild-read-later-button",
      ".cc98-rebuild-card-title"
    ]) {
      const control = first.locator(selector).first();
      await control.focus();
      assert.ok(
        await control.evaluate(
          (el) => el.matches(":focus-visible") && parseFloat(getComputedStyle(el).outlineWidth) >= 2
        )
      );
    }
    await p.keyboard.press("Enter");
    await p.locator(".cc98-topic-drawer-panel").waitFor();
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
    assert.equal(await p.evaluate(() => scrollY), 0);
    await capture("ascii-header");
    console.log("Keyboard focus and top-of-page ASCII split passed");
    const child = p.frameLocator(".cc98-topic-drawer-frame");
    await child.locator(".cc98-topic-search-entry").first().click();
    await child.locator(".cc98-topic-search-query").fill("合成内容");
    await child.getByRole("button", { name: "开始搜索", exact: true }).click();
    const confirm = child.getByRole("button", { name: "确认开始", exact: true });
    if (await confirm.isVisible()) await confirm.click();
    await child.locator('[data-search-floor="1"] a').first().click();
    await child.locator(".cc98-topic-search-layer").waitFor({ state: "detached" });
    await child.locator('[data-post-floor="1"].is-anchor-target').waitFor();
    console.log("In-frame same-page search revealed the matching floor");
    await p.setViewportSize({ width: 350, height: 330 });
    await p.keyboard.press("Escape");
    await p.locator(".cc98-topic-drawer-frame").waitFor({ state: "detached" });
    await sw.evaluate(async () => {
      const { cc98ComfortSettings } = await chrome.storage.local.get("cc98ComfortSettings");
      await chrome.storage.local.set({
        cc98ComfortSettings: { ...cc98ComfortSettings, themeStyle: "modern" }
      });
      await chrome.storage.local.remove("cc98RebornOnboardingInvite:v1");
    });
    await p.reload();
    const clock = first.locator(".cc98-rebuild-read-later-button");
    await clock.waitFor();
    await p.mouse.move(0, 0);
    await p.waitForFunction(() => document.documentElement.dataset.cc98ComfortStyle !== "ascii");
    await capture("compact-home");
    await first.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await capture("compact-clock");
    assert(
      await clock.evaluate(
        (el) =>
          el.offsetWidth >= 44 &&
          el.offsetHeight >= 44 &&
          getComputedStyle(el).opacity === "1" &&
          Boolean(el.title || el.getAttribute("aria-label"))
      )
    );
    await p.setViewportSize({ width: 1024, height: 640 });
    await p.route(origin + "/boardList", (r) =>
      r.fulfill({
        body: html(
          '<div class="boardList"><div id="兴趣" class="anArea"><div class="boardContent"><a href="/board/105"><div class="boardName2">体育运动</div></a><div class="boardInfo"><div>今日 1 </div><div>总数 58664</div></div></div></div>' +
            ["教师答疑", "生活", "院系交流"]
              .map(
                (g, j) =>
                  '<div class="anArea" id="' +
                  g +
                  '">' +
                  Array.from(
                    { length: 30 },
                    (_, i) =>
                      '<div class="boardContent"><a href="/board/' +
                      (200 + 30 * j + i) +
                      '"><div class="boardName2">' +
                      g +
                      " " +
                      i +
                      "</div></a></div>"
                  ).join("") +
                  "</div>"
              )
              .join("") +
            "</div>"
        ),
        contentType: "text/html; charset=utf-8"
      })
    );
    await p.goto(origin + "/boardList");
    await p.locator(".cc98-rebuild-board-grid").getByText("体育运动", { exact: true }).waitFor();
    assert.match(await p.locator(".cc98-rebuild-board-grid").first().innerText(), /总帖数 58664/);
    assert.deepEqual(
      await p.evaluate(() => {
        window.getSelection().removeAllRanges();
        return [window.find("体育运动"), window.find("体育运动")];
      }),
      [true, false]
    );
    await p.locator(".cc98-board-jumps").getByText("生活", { exact: true }).press("Enter");
    const life = p.getByRole("heading", { name: "生活", exact: true });
    assert(
      await life.evaluate(
        (el) =>
          el.getBoundingClientRect().top >=
            document.querySelector(".cc98-rebuild-topbar").getBoundingClientRect().bottom &&
          el.getBoundingClientRect().top < innerHeight
      )
    );
    await capture("jump");
    const oldY = await p.evaluate(() => scrollY);
    const pin = p.getByRole("button", { name: "置顶 生活 0", exact: true });
    await pin.focus();
    assert(await pin.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth) >= 2));
    await pin.press("Enter");
    const undoPin = p.getByRole("button", { name: "取消置顶 生活 0", exact: true });
    await undoPin.waitFor();
    assert(Math.abs((await p.evaluate(() => scrollY)) - oldY) < 3);
    await p.evaluate(() => scrollTo(0, 0));
    await undoPin.click();
    await pin.waitFor();
    assert.equal(await p.evaluate(() => scrollY), 0);
    await capture("boards");
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
