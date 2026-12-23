const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const RELEASES_PAGE = "https://github.com/Coran-tech/cc98-reborn/releases";
const EXTENSION_ORIGIN = "chrome-extension://extension-test";

function createEvent() {
  const listeners = [];
  return {
    listeners,
    addListener(listener) {
      listeners.push(listener);
    },
    removeListener(listener) {
      const index = listeners.indexOf(listener);
      if (index !== -1) listeners.splice(index, 1);
    }
  };
}

function createStorageArea(values) {
  return {
    get(keys, callback) {
      const names = Array.isArray(keys) ? keys : [keys];
      const result = {};
      names.forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(values, key)) result[key] = values[key];
      });
      callback(result);
    },
    set(next, callback) {
      Object.assign(values, next);
      callback?.();
    },
    remove(keys, callback) {
      (Array.isArray(keys) ? keys : [keys]).forEach((key) => delete values[key]);
      callback?.();
    }
  };
}

function loadBackground(manifest = { version: "0.4.6" }) {
  const downloads = [];
  const alarms = { created: [], cleared: [] };
  const badge = [];
  const chrome = {
    runtime: {
      id: "extension-test",
      lastError: null,
      getManifest: () => manifest,
      getURL: (path) => `${EXTENSION_ORIGIN}/${String(path || "").replace(/^\//, "")}`,
      onInstalled: createEvent(),
      onStartup: createEvent(),
      onMessage: createEvent()
    },
    storage: {
      local: createStorageArea({}),
      session: createStorageArea({})
    },
    alarms: {
      onAlarm: createEvent(),
      get(_name, callback) {
        callback(null);
      },
      create(name) {
        alarms.created.push(name);
      },
      clear(name, callback) {
        alarms.cleared.push(name);
        callback(false);
      }
    },
    identity: {
      getRedirectURL: () => "https://extension.test/callback",
      launchWebAuthFlow(_options, callback) {
        callback();
      }
    },
    tabs: {
      onUpdated: createEvent(),
      onRemoved: createEvent(),
      create() {},
      remove(_id, callback) {
        callback?.();
      },
      query(_query, callback) {
        callback([]);
      },
      reload(_id, _options, callback) {
        callback?.();
      },
      sendMessage(_id, _message, callback) {
        callback?.(null);
      }
    },
    downloads: {
      download(options, callback) {
        downloads.push(options);
        callback?.(downloads.length);
      }
    },
    browsingData: {
      remove(_options, _types, callback) {
        callback?.();
      }
    },
    action: {
      setBadgeText: async ({ text }) => badge.push(text),
      setBadgeBackgroundColor: async () => {}
    }
  };
  const sourcePath = path.join(__dirname, "..", "src", "background.js");
  const source = `${fs.readFileSync(sourcePath, "utf8")}
globalThis.__securityTest = {
  normalizeReleaseUrl,
  getVersionFromReleaseObject,
  fetchJsonRelease,
  onMessage: chrome.runtime.onMessage.listeners.at(-1)
};`;
  const context = {
    chrome,
    fetch: async () => {
      throw new Error("unexpected fetch");
    },
    Response,
    URL,
    URLSearchParams,
    TextEncoder,
    Uint8Array,
    crypto: globalThis.crypto,
    btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    setTimeout,
    clearTimeout,
    importScripts: () => {},
    console
  };
  vm.runInNewContext(source, context, { filename: sourcePath });
  return { api: context.__securityTest, downloads, context, alarms, badge };
}

function forumSender(url) {
  return { id: "extension-test", url, tab: { id: 4 }, frameId: 0 };
}

function dispatch(api, message, sender) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("No response: " + message.type)), 3000);
    api.onMessage(message, sender, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

async function checkSharedWebVpnOpenIdMessages() {
  const { api, context } = loadBackground();
  context.CC98RebornForumRoute = require("../src/forum-route.js");
  const { chrome } = context;
  const origin = "https://webvpn.zju.edu.cn";
  const mount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
  const home = origin + mount + "/?wrdrecordvisit=1";
  const source = { ...forumSender(home), documentId: "forum-document" };
  source.tab.url = home;
  const calls = [];
  let nativeProfile = { id: "42", name: "测试账号" };
  chrome.scripting = {
    executeScript: async (options) => {
      calls.push(["profile", options.target]);
      return [{ result: nativeProfile }];
    }
  };
  chrome.tabs.create = ({ url }, callback) => {
    calls.push(["authorize", url]);
    callback(); // Prevent a real authorization flow; verify what would be opened.
  };
  const login = {
    type: "CC98_REBORN_OPENID_LOGIN",
    expectedAccount: { userId: "42", userName: "测试账号" }
  };
  const logout = { type: "CC98_REBORN_OPENID_LOGOUT", reason: "cc98-web-logout" };
  const gateway = origin + "/";
  const apiMount = origin + "/https/77726476706e69737468656265737421f1e748d22433310830079bab/";
  for (const untrusted of [
    { ...source, url: gateway, tab: { id: 4, url: gateway } },
    { ...source, url: apiMount, tab: { id: 4, url: apiMount } },
    { ...source, url: origin + mount + "x/" },
    { ...source, tab: { id: 4, url: apiMount } },
    { ...source, frameId: 1 },
    { ...source, documentId: undefined },
    { ...source, id: "another-extension" }
  ]) {
    // eslint-disable-next-line no-await-in-loop
    assert.strictEqual((await dispatch(api, login, untrusted)).error, "untrusted-sender");
  }
  assert.strictEqual(
    (await dispatch(api, { type: "CC98_REBORN_CLEAR_CC98_SITE_DATA" }, source)).error,
    "untrusted-sender"
  );
  assert.strictEqual(
    (await dispatch(api, { type: logout.type }, source)).error,
    "untrusted-sender"
  );
  assert.strictEqual(
    (await dispatch(api, logout, { ...source, tab: { id: 4, url: apiMount } })).error,
    "untrusted-sender"
  );
  assert.strictEqual(calls.length, 0);

  const sourceChanged = await dispatch(
    api,
    { ...login, expectedAccount: { userId: "43" } },
    source
  );
  assert.match(sourceChanged.error, /无法确认当前 WebVPN 网页账号/);
  nativeProfile = null;
  assert.match((await dispatch(api, login, source)).error, /无法确认当前 WebVPN 网页账号/);
  assert.match(
    (await dispatch(api, { type: login.type }, source)).error,
    /无法确认当前 WebVPN 网页账号/
  );
  assert.deepStrictEqual(
    calls.map(([type]) => type),
    ["profile", "profile"]
  );

  nativeProfile = { id: "42", name: "测试账号" };
  const started = await dispatch(api, { ...login, authTransport: "direct" }, source);
  assert.match(started.error, /^webvpn authorize:/);
  assert.deepStrictEqual(
    calls.map(([type]) => type),
    ["profile", "profile", "profile", "authorize"]
  );
  assert.strictEqual(calls[2][1].tabId, 4);
  assert.deepStrictEqual(Array.from(calls[2][1].documentIds), ["forum-document"]);
  const authorize = new URL(calls[3][1]);
  assert.strictEqual(authorize.origin, origin);
  assert.strictEqual(
    authorize.pathname,
    "/https/77726476706e69737468656265737421ffe744922e3426537d51d1e2974724/connect/authorize"
  );
  assert.strictEqual(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.ok(authorize.searchParams.get("state"));

  const bindingKey = "cc98RebornOpenIdBinding:v1";
  chrome.storage.local.set({ [bindingKey]: { bound: true, userId: "42" } });
  assert.strictEqual((await dispatch(api, logout, source)).ok, true);
  chrome.storage.local.get(bindingKey, (values) =>
    assert.strictEqual(values[bindingKey], undefined)
  );
}

async function checkChromeStoreUpdateChannel() {
  const store = loadBackground({ version: "1.0.0", host_permissions: ["https://api.cc98.org/*"] });
  const { chrome } = store.context;
  const ghAlarm = "cc98-reborn-update-check";
  let requests = 0;
  store.context.fetch = async () => {
    requests++;
    throw new Error("store build must not check GitHub");
  };
  chrome.storage.local.set({
    "cc98RebornUpdateStatus:v1": { ok: true, latestVersion: "99.0.0", checkedAt: Date.now() }
  });
  chrome.runtime.onInstalled.listeners.forEach((listener) => listener({ reason: "update" }));
  chrome.runtime.onStartup.listeners.forEach((listener) => listener());
  chrome.alarms.onAlarm.listeners.forEach((listener) => listener({ name: ghAlarm }));
  for (const type of ["CC98_REBORN_GET_UPDATE_STATUS", "CC98_REBORN_CHECK_UPDATE"]) {
    const status = await dispatch(
      store.api,
      { type, force: true },
      {
        id: "extension-test",
        url: EXTENSION_ORIGIN + "/popup.html"
      }
    );
    assert.strictEqual(status.managedBy, "chrome");
    assert.strictEqual(status.currentVersion, "1.0.0");
    assert.strictEqual(status.hasUpdate, false);
    assert.strictEqual(status.latestVersion, undefined);
  }
  const notice = await dispatch(
    store.api,
    { type: "CC98_REBORN_CONSUME_STARTUP_UPDATE_NOTICE" },
    forumSender("https://www.cc98.org/")
  );
  assert.strictEqual(notice.show, false);
  assert.strictEqual(requests, 0);
  assert.ok(store.alarms.cleared.includes(ghAlarm));
  assert.ok(!store.alarms.created.includes(ghAlarm));
  assert.deepStrictEqual(store.badge, ["", ""]);
}

async function checkAccountSiteIsolation() {
  const { api, context } = loadBackground();
  const { chrome } = context;
  context.CC98RebornForumRoute = require("../src/forum-route.js");
  const vpn =
    "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab/";
  const accountUrl = "https://account.cc98.org/register";
  const popup = { id: chrome.runtime.id, url: chrome.runtime.getURL("/popup.html") };
  const clear = { type: "CC98_REBORN_CLEAR_CC98_SITE_DATA" };
  const cleanups = [];
  const reloaded = [];
  chrome.browsingData.remove = (options, types, callback) => {
    cleanups.push({ origins: Array.from(options.origins), types });
    callback();
  };
  chrome.tabs.query = (_query, callback) =>
    callback([
      { id: 1, url: "https://www.cc98.org/" },
      { id: 2, url: accountUrl },
      { id: 3, url: "http://account.cc98.org/" },
      { id: 4, url: "https://www.cc98.org/topic/1", pendingUrl: accountUrl },
      { id: 5, url: "https://card.cc98.org/" },
      { id: 6, url: "https://www.cc98.org/", pendingUrl: "https://gaming.cc98.org/" },
      { id: 7, url: "https://webvpn.zju.edu.cn/https/library/" },
      { id: 8, url: vpn }
    ]);
  chrome.tabs.reload = (id, _options, callback) => {
    reloaded.push(id);
    callback();
  };

  assert.strictEqual(
    (await dispatch(api, clear, forumSender(accountUrl))).error,
    "untrusted-sender"
  );
  for (const url of ["https://card.cc98.org/", "https://gaming.cc98.org/"]) {
    assert.strictEqual((await dispatch(api, clear, forumSender(url))).error, "untrusted-sender");
  }
  assert.strictEqual((await dispatch(api, clear, popup)).reloadedTabs, 2);
  assert.deepStrictEqual(reloaded, [1, 8]);
  assert.strictEqual((await dispatch(api, { type: "CC98_REBORN_OPENID_LOGOUT" }, popup)).ok, true);
  assert.strictEqual(cleanups.length, 2);
  assert.ok(cleanups[0].origins.includes("https://www.cc98.org"));
  assert.ok(cleanups[1].origins.includes("https://openid.cc98.org"));
  for (const { origins, types } of cleanups) {
    assert.ok(!origins.some((origin) => new URL(origin).hostname === "account.cc98.org"));
    assert.strictEqual(types.localStorage, true);
    assert.ok(!types.cookies);
  }
}

async function run() {
  await checkAccountSiteIsolation();
  console.log("account-site-isolation: ok");
  await checkChromeStoreUpdateChannel();
  const frame = require("../src/extension-frame.js");
  assert.strictEqual(frame.trustedAncestors([], EXTENSION_ORIGIN), true);
  assert.strictEqual(frame.trustedAncestors(["https://www.cc98.org"], EXTENSION_ORIGIN), true);
  assert.strictEqual(
    frame.trustedAncestors(["https://webvpn.zju.edu.cn"], EXTENSION_ORIGIN),
    false
  );
  assert.strictEqual(
    frame.trustedAncestors(["https://www-cc98-org-s.webvpn.zju.edu.cn"], EXTENSION_ORIGIN),
    true
  );
  assert.strictEqual(
    frame.trustedAncestors(["https://library.webvpn.zju.edu.cn"], EXTENSION_ORIGIN),
    false
  );
  assert.strictEqual(
    frame.trustedAncestors(
      ["https://www.cc98.org", "https://library.webvpn.zju.edu.cn"],
      EXTENSION_ORIGIN
    ),
    false
  );
  for (const host of ["openid", "account", "card", "gaming"]) {
    assert.strictEqual(
      frame.trustedAncestors(["https://" + host + ".cc98.org"], EXTENSION_ORIGIN),
      false
    );
  }
  assert.strictEqual(frame.isTrustedClick({ isTrusted: true, button: 0 }), true);
  assert.strictEqual(frame.isTrustedClick({ isTrusted: false, button: 0 }), false);
  console.log("extension-frame: ok");

  const { api, downloads, context } = loadBackground();
  assert.strictEqual(
    api.normalizeReleaseUrl("https://github.com/Coran-tech/cc98-reborn/releases/tag/v0.4.6"),
    "https://github.com/Coran-tech/cc98-reborn/releases/tag/v0.4.6"
  );
  assert.strictEqual(
    api.normalizeReleaseUrl(
      "https://github.com/Coran-tech/cc98-reborn/releases/../../../attacker/cc98-reborn/releases/latest"
    ),
    RELEASES_PAGE
  );
  assert.strictEqual(
    api.normalizeReleaseUrl("https://github.com.evil.com/Coran-tech/cc98-reborn/releases"),
    RELEASES_PAGE
  );
  assert.strictEqual(
    api.normalizeReleaseUrl("https://user@github.com/Coran-tech/cc98-reborn/releases/tag/v0.4.6"),
    RELEASES_PAGE
  );
  assert.strictEqual(api.getVersionFromReleaseObject({ tag_name: "v0.4.7" }), "0.4.7");
  assert.strictEqual(api.getVersionFromReleaseObject({ tag_name: "v0.4.7/../../../x" }), "");

  context.fetch = async () => ({
    ok: true,
    json: async () => ({
      tag_name: "v99.0.0",
      html_url:
        "https://github.com/Coran-tech/cc98-reborn/releases/../../../attacker/cc98-reborn/releases/tag/v99.0.0"
    })
  });
  await assert.rejects(
    () =>
      api.fetchJsonRelease(
        "https://gh-proxy.com/https://api.github.com/repos/Coran-tech/cc98-reborn/releases/latest",
        { label: "mirror-api" }
      ),
    /mirror/
  );

  context.fetch = async () => ({
    ok: true,
    json: async () => ({
      tag_name: "v0.4.7",
      html_url: "https://github.com/Coran-tech/cc98-reborn/releases/tag/v0.4.7"
    })
  });
  const mirrored = await api.fetchJsonRelease(
    "https://gh-proxy.com/https://api.github.com/repos/Coran-tech/cc98-reborn/releases/latest",
    { label: "mirror-api" }
  );
  assert.strictEqual(mirrored.latestVersion, "0.4.7");
  assert.strictEqual(
    mirrored.releaseUrl,
    "https://github.com/Coran-tech/cc98-reborn/releases/tag/v0.4.7"
  );
  console.log("release-url: ok");

  const blocked = await dispatch(
    api,
    { type: "CC98_REBORN_DOWNLOAD_FILE", url: "https://library.webvpn.zju.edu.cn/payload.exe" },
    forumSender("https://library.webvpn.zju.edu.cn/topic/1")
  );
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(downloads.length, 0);

  const foreign = await dispatch(
    api,
    { type: "CC98_REBORN_DOWNLOAD_FILE", url: "https://library.webvpn.zju.edu.cn/payload.exe" },
    forumSender("https://www.cc98.org/topic/1")
  );
  assert.strictEqual(foreign.ok, false);
  assert.strictEqual(downloads.length, 0);

  const saved = await dispatch(
    api,
    { type: "CC98_REBORN_DOWNLOAD_FILE", url: "https://www.cc98.org/file/a.zip" },
    forumSender("https://www.cc98.org/topic/1")
  );
  assert.strictEqual(saved.ok, true);
  assert.strictEqual(downloads.length, 1);
  assert.strictEqual(downloads[0].url, "https://www.cc98.org/file/a.zip");
  const media = await dispatch(
    api,
    { type: "CC98_REBORN_DOWNLOAD_FILE", url: "https://file.cc98.org/v4-upload/p/a.png" },
    forumSender("https://www.cc98.org/topic/1")
  );
  assert.strictEqual(media.ok, true);

  const cleared = await dispatch(
    api,
    { type: "CC98_REBORN_CLEAR_CC98_SITE_DATA" },
    forumSender("https://library.webvpn.zju.edu.cn/")
  );
  assert.strictEqual(cleared.ok, false);
  assert.strictEqual(cleared.error, "untrusted-sender");
  console.log("privileged-messages: ok");
  await checkSharedWebVpnOpenIdMessages();
  console.log("shared-webvpn-openid: ok");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
