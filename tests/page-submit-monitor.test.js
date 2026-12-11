const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class FakeElement {
  constructor() {
    this.attributes = new Map();
    this.children = [];
    this.slots = [];
  }
  closest() {
    return null;
  }
  querySelector(selector) {
    return selector === ".userMessage" ? this.author : this.link;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  querySelectorAll(selector) {
    return selector === ".lazyload-placeholder" ? this.slots : this.children;
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
}
class FakeTextarea extends FakeElement {}
class FakeCustomEvent {
  constructor(type, options = {}) {
    this.type = type;
    this.detail = options.detail;
  }
}
class FakeMutationObserver {
  static instances = [];
  constructor(callback) {
    this.callback = callback;
    FakeMutationObserver.instances.push(this);
  }
  observe() {}
  disconnect() {}
}
class FakeXMLHttpRequest {
  loadEnd = [];
  addEventListener(type, listener) {
    if (type === "loadend") this.loadEnd.push(listener);
  }
  getResponseHeader() {
    return "";
  }
}
FakeXMLHttpRequest.prototype.open = function open() {};
FakeXMLHttpRequest.prototype.send = function send() {};

function makeResponse(url, body = "", json = []) {
  return {
    ok: true,
    status: 200,
    url,
    headers: {
      get() {
        return "";
      }
    },
    clone() {
      return makeResponse(url, body, json);
    },
    async text() {
      return body;
    },
    async json() {
      return json;
    }
  };
}

async function main() {
  const postMessages = [];
  const domMessages = [];
  const documentListeners = new Map();
  const topicResponses = new Map();
  const mentionResponses = new Map();
  const timers = new Map();
  let timerSequence = 0;
  let fetchCount = 0;
  let replies = [];
  let now = Date.now();
  const location = {
    hostname: "www.cc98.org",
    protocol: "https:",
    origin: "https://www.cc98.org",
    pathname: "/editor/postTopic/17",
    search: "",
    hash: "",
    href: "https://www.cc98.org/editor/postTopic/17",
    replace() {},
    assign() {}
  };
  const document = {
    referrer: "",
    documentElement: {},
    querySelectorAll(selector) {
      return selector === ".reply" ? replies : [];
    },
    addEventListener(type, callback) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(callback);
    },
    dispatchEvent(event) {
      if (event.type === "cc98-reborn-submit-monitor-event") {
        domMessages.push(JSON.parse(event.detail));
      }
      documentListeners.get(event.type)?.forEach((callback) => callback(event));
      return true;
    }
  };
  const storage = {
    getItem() {
      return "";
    },
    setItem() {}
  };
  const context = {
    console,
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    URL,
    Element: FakeElement,
    HTMLTextAreaElement: FakeTextarea,
    CustomEvent: FakeCustomEvent,
    MutationObserver: FakeMutationObserver,
    XMLHttpRequest: FakeXMLHttpRequest,
    Location: function Location() {},
    location,
    document,
    history: {
      pushState() {},
      replaceState() {}
    },
    localStorage: storage,
    sessionStorage: storage,
    setTimeout(callback, delay) {
      timers.set(++timerSequence, { callback, delay });
      return timerSequence;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    window: null
  };
  context.Location.prototype.assign = function assign() {};
  context.Location.prototype.replace = function replace() {};
  context.window = context;
  context.window.postMessage = (message) => {
    postMessages.push(message);
  };
  context.window.addEventListener = (type, callback) => {
    document.addEventListener(type, callback);
  };
  context.window.fetch = async (url, init = {}) => {
    fetchCount += 1;
    const value = String(url);
    if (mentionResponses.has(value)) return mentionResponses.get(value)();
    const body = /\/board\/17\/topic$/i.test(value) && init.method === "POST" ? "6581234" : "";
    return makeResponse(value, body, topicResponses.get(value) || []);
  };

  vm.createContext(context);
  const source = fs.readFileSync(
    path.join(__dirname, "..", "src", "page-submit-monitor.js"),
    "utf8"
  );
  vm.runInContext(source, context, { filename: "page-submit-monitor.js" });

  await context.window.fetch("https://api.cc98.org/board/17/topic", { method: "POST" });
  await context.window.fetch("https://api.cc98.org/topic/6581234/post", { method: "POST" });
  await context.window.fetch("https://api.cc98.org/post/839454548", { method: "PUT" });
  await context.window.fetch("https://api.cc98.org/topic/6581234/post", { method: "GET" });
  await context.window.fetch(
    "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab/board/17/topic",
    { method: "POST" }
  );
  await context.window.fetch(
    "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab/topic/6581234/post",
    { method: "POST" }
  );
  await context.window.fetch(
    "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab/post/839454548",
    { method: "PATCH" }
  );
  await Promise.resolve();
  await Promise.resolve();

  const submitMessages = postMessages.filter((message) =>
    /^editor-submit-(?:start|result)$/.test(message.type)
  );
  assert.equal(
    submitMessages.length,
    12,
    "direct and WebVPN submits should each emit start and result"
  );
  assert.deepEqual(
    submitMessages.map((message) => `${message.type}:${message.payload.kind}`),
    [
      "editor-submit-start:post",
      "editor-submit-result:post",
      "editor-submit-start:reply",
      "editor-submit-result:reply",
      "editor-submit-start:edit",
      "editor-submit-result:edit",
      "editor-submit-start:post",
      "editor-submit-result:post",
      "editor-submit-start:reply",
      "editor-submit-result:reply",
      "editor-submit-start:edit",
      "editor-submit-result:edit"
    ]
  );
  const domSubmitMessages = domMessages.filter((message) =>
    /^editor-submit-(?:start|result)$/.test(message.type)
  );
  assert.equal(
    domSubmitMessages.length,
    submitMessages.length,
    "DOM bridge should mirror every submit message"
  );
  assert.deepEqual(
    domSubmitMessages.map((message) => message.monitorEventId),
    submitMessages.map((message) => message.monitorEventId),
    "both bridges must use the same IDs for content-side deduplication"
  );
  assert.equal(
    submitMessages.find(
      (message) => message.type === "editor-submit-result" && message.payload.kind === "post"
    ).payload.body,
    "6581234"
  );

  const starts = submitMessages.filter((message) => message.type === "editor-submit-start");
  const results = submitMessages.filter((message) => message.type === "editor-submit-result");
  const requestIds = starts.map((message) => message.payload.requestId);
  assert.ok(requestIds.every(Number.isSafeInteger));
  assert.equal(new Set(requestIds).size, 6);
  assert.deepEqual(
    results.map((message) => message.payload.requestId),
    requestIds
  );

  const replyUrl = "https://api.cc98.org/topic/6581234/post";
  const recentSubmits = () =>
    postMessages
      .filter((message) => /^editor-submit-(?:start|result)$/.test(message.type))
      .slice(-2);
  mentionResponses.set(replyUrl, () => Promise.reject(new TypeError("Failed to fetch")));
  await assert.rejects(context.window.fetch(replyUrl, { method: "POST" }), /Failed to fetch/);
  mentionResponses.delete(replyUrl);
  const [failedFetchStart, failedFetchResult] = recentSubmits();
  assert.equal(failedFetchResult.payload.requestId, failedFetchStart.payload.requestId);
  assert.equal(failedFetchResult.payload.status, 0);

  const xhr = new context.XMLHttpRequest();
  xhr.open("POST", replyUrl);
  xhr.send();
  Object.assign(xhr, { status: 403, responseURL: replyUrl, responseText: "6581234" });
  xhr.loadEnd.forEach((callback) => callback());
  const [deniedXhrStart, deniedXhrResult] = recentSubmits();
  assert.equal(deniedXhrResult.payload.requestId, deniedXhrStart.payload.requestId);
  assert.notEqual(deniedXhrResult.payload.requestId, failedFetchResult.payload.requestId);
  assert.equal(deniedXhrResult.payload.status, 403);
  assert.equal(deniedXhrResult.payload.ok, false);

  const snapshots = () =>
    postMessages.filter((message) => message.type === "topic-content-snapshot");
  const requestSnapshot = (overrides = {}) =>
    document.dispatchEvent(
      new FakeCustomEvent("cc98-reborn-topic-content-request", {
        detail: JSON.stringify({
          source: "cc98-reborn-content",
          type: "request-topic-content-snapshot",
          topicId: "6581234",
          from: 0,
          ...overrides
        })
      })
    );
  const setPage = (page) => {
    location.pathname = `/topic/6581234/${page}`;
    location.href = `${location.origin}${location.pathname}`;
  };
  const fetchPage = async (from, items) => {
    const url = `https://api.cc98.org/Topic/6581234/post?from=${from}&size=10`;
    topicResponses.set(url, items);
    await context.window.fetch(url);
    await Promise.resolve();
    await Promise.resolve();
  };
  setPage(1);
  const firstPage = [
    { id: 123456, floor: 1, content: "[img]https://file.cc98.org/one.png[/img]" },
    { id: 123457, floor: 2, content: "[img]https://file.cc98.org/two.png[/img]" }
  ];
  await fetchPage(0, firstPage);
  const captured = snapshots().at(-1);
  assert.equal(captured.payload.items.length, 2);
  const capturedDom = domMessages.find(
    (message) => message.monitorEventId === captured.monitorEventId
  );
  assert.deepEqual(
    capturedDom.payload,
    JSON.parse(JSON.stringify(captured.payload)),
    "topic snapshots use both bridges with one event ID"
  );

  const beforeReplayFetches = fetchCount;
  const beforeReplay = snapshots().length;
  requestSnapshot();
  assert.equal(snapshots().length, beforeReplay + 1, "a late receiver can replay the current page");
  assert.deepEqual(snapshots().at(-1).payload, captured.payload);
  assert.notEqual(
    snapshots().at(-1).monitorEventId,
    captured.monitorEventId,
    "replays have a fresh ID after an earlier lost delivery"
  );
  assert.equal(fetchCount, beforeReplayFetches, "replay never fetches the page again");

  const beforeInvalid = snapshots().length;
  requestSnapshot({ source: "unrelated" });
  requestSnapshot({ topicId: "7654321" });
  requestSnapshot({ from: 10 });
  requestSnapshot({ from: "0" });
  document.dispatchEvent(new FakeCustomEvent("cc98-reborn-topic-content-request", { detail: "{" }));
  assert.equal(
    snapshots().length,
    beforeInvalid,
    "malformed or stale-route requests cannot replay another page"
  );

  const reply = new FakeElement();
  const content = new FakeElement();
  const author = (reply.author = new FakeElement());
  author.link = new FakeElement();
  author.link.setAttribute("href", "/user/id/42");
  const authorProps = {
    userInfo: {
      id: 42,
      prestige: 999,
      popularity: -12,
      lastLogOnTime: "2026-11-14T00:03:07.1234567"
    }
  };
  author.__reactFiber$fixture = { memoizedProps: {}, return: { memoizedProps: authorProps } };
  const slot = new FakeElement();
  const hiddenImage = new FakeElement();
  const sameSourceSlot = new FakeElement();
  content.__reactFiber$fixture = {
    memoizedProps: { postId: 123456, floor: 1, content: "image-one" },
    return: null
  };
  slot.__reactFiber$fixture = {
    memoizedProps: {},
    return: {
      memoizedProps: {
        children: { type: "img", props: { src: "https://file.cc98.org/one.png", alt: "first" } }
      },
      return: null
    }
  };
  sameSourceSlot.__reactFiber$fixture = {
    memoizedProps: {},
    return: {
      memoizedProps: { imageUri: "https://file.cc98.org/one.png", title: "repeated" },
      return: null
    }
  };
  hiddenImage.__reactFiber$fixture = {
    memoizedProps: { imageUri: "https://file.cc98.org/hidden.png" },
    return: null
  };
  reply.children = [content, hiddenImage];
  reply.slots = [slot, sameSourceSlot];
  replies = [reply];
  requestSnapshot();
  assert.equal(author.getAttribute("data-cc98-author-popularity"), "42:-12");
  assert.equal(author.getAttribute("data-cc98-author-login"), "42:2026-11-14 00:03:07");
  assert.equal(slot.getAttribute("data-cc98-lazy-src"), "https://file.cc98.org/one.png");
  assert.equal(slot.getAttribute("data-cc98-lazy-alt"), "first");
  assert.equal(
    sameSourceSlot.getAttribute("data-cc98-lazy-src"),
    "https://file.cc98.org/one.png",
    "each occurrence keeps its own slot source"
  );
  assert.equal(
    hiddenImage.getAttribute("data-cc98-lazy-src"),
    null,
    "explicitly hidden images are not automatically materialized"
  );
  assert.equal(
    snapshots().at(-1).payload.items[0].content,
    "image-one",
    "request also captures current React props"
  );

  const beforeIndependentReplay = snapshots().length;
  replies = [];
  requestSnapshot();
  assert.equal(
    snapshots().length,
    beforeIndependentReplay + 2,
    "partial rendered snapshots do not overwrite the complete API page cache"
  );
  assert.equal(
    snapshots()
      .slice(beforeIndependentReplay)
      .some((message) => message.payload.items.length === 2),
    true
  );

  replies = [reply];
  const scheduleRenderedCapture = () => {
    FakeMutationObserver.instances.at(-1).callback([{ target: reply }]);
    const [id, timer] = [...timers].filter(([, entry]) => entry.delay === 120).at(-1);
    timers.delete(id);
    timer.callback();
  };
  const beforeUnchanged = snapshots().length;
  scheduleRenderedCapture();
  assert.equal(snapshots().length, beforeUnchanged, "unchanged rendered snapshots are suppressed");
  content.__reactFiber$fixture.memoizedProps.content = "image-two";
  scheduleRenderedCapture();
  assert.equal(
    snapshots().length,
    beforeUnchanged + 1,
    "equal-length content edits must emit an updated snapshot"
  );
  assert.equal(snapshots().at(-1).payload.items[0].content, "image-two");
  authorProps.userInfo.popularity = 0;
  scheduleRenderedCapture();
  assert.equal(author.getAttribute("data-cc98-author-popularity"), "42:0");
  for (const [raw, expected] of [
    ["2026-11-13T16:03:07Z", "42:2026-11-14 00:03:07"],
    ["2026-11-13T18:03:07+02:00", "42:2026-11-14 00:03:07"],
    ["2026-11-14T00:03", null],
    ["2026-02-31T04:00:00", null],
    [null, null],
    ["2026-11-14 08:02:04", "42:2026-11-14 08:02:04"]
  ]) {
    authorProps.userInfo.lastLogOnTime = raw;
    scheduleRenderedCapture();
    assert.equal(author.getAttribute("data-cc98-author-login"), expected);
  }
  authorProps.userInfo.id = 200;
  scheduleRenderedCapture();
  assert.equal(
    author.getAttribute("data-cc98-author-popularity"),
    null,
    "reused author node must not retain another user's score"
  );
  assert.equal(author.getAttribute("data-cc98-author-login"), null);

  reply.children = [];
  slot.__reactFiber$fixture.return.memoizedProps.children.props.src =
    "https://file.cc98.org/fallback.png";
  scheduleRenderedCapture();
  assert.equal(
    snapshots().at(-1).payload.kind,
    "rendered-media",
    "slot recovery without post props notifies the content renderer"
  );
  assert.equal(
    snapshots().at(-1).payload.items.length,
    0,
    "a slot-only signal does not claim a complete page snapshot"
  );
  const beforeStableSlots = snapshots().length;
  scheduleRenderedCapture();
  assert.equal(
    snapshots().length,
    beforeStableSlots,
    "stable slot attributes do not create a rebuild loop"
  );

  replies = [];
  for (let page = 2; page <= 16; page += 1) {
    await fetchPage((page - 1) * 10, [
      { id: 123456 + page, floor: (page - 1) * 10 + 1, content: `page-${page}` }
    ]);
  }
  const beforeEvictedReplay = snapshots().length;
  requestSnapshot();
  assert.equal(
    snapshots().length,
    beforeEvictedReplay,
    "old page snapshots are evicted from the bounded cache"
  );
  setPage(16);
  requestSnapshot({ from: 150 });
  assert.equal(
    snapshots().length,
    beforeEvictedReplay + 1,
    "a recent page remains available after pagination"
  );
  assert.equal(snapshots().at(-1).payload.items[0].floor, 151);

  const foreignEvents = postMessages.length;
  const searchBase = "https://api.cc98.org/user/search";
  const queryUrl = (q, base = searchBase) =>
    base + "?keyword=" + encodeURIComponent(q) + "&from=0&size=10";
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => (resolve = done));
    return { promise, resolve };
  };
  const tick = () => new Promise((done) => setImmediate(done));
  const makeEditor = () => {
    const textarea = new FakeTextarea();
    const visual = new FakeElement();
    const anotherPane = new FakeElement();
    const workspace = new FakeElement();
    const messages = [];
    visual.matches = anotherPane.matches = (selector) => selector.includes("dual-ubb-visual");
    workspace.isConnected = true;
    workspace.matches = (selector) => selector.includes("native-dual-ubb-workspace");
    workspace.contains = (element) => element === visual || element === anotherPane;
    textarea.closest = () => ({ nextElementSibling: workspace });
    textarea.dispatchEvent = (event) => {
      assert.equal(event.type, "cc98-reborn:mention-reply");
      messages.push(JSON.parse(event.detail));
    };
    const owner = {
      customTextArea: { textarea },
      state: { atActive: false, atQuery: "", atSuggestions: [] },
      detectAtQuery() {},
      async fetchAtSuggestions(query, options) {
        if (options?.gate) await options.gate;
        const response = await context.window.fetch(options?.url ?? queryUrl(query, options?.base));
        try {
          const { data } = await response.clone().json();
          if (this.state.atActive && this.state.atQuery === query)
            this.state.atSuggestions = Array.isArray(data) ? data : [];
        } catch {
          // The real editor also clears suggestions if its response is not JSON.
        }
        return response;
      }
    };
    textarea.__reactFiber$fixture = { return: { stateNode: owner } };
    function start(draft, caret = draft.length) {
      document.activeElement = visual;
      textarea.value = draft;
      textarea.selectionStart = caret;
      document.dispatchEvent({ type: "input", target: textarea });
      const keyword = /@([^@\s[\]]{1,20})$/.exec(draft.slice(0, caret))?.[1] || "";
      if ("atSearch" in owner) {
        if (!keyword) owner.atSearch = null;
        else if (owner.atSearch?.keyword === keyword) return;
        else owner.atSearch = { keyword };
      }
      owner.state.atQuery = keyword;
      owner.state.atActive = owner.state.atQuery !== "";
      owner.state.atSuggestions = [];
    }
    function probe(query, id) {
      document.dispatchEvent({
        type: "cc98-reborn:mention-probe",
        detail: JSON.stringify({ query, id }),
        target: textarea
      });
    }
    function leave() {
      const target = document.activeElement;
      document.activeElement = null;
      document.dispatchEvent({ type: "focusout", target });
    }
    function focus(target = visual) {
      document.activeElement = target;
    }
    function retry(query, id) {
      document.dispatchEvent({
        type: "cc98-reborn:mention-retry",
        detail: JSON.stringify({ query, id }),
        target: textarea
      });
    }
    function more(query, id, from, retry = false) {
      document.dispatchEvent({
        type: "cc98-reborn:mention-more",
        detail: JSON.stringify({ query, id, from, retry }),
        target: textarea
      });
    }
    return {
      textarea,
      visual,
      anotherPane,
      messages,
      owner,
      start,
      probe,
      leave,
      focus,
      retry,
      more
    };
  };
  const editor = makeEditor();
  const another = makeEditor();
  const draft = "正文@1109 后文";
  const q = "1109";
  mentionResponses.set(queryUrl(q), () =>
    Response.json({
      data: [{ id: 42, name: "1109同学", portraitUrl: "/portrait.png", hiddenField: "not needed" }],
      count: 38,
      errorCode: 0
    })
  );
  editor.start(draft, draft.indexOf(" "));
  const beforeProbe = fetchCount;
  editor.probe(q, 1);
  assert.deepEqual(editor.messages, [{ id: 1, query: q, kind: "pending" }]);
  assert.equal(
    fetchCount,
    beforeProbe,
    "the bridge claims before the site's delay without fetching"
  );
  const gate = deferred();
  const websiteResponse = editor.owner.fetchAtSuggestions(q, { gate: gate.promise });
  assert.equal(fetchCount, beforeProbe, "site may wait for login resolution before its GET");
  gate.resolve();
  assert.equal(
    (await websiteResponse).status,
    200,
    "the native invocation returns the same response"
  );
  await tick();
  const successful = {
    id: 1,
    query: q,
    kind: "result",
    status: 200,
    count: 38,
    canPage: false,
    rows: [{ id: "42", name: "1109同学", portraitUrl: "/portrait.png" }]
  };
  assert.deepEqual(editor.messages.at(-1), successful);
  assert.equal(fetchCount, beforeProbe + 1, "there is only the site's own request");
  editor.probe(q, 1);
  assert.deepEqual(editor.messages.at(-1), successful);
  editor.probe(q, 17);
  assert.deepEqual(
    editor.messages.at(-1),
    { id: 17, query: q, kind: "unsupported" },
    "a concurrent occurrence cannot claim the reply or start a redundant lookup"
  );
  const beforeElsewhereProbe = another.messages.length;
  another.probe(q, 13);
  assert.equal(
    another.messages.length,
    beforeElsewhereProbe,
    "another textarea does not receive the same keyword's response"
  );
  editor.leave();
  editor.focus(editor.anotherPane);
  editor.probe(q, 18);
  assert.deepEqual(editor.messages.at(-1), { ...successful, id: 18 });
  assert.equal(fetchCount, beforeProbe + 1, "refocusing the active native query reuses its result");

  const resume = makeEditor();
  resume.start("@Resuming");
  resume.probe("Resuming", "closed-pick");
  resume.leave();
  const pausedLookup = deferred();
  mentionResponses.set(queryUrl("Resuming"), () => pausedLookup.promise);
  const scheduledWebsiteResponse = resume.owner.fetchAtSuggestions("Resuming");
  const beforeResumeProbe = fetchCount;
  resume.focus(resume.anotherPane);
  resume.probe("Resuming", "reopened-pick");
  assert.deepEqual(resume.messages.at(-1), {
    id: "reopened-pick",
    query: "Resuming",
    kind: "pending"
  });
  pausedLookup.resolve(Response.json({ data: [{ id: 91, name: "ResumingUser" }] }));
  await scheduledWebsiteResponse;
  await tick();
  assert.equal(resume.messages.at(-1).id, "reopened-pick");
  assert.deepEqual(resume.messages.at(-1).rows, [{ id: "91", name: "ResumingUser" }]);
  assert.equal(fetchCount, beforeResumeProbe, "refocus joins rather than duplicating a native GET");

  for (const [query, response, expected] of [
    ["空列表", () => Response.json({ data: [], errorCode: 0 }), { status: 200, rows: [] }],
    ["无内容", () => new Response(null, { status: 204 }), { status: 204, rows: [] }],
    ["过期", () => new Response(null, { status: 401 }), { status: 401 }],
    ["拒绝", () => new Response(null, { status: 403 }), { status: 403 }],
    ["维护", () => new Response(null, { status: 503 }), { status: 503 }],
    [
      "限流",
      () => new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
      { status: 429, retryAfter: "30" }
    ],
    ["业务错误", () => Response.json({ data: [], errorCode: 3 }), { invalid: true }],
    ["坏数据", () => Response.json({ data: [{ id: 42 }] }), { invalid: true }],
    [
      "登录页",
      () => new Response("<html>", { status: 403, headers: { "Content-Type": "text/html" } }),
      { invalid: true }
    ],
    ["断线", () => Promise.reject(new TypeError("Failed to fetch")), { networkFailure: true }],
    ["取消", () => Promise.reject(new DOMException("Aborted", "AbortError")), { invalid: true }]
  ]) {
    mentionResponses.set(queryUrl(query), response);
    editor.start("@" + query);
    await editor.owner.fetchAtSuggestions(query).catch(() => {});
    await tick();
    editor.probe(query, "late-" + query);
    assert.deepEqual(editor.messages.at(-1), {
      id: "late-" + query,
      query,
      kind: "result",
      canPage: false,
      ...expected
    });
    const retryable = expected.networkFailure === true || [401, 403, 503].includes(expected.status);
    const requestCount = fetchCount;
    mentionResponses.set(queryUrl(query), () => Response.json({ data: [] }));
    editor.retry(query, "late-" + query);
    editor.retry(query, "late-" + query);
    await tick();
    assert.equal(fetchCount - requestCount, +retryable, "only a retryable result permits one GET");
    if (retryable) assert.equal(editor.messages.at(-1).status, 200);
  }
  const retryEditor = makeEditor();
  const denyFirst = async (id) => {
    mentionResponses.set(queryUrl(q), () => new Response(null, { status: 403 }));
    retryEditor.start("@" + q);
    retryEditor.probe(q, id);
    await retryEditor.owner.fetchAtSuggestions(q);
    await tick();
    assert.equal(retryEditor.messages.at(-1).status, 403);
  };
  await denyFirst("retry-first");
  const beforeRetry = fetchCount;
  retryEditor.retry(q + "0", "retry-first");
  retryEditor.retry(q, "other-id");
  another.retry(q, "retry-first");
  retryEditor.textarea.selectionStart = 0;
  retryEditor.retry(q, "retry-first");
  retryEditor.textarea.selectionStart = q.length + 1;
  assert.equal(fetchCount, beforeRetry, "wrong query, id, textarea, or caret cannot retry");
  mentionResponses.set(queryUrl(q), () =>
    Response.json({ data: [{ id: 29, name: "retry-user" }] })
  );
  retryEditor.retry(q, "retry-first");
  assert.deepEqual(retryEditor.messages.at(-1), { id: "retry-first", query: q, kind: "pending" });
  retryEditor.retry(q, "retry-first");
  await tick();
  assert.equal(fetchCount, beforeRetry + 1, "only one explicit retry calls the native search");
  assert.deepEqual(retryEditor.messages.at(-1).rows, [{ id: "29", name: "retry-user" }]);

  await denyFirst("retry-denied");
  const beforeDeniedRetry = fetchCount;
  retryEditor.retry(q, "retry-denied");
  retryEditor.retry(q, "retry-denied");
  await tick();
  assert.equal(fetchCount, beforeDeniedRetry + 1, "a retry ending in 403 never auto-retries");
  assert.equal(retryEditor.messages.at(-1).status, 403);
  mentionResponses.set(queryUrl(q), () => Response.json({ data: [] }));
  retryEditor.retry(q, "retry-denied");
  await tick();
  assert.equal(fetchCount, beforeDeniedRetry + 2, "a new 403 allows another explicit retry");
  assert.equal(retryEditor.messages.at(-1).status, 200);

  await denyFirst("retry-account");
  document.dispatchEvent({ type: "storage", key: "userInfo" });
  const beforeAccountRetry = fetchCount;
  retryEditor.retry(q, "retry-account");
  assert.equal(fetchCount, beforeAccountRetry, "an old denial cannot retry after account change");

  await denyFirst("retry-through-pager");
  retryEditor.owner.loadMoreAtSuggestions = () => assert.fail("first page must not call pager");
  retryEditor.owner.retryAtSuggestions = async function (from) {
    assert.equal(this, retryEditor.owner);
    assert.equal(from, 0);
    return { status: 200, from, count: 2, rows: [{ id: 29, name: "retry-user" }] };
  };
  retryEditor.retry(q, "retry-through-pager");
  await tick();
  assert.equal(retryEditor.messages.at(-1).nextFrom, 1);
  assert.equal(retryEditor.messages.at(-1).status, 200);
  editor.start("@");
  const noClaim = editor.messages.length;
  editor.probe("", 2);
  assert.equal(editor.messages.length, noClaim, "native editor does not claim a bare mention");
  editor.start("@" + "q".repeat(21));
  editor.probe("q".repeat(21), 3);
  assert.equal(
    editor.messages.length,
    noClaim,
    "native editor does not claim beyond its twenty-character contract"
  );
  editor.start("@旧版");
  delete editor.owner.detectAtQuery;
  editor.start("@旧版");
  editor.probe("旧版", 4);
  assert.equal(
    editor.messages.length,
    noClaim,
    "an old or unknown editor does not prevent fallback"
  );
  editor.owner.detectAtQuery = () => {};

  editor.start("@" + q);
  editor.probe(q, 5);
  const oldResponse = deferred();
  mentionResponses.set(queryUrl(q), () => oldResponse.promise);
  const old = editor.owner.fetchAtSuggestions(q);
  await tick();
  another.start("@" + q);
  another.probe(q, 6);
  mentionResponses.set(queryUrl(q), () => Response.json({ data: [], errorCode: 0 }));
  await another.owner.fetchAtSuggestions(q);
  oldResponse.resolve(Response.json({ data: [{ id: 9, name: "other" }] }));
  await old;
  await tick();
  assert.deepEqual(another.messages.at(-1), {
    id: 6,
    query: q,
    kind: "result",
    status: 200,
    canPage: false,
    rows: []
  });
  assert.deepEqual(editor.messages.at(-1), { id: 5, query: q, kind: "pending" });

  // An unrelated request cannot poison a fetch already associated synchronously.
  editor.start("@" + q);
  editor.probe(q, 31);
  const ownedResponse = deferred();
  mentionResponses.set(queryUrl(q), () => ownedResponse.promise);
  const owned = editor.owner.fetchAtSuggestions(q);
  mentionResponses.set(queryUrl(q), () => new Response(null, { status: 403 }));
  await context.window.fetch(queryUrl(q));
  ownedResponse.resolve(Response.json({ data: [{ id: 42, name: "1109同学" }] }));
  await owned;
  await tick();
  assert.deepEqual(editor.messages.at(-1)?.rows, [{ id: "42", name: "1109同学" }]);

  // An earlier competing same-keyword request during the site's async auth
  // is ambiguous until the actual UBB instance commits its suggestions.
  editor.start("@" + q);
  editor.probe(q, 32);
  const auth = deferred();
  const afterAuth = editor.owner.fetchAtSuggestions(q, { gate: auth.promise });
  mentionResponses.set(queryUrl(q), () => new Response(null, { status: 403 }));
  await context.window.fetch(queryUrl(q));
  mentionResponses.set(queryUrl(q), () => Response.json({ data: [{ id: 43, name: "1109用户" }] }));
  auth.resolve();
  await afterAuth;
  await tick();
  assert.deepEqual(editor.messages.at(-1)?.rows, [{ id: "43", name: "1109用户" }]);

  editor.start("@" + q);
  await editor.owner.fetchAtSuggestions(q);
  await tick();
  const beforeBlur = editor.messages.length;
  editor.leave();
  editor.probe(q, 33);
  assert.equal(
    editor.messages.length,
    beforeBlur,
    "cannot replay after leaving the editing surface"
  );

  editor.start("@" + q);
  await editor.owner.fetchAtSuggestions(q);
  await tick();
  const beforeStorageSwitch = editor.messages.length;
  document.dispatchEvent({ type: "storage", key: "userInfo" });
  editor.probe(q, 34);
  assert.equal(editor.messages.length, beforeStorageSwitch + 1);
  assert.deepEqual(
    editor.messages.at(-1),
    { id: 34, query: q, kind: "unsupported" },
    "account storage change invalidates first-page data but does not allow a duplicate GET"
  );

  const pages = makeEditor();
  const rows = (from, count) =>
    Array.from({ length: count }, (_, i) => ({
      id: 300 + from + i,
      name: q + "同学" + (from + i),
      ignored: true
    }));
  const startPaging = async (id, rowCount = 10, count = 26) => {
    mentionResponses.set(queryUrl(q), () =>
      Response.json({
        data: rows(0, rowCount),
        from: 0,
        size: 10,
        count: count ?? undefined,
        errorCode: 0
      })
    );
    pages.start("@" + q);
    await pages.owner.fetchAtSuggestions(q);
    await tick();
    pages.probe(q, id);
  };
  const secondPage = deferred();
  let loads = 0;
  pages.owner.loadMoreAtSuggestions = function () {
    assert.equal(this, pages.owner);
    loads++;
    return loads === 1
      ? secondPage.promise
      : Promise.resolve({
          status: 200,
          rows: rows(20, 6),
          count: 26,
          from: 20
        });
  };
  await startPaging("page");
  assert.equal(pages.messages.at(-1).count, 26);
  assert.equal(pages.messages.at(-1).nextFrom, 10);
  assert.equal(pages.messages.at(-1).canPage, true);
  now += 16000;
  pages.more(q, "wrong", 10);
  pages.more(q + "0", "page", 10);
  pages.more(q, "page", 20);
  assert.equal(loads, 0, "only the matching editor session can request its next known offset");
  pages.more(q, "page", 10);
  pages.more(q, "page", 10);
  assert.equal(
    loads,
    1,
    "a long read does not expire pagination, and duplicate clicks do not refetch"
  );
  assert.deepEqual(pages.messages.at(-1), { id: "page", query: q, from: 10, kind: "pending" });
  secondPage.resolve({ status: 200, rows: rows(10, 10), count: 26, from: 10 });
  await tick();
  assert.deepEqual(pages.messages.at(-1), {
    id: "page",
    query: q,
    from: 10,
    kind: "result",
    status: 200,
    count: 26,
    rows: rows(10, 10).map(({ id, name }) => ({ id: String(id), name })),
    canPage: true,
    nextFrom: 20
  });
  pages.more(q, "page", 20);
  await tick();
  assert.equal(pages.messages.at(-1).from, 20);
  assert.equal(pages.messages.at(-1).canPage, false);
  assert.equal(pages.messages.at(-1).rows.length, 6);
  pages.more(q, "page", 26);
  assert.equal(loads, 2, "the last page cannot request another result");

  pages.owner.loadMoreAtSuggestions = async () => {
    loads++;
    return { status: 403, rows: [], from: 10 };
  };
  await startPaging("denied");
  pages.more(q, "denied", 10);
  await tick();
  assert.deepEqual(pages.messages.at(-1), {
    id: "denied",
    query: q,
    from: 10,
    kind: "result",
    status: 403,
    canPage: false
  });
  pages.more(q, "denied", 10);
  assert.equal(loads, 3, "ordinary scrolling cannot retry an explicit denial");
  let explicitPageRetries = 0;
  pages.owner.retryAtSuggestions = async (from) => {
    explicitPageRetries++;
    assert.equal(from, 10);
    return { status: 200, from, rows: rows(from, 10) };
  };
  pages.more(q, "wrong-pager", 10, true);
  pages.more(q, "denied", 20, true);
  assert.equal(explicitPageRetries, 0);
  pages.more(q, "denied", 10, true);
  pages.more(q, "denied", 10, true);
  await tick();
  assert.equal(explicitPageRetries, 1);
  assert.equal(loads, 3, "native retry helper keeps the original native transport");
  assert.equal(pages.messages.at(-1).status, 200);
  assert.equal(pages.messages.at(-1).count, 26, "continuing preserves the known first-page count");
  assert.equal(pages.messages.at(-1).nextFrom, 20);
  delete pages.owner.retryAtSuggestions;

  await startPaging("older-pager-denied");
  pages.more(q, "older-pager-denied", 10);
  await tick();
  pages.more(q, "older-pager-denied", 10, true);
  await tick();
  assert.equal(loads, 5, "an older pager decides the outcome for one explicitly retried offset");
  assert.equal(pages.messages.at(-1).status, 403);
  pages.more(q, "older-pager-denied", 10);
  assert.equal(loads, 5, "a second 403 still cannot auto-retry by scrolling");
  pages.more(q, "older-pager-denied", 10, true);
  pages.more(q, "older-pager-denied", 10, true);
  await tick();
  assert.equal(loads, 6, "a 403 can be explicitly retried again, never concurrently");

  const stalePagination = deferred();
  pages.owner.loadMoreAtSuggestions = () => stalePagination.promise;
  await startPaging("stale");
  pages.more(q, "stale", 10);
  const beforePageSwitch = pages.messages.length;
  document.dispatchEvent({ type: "storage", key: "userInfo" });
  stalePagination.resolve({ status: 200, rows: rows(10, 10), count: 26, from: 10 });
  await tick();
  assert.equal(
    pages.messages.length,
    beforePageSwitch,
    "old pages are discarded on account change"
  );

  delete pages.owner.loadMoreAtSuggestions;
  await startPaging("site-without-pager");
  assert.equal(
    pages.messages.at(-1).count,
    26,
    "the old site still reports its real first-page count"
  );
  assert.equal(pages.messages.at(-1).canPage, false, "a missing site capability is not emulated");

  pages.owner.loadMoreAtSuggestions = async () => ({
    status: 200,
    rows: rows(8, 2),
    count: 26,
    from: 8
  });
  await startPaging("short-known-count", 8, 26);
  assert.equal(
    pages.messages.at(-1).nextFrom,
    8,
    "a short page with known remaining rows can continue"
  );
  pages.more(q, "short-known-count", 8);
  await tick();
  assert.equal(
    pages.messages.at(-1).nextFrom,
    10,
    "advance by actual received rows, not requested size"
  );
  assert.equal(pages.messages.at(-1).canPage, true);

  let unknownCountFrom = 10;
  pages.owner.loadMoreAtSuggestions = async () => {
    const from = unknownCountFrom;
    const result = { status: 200, rows: rows(from, from === 10 ? 10 : 3), from };
    unknownCountFrom += result.rows.length;
    return result;
  };
  await startPaging("unknown-count", 10, null);
  assert.equal(pages.messages.at(-1).count, undefined);
  assert.equal(pages.messages.at(-1).nextFrom, 10);
  pages.more(q, "unknown-count", 10);
  await tick();
  assert.equal(pages.messages.at(-1).nextFrom, 20, "without total, another full page can continue");
  pages.more(q, "unknown-count", 20);
  await tick();
  assert.equal(pages.messages.at(-1).rows.length, 3);
  assert.equal(pages.messages.at(-1).canPage, false, "without total, a short page ends the search");
  await startPaging("unknown-count-short-first", 1, null);
  assert.equal(pages.messages.at(-1).canPage, false);
  await startPaging("known-count-shrunk", 10, 9);
  assert.equal(pages.messages.at(-1).count, undefined);
  assert.equal(pages.messages.at(-1).canPage, false, "a known total that shrank still ends paging");

  pages.owner.atSearch = null;
  let retainedFrom = 10;
  pages.owner.loadMoreAtSuggestions = async () => {
    const from = retainedFrom;
    retainedFrom += 10;
    return { status: 200, rows: rows(from, 10), count: 32, from };
  };
  await startPaging("same-live-search", 10, 32);
  const actualSearch = pages.owner.atSearch;
  pages.more(q, "same-live-search", 10);
  await tick();
  assert.equal(pages.messages.at(-1).nextFrom, 20);
  pages.start("正文变了 @" + q);
  assert.equal(pages.owner.atSearch, actualSearch, "native did not start another query");
  pages.more(q, "same-live-search", 20);
  await tick();
  assert.equal(
    pages.messages.at(-1).nextFrom,
    30,
    "same visible search keeps its original paging cursor"
  );

  const beforeRetainedAccountChange = pages.messages.length;
  document.dispatchEvent({ type: "storage", key: "userInfo" });
  pages.start("新账号 @" + q);
  pages.probe(q, "different-account");
  pages.more(q, "same-live-search", 30);
  assert.equal(pages.messages.length, beforeRetainedAccountChange + 1);
  assert.deepEqual(pages.messages.at(-1), {
    id: "different-account",
    query: q,
    kind: "unsupported"
  });
  assert.equal(retainedFrom, 30, "old same-keyword owner state never pages across accounts");
  pages.start("@");
  await startPaging("reopened-after-native-cancel", 10, 32);
  assert.notEqual(pages.owner.atSearch, actualSearch);
  assert.equal(
    pages.messages.at(-1).nextFrom,
    10,
    "a fresh native search has its own first cursor"
  );
  {
    const vpn = "https://webvpn.zju.edu.cn";
    const forumMount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
    const apiMount = "/https/77726476706e69737468656265737421f1e748d22433310830079bab";
    const gatewaySearch = vpn + apiMount + "/user/search";
    const marker = "vpn-12-o2-www.cc98.org";
    const tests = [
      [vpn + forumMount, gatewaySearch, marker, marker, true],
      [vpn + forumMount, gatewaySearch, marker, "vpn-12-o2-library.zju.edu.cn", false],
      [vpn + forumMount, gatewaySearch, "vpn-12-o2-library.zju.edu.cn", marker, false],
      [vpn + forumMount, gatewaySearch, marker + "=unexpected", marker, false],
      [vpn + forumMount, gatewaySearch, marker + "&from=0", marker, false],
      [vpn + forumMount, gatewaySearch, marker + "&" + marker, marker, false],
      [vpn + forumMount, gatewaySearch, marker + "&vpn-12-o1-cc98.org", marker, false],
      ["https://www-cc98-org-s.webvpn.zju.edu.cn", gatewaySearch, marker, marker, true],
      [
        "https://www-cc98-org-s.webvpn.zju.edu.cn",
        "https://api-cc98-org-s.webvpn.zju.edu.cn/user/search",
        "vpn-12-o1-cc98.org",
        "vpn-12-o1-cc98.org",
        true
      ],
      ["https://www.cc98.org", searchBase, marker, marker, false]
    ];
    for (const [i, [where, base, requestMarker, responseMarker, expected]] of tests.entries()) {
      const target = new URL(where + "/editor/17");
      for (const key of ["hostname", "protocol", "origin", "pathname", "href"])
        location[key] = target[key];
      const editor = makeEditor();
      const query = "网关" + i;
      const nativeUrl = (flag) => queryUrl(query, base).replace("?", "?" + flag + "&");
      mentionResponses.set(nativeUrl(requestMarker), () => {
        const response = Response.json({ data: [{ id: 42, name: query }] });
        Object.defineProperty(response, "url", { value: nativeUrl(responseMarker) });
        return response;
      });
      editor.start("@" + query);
      editor.probe(query, "webvpn-" + i);
      const response = await editor.owner.fetchAtSuggestions(query, {
        url: nativeUrl(requestMarker)
      });
      assert.equal(response.status, 200, "the original fetch is unchanged");
      await tick();
      const reply = editor.messages.at(-1);
      assert.equal(reply.kind, "result");
      assert.equal(reply.status, expected ? 200 : undefined);
      assert.equal(reply.invalid, expected ? undefined : true);
      if (expected) assert.deepEqual(reply.rows, [{ id: "42", name: query }]);
    }
    const target = new URL(vpn + forumMount + "/editor/17");
    for (const key of ["hostname", "protocol", "origin", "pathname", "href"])
      location[key] = target[key];
    const query = "网关真实顺序";
    const wrappedUrl = queryUrl(query, gatewaySearch).replace("?", "?" + marker + "&");
    mentionResponses.set(wrappedUrl, () => {
      const response = Response.json({ data: [{ id: 43, name: query }] });
      Object.defineProperty(response, "url", { value: wrappedUrl });
      return response;
    });
    // The extension's MAIN script runs at document_start. The page then installs
    // its WebVPN wrapper outside that existing fetch, which sees the rewritten URL.
    const monitor = context.window.fetch;
    context.window.fetch = function wrapAtGateway(url, init) {
      assert.equal(url, queryUrl(query));
      return monitor.call(this, wrappedUrl, init);
    };
    const editor = makeEditor();
    editor.start("@" + query);
    editor.probe(query, "wrapped");
    const beforeGatewayFetch = fetchCount;
    await editor.owner.fetchAtSuggestions(query);
    await tick();
    assert.equal(fetchCount, beforeGatewayFetch + 1);
    assert.deepEqual(editor.messages.at(-1)?.rows, [{ id: "43", name: query }]);
    context.window.fetch = monitor;
  }
  assert.equal(
    postMessages.length,
    foreignEvents,
    "mention details are sent to the requesting textarea only"
  );
}

main()
  .then(() => {
    console.log("page-submit-monitor: ok");
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
