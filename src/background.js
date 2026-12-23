const UPDATE_STATUS_STORAGE_KEY = "cc98RebornUpdateStatus:v1";
const UPDATE_STARTUP_NOTICE_SESSION_KEY = "cc98RebornUpdateStartupNoticeShown:v1";
const OPENID_BINDING_STORAGE_KEY = "cc98RebornOpenIdBinding:v1";
const OPENID_REFRESH_CREDENTIAL_STORAGE_KEY = "cc98RebornOpenIdRefreshCredential:v1";
const OPENID_ACCESS_CREDENTIAL_SESSION_KEY = "cc98RebornOpenIdAccessCredential:v1";
const OPENID_WEBVPN_PENDING_STORAGE_KEY = "cc98RebornOpenIdWebVpnPending:v1";
const OPENID_WEBVPN_PENDING_TTL_MS = 10 * 60 * 1000;
const OPENID_PROFILE_REFRESH_ALARM_NAME = "cc98-reborn-openid-profile-refresh";
// Keep the refresh implementation dormant. Current releases use the profile
// captured at binding time as the sole local watermark source.
const OPENID_PROFILE_REFRESH_ENABLED = false;
const OPENID_PROFILE_REFRESH_INTERVAL_MINUTES = 1;
const OPENID_PROFILE_REFRESH_MIN_INTERVAL_MS = 45 * 1000;
const UPDATE_CHECK_ALARM_NAME = "cc98-reborn-update-check";
const UPDATE_CHECK_INTERVAL_MINUTES = 6 * 60;
const UPDATE_CHECK_MIN_INTERVAL_MS = 30 * 60 * 1000;
const CC98_OPENID_CLIENT_ID = "9ca359c2-4112-44de-6177-08debd80dfb1";
const CC98_OPENID_AUTHORIZE_URL = "https://openid.cc98.org/connect/authorize";
const CC98_OPENID_TOKEN_URL = "https://openid.cc98.org/connect/token";
const CC98_OPENID_USERINFO_URL = "https://openid.cc98.org/connect/userinfo";
const CC98_API_ME_URL = "https://api.cc98.org/me";
const CC98_WEBVPN_OPENID_REDIRECT_URI = "https://www.cc98.org/";
const CC98_OPENID_SCOPES = [
  "openid",
  "profile",
  "cc98-api",
  "read-user-info",
  ...(OPENID_PROFILE_REFRESH_ENABLED ? ["offline_access"] : [])
];
const CC98_WEBVPN_ORIGIN = "https://webvpn.zju.edu.cn";
const CC98_WEBVPN_HOST_TOKENS = Object.freeze({
  "openid.cc98.org": "77726476706e69737468656265737421ffe744922e3426537d51d1e2974724",
  "api.cc98.org": "77726476706e69737468656265737421f1e748d22433310830079bab"
});
const RELEASES_API_URL = "https://api.github.com/repos/Coran-tech/cc98-reborn/releases/latest";
const GITHUB_UPDATE_PERMISSION = "https://api.github.com/repos/Coran-tech/cc98-reborn/releases*";
const RELEASES_LIST_API_URL =
  "https://api.github.com/repos/Coran-tech/cc98-reborn/releases?per_page=1";
const RELEASES_LATEST_PAGE_URL = "https://github.com/Coran-tech/cc98-reborn/releases/latest";
const RELEASES_PAGE_URL = "https://github.com/Coran-tech/cc98-reborn/releases";
const RELEASES_MIRROR_API_URL =
  "https://gh-proxy.com/https://api.github.com/repos/Coran-tech/cc98-reborn/releases/latest";
const CC98_SITE_DATA_ORIGINS = [
  "https://cc98.org",
  "https://www.cc98.org",
  "https://api.cc98.org",
  "https://openid.cc98.org",
  "https://file.cc98.org",
  "https://www-cc98-org-s.webvpn.zju.edu.cn",
  "https://webvpn.zju.edu.cn",
  "http://cc98.org",
  "http://www.cc98.org",
  "http://api.cc98.org",
  "http://openid.cc98.org",
  "http://file.cc98.org",
  "http://webvpn.zju.edu.cn"
];
const CC98_OPENID_SESSION_ORIGINS = ["https://openid.cc98.org", "http://openid.cc98.org"];
const CC98_TAB_URL_PATTERNS = [
  "*://cc98.org/*",
  "*://www.cc98.org/*",
  "https://www-cc98-org-s.webvpn.zju.edu.cn/*",
  "https://webvpn.zju.edu.cn/*"
];
let openIdProfileRefreshPromise = null;
let pendingOpenIdWebVpnFlow = null;
let openIdWebVpnCallbackPromise = null;

function isDirectForumHost(hostname) {
  return hostname === "cc98.org" || hostname === "www.cc98.org";
}

// An attachment can be served by a subdomain that isn't a forum document.
function isCc98DownloadHost(hostname) {
  return (
    (hostname === "cc98.org" || hostname.endsWith(".cc98.org")) &&
    hostname !== "openid.cc98.org" &&
    hostname !== "account.cc98.org"
  );
}

function isForumDocumentUrl(value) {
  let url;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return url.protocol === "http:" || url.protocol === "https:";
  }
  if (url.protocol !== "https:" || url.port) return false;
  if (isDirectForumHost(url.hostname)) return true;
  return url.hostname === "www-cc98-org-s.webvpn.zju.edu.cn";
}

function isExtensionPageSender(sender) {
  try {
    if (sender?.id !== chrome.runtime.id) return false;
    const url = new URL(sender.url);
    const own = new URL(chrome.runtime.getURL("/"));
    return url.protocol === own.protocol && url.hostname === own.hostname;
  } catch {
    return false;
  }
}

function isForumContentSender(sender) {
  return (
    sender?.id === chrome.runtime.id &&
    Number.isInteger(sender?.tab?.id) &&
    sender.tab.id >= 0 &&
    Number.isInteger(sender?.frameId) &&
    sender.frameId >= 0 &&
    isForumDocumentUrl(sender.url)
  );
}

function isPrivilegedUiSender(sender) {
  return isExtensionPageSender(sender) || isForumContentSender(sender);
}

function isAllowedDownloadUrl(target, senderUrl) {
  if (target.username || target.password) return false;
  if (target.origin === senderUrl.origin && isForumDocumentUrl(target)) return true;
  if (target.protocol !== "https:" || target.port) return false;
  return isCc98DownloadHost(target.hostname) && isForumDocumentUrl(senderUrl);
}

const PRIVILEGED_UI_MESSAGES = new Set([
  "CC98_REBORN_DOWNLOAD_FILE",
  "CC98_REBORN_CLEAR_CC98_SITE_DATA",
  "CC98_REBORN_OPENID_GET_STATE",
  "CC98_REBORN_OPENID_REFRESH_PROFILE",
  "CC98_REBORN_FIND_CURRENT_WEB_ACCOUNT",
  "CC98_REBORN_EXIT_CURRENT_WEB_ACCOUNT",
  "CC98_REBORN_OPENID_LOGIN",
  "CC98_REBORN_OPENID_LOGOUT",
  "CC98_REBORN_GET_UPDATE_STATUS",
  "CC98_REBORN_CHECK_UPDATE",
  "CC98_REBORN_CONSUME_STARTUP_UPDATE_NOTICE",
  "CC98_REBORN_OPEN_RELEASES"
]);

function handleDownloadFile(message, sender, sendResponse) {
  if (!isForumContentSender(sender)) {
    sendResponse({ ok: false, error: "untrusted-sender" });
    return false;
  }
  let url;
  try {
    url = new URL(message.url);
  } catch {
    sendResponse({ ok: false, error: "invalid-url" });
    return false;
  }
  let senderUrl;
  try {
    senderUrl = new URL(sender.url);
  } catch {
    sendResponse({ ok: false, error: "untrusted-sender" });
    return false;
  }

  if (!isAllowedDownloadUrl(url, senderUrl)) {
    sendResponse({ ok: false, error: "unsupported-host" });
    return false;
  }

  chrome.downloads.download(
    {
      url: url.href,
      saveAs: false,
      conflictAction: "uniquify"
    },
    (downloadId) => {
      const error = chrome.runtime.lastError?.message;
      sendResponse({
        ok: Boolean(downloadId) && !error,
        downloadId,
        error
      });
    }
  );

  return true;
}

function removeBrowsingData(options, dataTypes) {
  return new Promise((resolve) => {
    if (!chrome.browsingData?.remove) {
      resolve({ ok: false, error: "browsingData-unavailable" });
      return;
    }
    chrome.browsingData.remove(options, dataTypes, () => {
      const error = chrome.runtime.lastError?.message || "";
      resolve({ ok: !error, error });
    });
  });
}

function queryCc98Tabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({ url: CC98_TAB_URL_PATTERNS }, (tabs) => {
      if (chrome.runtime.lastError) {
        resolve([]);
        return;
      }
      resolve(
        Array.isArray(tabs)
          ? tabs.filter(
              (tab) =>
                isCc98WebPageTabUrl(tab.url) &&
                (!tab.pendingUrl || isCc98WebPageTabUrl(tab.pendingUrl))
            )
          : []
      );
    });
  });
}

function reloadTab(tabId) {
  return new Promise((resolve) => {
    if (!Number.isFinite(tabId)) {
      resolve(false);
      return;
    }
    chrome.tabs.reload(tabId, { bypassCache: true }, () => {
      resolve(!chrome.runtime.lastError);
    });
  });
}

async function reloadCc98Tabs() {
  const tabs = await queryCc98Tabs();
  let reloaded = 0;
  for (const tab of tabs) {
    // Sequential reloads avoid transient browser API throttling on many open CC98 tabs.
    // eslint-disable-next-line no-await-in-loop
    if (await reloadTab(tab.id)) {
      reloaded += 1;
    }
  }
  return reloaded;
}

function queryActiveTabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        resolve([]);
        return;
      }
      resolve(Array.isArray(tabs) ? tabs : []);
    });
  });
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve) => {
    if (!Number.isFinite(tabId)) {
      resolve({ ok: false, error: "invalid-tab" });
      return;
    }
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message || "tab-message-failed" });
        return;
      }
      resolve(response || { ok: false, error: "empty-response" });
    });
  });
}

function dedupeTabs(tabs) {
  const seen = new Set();
  return tabs.filter((tab) => {
    if (!Number.isFinite(tab?.id) || seen.has(tab.id)) {
      return false;
    }
    seen.add(tab.id);
    return true;
  });
}

function isCc98WebPageTabUrl(value) {
  try {
    const url = new URL(value || "");
    return (
      /^(?:www\.)?cc98\.org$/i.test(url.hostname) ||
      Boolean(globalThis.CC98RebornForumRoute?.parse(url)?.transport.startsWith("proxy-"))
    );
  } catch {
    return false;
  }
}

function isWebVpnPageUrl(value) {
  try {
    return /(?:^|\.)webvpn\.zju\.edu\.cn$/i.test(new URL(value || "").hostname);
  } catch {
    return false;
  }
}

async function findCurrentCc98WebAccount() {
  const tabs = dedupeTabs([...(await queryActiveTabs()), ...(await queryCc98Tabs())]);
  let fallback = null;
  for (const tab of tabs) {
    if (!isCc98WebPageTabUrl(tab.url)) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const result = await sendTabMessage(tab.id, { type: "CC98_REBORN_GET_CURRENT_WEB_ACCOUNT" });
    if (!result?.ok || !result.account) {
      continue;
    }
    if (result.account.userId) {
      return {
        ok: true,
        account: result.account,
        tabId: tab.id,
        authTransport: isWebVpnPageUrl(tab.url) ? "webvpn" : "direct"
      };
    }
    fallback = fallback || {
      ok: true,
      account: result.account,
      tabId: tab.id,
      authTransport: isWebVpnPageUrl(tab.url) ? "webvpn" : "direct",
      warning: "uid-missing"
    };
  }
  return (
    fallback || {
      ok: false,
      error: "未找到已登录且已加载插件的 CC98 标签页。请打开或刷新一个已登录的 CC98 页面后再绑定。"
    }
  );
}

async function exitCurrentCc98WebAccount() {
  const found = await findCurrentCc98WebAccount();
  if (!found?.ok || !Number.isFinite(found.tabId)) {
    return found;
  }
  const result = await sendTabMessage(found.tabId, { type: "CC98_REBORN_EXIT_CURRENT_ACCOUNT" });
  return result?.ok ? { ok: true, tabId: found.tabId } : result;
}

async function clearCc98SiteData() {
  // Origin-scoped browsingData cookie deletion spans cc98.org, including the account site.
  const removed = await removeBrowsingData(
    {
      origins: CC98_SITE_DATA_ORIGINS,
      originTypes: {
        unprotectedWeb: true,
        protectedWeb: true
      }
    },
    {
      localStorage: true,
      indexedDB: true,
      cacheStorage: true,
      serviceWorkers: true
    }
  );
  if (!removed.ok) {
    return removed;
  }
  // A deliberate site-data reset must not resurrect drafts after reload.
  const site = globalThis.CC98RebornSiteBackupCore;
  if (site) {
    try {
      const area = chrome.storage.local;
      const keys = area.getKeys ? await area.getKeys() : Object.keys(await area.get(null));
      const mirrors = keys.filter((key) =>
        CC98_SITE_DATA_ORIGINS.includes(site.identify(key)?.origin)
      );
      if (mirrors.length) await area.remove(mirrors);
    } catch (error) {
      return { ok: false, error: error.message || "无法清除论坛数据的备份副本" };
    }
  }
  const reloadedTabs = await reloadCc98Tabs();
  return {
    ok: true,
    origins: CC98_SITE_DATA_ORIGINS.length,
    reloadedTabs
  };
}

async function clearCc98OpenIdSessionData() {
  // Origin-scoped browsingData cookie deletion spans cc98.org, including the account site.
  const removed = await removeBrowsingData(
    {
      origins: CC98_OPENID_SESSION_ORIGINS,
      originTypes: {
        unprotectedWeb: true,
        protectedWeb: true
      }
    },
    {
      localStorage: true,
      indexedDB: true,
      cacheStorage: true,
      serviceWorkers: true
    }
  );
  return {
    ok: Boolean(removed.ok),
    error: removed.error || "",
    origins: CC98_OPENID_SESSION_ORIGINS.length
  };
}

function readLocalStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => resolve(result || {}));
  });
}

function writeLocalStorage(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, () => resolve());
  });
}

function readSessionStorage(keys) {
  return new Promise((resolve) => {
    if (!chrome.storage.session) {
      resolve({});
      return;
    }
    chrome.storage.session.get(keys, (result) => resolve(result || {}));
  });
}

function writeSessionStorage(values) {
  return new Promise((resolve) => {
    if (!chrome.storage.session) {
      resolve();
      return;
    }
    chrome.storage.session.set(values, () => resolve());
  });
}

function removeSessionStorage(keys) {
  return new Promise((resolve) => {
    if (!chrome.storage.session) {
      resolve();
      return;
    }
    chrome.storage.session.remove(keys, () => resolve());
  });
}

function removeLocalStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.remove(keys, () => resolve());
  });
}

function base64UrlFromBytes(bytes) {
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomBase64Url(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlFromBytes(bytes);
}

async function createCodeChallenge(verifier) {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64UrlFromBytes(new Uint8Array(digest));
}

function launchWebAuthFlow(url, { interactive = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!chrome.identity?.launchWebAuthFlow) {
      reject(new Error("identity-unavailable"));
      return;
    }
    chrome.identity.launchWebAuthFlow({ url, interactive }, (redirectUrl) => {
      const error = chrome.runtime.lastError?.message;
      if (error) {
        reject(new Error(error));
        return;
      }
      if (!redirectUrl) {
        reject(new Error("empty-redirect-url"));
        return;
      }
      resolve(redirectUrl);
    });
  });
}

function launchWebVpnTabAuthFlow(url, { interactive = true } = {}) {
  return new Promise((resolve, reject) => {
    let authTabId = null;
    let settled = false;
    const timeoutMs = interactive ? 5 * 60 * 1000 : 30 * 1000;

    const cleanup = ({ closeTab = true } = {}) => {
      chrome.tabs.onUpdated.removeListener(handleTabUpdated);
      chrome.tabs.onRemoved.removeListener(handleTabRemoved);
      clearTimeout(timeoutId);
      if (pendingOpenIdWebVpnFlow?.complete === finish) {
        pendingOpenIdWebVpnFlow.complete = null;
      }
      if (closeTab && Number.isFinite(authTabId)) {
        chrome.tabs.remove(authTabId, () => {
          void chrome.runtime.lastError;
        });
      }
    };

    const finish = (callbackUrl) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(callbackUrl);
    };

    const fail = (error, options = {}) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup(options);
      reject(
        error instanceof Error ? error : new Error(String(error || "webvpn-authorization-failed"))
      );
    };

    const inspectUrl = (candidate) => {
      if (!candidate) {
        return false;
      }
      const recovered = recoverPendingOpenIdWebVpnCallback(candidate);
      if (!recovered.ok) {
        return false;
      }
      finish(recovered.redirectUrl);
      return true;
    };

    function handleTabUpdated(tabId, changeInfo, tab) {
      if (tabId !== authTabId) {
        return;
      }
      inspectUrl(changeInfo.url || tab?.url || "");
    }

    function handleTabRemoved(tabId) {
      if (tabId === authTabId) {
        fail(new Error("webvpn authorization tab was closed"), { closeTab: false });
      }
    }

    chrome.tabs.onUpdated.addListener(handleTabUpdated);
    chrome.tabs.onRemoved.addListener(handleTabRemoved);
    if (pendingOpenIdWebVpnFlow) {
      pendingOpenIdWebVpnFlow.complete = finish;
    }
    const timeoutId = setTimeout(() => {
      fail(new Error("webvpn authorization timed out"));
    }, timeoutMs);

    chrome.tabs.create({ url, active: interactive }, (tab) => {
      const error = chrome.runtime.lastError?.message;
      if (error || !Number.isFinite(tab?.id)) {
        fail(new Error(error || "webvpn authorization tab could not be created"), {
          closeTab: false
        });
        return;
      }
      authTabId = tab.id;
      inspectUrl(tab.url || "");
    });
  });
}

function getAuthRedirectParams(redirectUrl) {
  const candidates = [String(redirectUrl || "")];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const decoded = decodeURIComponent(candidates[candidates.length - 1]);
      if (decoded === candidates[candidates.length - 1]) {
        break;
      }
      candidates.push(decoded);
    } catch {
      break;
    }
  }
  const params = new URLSearchParams();
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      const sources = [
        new URLSearchParams(url.search),
        new URLSearchParams(url.hash.replace(/^#/, ""))
      ];
      for (const source of sources) {
        for (const [key, value] of source) {
          if (!params.has(key)) {
            params.set(key, value);
          }
        }
      }
    } catch {
      // Try the next decoded representation.
    }
  }
  return params;
}

function recoverPendingOpenIdWebVpnCallback(value, pending = pendingOpenIdWebVpnFlow) {
  if (!pending || pending.expiresAt < Date.now()) {
    return { ok: false, error: "no-pending-webvpn-openid-flow" };
  }

  let sourceUrl;
  try {
    sourceUrl = new URL(value, CC98_WEBVPN_ORIGIN);
  } catch {
    return { ok: false, error: "invalid-webvpn-callback-url" };
  }
  const expectedRedirectUrl = new URL(pending.redirectUri);
  const isDirectExtensionCallback =
    sourceUrl.origin === expectedRedirectUrl.origin &&
    sourceUrl.pathname === expectedRedirectUrl.pathname;
  if (!isWebVpnPageUrl(sourceUrl.href) && !isDirectExtensionCallback) {
    return { ok: false, error: "not-openid-callback" };
  }

  const params = getAuthRedirectParams(sourceUrl.href);
  if (params.get("state") !== pending.state) {
    return { ok: false, error: "webvpn-callback-state-mismatch" };
  }
  if (!params.get("code") && !params.get("error")) {
    return { ok: false, error: "webvpn-callback-result-missing" };
  }

  const redirectUrl = new URL(pending.redirectUri);
  ["code", "state", "error", "error_description", "session_state", "iss"].forEach((key) => {
    const result = params.get(key);
    if (result) {
      redirectUrl.searchParams.set(key, result);
    }
  });
  return { ok: true, redirectUrl: redirectUrl.href };
}

async function readPersistedOpenIdWebVpnFlow() {
  const stored = await readSessionStorage(OPENID_WEBVPN_PENDING_STORAGE_KEY);
  const pending = stored[OPENID_WEBVPN_PENDING_STORAGE_KEY];
  if (
    !pending ||
    pending.authTransport !== "webvpn" ||
    !pending.state ||
    !pending.redirectUri ||
    !pending.codeVerifier ||
    Number(pending.expiresAt) < Date.now()
  ) {
    if (pending) {
      await removeSessionStorage(OPENID_WEBVPN_PENDING_STORAGE_KEY);
    }
    return null;
  }
  return pending;
}

function persistOpenIdWebVpnFlow(pending) {
  return writeSessionStorage({
    [OPENID_WEBVPN_PENDING_STORAGE_KEY]: pending
  });
}

function clearPersistedOpenIdWebVpnFlow() {
  return removeSessionStorage(OPENID_WEBVPN_PENDING_STORAGE_KEY);
}

function normalizeOpenIdAuthTransport(value) {
  return value === "webvpn" ? "webvpn" : "direct";
}

function getOpenIdTransportUrl(value, authTransport = "direct") {
  const directUrl = new URL(value);
  if (normalizeOpenIdAuthTransport(authTransport) !== "webvpn") {
    return directUrl.href;
  }
  const hostToken = CC98_WEBVPN_HOST_TOKENS[directUrl.hostname.toLowerCase()];
  if (!hostToken) {
    throw new Error(`webvpn: unsupported host ${directUrl.hostname}`);
  }
  const protocol = directUrl.protocol.replace(/:$/, "").toLowerCase();
  return `${CC98_WEBVPN_ORIGIN}/${protocol}/${hostToken}${directUrl.pathname}${directUrl.search}${directUrl.hash}`;
}

async function exchangeOpenIdCode(code, codeVerifier, redirectUri, authTransport = "direct") {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CC98_OPENID_CLIENT_ID,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier
  });
  const response = await fetch(getOpenIdTransportUrl(CC98_OPENID_TOKEN_URL, authTransport), {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body,
    cache: "no-store",
    credentials: normalizeOpenIdAuthTransport(authTransport) === "webvpn" ? "include" : "omit"
  });
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  if (!response.ok) {
    const reason =
      payload.error_description || payload.error || payload.raw || `HTTP ${response.status}`;
    throw new Error(`token: ${reason}`);
  }
  if (!payload.access_token) {
    throw new Error("token: missing access_token");
  }
  return payload;
}

async function exchangeOpenIdRefreshToken(refreshToken, authTransport = "direct") {
  if (!refreshToken) {
    throw new Error("refresh-token: missing refresh_token");
  }
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: CC98_OPENID_CLIENT_ID,
    refresh_token: refreshToken
  });
  const response = await fetch(getOpenIdTransportUrl(CC98_OPENID_TOKEN_URL, authTransport), {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body,
    cache: "no-store",
    credentials: normalizeOpenIdAuthTransport(authTransport) === "webvpn" ? "include" : "omit"
  });
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  if (!response.ok) {
    const errorCode = String(payload.error || "").trim();
    const errorDescription = String(payload.error_description || "").trim();
    const reason =
      errorCode && errorDescription
        ? `${errorCode}: ${errorDescription}`
        : errorDescription || errorCode || payload.raw || `HTTP ${response.status}`;
    throw new Error(`refresh-token: ${reason}`);
  }
  if (!payload.access_token) {
    throw new Error("refresh-token: missing access_token");
  }
  return payload;
}

function normalizeOpenIdTokenUserId(binding) {
  return normalizeAccountId(
    binding?.userId ??
      binding?.id ??
      binding?.uid ??
      binding?.userID ??
      binding?.cc98Id ??
      binding?.cc98UserId
  );
}

function openIdCredentialMatchesBinding(credential, binding) {
  const credentialUserId = normalizeAccountId(credential?.userId);
  const bindingUserId = normalizeOpenIdTokenUserId(binding);
  return Boolean(credentialUserId && bindingUserId && credentialUserId === bindingUserId);
}

async function readOpenIdCredential(binding) {
  const [localResult, sessionResult] = await Promise.all([
    readLocalStorage(OPENID_REFRESH_CREDENTIAL_STORAGE_KEY),
    readSessionStorage(OPENID_ACCESS_CREDENTIAL_SESSION_KEY)
  ]);
  const refreshCredential = localResult[OPENID_REFRESH_CREDENTIAL_STORAGE_KEY];
  const accessCredential = sessionResult[OPENID_ACCESS_CREDENTIAL_SESSION_KEY];
  return {
    refresh: openIdCredentialMatchesBinding(refreshCredential, binding) ? refreshCredential : null,
    access: openIdCredentialMatchesBinding(accessCredential, binding) ? accessCredential : null
  };
}

async function clearOpenIdCredential() {
  await Promise.all([
    removeLocalStorage(OPENID_REFRESH_CREDENTIAL_STORAGE_KEY),
    removeSessionStorage(OPENID_ACCESS_CREDENTIAL_SESSION_KEY)
  ]);
}

async function persistOpenIdTokenPayload(tokenPayload, binding, authTransport = "direct") {
  const userId = normalizeOpenIdTokenUserId(binding);
  if (!userId || !tokenPayload?.access_token) {
    throw new Error("token-storage: missing UID or access_token");
  }
  const now = Date.now();
  const expiresInSeconds = Number(tokenPayload.expires_in);
  const expiresAt =
    now +
    (Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? expiresInSeconds * 1000
      : 5 * 60 * 1000);
  const normalizedTransport = normalizeOpenIdAuthTransport(authTransport);
  const existing = await readOpenIdCredential(binding);
  const refreshToken = String(tokenPayload.refresh_token || existing.refresh?.refreshToken || "");
  const scope = String(
    tokenPayload.scope || existing.refresh?.scope || binding.scope || CC98_OPENID_SCOPES.join(" ")
  );
  const accessCredential = {
    version: 1,
    userId,
    accessToken: String(tokenPayload.access_token),
    tokenType: String(tokenPayload.token_type || "Bearer"),
    scope,
    authTransport: normalizedTransport,
    expiresAt,
    updatedAt: now
  };
  await writeSessionStorage({
    [OPENID_ACCESS_CREDENTIAL_SESSION_KEY]: accessCredential
  });
  if (refreshToken) {
    await writeLocalStorage({
      [OPENID_REFRESH_CREDENTIAL_STORAGE_KEY]: {
        version: 1,
        userId,
        refreshToken,
        scope,
        authTransport: normalizedTransport,
        updatedAt: now
      }
    });
  } else {
    await removeLocalStorage(OPENID_REFRESH_CREDENTIAL_STORAGE_KEY);
  }
  return {
    ...accessCredential,
    refreshToken
  };
}

async function refreshStoredOpenIdAccessToken(binding, refreshCredential) {
  if (
    !openIdCredentialMatchesBinding(refreshCredential, binding) ||
    !refreshCredential?.refreshToken
  ) {
    throw new Error(
      "\u9700\u8981\u91cd\u65b0\u6388\u6743\uff1a\u672a\u4fdd\u5b58 OpenID refresh_token"
    );
  }
  const authTransport = normalizeOpenIdAuthTransport(
    refreshCredential.authTransport || binding.authTransport
  );
  let tokenPayload;
  try {
    tokenPayload = await exchangeOpenIdRefreshToken(refreshCredential.refreshToken, authTransport);
  } catch (error) {
    const message = String(error?.message || "");
    if (
      /login_required|invalid_grant|invalid_token|expired.*refresh|refresh.*expired/i.test(message)
    ) {
      await clearOpenIdCredential();
      throw new Error(
        "\u9700\u8981\u91cd\u65b0\u6388\u6743\uff1aOpenID refresh_token \u5df2\u5931\u6548"
      );
    }
    throw error;
  }
  return persistOpenIdTokenPayload(tokenPayload, binding, authTransport);
}

async function fetchCc98MeWithStoredCredential(binding) {
  let credential = await readOpenIdCredential(binding);
  let accessCredential = credential.access;
  const authTransport = normalizeOpenIdAuthTransport(
    accessCredential?.authTransport || credential.refresh?.authTransport || binding.authTransport
  );
  if (
    !accessCredential?.accessToken ||
    Number(accessCredential.expiresAt || 0) <= Date.now() + 30 * 1000
  ) {
    accessCredential = await refreshStoredOpenIdAccessToken(binding, credential.refresh);
    credential = await readOpenIdCredential(binding);
  }

  let profile;
  try {
    profile = await fetchCc98Me(accessCredential.accessToken, authTransport);
  } catch (firstError) {
    if (!credential.refresh?.refreshToken) {
      throw firstError;
    }
    accessCredential = await refreshStoredOpenIdAccessToken(binding, credential.refresh);
    profile = await fetchCc98Me(accessCredential.accessToken, authTransport);
  }
  return {
    binding: normalizeOpenIdBinding(
      {
        ...profile,
        _cc98RebornProfileSource: "api-me"
      },
      {
        scope: accessCredential.scope
      }
    ),
    credential: {
      ...accessCredential,
      refreshToken: credential.refresh?.refreshToken || accessCredential.refreshToken || ""
    }
  };
}

function wait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function describeOpenIdPayload(payload, status) {
  const reason =
    payload?.error_description ||
    payload?.error ||
    payload?.message ||
    payload?.raw ||
    `HTTP ${status}`;
  return String(reason).replace(/\s+/g, " ").trim().slice(0, 220) || `HTTP ${status}`;
}

async function fetchJsonWithBearer(
  url,
  accessToken,
  label,
  { retries = 0, authTransport = "direct" } = {}
) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const response = await fetch(getOpenIdTransportUrl(url, authTransport), {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      cache: "no-store",
      credentials: normalizeOpenIdAuthTransport(authTransport) === "webvpn" ? "include" : "omit"
    });
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { raw: text };
    }
    if (response.ok) {
      return payload;
    }
    lastError = new Error(`${label}: ${describeOpenIdPayload(payload, response.status)}`);
    if (response.status < 500 || attempt >= retries) {
      throw lastError;
    }
    await wait(350 * (attempt + 1));
  }
  throw lastError || new Error(`${label}: request failed`);
}

async function fetchCc98Me(accessToken, authTransport = "direct") {
  return fetchJsonWithBearer(CC98_API_ME_URL, accessToken, "me", {
    retries: 2,
    authTransport
  });
}

async function fetchOpenIdUserInfo(accessToken, authTransport = "direct") {
  return fetchJsonWithBearer(CC98_OPENID_USERINFO_URL, accessToken, "userinfo", {
    retries: 1,
    authTransport
  });
}

async function fetchCc98Profile(accessToken, authTransport = "direct") {
  try {
    const profile = await fetchCc98Me(accessToken, authTransport);
    return {
      ...profile,
      _cc98RebornProfileSource: "api-me"
    };
  } catch (meError) {
    try {
      const profile = await fetchOpenIdUserInfo(accessToken, authTransport);
      return {
        ...profile,
        _cc98RebornProfileSource: "openid-userinfo",
        _cc98RebornProfileWarning: meError?.message || "me failed; watermark unavailable"
      };
    } catch (userInfoError) {
      const meMessage = meError?.message || "me failed";
      const userInfoMessage = userInfoError?.message || "userinfo failed";
      throw new Error(`${meMessage}; ${userInfoMessage}`);
    }
  }
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function normalizeProfileKey(key) {
  return String(key || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function getProfileContainers(profile) {
  const containers = [];
  const add = (value) => {
    if (value && typeof value === "object" && !containers.includes(value)) {
      containers.push(value);
    }
  };
  add(profile);
  ["data", "user", "currentUser", "current_user", "profile", "me", "result", "value"].forEach(
    (key) => {
      add(profile?.[key]);
    }
  );
  return containers;
}

function findProfileValueDeep(value, keys, depth = 0, seen = new Set()) {
  if (!value || typeof value !== "object" || depth > 5 || seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  const normalizedKeys = new Set(keys.map(normalizeProfileKey));
  for (const [key, child] of Object.entries(value)) {
    if (
      normalizedKeys.has(normalizeProfileKey(key)) &&
      child !== undefined &&
      child !== null &&
      child !== ""
    ) {
      return child;
    }
  }
  for (const preferredKey of [
    "data",
    "user",
    "currentUser",
    "current_user",
    "profile",
    "me",
    "result",
    "value"
  ]) {
    const child = value[preferredKey];
    const found = findProfileValueDeep(child, keys, depth + 1, seen);
    if (found !== undefined && found !== null && found !== "") {
      return found;
    }
  }
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = findProfileValueDeep(child, keys, depth + 1, seen);
      if (found !== undefined && found !== null && found !== "") {
        return found;
      }
    }
    return undefined;
  }
  for (const child of Object.values(value)) {
    const found = findProfileValueDeep(child, keys, depth + 1, seen);
    if (found !== undefined && found !== null && found !== "") {
      return found;
    }
  }
  return undefined;
}

function pickProfileValue(profile, keys) {
  for (const container of getProfileContainers(profile)) {
    for (const [key, value] of Object.entries(container)) {
      if (
        keys.some((candidate) => normalizeProfileKey(candidate) === normalizeProfileKey(key)) &&
        value !== undefined &&
        value !== null &&
        value !== ""
      ) {
        return value;
      }
    }
  }
  return findProfileValueDeep(profile, keys);
}

function normalizeOpenIdBinding(profile, tokenPayload = {}) {
  const userId = pickProfileValue(profile, [
    "id",
    "userId",
    "uid",
    "userID",
    "user_id",
    "cc98Id",
    "cc98UserId",
    "cc98_user_id",
    "sub"
  ]);
  const userName = pickProfileValue(profile, [
    "name",
    "userName",
    "username",
    "nickName",
    "displayName",
    "preferred_username"
  ]);
  const portraitUrl = pickProfileValue(profile, [
    "portraitUrl",
    "avatarUrl",
    "avatar",
    "picture",
    "headImg"
  ]);
  const watermarkId = String(
    pickProfileValue(profile, ["watermarkId", "watermark_id", "watermark", "watermarkID"]) || ""
  );
  return {
    ok: true,
    bound: true,
    provider: "cc98",
    userId: userId === undefined ? "" : String(userId),
    userName: userName === undefined ? "" : String(userName),
    portraitUrl: portraitUrl === undefined ? "" : String(portraitUrl),
    watermarkIdPrefix: watermarkId ? watermarkId.slice(0, 8) : "",
    profileSource: profile._cc98RebornProfileSource || "api-me",
    profileWarning: watermarkId
      ? ""
      : profile._cc98RebornProfileWarning || "OpenID /me \u672a\u8fd4\u56de watermarkId",
    scope: tokenPayload.scope || CC98_OPENID_SCOPES.join(" "),
    boundAt: Date.now()
  };
}

function normalizeAccountId(value) {
  return String(value ?? "").trim();
}

function normalizeAccountName(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function normalizeExpectedAccountForStorage(account) {
  if (!account) {
    return null;
  }
  return {
    userId: normalizeAccountId(
      account.userId ??
        account.id ??
        account.uid ??
        account.userID ??
        account.cc98Id ??
        account.cc98UserId
    ),
    userName: String(
      account.userName ??
        account.name ??
        account.username ??
        account.nickName ??
        account.displayName ??
        ""
    ).trim()
  };
}

function accountsReferToSameCc98User(left, right) {
  if (!left || !right) {
    return false;
  }
  const leftId = normalizeAccountId(
    left.userId ?? left.id ?? left.uid ?? left.userID ?? left.cc98Id ?? left.cc98UserId ?? left.sub
  );
  const rightId = normalizeAccountId(
    right.userId ??
      right.id ??
      right.uid ??
      right.userID ??
      right.cc98Id ??
      right.cc98UserId ??
      right.sub
  );
  if (leftId && rightId) {
    return leftId === rightId;
  }
  const leftName = normalizeAccountName(
    left.userName ?? left.name ?? left.username ?? left.nickName ?? left.displayName
  );
  const rightName = normalizeAccountName(
    right.userName ?? right.name ?? right.username ?? right.nickName ?? right.displayName
  );
  return Boolean(leftName && rightName && leftName === rightName);
}

function requireSameCc98UserId(binding, expectedAccount) {
  const expectedId = normalizeAccountId(
    expectedAccount?.userId ??
      expectedAccount?.id ??
      expectedAccount?.uid ??
      expectedAccount?.userID ??
      expectedAccount?.cc98Id ??
      expectedAccount?.cc98UserId
  );
  const actualId = normalizeAccountId(
    binding?.userId ??
      binding?.id ??
      binding?.uid ??
      binding?.userID ??
      binding?.cc98Id ??
      binding?.cc98UserId
  );
  if (!expectedId) {
    throw new Error(
      "\u65e0\u6cd5\u786e\u8ba4\u5f53\u524d CC98 \u7f51\u9875\u8d26\u53f7 UID\uff0c\u8bf7\u5148\u5237\u65b0\u5df2\u767b\u5f55\u7684 CC98 \u9875\u9762\u540e\u518d\u7ed1\u5b9a\u3002"
    );
  }
  if (!actualId) {
    throw new Error(
      "OpenID /me \u672a\u8fd4\u56de UID\uff0c\u65e0\u6cd5\u9a8c\u8bc1\u662f\u5426\u4e3a\u540c\u4e00\u8d26\u53f7\u3002"
    );
  }
  if (actualId !== expectedId) {
    throw new Error(
      `OpenID \u6388\u6743\u8d26\u53f7\u4e0e\u5f53\u524d CC98 \u7f51\u9875\u8d26\u53f7\u4e0d\u4e00\u81f4\uff1aUID ${actualId} / ${expectedId}`
    );
  }
}

async function getOpenIdBinding() {
  const result = await readLocalStorage(OPENID_BINDING_STORAGE_KEY);
  const binding = result[OPENID_BINDING_STORAGE_KEY];
  return binding?.bound ? { ok: true, binding } : { ok: true, binding: null };
}

async function requestCc98OpenIdBinding({
  forceLogin = false,
  interactive = true,
  authTransport = "direct",
  expectedAccount = null,
  resumeMode = "request",
  oidcNonce = ""
} = {}) {
  const normalizedTransport = normalizeOpenIdAuthTransport(authTransport);
  const redirectUri =
    normalizedTransport === "webvpn"
      ? CC98_WEBVPN_OPENID_REDIRECT_URI
      : chrome.identity.getRedirectURL();
  const state = randomBase64Url(24);
  const codeVerifier = randomBase64Url(64);
  const codeChallenge = await createCodeChallenge(codeVerifier);
  const authorizeUrl = new URL(CC98_OPENID_AUTHORIZE_URL);
  authorizeUrl.searchParams.set("client_id", CC98_OPENID_CLIENT_ID);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("scope", CC98_OPENID_SCOPES.join(" "));
  authorizeUrl.searchParams.set("state", state);
  if (oidcNonce) {
    authorizeUrl.searchParams.set("nonce", oidcNonce);
  }
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  if (forceLogin) {
    authorizeUrl.searchParams.set("prompt", "login consent");
    authorizeUrl.searchParams.set("max_age", "0");
  } else if (!interactive && normalizedTransport === "direct") {
    authorizeUrl.searchParams.set("prompt", "none");
  } else if (interactive && OPENID_PROFILE_REFRESH_ENABLED) {
    // offline_access needs explicit consent so the provider reliably returns a refresh token.
    authorizeUrl.searchParams.set("prompt", "consent");
  }
  const authFlowUrl = getOpenIdTransportUrl(authorizeUrl.href, normalizedTransport);
  if (normalizedTransport === "webvpn") {
    const createdAt = Date.now();
    const persistedPending = {
      version: 1,
      state,
      redirectUri,
      codeVerifier,
      authTransport: "webvpn",
      expectedAccount: normalizeExpectedAccountForStorage(expectedAccount),
      resumeMode: resumeMode === "refresh" ? "refresh" : "bind",
      createdAt,
      expiresAt: createdAt + OPENID_WEBVPN_PENDING_TTL_MS
    };
    pendingOpenIdWebVpnFlow = {
      ...persistedPending,
      complete: null
    };
    await persistOpenIdWebVpnFlow(persistedPending);
  }
  let redirectUrl;
  try {
    redirectUrl =
      normalizedTransport === "webvpn"
        ? await launchWebVpnTabAuthFlow(authFlowUrl, { interactive })
        : await launchWebAuthFlow(authFlowUrl, { interactive });
  } catch (error) {
    if (normalizedTransport === "webvpn") {
      pendingOpenIdWebVpnFlow = null;
      await clearPersistedOpenIdWebVpnFlow();
    }
    throw new Error(
      `${normalizedTransport} authorize: ${error?.message || "authorization failed"}`
    );
  }
  if (normalizedTransport === "webvpn") {
    pendingOpenIdWebVpnFlow = null;
  }
  try {
    const redirectedParams = getAuthRedirectParams(redirectUrl);
    const returnedState = redirectedParams.get("state");
    if (returnedState !== state) {
      throw new Error("state-mismatch");
    }
    const error = redirectedParams.get("error");
    if (error) {
      throw new Error(redirectedParams.get("error_description") || error);
    }
    const code = redirectedParams.get("code");
    if (!code) {
      throw new Error("missing-code");
    }
    const tokenPayload = await exchangeOpenIdCode(
      code,
      codeVerifier,
      redirectUri,
      normalizedTransport
    );
    const profile = await fetchCc98Profile(tokenPayload.access_token, normalizedTransport);
    if (normalizedTransport === "direct" && globalThis.CC98RebornQuestionBackground) {
      await globalThis.CC98RebornQuestionBackground.updateOfficialKeys().catch(() => {
        console.warn("CC98 question public-key synchronization was skipped");
      });
    }
    return {
      binding: normalizeOpenIdBinding(profile, tokenPayload),
      tokenPayload
    };
  } finally {
    if (normalizedTransport === "webvpn") {
      await clearPersistedOpenIdWebVpnFlow();
    }
  }
}

function prepareOpenIdBindingForStorage(binding, expectedAccount, authTransport) {
  const nextBinding = { ...binding };
  if (expectedAccount) {
    requireSameCc98UserId(nextBinding, expectedAccount);
    nextBinding.matchedWebAccount = {
      ...normalizeExpectedAccountForStorage(expectedAccount),
      matchedAt: Date.now()
    };
  }
  nextBinding.storageMode = "local-readonly";
  nextBinding.authTransport = normalizeOpenIdAuthTransport(authTransport);
  nextBinding.verifiedBy = "openid-api-me";
  nextBinding.verifiedAt = Date.now();
  if (OPENID_PROFILE_REFRESH_ENABLED) {
    nextBinding.profileRefreshAttemptedAt = nextBinding.verifiedAt;
    if (nextBinding.profileSource === "api-me") {
      nextBinding.profileRefreshedAt = nextBinding.verifiedAt;
    }
    nextBinding.profileRefreshError = "";
  } else {
    delete nextBinding.profileRefreshAttemptedAt;
    delete nextBinding.profileRefreshedAt;
    delete nextBinding.profileRefreshError;
    delete nextBinding.autoCalibrationReady;
  }
  return nextBinding;
}

async function loginWithCc98OpenId(expectedAccount = null, { authTransport = "direct" } = {}) {
  const normalizedTransport = normalizeOpenIdAuthTransport(authTransport);
  let authorization = await requestCc98OpenIdBinding({
    forceLogin: false,
    authTransport: normalizedTransport,
    expectedAccount,
    resumeMode: "bind"
  });
  let binding = authorization.binding;
  if (expectedAccount) {
    try {
      requireSameCc98UserId(binding, expectedAccount);
    } catch (firstError) {
      await clearOpenIdCredential();
      await clearCc98OpenIdSessionData();
      authorization = await requestCc98OpenIdBinding({
        forceLogin: true,
        authTransport: normalizedTransport,
        expectedAccount,
        resumeMode: "bind"
      });
      binding = authorization.binding;
      try {
        requireSameCc98UserId(binding, expectedAccount);
      } catch {
        await clearOpenIdCredential();
        throw firstError;
      }
    }
  }
  binding = prepareOpenIdBindingForStorage(binding, expectedAccount, normalizedTransport);
  if (OPENID_PROFILE_REFRESH_ENABLED) {
    const credential = await persistOpenIdTokenPayload(
      authorization.tokenPayload,
      binding,
      normalizedTransport
    );
    binding.autoCalibrationReady = Boolean(credential.refreshToken);
    if (!binding.autoCalibrationReady) {
      binding.profileRefreshError =
        "\u9700\u8981\u91cd\u65b0\u6388\u6743\uff1aOpenID \u672a\u8fd4\u56de refresh_token\uff0c\u8bf7\u786e\u8ba4 offline_access \u6743\u9650";
    }
  } else {
    await clearOpenIdCredential();
  }
  await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: binding });
  return { ok: true, binding };
}

function closeTabQuietly(tabId) {
  return new Promise((resolve) => {
    if (!Number.isFinite(tabId)) {
      resolve(false);
      return;
    }
    chrome.tabs.remove(tabId, () => {
      resolve(!chrome.runtime.lastError);
    });
  });
}

async function persistResumedOpenIdWebVpnBinding(binding, pending) {
  const existing = (await getOpenIdBinding()).binding;
  if (pending.resumeMode === "refresh" && existing?.bound) {
    if (binding.profileSource !== "api-me" || !binding.watermarkIdPrefix) {
      throw new Error("OpenID /me did not return a usable watermarkId");
    }
    requireSameCc98UserId(binding, existing.matchedWebAccount || existing);
    const refreshedAt = Date.now();
    const nextBinding = {
      ...existing,
      userId: binding.userId || existing.userId,
      userName: binding.userName || existing.userName,
      portraitUrl: binding.portraitUrl || existing.portraitUrl,
      watermarkIdPrefix: binding.watermarkIdPrefix,
      profileSource: "api-me",
      profileWarning: "",
      scope: binding.scope || existing.scope,
      storageMode: "local-readonly",
      authTransport: "webvpn",
      verifiedBy: "openid-api-me",
      verifiedAt: refreshedAt,
      profileRefreshedAt: refreshedAt,
      profileRefreshAttemptedAt: refreshedAt,
      profileRefreshError: ""
    };
    await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: nextBinding });
    return nextBinding;
  }

  const nextBinding = prepareOpenIdBindingForStorage(
    binding,
    pending.expectedAccount || null,
    "webvpn"
  );
  await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: nextBinding });
  return nextBinding;
}

async function resumePersistedOpenIdWebVpnFlow(recovered, pending, authTabId) {
  try {
    const params = getAuthRedirectParams(recovered.redirectUrl);
    const error = params.get("error");
    if (error) {
      throw new Error(params.get("error_description") || error);
    }
    const code = params.get("code");
    if (!code) {
      throw new Error("missing-code");
    }
    const tokenPayload = await exchangeOpenIdCode(
      code,
      pending.codeVerifier,
      pending.redirectUri,
      "webvpn"
    );
    const profile = await fetchCc98Profile(tokenPayload.access_token, "webvpn");
    let binding = await persistResumedOpenIdWebVpnBinding(
      normalizeOpenIdBinding(profile, tokenPayload),
      pending
    );
    if (OPENID_PROFILE_REFRESH_ENABLED) {
      const credential = await persistOpenIdTokenPayload(tokenPayload, binding, "webvpn");
      binding = {
        ...binding,
        autoCalibrationReady: Boolean(credential.refreshToken),
        profileRefreshError: credential.refreshToken
          ? ""
          : "\u9700\u8981\u91cd\u65b0\u6388\u6743\uff1aOpenID \u672a\u8fd4\u56de refresh_token\uff0c\u8bf7\u786e\u8ba4 offline_access \u6743\u9650"
      };
      await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: binding });
    } else {
      await clearOpenIdCredential();
    }
    await closeTabQuietly(authTabId);
    return {
      ok: true,
      binding,
      resumed: true
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || "webvpn-openid-resume-failed"
    };
  } finally {
    await clearPersistedOpenIdWebVpnFlow();
  }
}

async function handleOpenIdWebVpnCallback(value, sender = {}) {
  const memoryPending =
    pendingOpenIdWebVpnFlow?.expiresAt >= Date.now() ? pendingOpenIdWebVpnFlow : null;
  const pending = memoryPending || (await readPersistedOpenIdWebVpnFlow());
  const recovered = recoverPendingOpenIdWebVpnCallback(value, pending);
  if (!recovered.ok) {
    return recovered;
  }

  if (memoryPending && typeof memoryPending.complete === "function") {
    memoryPending.complete(recovered.redirectUrl);
    return {
      ...recovered,
      resumed: false
    };
  }

  if (!openIdWebVpnCallbackPromise) {
    openIdWebVpnCallbackPromise = resumePersistedOpenIdWebVpnFlow(
      recovered,
      pending,
      sender.tab?.id
    ).finally(() => {
      openIdWebVpnCallbackPromise = null;
    });
  }
  return openIdWebVpnCallbackPromise;
}

function isOpenIdWebVpnCallbackNavigation(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const directRedirect = new URL(CC98_WEBVPN_OPENID_REDIRECT_URI);
  const isSupportedCallback =
    isWebVpnPageUrl(url.href) ||
    (url.origin === directRedirect.origin && url.pathname === directRedirect.pathname);
  if (!isSupportedCallback) {
    return false;
  }
  const params = getAuthRedirectParams(url.href);
  return Boolean(params.get("state") && (params.get("code") || params.get("error")));
}

function handleOpenIdWebVpnNavigation(details) {
  if (
    details?.frameId !== 0 ||
    !Number.isFinite(details?.tabId) ||
    !isOpenIdWebVpnCallbackNavigation(details?.url)
  ) {
    return;
  }
  handleOpenIdWebVpnCallback(details.url, {
    tab: { id: details.tabId }
  }).catch(() => {});
}

function handleOpenIdWebVpnTabUpdated(tabId, changeInfo, tab) {
  const url = changeInfo?.url || tab?.url || "";
  if (!Number.isFinite(tabId) || !isOpenIdWebVpnCallbackNavigation(url)) {
    return;
  }
  handleOpenIdWebVpnCallback(url, {
    tab: { id: tabId }
  }).catch(() => {});
}

async function performOpenIdBindingProfileRefresh({ force = false } = {}) {
  const current = await getOpenIdBinding();
  const binding = current.binding;
  if (!OPENID_PROFILE_REFRESH_ENABLED) {
    return {
      ok: true,
      binding,
      refreshed: false,
      reason: "local-binding-only"
    };
  }
  if (!binding?.bound) {
    return { ok: true, binding: null, refreshed: false, reason: "not-bound" };
  }

  const now = Date.now();
  const lastAttemptAt = Number(
    binding.profileRefreshAttemptedAt ||
      binding.profileRefreshedAt ||
      binding.verifiedAt ||
      binding.boundAt ||
      0
  );
  if (!force && lastAttemptAt && now - lastAttemptAt < OPENID_PROFILE_REFRESH_MIN_INTERVAL_MS) {
    return { ok: true, binding, refreshed: false, reason: "fresh" };
  }

  const attemptingBinding = {
    ...binding,
    profileRefreshAttemptedAt: now,
    profileRefreshError: ""
  };
  await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: attemptingBinding });

  try {
    const refreshedResult = await fetchCc98MeWithStoredCredential(attemptingBinding);
    const refreshed = refreshedResult.binding;
    if (refreshed.profileSource !== "api-me" || !refreshed.watermarkIdPrefix) {
      throw new Error("OpenID /me did not return a usable watermarkId");
    }
    requireSameCc98UserId(refreshed, attemptingBinding.matchedWebAccount || attemptingBinding);

    const refreshedAt = Date.now();
    const nextBinding = {
      ...attemptingBinding,
      userId: refreshed.userId || attemptingBinding.userId,
      userName: refreshed.userName || attemptingBinding.userName,
      portraitUrl: refreshed.portraitUrl || attemptingBinding.portraitUrl,
      watermarkIdPrefix: refreshed.watermarkIdPrefix,
      profileSource: "api-me",
      profileWarning: "",
      scope: refreshed.scope || attemptingBinding.scope,
      storageMode: "local-readonly",
      verifiedBy: "openid-api-me",
      verifiedAt: refreshedAt,
      profileRefreshedAt: refreshedAt,
      profileRefreshAttemptedAt: refreshedAt,
      profileRefreshError: "",
      autoCalibrationReady: Boolean(refreshedResult.credential?.refreshToken)
    };
    await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: nextBinding });
    return { ok: true, binding: nextBinding, refreshed: true };
  } catch (error) {
    const failedAt = Date.now();
    const message = String(error?.message || "openid-profile-refresh-failed").slice(0, 240);
    const latest = (await getOpenIdBinding()).binding;
    const originalId = normalizeAccountId(attemptingBinding.userId);
    const latestId = normalizeAccountId(latest?.userId);
    if (latest?.bound && (!originalId || !latestId || originalId === latestId)) {
      const nextBinding = {
        ...latest,
        profileRefreshAttemptedAt: failedAt,
        profileRefreshError: message
      };
      await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: nextBinding });
      return { ok: false, binding: nextBinding, refreshed: false, error: message };
    }
    return { ok: false, binding: latest || attemptingBinding, refreshed: false, error: message };
  }
}

function refreshOpenIdBindingProfile(options = {}) {
  if (openIdProfileRefreshPromise) {
    return openIdProfileRefreshPromise;
  }
  openIdProfileRefreshPromise = performOpenIdBindingProfileRefresh(options).finally(() => {
    openIdProfileRefreshPromise = null;
  });
  return openIdProfileRefreshPromise;
}

async function logoutCc98OpenId() {
  pendingOpenIdWebVpnFlow = null;
  await clearPersistedOpenIdWebVpnFlow();
  await Promise.all([removeLocalStorage(OPENID_BINDING_STORAGE_KEY), clearOpenIdCredential()]);
  const session = await clearCc98OpenIdSessionData();
  return {
    ok: true,
    binding: null,
    openIdSessionCleared: Boolean(session.ok),
    openIdSessionError: session.error || ""
  };
}

function normalizeVersion(value) {
  return String(value || "")
    .trim()
    .replace(/^v/i, "")
    .split(/[+-]/)[0]
    .split(".")
    .map((part) => Number.parseInt(part.replace(/\D.*$/, ""), 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
}

function compareVersions(left, right) {
  const a = normalizeVersion(left);
  const b = normalizeVersion(right);
  const length = Math.max(a.length, b.length, 3);
  for (let index = 0; index < length; index += 1) {
    const delta = (a[index] || 0) - (b[index] || 0);
    if (delta !== 0) {
      return delta > 0 ? 1 : -1;
    }
  }
  return 0;
}

function getCurrentVersion() {
  return chrome.runtime.getManifest().version;
}

async function updateActionBadge(status) {
  try {
    if (status?.hasUpdate) {
      await chrome.action.setBadgeText({ text: "NEW" });
      await chrome.action.setBadgeBackgroundColor({ color: "#3f746d" });
    } else {
      await chrome.action.setBadgeText({ text: "" });
    }
  } catch {
    // Badge updates are best-effort.
  }
}

function normalizeUpdateStatus(status = {}) {
  const currentVersion = getCurrentVersion();
  const latestVersion = status.latestVersion || currentVersion;
  return {
    ok: Boolean(status.ok),
    checking: false,
    currentVersion,
    latestVersion,
    hasUpdate: compareVersions(latestVersion, currentVersion) > 0,
    releaseUrl: status.releaseUrl || RELEASES_PAGE_URL,
    releaseName: status.releaseName || "",
    source: status.source || "",
    checkedAt: Number(status.checkedAt) || 0,
    error: status.error || ""
  };
}

function chromeManagesUpdates() {
  const hosts = chrome.runtime.getManifest().host_permissions;
  return Array.isArray(hosts) && !hosts.includes(GITHUB_UPDATE_PERMISSION);
}

function chromeStoreUpdateStatus() {
  return {
    ok: true,
    checking: false,
    managedBy: "chrome",
    hasUpdate: false,
    currentVersion: getCurrentVersion()
  };
}

async function getStoredUpdateStatus() {
  if (chromeManagesUpdates()) return chromeStoreUpdateStatus();
  const result = await readLocalStorage(UPDATE_STATUS_STORAGE_KEY);
  const status = normalizeUpdateStatus(result[UPDATE_STATUS_STORAGE_KEY]);
  await updateActionBadge(status);
  return status;
}

function getVersionFromReleaseObject(release) {
  const version = String(release?.tag_name || release?.name || "")
    .trim()
    .replace(/^v/i, "");
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? version : "";
}

function normalizeReleaseUrl(url) {
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "github.com" ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      !/^\/Coran-tech\/cc98-reborn\/releases(?:\/|$)/.test(parsed.pathname)
    ) {
      return RELEASES_PAGE_URL;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return RELEASES_PAGE_URL;
  }
}

function versionFromReleaseUrl(url) {
  try {
    const match = new URL(url).pathname.match(
      /\/releases\/tag\/v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\/?$/
    );
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

function isMirrorReleaseRequest(url) {
  try {
    return new URL(url).hostname === "gh-proxy.com";
  } catch {
    return false;
  }
}

async function fetchJsonRelease(url, options = {}) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json"
    },
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`${options.label || "json"} HTTP ${response.status}`);
  }
  const payload = await response.json();
  const release = Array.isArray(payload) ? payload[0] : payload;
  const latestVersion = getVersionFromReleaseObject(release);
  const releaseUrl = normalizeReleaseUrl(release?.html_url);
  if (!latestVersion) {
    throw new Error(`${options.label || "json"} empty-release`);
  }
  if (isMirrorReleaseRequest(url) && versionFromReleaseUrl(releaseUrl) !== latestVersion) {
    throw new Error(`${options.label || "json"} mirror-version-mismatch`);
  }
  return {
    latestVersion,
    releaseUrl,
    releaseName: release?.name || release?.tag_name || "",
    source: options.label || "json"
  };
}

async function fetchHtmlLatestRelease(url, options = {}) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "text/html"
    },
    cache: "no-store",
    redirect: "follow"
  });
  if (!response.ok) {
    throw new Error(`${options.label || "html"} HTTP ${response.status}`);
  }
  const resolvedUrl = response.url || "";
  const resolvedMatch = resolvedUrl.match(
    /\/releases\/tag\/v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:[/?#]|$)/i
  );
  if (resolvedMatch?.[1]) {
    return {
      latestVersion: resolvedMatch[1],
      releaseUrl: normalizeReleaseUrl(resolvedUrl),
      releaseName: `v${resolvedMatch[1]}`,
      source: options.label || "html"
    };
  }
  const html = await response.text();
  const match = html.match(
    /\/Coran-tech\/cc98-reborn\/releases\/tag\/v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:["'<>?\s]|$)/i
  );
  if (!match?.[1]) {
    throw new Error(`${options.label || "html"} empty-release`);
  }
  return {
    latestVersion: match[1],
    releaseUrl: `https://github.com/Coran-tech/cc98-reborn/releases/tag/v${match[1]}`,
    releaseName: `v${match[1]}`,
    source: options.label || "html"
  };
}

async function fetchLatestReleaseInfo() {
  const attempts = [
    () => fetchJsonRelease(RELEASES_API_URL, { label: "github-latest-api" }),
    () => fetchJsonRelease(RELEASES_LIST_API_URL, { label: "github-list-api" }),
    () => fetchHtmlLatestRelease(RELEASES_LATEST_PAGE_URL, { label: "github-html" }),
    () => fetchJsonRelease(RELEASES_MIRROR_API_URL, { label: "mirror-api" })
  ];
  const errors = [];
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (error) {
      errors.push(error?.message || "failed");
    }
  }
  throw new Error(errors.join(" / ") || "all-sources-failed");
}

async function checkForUpdates(options = {}) {
  if (chromeManagesUpdates()) return chromeStoreUpdateStatus();
  const force = Boolean(options.force);
  if (!force) {
    const stored = await getStoredUpdateStatus();
    if (stored.checkedAt && Date.now() - stored.checkedAt < UPDATE_CHECK_MIN_INTERVAL_MS) {
      return stored;
    }
  }

  const currentVersion = getCurrentVersion();
  let status;
  try {
    const release = await fetchLatestReleaseInfo();
    status = normalizeUpdateStatus({
      ok: true,
      currentVersion,
      latestVersion: release.latestVersion,
      releaseUrl: release.releaseUrl || RELEASES_PAGE_URL,
      releaseName: release.releaseName || "",
      source: release.source || "",
      checkedAt: Date.now()
    });
  } catch (error) {
    const stored = await getStoredUpdateStatus();
    status = normalizeUpdateStatus({
      ...stored,
      ok: false,
      checkedAt: Date.now(),
      error: error?.message || "check-failed"
    });
  }

  await writeLocalStorage({ [UPDATE_STATUS_STORAGE_KEY]: status });
  await updateActionBadge(status);
  return status;
}

async function consumeStartupUpdateNotice() {
  if (chromeManagesUpdates()) return { show: false, status: chromeStoreUpdateStatus() };
  const stored = await readSessionStorage(UPDATE_STARTUP_NOTICE_SESSION_KEY);
  if (stored[UPDATE_STARTUP_NOTICE_SESSION_KEY]) {
    return { show: false, status: await getStoredUpdateStatus() };
  }
  let status = await getStoredUpdateStatus();
  if (!status.checkedAt || Date.now() - status.checkedAt > UPDATE_CHECK_MIN_INTERVAL_MS) {
    status = await checkForUpdates({ force: false });
  }
  if (!status.hasUpdate) {
    return { show: false, status };
  }
  await writeSessionStorage({ [UPDATE_STARTUP_NOTICE_SESSION_KEY]: Date.now() });
  return { show: true, status };
}

function setupUpdateChecker() {
  removeSessionStorage(UPDATE_STARTUP_NOTICE_SESSION_KEY).catch(() => {});
  if (chromeManagesUpdates()) {
    // An existing Chrome Web Store installation may still have the alarm and
    // action badge left behind by the previous version's GitHub updater.
    clearAlarm(UPDATE_CHECK_ALARM_NAME).catch(() => {});
    updateActionBadge(chromeStoreUpdateStatus());
    return;
  }
  chrome.alarms.create(UPDATE_CHECK_ALARM_NAME, {
    delayInMinutes: 1,
    periodInMinutes: UPDATE_CHECK_INTERVAL_MINUTES
  });
  checkForUpdates().catch(() => {});
}

function readAlarm(name) {
  return new Promise((resolve) => {
    chrome.alarms.get(name, (alarm) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(alarm || null);
    });
  });
}

function clearAlarm(name) {
  return new Promise((resolve) => {
    chrome.alarms.clear(name, (cleared) => {
      void chrome.runtime.lastError;
      resolve(Boolean(cleared));
    });
  });
}

async function ensureOpenIdProfileRefreshAlarm() {
  const alarm = await readAlarm(OPENID_PROFILE_REFRESH_ALARM_NAME);
  if (!OPENID_PROFILE_REFRESH_ENABLED) {
    if (alarm) {
      await clearAlarm(OPENID_PROFILE_REFRESH_ALARM_NAME);
    }
    return null;
  }
  const currentPeriod = Number(alarm?.periodInMinutes || 0);
  if (alarm && Math.abs(currentPeriod - OPENID_PROFILE_REFRESH_INTERVAL_MINUTES) < 0.001) {
    return alarm;
  }
  if (alarm) {
    await clearAlarm(OPENID_PROFILE_REFRESH_ALARM_NAME);
  }
  chrome.alarms.create(OPENID_PROFILE_REFRESH_ALARM_NAME, {
    delayInMinutes: OPENID_PROFILE_REFRESH_INTERVAL_MINUTES,
    periodInMinutes: OPENID_PROFILE_REFRESH_INTERVAL_MINUTES
  });
  return readAlarm(OPENID_PROFILE_REFRESH_ALARM_NAME);
}

async function enforceLocalOnlyOpenIdBinding() {
  await ensureOpenIdProfileRefreshAlarm();
  await clearOpenIdCredential();
  const stored = await readLocalStorage(OPENID_BINDING_STORAGE_KEY);
  const binding = stored[OPENID_BINDING_STORAGE_KEY];
  if (!binding?.bound) {
    return { ok: true, binding: null };
  }
  const calibrationKeys = [
    "profileRefreshAttemptedAt",
    "profileRefreshedAt",
    "profileRefreshError",
    "autoCalibrationReady"
  ];
  if (!calibrationKeys.some((key) => Object.prototype.hasOwnProperty.call(binding, key))) {
    return { ok: true, binding };
  }
  const nextBinding = { ...binding };
  calibrationKeys.forEach((key) => {
    delete nextBinding[key];
  });
  await writeLocalStorage({ [OPENID_BINDING_STORAGE_KEY]: nextBinding });
  return { ok: true, binding: nextBinding };
}

async function setupOpenIdProfileRefresh() {
  if (!OPENID_PROFILE_REFRESH_ENABLED) {
    return enforceLocalOnlyOpenIdBinding();
  }
  await ensureOpenIdProfileRefreshAlarm();
  return refreshOpenIdBindingProfile({ force: true });
}

async function removeRetiredAccountRecords() {
  // Remove only the retired switcher's extra copies, not the active forum
  // login, OpenID binding, question session, settings or page-local drafts.
  if (chrome.storage.session) {
    await new Promise((resolve, reject) => {
      chrome.storage.session.remove(
        ["cc98RebornAccountVault:v1", "cc98RebornAccountEpoch:v1", "cc98RebornAccountsRevision:v1"],
        () =>
          chrome.runtime.lastError ? reject(new Error("retired-account-cleanup-failed")) : resolve()
      );
    });
  }
  if (typeof indexedDB === "undefined") return;
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase("cc98RebornAccountVault");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error("retired-account-cleanup-failed"));
  });
}

removeRetiredAccountRecords().catch(() =>
  console.warn(
    "Retired account records could not be removed; cleanup will retry on the next worker start."
  )
);

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== "install") return;
  chrome.storage.local
    .set({ "cc98RebornOnboardingInvite:v1": chrome.runtime.getManifest().version })
    .catch(() => {});
});
chrome.runtime.onInstalled.addListener(setupUpdateChecker);
chrome.runtime.onStartup.addListener(setupUpdateChecker);
chrome.runtime.onInstalled.addListener(() => {
  setupOpenIdProfileRefresh().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  setupOpenIdProfileRefresh().catch(() => {});
});
setupOpenIdProfileRefresh().catch(() => {});

chrome.webNavigation?.onBeforeNavigate?.addListener(handleOpenIdWebVpnNavigation);
chrome.webNavigation?.onCommitted?.addListener(handleOpenIdWebVpnNavigation);
chrome.webNavigation?.onHistoryStateUpdated?.addListener(handleOpenIdWebVpnNavigation);
chrome.tabs.onUpdated.addListener(handleOpenIdWebVpnTabUpdated);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === UPDATE_CHECK_ALARM_NAME) {
    checkForUpdates().catch(() => {});
  } else if (OPENID_PROFILE_REFRESH_ENABLED && alarm?.name === OPENID_PROFILE_REFRESH_ALARM_NAME) {
    refreshOpenIdBindingProfile({ force: true }).catch(() => {});
  }
});

async function initializeTopicDrawerFrame(message, sender) {
  if (
    sender.id !== chrome.runtime.id ||
    !sender.tab?.id ||
    !sender.frameId ||
    !sender.documentId ||
    !/^[a-z0-9-]{20,80}$/i.test(message.token || "")
  ) {
    throw new Error("Invalid topic drawer frame");
  }
  const url = new URL(sender.url);
  const parentUrl = new URL(sender.tab.url);
  const forum = globalThis.CC98RebornForumRoute?.parse(url.href);
  const parentForum = globalThis.CC98RebornForumRoute?.parse(parentUrl.href);
  if (
    !forum ||
    forum.transport === "local" ||
    parentForum?.base !== forum.base ||
    url.origin !== parentUrl.origin ||
    !/^\/(?:topic\/\d+(?:\/\d+|\/postid\/\d+(?:\/\d+)?)?|editor\/(?:edit\/)?\d+(?:\/\d+)*)\/?$/i.test(
      forum.pathname
    )
  ) {
    throw new Error("Unsupported topic drawer URL");
  }
  // Address the document, not a reusable frame ID: a fast pagination/close
  // must not inject an old request into the next document in that frame.
  const target = { tabId: sender.tab.id, documentIds: [sender.documentId] };
  const claim = await chrome.scripting.executeScript({
    target,
    func: (token) => {
      if (
        window.top === window ||
        window.parent !== window.top ||
        window.name !== `cc98-reborn-topic-drawer:v1:${token}`
      )
        return false;
      if (globalThis.__cc98DrawerRuntimeClaimed) return false;
      globalThis.__cc98DrawerRuntimeClaimed = true;
      return true;
    },
    args: [message.token]
  });
  if (!claim[0]?.result) return { ok: true };
  const scripts = chrome.runtime.getManifest().content_scripts;
  const runtime = scripts.find((script) =>
    script.js?.some((file) => /(?:^|\/)content\.js$/.test(file))
  );
  if (!runtime?.js?.length) throw new Error("Missing topic drawer runtime");
  const css = [...new Set(scripts.flatMap((script) => script.css || []))];
  if (css.length) await chrome.scripting.insertCSS({ target, files: css });
  await chrome.scripting.executeScript({ target, files: runtime.js, injectImmediately: true });
  return { ok: true };
}

// Shared-origin WebVPN pages are not all forum pages. Compare the parsed forum
// endpoints of both documents; never authorize a lookup using a URL in the message.
function getWebVpnForumSenderRoute(sender) {
  if (
    sender?.id !== chrome.runtime.id ||
    !Number.isInteger(sender.tab?.id) ||
    sender.tab.id < 0 ||
    !Number.isInteger(sender.frameId) ||
    sender.frameId < 0
  )
    return null;
  const parse = globalThis.CC98RebornForumRoute?.parse;
  const route = parse?.(sender.url);
  if (!route?.transport.startsWith("proxy-") || parse(sender.tab.url)?.base !== route.base)
    return null;
  return route;
}

function isSharedWebVpnOpenIdSender(message, sender) {
  // Do not grant other privileged actions to a shared gateway origin. Only the
  // top-level CC98 mount may initiate binding or mirror a native forum logout.
  const supported =
    message?.type === "CC98_REBORN_OPENID_LOGIN" ||
    (message?.type === "CC98_REBORN_OPENID_LOGOUT" && message.reason === "cc98-web-logout");
  return (
    supported &&
    sender?.frameId === 0 &&
    typeof sender.documentId === "string" &&
    Boolean(sender.documentId) &&
    getWebVpnForumSenderRoute(sender)?.transport === "proxy-path"
  );
}

function readWebVpnHeaderProfileFromSender(sender) {
  return chrome.scripting
    .executeScript({
      target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
      world: "MAIN",
      func: readNativeWebVpnHeaderProfile
    })
    .then(
      ([result]) => result?.result ?? null,
      () => null
    );
}

async function bindFromSharedWebVpn(expectedAccount, sender) {
  const expected = normalizeExpectedAccountForStorage(expectedAccount);
  const profile = expected?.userId ? await readWebVpnHeaderProfileFromSender(sender) : null;
  if (!profile?.id || String(profile.id) !== expected?.userId) {
    throw new Error("无法确认当前 WebVPN 网页账号，请刷新已登录的 CC98 页面后再绑定。");
  }
  return loginWithCc98OpenId(
    { userId: profile.id, userName: profile.name },
    { authTransport: "webvpn" }
  );
}

// Runs in the sender's *document* and returns through the extension API, not a
// page-supplied event. Only the mounted forum account menu's public fields are read.
function readNativeWebVpnHeaderProfile() {
  const docs = [document];
  if (
    window.parent !== window &&
    window.parent === window.top &&
    /^cc98-reborn-topic-drawer:v1:[a-z0-9-]{20,80}$/i.test(window.name)
  )
    docs.push(parent.document);
  for (const doc of docs) {
    const labels = doc.querySelectorAll(".topBarRight .topBarUserInfo .topBarUserName");
    for (const label of labels) {
      if (label.closest(".cc98-rebuild-forced-user-entry,.cc98-rebuild-topbar-snapshot")) continue;
      const key = Object.keys(label).find(
        (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")
      );
      for (let f = key && label[key], i = 0; f && i < 20; f = f.return, i++) {
        const instance = f.stateNode;
        const props = instance?.props;
        const u = props?.userInfo;
        if (
          typeof instance?.handleMouseEvent !== "function" ||
          typeof instance?.logOff !== "function" ||
          !/^[1-9]\d{0,15}$/.test(String(u?.id)) ||
          !Number.isSafeInteger(Number(u.id)) ||
          typeof u.name !== "string" ||
          !u.name.trim()
        )
          continue;
        const masked = props.showCardUser === false;
        if (label.textContent.trim() !== (masked ? "隐私模式" : u.name.trim())) continue;
        return {
          id: String(u.id),
          name: masked ? "" : u.name.trim(),
          portraitUrl: masked ? "" : String(u.portraitUrl || "")
        };
      }
    }
  }
  return null;
}

globalThis.CC98RebornQuestionBackground?.configure({
  isCc98WebPageTabUrl,
  isWebVpnPageUrl,
  getOpenIdBinding,
  requestCc98OpenIdBinding,
  requireSameCc98UserId,
  base64UrlFromBytes
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CC98_REBORN_WEBVPN_HEADER_PROFILE") {
    if (!getWebVpnForumSenderRoute(sender) || !sender.documentId) return false;
    readWebVpnHeaderProfileFromSender(sender).then(sendResponse);
    return true;
  }
  if (
    message?.type === "CC98_DRAFT_NOTEBOOK_WRITE" ||
    message?.type === "CC98_DRAFT_NOTEBOOK_SOURCES"
  ) {
    const proxyEditor = /^\/(?:topic|editor)\//i.test(
      getWebVpnForumSenderRoute(sender)?.pathname || ""
    );
    if (!isForumContentSender(sender) && !proxyEditor) return false;
    const book = globalThis.CC98RebornDraftNotebook,
      k = message.key,
      scope = book.info(k);
    if (!scope) return false;
    if (message.type === "CC98_DRAFT_NOTEBOOK_SOURCES") {
      // Enumerate on demand. Older Chromium can only enumerate via get(null);
      // keep that fallback in the worker and return only this owner's editor IDs.
      const area = chrome.storage.local;
      (area.getKeys ? area.getKeys() : area.get(null).then(Object.keys))
        .then((keys) =>
          keys
            .map(book.info)
            .filter((item) => item?.owner === scope.owner && item.doc !== "manual")
            .map((item) => item.doc)
        )
        .then(
          (docs) => sendResponse({ ok: true, docs }),
          (e) => sendResponse({ ok: false, error: e.message })
        );
      return true;
    }
    navigator.locks
      .request("cc98-reborn-personal-backup", async () => {
        const current = (await chrome.storage.local.get(k))[k];
        if (scope.doc !== "manual" && message.op === "append") {
          const rows = book.unpack(message.batch);
          await chrome.storage.local.set({
            [k]: book.pack([...(current ? book.unpack(current) : []), ...rows])
          });
        } else if (scope.doc === "manual" && message.op === "save") {
          const item = book.manual(message.item);
          await chrome.storage.local.set({ [k]: book.merge(k, current, [item]) });
        } else if (scope.doc === "manual" && message.op === "remove") {
          await chrome.storage.local.set({
            [k]: (current || []).filter((item) => item.id !== message.id)
          });
        } else throw new Error("无效的草稿操作");
      })
      .then(
        () => sendResponse({ ok: true }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
    return true;
  }
  if (message?.type === "CC98_IMAGE_FAVORITES") {
    globalThis.CC98RebornImageFavoritesStore.handle(message, sender)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error?.message || "图片收藏保存失败" }));
    return true;
  }
  if (typeof message?.type === "string" && message.type.startsWith("CC98_ARCHIVE_")) {
    Promise.resolve(globalThis.CC98RebornTopicArchiveStore.handle(message, sender))
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: error?.message || "本地存档失败" }));
    return true;
  }
  if (typeof message?.type === "string" && message.type.startsWith("CC98_SEMANTIC_")) {
    Promise.resolve(globalThis.CC98RebornSemanticBackground.handle(message, sender))
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: "LOCAL_SERVICE_ERROR" }));
    return true;
  }
  if (message?.type === "CC98_REBORN_INIT_TOPIC_DRAWER") {
    initializeTopicDrawerFrame(message, sender)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  const sharedWebVpnOpenId = isSharedWebVpnOpenIdSender(message, sender);
  if (
    PRIVILEGED_UI_MESSAGES.has(message?.type) &&
    !sharedWebVpnOpenId &&
    !isPrivilegedUiSender(sender)
  ) {
    sendResponse({ ok: false, error: "untrusted-sender" });
    return false;
  }
  if (message?.type === "CC98_REBORN_DOWNLOAD_FILE") {
    return handleDownloadFile(message, sender, sendResponse);
  }

  if (message?.type === "CC98_REBORN_CLEAR_CC98_SITE_DATA") {
    clearCc98SiteData().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_OPENID_GET_STATE") {
    getOpenIdBinding().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_OPENID_REFRESH_PROFILE") {
    ensureOpenIdProfileRefreshAlarm()
      .then(() => refreshOpenIdBindingProfile({ force: true }))
      .then(sendResponse)
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "openid-profile-refresh-failed"
        })
      );
    return true;
  }

  if (message?.type === "CC98_REBORN_FIND_CURRENT_WEB_ACCOUNT") {
    findCurrentCc98WebAccount().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_EXIT_CURRENT_WEB_ACCOUNT") {
    exitCurrentCc98WebAccount().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_OPENID_LOGIN") {
    const binding = sharedWebVpnOpenId
      ? bindFromSharedWebVpn(message.expectedAccount, sender)
      : loginWithCc98OpenId(message.expectedAccount || null, {
          authTransport: message.authTransport
        });
    binding
      .then(sendResponse)
      .catch((error) =>
        sendResponse({ ok: false, error: error?.message || "openid-login-failed" })
      );
    return true;
  }

  if (message?.type === "CC98_REBORN_OPENID_WEBVPN_CALLBACK") {
    handleOpenIdWebVpnCallback(message.url, sender)
      .then(sendResponse)
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "webvpn-openid-callback-failed"
        })
      );
    return true;
  }

  if (message?.type === "CC98_REBORN_OPENID_LOGOUT") {
    logoutCc98OpenId().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_GET_UPDATE_STATUS") {
    getStoredUpdateStatus().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_CHECK_UPDATE") {
    checkForUpdates({ force: Boolean(message.force) }).then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_CONSUME_STARTUP_UPDATE_NOTICE") {
    consumeStartupUpdateNotice().then(sendResponse);
    return true;
  }

  if (message?.type === "CC98_REBORN_OPEN_RELEASES") {
    chrome.tabs.create({ url: normalizeReleaseUrl(message.url) });
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
