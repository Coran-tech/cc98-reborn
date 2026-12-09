// Exercise the shared reader through real content scripts and the archive worker.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { listFixture } = require("./new-topics-virtual.test.cjs");

const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const origin = "https://www.cc98.org";
const topic = 7100321;
const title = "离线三页帖子";
const keyword = "只出现在第三页的松针";
const fresh = "存档时新出现的文字";
const drawerTopic = 7000000;
const listDestination = 7000001;
const otherDestination = 7000002;
const largeTopic = 7100322;
const traceSource = 1000004;
const vpnOrigin = "https://webvpn.zju.edu.cn";
const vpnMount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const documentURL = (page, id = topic) => `${origin}/topic/${id}/${page}`;
const routeTitle = (id) => `路由测试帖 ${id}`;
const routeText = (id) => `只在帖子 ${id} 出现的正文`;

function quote(floor) {
  return `<div style="background-color:#F5FAFF;border:1px solid rgb(204,204,204);max-height:800px;overflow-y:auto"><div style="padding:10px 0">
    <b>以下是引用${floor}楼：测试用户在2026-10-12 12:00:00的发言：<a href="${documentURL(Math.ceil(floor / 10))}#${floor % 10 || 10}">&gt;&gt;查看原帖&lt;&lt;</a></b><p>引用摘要</p>
  </div></div>`;
}

function fixture(page, updated, id = topic) {
  const topicTitle = id === topic ? title : routeTitle(id);
  const pages = id === topic ? [1, 2, 3] : [1];
  const floor = (page - 1) * 10 + 1;
  const text =
    id !== topic
      ? routeText(id)
      : page === 1
        ? "第一页原始发言"
        : page === 2
          ? quote(1) + "第二页的回复"
          : quote(11) + keyword + (updated ? fresh : "");
  const authoredLink =
    id === topic
      ? `<div class="pagination"><div class="page-nav"><a href="${documentURL(9999)}">正文中的链接</a></div></div>`
      : "";
  const native = `<section class="topicInfo-info"><h1 id="essay1">${topicTitle}</h1><button class="followTopic">收藏</button></section>
    <div class="reply" data-floor="${floor}" id="post-${floor}"><span class="reply-floor">#${floor}</span><a href="/user/id/${1000 + floor}">测试用户${floor}</a>
      <div class="reply-content"><div class="substance"><article>${text}${authoredLink}</article></div></div><div class="comment1">发表于 2026-10-12 12:00:00</div>
    </div><div class="pagination"><ul class="page-nav">${pages.map((n) => `<li><a href="${documentURL(n, id)}">${n}</a></li>`).join("")}</ul></div>`;
  // Page three deliberately has no floors in its initial HTML; a plain fetch cannot read it.
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${topicTitle} - CC98论坛</title></head>
    <body><div id="root"><header class="topBar"><span class="topBarUserName">合成用户</span></header><div id="posts">${page === 3 ? "" : native}</div></div>
    ${page === 3 ? `<script>setTimeout(()=>document.getElementById("posts").innerHTML=${JSON.stringify(native)},40)</script>` : ""}</body></html>`;
}

function largeTopicFixture(base, trace) {
  const topicPath = `/topic/${largeTopic}`;
  const prefix = topicPath + (trace ? `/postid/${traceSource}` : "");
  const lastPage = trace ? 576 : 10002;
  const link = (number) => `<li><a href="${base}${prefix}/${number}#1">${number}</a></li>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>长帖分页 - CC98论坛</title></head>
    <body><div id="root"><section class="topicInfo-info"><h1 id="essay1">长帖分页</h1></section>
      <div class="pagination"><ul class="page-nav">${[1, 569, 570, 571, lastPage].map(link).join("")}
        <li><a href="https://example.invalid${prefix}/20000">外部链接</a></li>
        <li><a href="${base}${topicPath}/postid/5555/30000">另一条追踪</a></li>
        <li><a href="${base}${prefix}/9007199254740993">无效页码</a></li>
      </ul></div>
      <div class="reply" data-floor="5691" id="post-5691"><span class="reply-floor">#5691</span>
        <a href="/user/id/5555">测试用户</a><div class="reply-content"><div class="substance"><article>
        <p>当前页正文。</p><a href="${base}${prefix}/9999">正文中的 9999</a>
        </article></div></div>
      </div></div></body></html>`;
}

// Simulate the site's router without replacing the document or touching extension internals.
async function navigateWithinDocument(page, id) {
  await page.evaluate(
    ({ href, html }) => {
      const next = new DOMParser().parseFromString(html, "text/html");
      history.pushState({}, "", href);
      document.title = next.title;
      document.querySelector("#root").replaceChildren(...next.querySelector("#root").childNodes);
      window.dispatchEvent(new PopStateEvent("popstate"));
    },
    { href: documentURL(1, id) + "#1", html: fixture(1, false, id) }
  );
}

async function archiveAndOpen(context, owner, id, totalPages) {
  await owner.locator(`.cc98-topic-archive-entry[data-topic-id="${id}"]`).first().click();
  await owner.getByRole("button", { name: "开始存档", exact: true }).click();
  await owner.waitForFunction(() => {
    const progress = document.querySelector(".cc98-topic-archive-status")?.textContent;
    return (
      progress?.startsWith("存档完成") ||
      !!document.querySelector(".cc98-topic-archive-error")?.textContent
    );
  });
  const error = await owner.locator(".cc98-topic-archive-error").textContent();
  assert.equal(error, "", `archive failed on ${owner.url()}: ${error}`);
  assert.ok(
    (await owner.locator(".cc98-topic-archive-status").innerText()).includes(
      `存档完成 · ${totalPages}/${totalPages} 页`
    )
  );
  const opened = context.waitForEvent("page");
  await owner.getByRole("button", { name: "查看存档", exact: true }).click();
  const reader = await opened;
  await reader.locator(".archive-post").first().waitFor();
  assert.equal(
    await reader.locator("#archive-source").getAttribute("href"),
    `${origin}/topic/${id}`
  );
  return reader;
}

async function checkSinglePageArchive(context, owner, id) {
  const reader = await archiveAndOpen(context, owner, id, 1);
  try {
    assert.equal(await reader.locator("#archive-title").innerText(), routeTitle(id));
    assert.ok((await reader.locator(".archive-post").innerText()).includes(routeText(id)));
  } finally {
    await reader.close();
  }
}

async function main() {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 850 }
  });
  const errors = [],
    reads = [];
  let updated = false;
  const captureErrors = (page) => page.on("pageerror", (e) => errors.push(e.message));
  try {
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.protocol === "chrome-extension:") return route.continue();
      const base =
        u.origin === vpnOrigin && u.pathname.startsWith(vpnMount + "/")
          ? vpnOrigin + vpnMount
          : u.origin === origin
            ? origin
            : "";
      if (!base) return route.abort();
      const routePath = (u.origin + u.pathname).slice(base.length);
      const largeMatch = routePath.match(
        new RegExp(`^/topic/${largeTopic}(/postid/${traceSource})?/570$`)
      );
      if (largeMatch) {
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: largeTopicFixture(base, Boolean(largeMatch[1]))
        });
      }
      if (base !== origin) return route.abort();
      if (u.pathname === "/newTopics")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: listFixture(2) });
      const match = u.pathname.match(/^\/topic\/(\d+)(?:\/(\d+))?$/);
      const id = Number(match?.[1]);
      if (![topic, drawerTopic, listDestination, otherDestination].includes(id))
        return route.abort();
      const page = Number(match[2] || 1);
      reads.push([page, req.resourceType()]);
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: fixture(page, updated, id)
      });
    });
    await context.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "合成用户" }));
    });
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() =>
      chrome.storage.local.set({
        cc98ComfortSettings: {
          enabled: true,
          rebuildUi: true,
          topicDrawerEnabled: true,
          previsitFirstPageForTopicImages: false,
          prewarmPostImages: false
        },
        "cc98RebornOpenIdBinding:v1": {
          bound: true,
          userId: "12345",
          userName: "合成用户",
          boundAt: Date.now()
        },
        "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
      })
    );
    const page = context.pages()[0] || (await context.newPage());
    captureErrors(page);
    context.on("page", captureErrors);
    const cdp = await context.newCDPSession(page);
    cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: e }) =>
      errors.push(e.exception?.description || e.text)
    );
    await cdp.send("Runtime.enable");
    await page.goto(documentURL(2));
    const entry = page.locator(".cc98-topic-search-entry").first();
    await entry.waitFor();
    const pager = page.getByRole("navigation", { name: "帖子页码" }).first();
    await pager.getByRole("link", { name: "3", exact: true }).waitFor();
    assert.equal(await pager.getByRole("link", { name: "9999", exact: true }).count(), 0);
    assert.equal(
      await page
        .locator("#cc98-comfort-app .cc98-rebuild-post-body")
        .getByText("正文中的链接")
        .count(),
      1
    );
    await entry.click();
    await page.getByLabel("关键词", { exact: true }).fill(keyword);
    await page.getByRole("button", { name: "开始搜索", exact: true }).click();
    await page.getByRole("button", { name: "确认开始", exact: true }).click();
    await page.waitForFunction(() =>
      document.querySelector(".cc98-topic-search-status")?.textContent.startsWith("搜索完成")
    );
    assert.deepEqual(
      await page
        .locator("[data-search-floor]")
        .evaluateAll((ns) => ns.map((n) => n.dataset.searchFloor)),
      ["21"]
    );
    assert(
      reads.some(([n, type]) => n === 3 && type === "document"),
      "dynamic page was hydrated in a frame"
    );

    const readCount = reads.length;
    await page.keyboard.press("Escape");
    await page.locator('[data-post-floor="11"] .cc98-rebuild-conversation-action').first().click();
    await page.waitForFunction(() =>
      document
        .querySelector(".cc98-rebuild-conversation-status")
        ?.textContent.startsWith("查找完成")
    );
    assert.deepEqual(
      await page
        .locator("[data-conversation-key]")
        .evaluateAll((ns) => ns.map((n) => n.dataset.conversationKey)),
      [1, 11, 21].map((n) => topic + ":" + n)
    );
    const text = await page.locator(".cc98-rebuild-conversation-dialog").innerText();
    assert(
      text.includes(keyword) && text.includes("第一页原始发言"),
      "both ends of the cross-page conversation are readable"
    );
    assert.equal(
      reads.length,
      readCount,
      "conversation reuses the preceding search without re-fetching"
    );

    await page.keyboard.press("Escape");
    updated = true;
    const reader = await archiveAndOpen(context, page, topic, 3);
    assert.equal(await reader.locator("#archive-title").innerText(), title);
    for (const [index, body] of ["第一页原始发言", "第二页的回复", fresh].entries()) {
      await reader.locator(`#archive-pagination [data-page="${index + 1}"]`).click();
      await reader.locator(".archive-post").filter({ hasText: body }).waitFor();
    }
    await reader.close();
    assert.equal(page.url(), documentURL(2));

    await page.goto(origin + "/newTopics");
    const listLink = page.locator("#cc98-comfort-app a.cc98-rebuild-card-title").first();
    await listLink.waitFor();
    await navigateWithinDocument(page, listDestination);
    await checkSinglePageArchive(context, page, listDestination);

    // A document initially loaded on one topic now represents a different topic.
    await page.goto(documentURL(1, listDestination));
    await page.locator(".cc98-topic-archive-entry").first().waitFor();
    await navigateWithinDocument(page, otherDestination);
    await checkSinglePageArchive(context, page, otherDestination);

    // The topic belongs to the drawer frame, not the tab whose URL remains /newTopics.
    await page.goto(origin + "/newTopics");
    await listLink.click();
    const frame = await (
      await page.locator(".cc98-topic-drawer-frame").elementHandle()
    ).contentFrame();
    await checkSinglePageArchive(context, frame, drawerTopic);
    assert.equal(page.url(), origin + "/newTopics");
    assert.equal(
      reads.some(([number]) => number === 9999),
      false
    );

    for (const [base, trace, lastPage] of [
      [origin, false, 10002],
      [vpnOrigin + vpnMount, false, 10002],
      [origin, true, 576]
    ]) {
      const prefix = `/topic/${largeTopic}` + (trace ? `/postid/${traceSource}` : "");
      await page.goto(base + prefix + "/570");
      await pager.getByRole("link", { name: String(lastPage), exact: true }).waitFor();
      assert.equal(await pager.getByRole("link", { name: "9999", exact: true }).count(), 0);
      assert.equal(await pager.locator('[aria-current="page"]').textContent(), "570");
      assert.equal(
        await pager.getByRole("link", { name: "下一页", exact: true }).getAttribute("href"),
        base + prefix + "/571"
      );
      assert.equal(
        await pager.getByRole("link", { name: String(lastPage), exact: true }).getAttribute("href"),
        base + prefix + "/" + lastPage
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      "Real WXT extension: search, cached conversation, page hydration, archive readback, SPA and drawer archives passed."
    );
  } finally {
    await context.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
