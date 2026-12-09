// node tests/user-notes-build.test.cjs [unpacked build directory ...]
// The forum response is synthetic; the content script and storage are real MV3.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const root = path.resolve(__dirname, "..");
const forum = "https://www.cc98.org";
const settingsKey = "cc98ComfortSettings";
const bindingKey = "cc98RebornOpenIdBinding:v1";
const profile = "/user/id/1001";
const followings = "/usercenter/myfollowings";
const accountA = { id: 9001, name: "测试账号甲" };
const accountB = { id: 9002, name: "测试账号乙" };
const originalNote = "升级前已保存的备注";
const updatedNote = "正式包中修改的备注";
const accountBNote = "另一个账号的备注";
const noteKey = (account) => `cc98RebornUserNote:uid:${account.id}:user:1001`;
const template = fs.readFileSync(path.join(__dirname, "user-settings-page.html"), "utf8");

function renderSite(account, pathname) {
  const content =
    pathname === followings
      ? `<div class="user-center-myfollowings-user">
         <div class="user-center-myfollowings-user-id"><a href="${profile}">测试对象</a></div>
       </div>`
      : `<section class="user-profile">
         <img class="user-avatar-img" alt="头像" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
         <div id="userId"><p>测试对象</p><p>UID: 1001</p></div>
         <a href="/message/message?id=1001">私信</a>
       </section>
       <section class="user-activities"><div class="user-posts"></div></section>`;
  return template
    .replace(
      '<span class="topBarUserName">测试用户</span>',
      `<div class="topBarUserInfo"><a href="/user/id/${account.id}" class="topBarUserName">${account.name}</a></div>`
    )
    .replace('<textarea id="native-profile-draft">个人主页草稿</textarea>', content);
}

async function checkBuild(directory, browserPath) {
  const context = await chromium.launchPersistentContext("", {
    executablePath: browserPath,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--load-extension=${directory}`,
      `--disable-extensions-except=${directory}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 1130, height: 840 }
  });
  try {
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker", { timeout: 12000 }));
    const store = (values) => worker.evaluate((data) => chrome.storage.local.set(data), values);
    const read = (keys) => worker.evaluate((names) => chrome.storage.local.get(names), keys);
    const bind = (account) => ({
      bound: true,
      userId: account.id,
      userName: account.name
    });
    await store({
      [settingsKey]: { enabled: true, rebuildUi: true, themeStyle: "modern", themeMode: "dark" },
      [bindingKey]: bind(accountA),
      [noteKey(accountA)]: originalNote,
      [noteKey(accountB)]: accountBNote
    });
    await context.addInitScript(
      ({ forum, accountA, accountB }) => {
        if (location.origin !== forum) return;
        const account = new URLSearchParams(location.search).has("second") ? accountB : accountA;
        localStorage.setItem("userInfo", JSON.stringify(account));
      },
      { forum, accountA, accountB }
    );
    await context.route(/^https?:\/\//, (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== forum) return route.abort();
      if (url.pathname === "/tests/fixtures/native-forum.css") {
        return route.fulfill({ path: path.join(__dirname, "fixtures", "native-forum.css") });
      }
      if (url.pathname !== profile && url.pathname !== followings) return route.abort();
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: renderSite(url.searchParams.has("second") ? accountB : accountA, url.pathname)
      });
    });

    const pageErrors = [];
    const openPage = async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (error) => pageErrors.push(error.message));
      return page;
    };
    let page = await openPage();
    const target = (pathname) =>
      page
        .locator(".cc98-rebuild-native-user-router")
        .first()
        .locator(
          pathname === followings
            ? ".user-center-myfollowings-user"
            : ".user-profile #userId > p:first-child"
        );
    const edit = (pathname) =>
      target(pathname).locator('[data-user-note="edit"][data-user-note-uid="1001"]');
    const waitForNote = async (pathname, expected) => {
      const row = target(pathname);
      const label = row.locator('[data-user-note="label"]', { hasText: expected });
      await edit(pathname).waitFor();
      await label.waitFor();
      assert.equal(await label.textContent(), expected);
    };

    await page.goto(forum + profile);
    await waitForNote(profile, originalNote);
    await edit(profile).click();
    const form = () => page.getByRole("dialog", { name: "编辑用户备注" });
    const input = form().locator('[data-user-note="input"]');
    await form().locator('[data-user-note="input"]:enabled').waitFor();
    assert.equal(await input.inputValue(), originalNote);
    await input.fill(updatedNote);
    await form().locator('[data-user-note="save"]').click();
    await form().waitFor({ state: "detached" });
    await page.reload();
    await waitForNote(profile, updatedNote);

    await page.goto(forum + followings);
    await waitForNote(followings, updatedNote);
    // Close the old account page before simulating completion of the new
    // account's authorization; a live A page would revoke a binding for B.
    await page.close();
    await store({ [bindingKey]: bind(accountB) });
    page = await openPage();
    await page.goto(`${forum}${followings}?second`);
    await waitForNote(followings, accountBNote);
    assert.equal(await target(followings).getByText(updatedNote, { exact: true }).count(), 0);

    // Keep stale localStorage on purpose: a visible login entry must revoke the
    // displayed note and close an open edit dialog without altering storage.
    await edit(followings).click();
    await form().locator('[data-user-note="input"]:enabled').waitFor();
    await page.evaluate(() => {
      const entry = document.createElement("div");
      entry.className = "topBarUserInfo";
      const login = document.createElement("a");
      login.href = "/logOn";
      login.textContent = "登录";
      entry.append(login);
      document.body.prepend(entry);
    });
    await form().waitFor({ state: "detached" });
    await edit(followings).waitFor({ state: "detached" });
    assert.equal(await target(followings).locator('[data-user-note="label"]').count(), 0);
    assert.deepEqual(await read([noteKey(accountA), noteKey(accountB)]), {
      [noteKey(accountA)]: updatedNote,
      [noteKey(accountB)]: accountBNote
    });
    assert.deepEqual(pageErrors, []);
    console.log(
      `user notes built MV3: ${directory} — profile, following list, persistence, account isolation and guest guard`
    );
  } finally {
    await context.close();
  }
}

async function main() {
  const directories = process.argv.slice(2);
  const browserPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable());
  for (const directory of directories.length ? directories : [path.join(root, "dist/chrome-mv3")]) {
    await checkBuild(path.resolve(directory), browserPath);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
