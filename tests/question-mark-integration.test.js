const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const questionPath = "experiments/question-mark/";
const origin = "https://question.coranqwq.xyz";

assert.match(manifest.version, /^\d+\.\d+\.\d+(?:\.\d+)?$/);
assert(manifest.host_permissions.includes(`${origin}/*`));

const contentEntry = read("entrypoints/content.ts");
assert(
  contentEntry.includes(`import "../${questionPath}content.js";`),
  "question-mark content module is not imported"
);
assert(
  contentEntry.indexOf(`import "../${questionPath}content.js";`) >
    contentEntry.indexOf('import "../src/content.js";'),
  "question-mark content must load after the main content module"
);
assert(
  contentEntry.includes(`import "../${questionPath}content.css";`),
  "question-mark CSS is not imported"
);

for (const name of [
  "admin-key-store.js",
  "admin.html",
  "admin.js",
  "background.js",
  "content.js",
  "content.css"
]) {
  assert(fs.existsSync(path.join(root, questionPath, name)), `${name} is missing`);
}

const backgroundEntry = read("entrypoints/background.ts");
assert(
  backgroundEntry.indexOf(`import "../${questionPath}admin-key-store.js";`) <
    backgroundEntry.indexOf(`import "../${questionPath}background.js";`),
  "question-mark background modules load out of order"
);

const background = read("src/background.js");

const popup = read("entrypoints/popup/theme.ts");
const popupHtml = read("entrypoints/popup/App.tsx");
const questionBackground = read(`${questionPath}background.js`);
const questionContent = read(`${questionPath}content.js`);
assert.match(popup, /questionMarkEnabled:\s*false/);
assert.match(popupHtml, /id="questionMarkEnabled"/);
assert(popupHtml.includes(`${origin}/privacy`));
assert(questionContent.includes(`${origin}/privacy`));
assert(questionBackground.includes(`QUESTION_API_ORIGIN = "${origin}"`));
assert.match(questionBackground, /questionMarkEnabled === true/);
assert.match(questionBackground, /questionPrivacyAccepted\(\)/);
assert.match(questionBackground, /requireSameCc98UserId\(authorization\.binding, webAccount\)/);
assert.match(questionBackground, /body: \{ challengeId: challenge\.id, idToken \}/);
assert.match(questionBackground, /body: \{ topicId, floors \}/);
assert.match(questionBackground, /body: \{ topicId, floor \}/);

async function checkFrameRequests() {
  const vm = require("node:vm");
  const local = {
    cc98ComfortSettings: { questionMarkEnabled: true },
    "cc98RebornQuestionPrivacyAccepted:v1": true
  };
  const session = {
    "cc98RebornQuestionSession:v1": {
      token: "local-test-only",
      bindingEpoch: 42,
      expiresAt: Date.now() + 60000
    }
  };
  const calls = [],
    accounts = [],
    listeners = [];
  let accountId = "123";
  let activeFrame;
  const storage = (records) => ({
    get: async (key) => ({ [key]: records[key] }),
    set: async (values) => Object.assign(records, values),
    remove: async (key) => {
      delete records[key];
    }
  });
  const context = vm.createContext({
    URL,
    Date,
    Map,
    Set,
    Number,
    String,
    Error,
    fetch: async (url, options) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      calls.push({ url, body });
      if (url.endsWith("/challenge"))
        return { ok: true, json: async () => ({ id: "challenge1", nonce: "nonce1" }) };
      if (url.endsWith("/session"))
        return {
          ok: true,
          json: async () => ({ token: "synthetic-session", expiresAt: Date.now() + 60000 })
        };
      return {
        ok: true,
        json: async () =>
          url.endsWith("/batch")
            ? { items: Object.fromEntries(body.floors.map((f) => [f, { count: 0, mine: false }])) }
            : { count: 1, mine: true }
      };
    },
    chrome: {
      storage: { local: storage(local), session: storage(session) },
      webNavigation: { getFrame: async () => activeFrame },
      runtime: { onMessage: { addListener: (fn) => listeners.push(fn) } },
      tabs: {
        sendMessage: (tabId, message, target, callback) => {
          accounts.push({ tabId, message, target });
          callback({ account: { userId: accountId } });
        }
      }
    }
  });
  vm.runInContext(questionBackground, context);
  context.CC98RebornQuestionBackground.configure({
    isCc98WebPageTabUrl: new Function(
      "URL",
      background.match(/function isCc98WebPageTabUrl\(value\) \{[\s\S]*?\n\}/)[0] +
        ";return isCc98WebPageTabUrl;"
    )(URL),
    isWebVpnPageUrl: (value) => new URL(value).hostname.endsWith("webvpn.zju.edu.cn"),
    getOpenIdBinding: async () => ({ binding: { bound: true, userId: "123", boundAt: 42 } }),
    requestCc98OpenIdBinding: async ({
      authTransport,
      expectedAccount,
      oidcNonce,
      interactive
    }) => {
      assert.equal(authTransport, "direct");
      assert.equal(expectedAccount.userId, "123");
      assert.equal(oidcNonce, "nonce1");
      assert.equal(interactive, true);
      return {
        binding: { userId: "123" },
        tokenPayload: { id_token: "synthetic-id-token", access_token: "unused" }
      };
    },
    requireSameCc98UserId: (binding, account) => assert.equal(binding.userId, account.userId)
  });
  const child = {
    tab: { id: 7, url: "https://www.cc98.org/newTopics" },
    frameId: 3,
    documentId: "drawer-document",
    url: "https://www.cc98.org/topic/6500000/2"
  };
  activeFrame = { ...child };
  const message = { type: "CC98_REBORN_QUESTION_GET", topicId: 6500000, floors: [11, 12] };
  const result = await context.questionHandle(message, child);
  assert.equal(result.items[11].count, 0);
  assert.equal(calls[0].body.topicId, 6500000);
  assert.equal(accounts[0].target.documentId, "drawer-document");
  assert.deepEqual(Object.keys(accounts[0].target), ["documentId"]);
  const toggled = await context.questionHandle(
    { type: "CC98_REBORN_QUESTION_TOGGLE", topicId: 6500000, floor: 11 },
    child
  );
  assert.equal(toggled.mine, true);
  assert.deepEqual(calls[1].body, { topicId: 6500000, floor: 11 });
  const count = calls.length;
  for (const invalid of [
    { ...child, url: "https://www.cc98.org/topic/6500001" },
    { ...child, url: "https://www.cc98.org/topic/6500000suffix" },
    { ...child, url: "https://evil.example/topic/6500000" },
    { ...child, url: "https://cc98.org/topic/6500000" },
    { ...child, url: "" },
    {
      ...child,
      url: "ftp://www.cc98.org/topic/6500000",
      tab: { id: 7, url: "ftp://www.cc98.org/" }
    }
  ]) {
    activeFrame = { ...invalid };
    await assert.rejects(context.questionHandle(message, invalid), /无效的帖子地址/);
  }
  activeFrame = { ...child, documentId: "replacement" };
  await assert.rejects(context.questionHandle(message, child), /无效的帖子地址/);
  activeFrame = { ...child };
  assert.equal(calls.length, count, "invalid documents must not contact the question service");
  local["cc98RebornQuestionPrivacyAccepted:v1"] = false;
  const consent = await new Promise((resolve) =>
    listeners[0]({ type: "CC98_REBORN_QUESTION_ACCEPT_PRIVACY", topicId: 6500000 }, child, resolve)
  );
  assert.equal(consent.ok, true);
  assert.equal(local["cc98RebornQuestionPrivacyAccepted:v1"], true);
  await context.questionHandle(message, { tab: { id: 7, url: child.url }, frameId: 0 });
  assert.equal(
    accounts.at(-1).target.frameId,
    0,
    "top-level account lookup is explicitly targeted"
  );
  await context.questionHandle(message, { ...child, documentId: undefined });
  assert.equal(accounts.at(-1).target.frameId, 3, "frame ID fallback remains scoped to its sender");
  accountId = "other-user";
  await assert.rejects(
    context.questionHandle(
      { type: "CC98_REBORN_QUESTION_TOGGLE", topicId: 6500000, floor: 11 },
      child
    ),
    /当前网页账号/
  );
  accountId = "123";
  const beforeAuth = calls.length;
  await context.questionHandle(
    { type: "CC98_REBORN_QUESTION_TOGGLE", topicId: 6500000, floor: 11 },
    child
  );
  assert.deepEqual(
    calls.slice(beforeAuth).map(({ url }) => new URL(url).pathname),
    ["/api/auth/challenge", "/api/auth/session", "/api/questions/toggle"]
  );
  assert.deepEqual(calls[beforeAuth + 1].body, {
    challengeId: "challenge1",
    idToken: "synthetic-id-token"
  });
  assert.equal(session["cc98RebornQuestionSession:v1"].token, "synthetic-session");
  assert.equal(local["cc98RebornQuestionAuthorized:v1"].userId, "123");
  console.log(
    "Question integration: drawer URL/count/toggle/consent, document targeting, invalid URLs and account mismatch passed"
  );
}
checkFrameRequests().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
