// Built MV3 regressions. The browser never connects to GitHub or the forum.
// node tests/update-channel-build.test.cjs [github-dir] [chrome-dir] [--pre-release[=dir]]
// Add --pre-release-only to run only the explicitly requested optional channel.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { executable } = require("./new-topics-virtual.test.cjs");

const dist = path.join(__dirname, "..", "dist");
const { version } = require("../manifest.json");
const stableIcons = Object.fromEntries(
  [16, 32, 48, 128].map((size) => [size, `assets/action/cat-rabbit-${size}.png`])
);
const updateAlarm = "cc98-reborn-update-check";
const updateKey = "cc98RebornUpdateStatus:v1";
const cachedVersion = "99.0.0";
const nextVersion = "1.1.0";
const releasesPage = "https://github.com/Coran-tech/cc98-reborn/releases";
const releaseApi = "https://api.github.com/repos/Coran-tech/cc98-reborn/releases/latest";
const changelog = "https://github.com/Coran-tech/cc98-reborn/blob/main/CHANGELOG.md";
const updaterHost = /^https:\/\/(api\.github\.com|github\.com|gh-proxy\.com)\//;

const releaseUrl = (number) => releasesPage + "/tag/v" + number;

async function checkChannel(directory, channel) {
  const store = channel === "chrome-store";
  const pre = channel === "pre-release";
  const manifest = JSON.parse(await fs.readFile(path.join(directory, "manifest.json"), "utf8"));
  assert.equal(
    manifest.host_permissions.some((host) => updaterHost.test(host)),
    !store
  );
  if (pre) {
    assert.ok(manifest.version_name.startsWith(`pre-release ${manifest.version} (build `));
  } else {
    assert.equal(manifest.version, version);
    assert.equal(manifest.version_name, undefined, "stable packages display the numeric version");
    assert.deepEqual(manifest.icons, stableIcons, "stable packages use the cat-rabbit icons");
    assert.deepEqual(manifest.action.default_icon, stableIcons, "toolbar icon matches");
  }

  const browser = await chromium.launchPersistentContext("", {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--load-extension=" + directory,
      "--disable-extensions-except=" + directory,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-proxy-server"
    ],
    viewport: { width: 520, height: 640 }
  });
  try {
    const releaseChecks = [];
    let responseVersion = cachedVersion;
    await browser.setOffline(true);
    if (store) {
      await browser.addInitScript(() => {
        if (location.protocol !== "chrome-extension:") return;
        window.legacyUpdaterRenders = [];
        const oldAction = "#updateCheck, #updateOpen";
        const render = (node) => {
          if (!(node instanceof Element)) return;
          if (node.matches(oldAction) || node.querySelector(oldAction))
            window.legacyUpdaterRenders.push("manual GitHub controls");
          for (const candidate of [node, ...node.querySelectorAll("h2,button")]) {
            if (
              candidate.matches("h2,button") &&
              /^(更新检查|发现新版本)/.test(candidate.textContent.trim())
            )
              window.legacyUpdaterRenders.push(candidate.textContent.trim());
          }
        };
        new MutationObserver((mutations) => {
          for (const mutation of mutations) for (const child of mutation.addedNodes) render(child);
        }).observe(document, { childList: true, subtree: true });
      });
    }
    await browser.route(/^https?:\/\//, async (route) => {
      const req = route.request();
      const url = req.url();
      if (req.isNavigationRequest() && [changelog, releaseUrl(nextVersion)].includes(url))
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: "<!doctype html><h1>离线 GitHub 页面</h1>"
        });
      if (updaterHost.test(url))
        releaseChecks.push({ url, method: req.method(), accept: req.headers().accept });
      if (url === releaseApi)
        return route.fulfill({
          json: {
            tag_name: "v" + responseVersion,
            html_url: releaseUrl(responseVersion),
            name: "合成发布"
          }
        });
      return route.abort();
    });
    const worker =
      browser.serviceWorkers()[0] ||
      (await browser.waitForEvent("serviceworker", { timeout: 12000 }));
    // Use the actual action popup and runtime message handlers; only data and
    // remote HTTP responses are supplied by this isolated fixture.
    const popup = await worker.evaluate(() =>
      chrome.runtime.getURL(chrome.runtime.getManifest().action.default_popup)
    );
    await worker.evaluate(
      ({ key, cachedVersion, cachedUrl }) =>
        chrome.storage.local.set({
          [key]: {
            ok: true,
            latestVersion: cachedVersion,
            releaseUrl: cachedUrl,
            checkedAt: Date.now()
          }
        }),
      { key: updateKey, cachedVersion, cachedUrl: releaseUrl(cachedVersion) }
    );

    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(popup);
    const updateStatus = await page.evaluate(() =>
      chrome.runtime.sendMessage({ type: "CC98_REBORN_GET_UPDATE_STATUS" })
    );
    assert.equal(updateStatus.currentVersion, manifest.version);
    let capture;
    if (store) {
      const updates = page.locator("section").filter({
        has: page.getByRole("heading", { name: "版本与更新", exact: true })
      });
      await updates
        .getByText(`当前版本 ${version} · Chrome 应用商店自动更新`, { exact: true })
        .waitFor();
      assert.deepEqual(
        await page.evaluate(() => window.legacyUpdaterRenders),
        [],
        "Chrome renders the correct card initially without flashing GitHub controls"
      );
      assert.equal(await page.getByText(/发现新版本|尚未检查更新|检查失败/).count(), 0);
      assert.equal(await page.getByRole("button", { name: "立即检查" }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "打开发布页" }).count(), 0);
      assert.equal(updateStatus.managedBy, "chrome");
      assert.equal(updateStatus.hasUpdate, false);
      const bypass = await page.evaluate(async () => ({
        check: await chrome.runtime.sendMessage({ type: "CC98_REBORN_CHECK_UPDATE", force: true }),
        startup: await chrome.runtime.sendMessage({
          type: "CC98_REBORN_CONSUME_STARTUP_UPDATE_NOTICE"
        })
      }));
      assert.equal(bypass.check.managedBy, "chrome");
      assert.equal(bypass.check.hasUpdate, false);
      assert.equal(bypass.startup.show, false);
      assert.equal(
        await worker.evaluate((name) => chrome.alarms.get(name), updateAlarm),
        undefined
      );
      assert.deepEqual(releaseChecks, [], "Chrome never reaches the GitHub update transport");

      const log = page.getByRole("link", { name: "查看更新日志" });
      assert.equal(await log.getAttribute("href"), changelog);
      const opened = browser.waitForEvent("page");
      await log.click();
      const destination = await opened;
      await destination.waitForURL(changelog);
      await destination.getByRole("heading", { name: "离线 GitHub 页面" }).waitFor();
      await destination.close();
      capture = updates;
    } else {
      const updates = page.locator("section").filter({
        has: page.getByRole("heading", { name: "更新检查", exact: true })
      });
      await updates
        .getByText(`当前版本 ${pre ? manifest.version_name : version}`, { exact: true })
        .waitFor();
      await updates.getByText(`发现新版本 v${cachedVersion}`, { exact: true }).waitFor();
      const check = updates.getByRole("button", { name: "立即检查", exact: true });
      await check.waitFor();
      assert.notEqual(updateStatus.managedBy, "chrome");
      assert.equal(updateStatus.latestVersion, cachedVersion);
      assert.equal(updateStatus.hasUpdate, true);
      const alarm = await worker.evaluate((name) => chrome.alarms.get(name), updateAlarm);
      assert.equal(alarm?.periodInMinutes, 360, "GitHub channel keeps the six-hour alarm");

      const start = releaseChecks.length;
      responseVersion = nextVersion;
      await check.click();
      const nextBadge = updates.getByText(`发现新版本 v${nextVersion}`, { exact: true });
      try {
        await nextBadge.waitFor({ timeout: 4000 });
      } catch (error) {
        throw new Error(
          "The real manual check did not consume the fixture: " +
            (await updates.innerText()) +
            "; observed HTTP requests: " +
            JSON.stringify(releaseChecks.slice(start)),
          { cause: error }
        );
      }
      assert.deepEqual(releaseChecks.slice(start), [
        {
          url: releaseApi,
          method: "GET",
          accept: "application/vnd.github+json"
        }
      ]);
      const persisted = await worker.evaluate(
        async (key) => (await chrome.storage.local.get(key))[key],
        updateKey
      );
      assert.equal(persisted.latestVersion, nextVersion);
      assert.equal(persisted.source, "github-latest-api");
      assert.equal(persisted.releaseUrl, releaseUrl(nextVersion));
      const destinationPromise = browser.waitForEvent("page");
      await updates.getByRole("button", { name: "打开发布页", exact: true }).click();
      const destination = await destinationPromise;
      await destination.waitForURL(releaseUrl(nextVersion));
      await destination.getByRole("heading", { name: "离线 GitHub 页面" }).waitFor();
      await destination.close();
      capture = updates;
    }
    if (process.env.CC98_UPDATE_SCREENSHOTS) {
      await fs.mkdir(process.env.CC98_UPDATE_SCREENSHOTS, { recursive: true });
      await capture.screenshot({
        path: path.join(process.env.CC98_UPDATE_SCREENSHOTS, channel + ".png")
      });
    }
    console.log(`${channel}: update channel, version, UI, and alarm verified offline`);
  } finally {
    await browser.close();
  }
}

async function main() {
  const flags = process.argv.slice(2);
  const positional = flags.filter((arg) => !arg.startsWith("--"));
  const pre = flags.find((arg) => arg === "--pre-release" || arg.startsWith("--pre-release="));
  const onlyPre = flags.includes("--pre-release-only");
  const [github, chrome] = positional;
  if (!onlyPre) {
    await checkChannel(path.resolve(github || path.join(dist, `cc98-reborn-${version}`)), "github");
    await checkChannel(
      path.resolve(chrome || path.join(dist, `cc98-reborn-${version}-chrome`)),
      "chrome-store"
    );
  }
  if (pre || onlyPre)
    await checkChannel(
      path.resolve(pre?.slice("--pre-release=".length) || path.join(dist, "cc98-reborn-beta")),
      "pre-release"
    );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
