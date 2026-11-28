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

function loadBackground() {
  const downloads = [];
  const chrome = {
    runtime: {
      id: "extension-test",
      lastError: null,
      getManifest: () => ({ version: "0.4.6" }),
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
      create() {},
      clear(_name, callback) {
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
      setBadgeText: async () => {},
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
  return { api: context.__securityTest, downloads, context };
}

function forumSender(url) {
  return { id: "extension-test", url, tab: { id: 4 }, frameId: 0 };
}

async function dispatch(api, message, sender) {
  let response;
  api.onMessage(message, sender, (value) => {
    response = value;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.notStrictEqual(response, undefined, message.type);
  return response;
}

async function run() {
  const frame = require("../src/extension-frame.js");
  assert.strictEqual(frame.trustedAncestors([], EXTENSION_ORIGIN), true);
  assert.strictEqual(frame.trustedAncestors(["https://www.cc98.org"], EXTENSION_ORIGIN), true);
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
  assert.strictEqual(frame.trustedAncestors(["https://openid.cc98.org"], EXTENSION_ORIGIN), false);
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

  const cleared = await dispatch(
    api,
    { type: "CC98_REBORN_CLEAR_CC98_SITE_DATA" },
    forumSender("https://library.webvpn.zju.edu.cn/")
  );
  assert.strictEqual(cleared.ok, false);
  assert.strictEqual(cleared.error, "untrusted-sender");
  console.log("privileged-messages: ok");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
