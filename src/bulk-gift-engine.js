(function (root) {
  "use strict";

  const pageSize = 10;
  const maxScanFloors = 50000;
  const previewTtlMs = 10 * 60 * 1000;
  const defaultPaceMs = 500;
  const busy = new Set();

  const id = (value) => {
    const text = String(value ?? "");
    return /^[1-9]\d{0,15}$/.test(text) && Number.isSafeInteger(Number(text)) ? text : "";
  };
  const nameKey = (value) =>
    typeof value === "string" &&
    value.length <= 30 &&
    value.trim() === value &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
      ? value.toLowerCase()
      : "";

  function freeze(value) {
    if (value !== null && typeof value === "object") {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  }

  function pause(ms, signal) {
    signal?.throwIfAborted();
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, ms);
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  async function locked(uid, signal, run) {
    const name = "cc98-reborn:bulk-gift:" + uid;
    if (root.navigator?.locks?.request)
      return root.navigator.locks.request(name, { ifAvailable: true }, (lock) => {
        if (!lock) throw new Error("这个账号已有一批赠米正在处理");
        signal?.throwIfAborted();
        return run();
      });
    if (busy.has(name)) throw new Error("这个账号已有一批赠米正在处理");
    busy.add(name);
    try {
      signal?.throwIfAborted();
      return await run();
    } finally {
      busy.delete(name);
    }
  }

  function ownBalance(value, uid) {
    if (id(value?.id) !== uid) throw new Error("无法核对当前账号，请刷新论坛后重新预览");
    if (!Number.isSafeInteger(value.wealth) || value.wealth < 0)
      throw new Error("原站未返回可用的财富值余额");
    return value.wealth;
  }

  function postAt(post, floor, topicId) {
    if (!id(post?.id) || id(post.topicId) !== topicId || post.floor !== floor)
      throw new Error("原站返回的楼层不连续或不属于该帖，请重新预览");
    const isAnonymous = post.isAnonymous !== false;
    const isDeleted = post.isDeleted !== false;
    return {
      floor,
      isAnonymous,
      isDeleted,
      uid: isAnonymous || isDeleted ? "" : id(post.userId)
    };
  }

  function profileNames(users, uids) {
    if (!Array.isArray(users)) throw new Error("原站未返回有效的收款人资料");
    const wanted = new Set(uids);
    const names = new Map();
    const keys = new Set();
    for (const user of users) {
      const uid = id(user?.id);
      const key = nameKey(user?.name);
      if (!uid || !key || !wanted.has(uid) || names.has(uid) || keys.has(key))
        throw new Error("原站返回的收款人资料不一致");
      names.set(uid, user.name);
      keys.add(key);
    }
    return names;
  }

  function assertRecipients(names, batch) {
    if (batch.some((recipient) => nameKey(names.get(recipient.uid)) !== nameKey(recipient.name)))
      throw new Error("收款人的用户名或账号已变化，未提交本批");
  }

  function successfulRecipients(value, batch) {
    if (!Array.isArray(value)) return null;
    const asked = new Set(batch.map((entry) => nameKey(entry.name)));
    const keys = new Set();
    for (const name of value) {
      const key = nameKey(name);
      if (!key || !asked.has(key) || keys.has(key)) return null;
      keys.add(key);
    }
    return keys;
  }

  function create({ getSession, core, now = Date.now, paceMs = defaultPaceMs }) {
    const issued = new WeakMap();
    let lastRequest = -Infinity;

    function session() {
      const current = getSession();
      const uid = id(current?.uid);
      if (!uid || current?.key == null || typeof current.request !== "function")
        throw new Error("请使用当前已登录并绑定的 CC98 账号");
      return { uid, key: current.key, request: current.request.bind(current) };
    }

    function sameSession(expected) {
      const current = session();
      if (current.uid !== expected.uid || !Object.is(current.key, expected.key))
        throw new Error("账号或页面已变化，请重新预览");
      return current;
    }

    async function ready(expected, signal) {
      await pause(Math.max(0, paceMs - (Date.now() - lastRequest)), signal);
      signal?.throwIfAborted();
      return sameSession(expected);
    }

    async function get(endpoint, expected, signal) {
      const current = await ready(expected, signal);
      lastRequest = Date.now();
      const result = await current.request(endpoint, { method: "GET", signal });
      signal?.throwIfAborted();
      sameSession(expected);
      return result;
    }

    async function currentNames(uids, expected, signal) {
      const value = await get(
        "/user?" + uids.map((uid) => "id=" + uid).join("&"),
        expected,
        signal
      );
      return profileNames(value, uids);
    }

    async function preview(topicId, options, { signal, onProgress } = {}) {
      topicId = id(topicId);
      if (!topicId) throw new Error("请输入有效的帖子 ID");
      const { uid, key } = session();
      const expected = { uid, key };
      const amount = core.amountOf(options.amount, options.basis);
      const balance = ownBalance(await get("/me", expected, signal), expected.uid);
      const topic = await get("/topic/" + topicId, expected, signal);
      if (
        id(topic?.id) !== topicId ||
        topic.isDeleted === true ||
        !Number.isSafeInteger(topic.replyCount) ||
        topic.replyCount < 0 ||
        topic.replyCount === Number.MAX_SAFE_INTEGER
      )
        throw new Error("无法读取该帖的有效楼层总数");
      const asOf = now();
      const throughFloor = topic.replyCount + 1;
      const title = typeof topic.title === "string" ? topic.title : "";
      const config = { ...options, balance, senderUid: expected.uid };
      const rows = [];
      const postIds = new Set();
      const nameCache = new Map();
      const needed =
        options.mode === "first"
          ? Number(options.count)
          : options.mode === "budget"
            ? Math.floor(balance / amount.gross)
            : Infinity;
      // Validate inputs even if there are no selectable floors, before requesting pages.
      core.plan(rows, config);
      let nextCheck = needed + Number(!options.includeOriginal);
      onProgress?.({ phase: "preview", scannedFloors: 0, throughFloor });
      for (let from = 0; from < throughFloor && needed > 0; from += pageSize) {
        if (from >= maxScanFloors) throw new Error("本次已达到 50000 楼的读取上限，请缩小赠米范围");
        const next = await get(
          "/Topic/" + topicId + "/post?from=" + from + "&size=" + pageSize,
          expected,
          signal
        );
        const count = Math.min(pageSize, throughFloor - from);
        if (!Array.isArray(next) || next.length < count || next.length > pageSize)
          throw new Error("楼层列表未读完整，不能按这份名单赠米，请重新预览");
        const pageRows = [];
        for (let i = 0; i < count; i++) {
          const row = postAt(next[i], from + i + 1, topicId);
          const nativeId = id(next[i].id);
          if (postIds.has(nativeId)) throw new Error("原站返回了重复的楼层，请重新预览");
          postIds.add(nativeId);
          pageRows.push(row);
        }
        // Forum post records can retain an obsolete username after a rename.
        // Resolve names only for visible, eligible author UIDs, at most a page at a time.
        const unknown = [
          ...new Set(
            pageRows
              .filter(
                (row) =>
                  row.uid &&
                  row.uid !== expected.uid &&
                  (row.floor !== 1 || options.includeOriginal) &&
                  !nameCache.has(row.uid)
              )
              .map((row) => row.uid)
          )
        ];
        if (unknown.length) {
          const names = await currentNames(unknown, expected, signal);
          for (const uid of unknown) nameCache.set(uid, names.get(uid) ?? "");
        }
        rows.push(...pageRows.map((row) => ({ ...row, name: nameCache.get(row.uid) ?? "" })));
        onProgress?.({ phase: "preview", scannedFloors: rows.length, throughFloor });
        if (rows.length >= nextCheck) {
          if (core.plan(rows, config).recipients.length >= needed) break;
          // Rechecking at expanding intervals keeps large scans linear.
          nextCheck = Math.max(rows.length + pageSize, rows.length * 2);
        }
      }
      signal?.throwIfAborted();
      sameSession(expected);
      const confirmation = freeze({
        topicId,
        title,
        senderUid: expected.uid,
        balance,
        asOf,
        throughFloor,
        scannedFloors: rows.length,
        plan: core.plan(rows, config)
      });
      // The exact object shown to the user is the only one eligible for execution.
      issued.set(confirmation, { expected, used: false, madeAt: now() });
      return confirmation;
    }

    async function execute(confirmation, reason, { signal, onProgress, shouldStop } = {}) {
      const entry = issued.get(confirmation);
      if (!entry || entry.used) throw new Error("请先重新预览名单，再确认赠米");
      const elapsed = now() - entry.madeAt;
      if (elapsed < 0 || elapsed > previewTtlMs)
        throw new Error("这份预览已超过 10 分钟，请重新读取帖子和余额");
      const plan = confirmation.plan;
      if (!plan.recipients.length) throw new Error("没有可赠米的收款人");
      if (!plan.affordable) throw new Error("当前余额不足，请调整范围或选择按余额赠米");
      reason = typeof reason === "string" ? reason.trim() : "";
      if (!reason || Array.from(reason).length > 200)
        throw new Error("请输入赠米理由（最多 200 字）");
      signal?.throwIfAborted();
      const expected = entry.expected;
      sameSession(expected);
      entry.used = true;

      const batches = plan.batches;
      const confirmed = [];
      const stopped = () => signal?.aborted || shouldStop?.() === true;
      const outcome = (status, next, attempted, extra = {}) => ({
        status,
        confirmed: [...confirmed],
        unconfirmed: extra.unconfirmed || [],
        failed: extra.failed || [],
        remaining: batches.slice(next).flat(),
        batchCount: attempted,
        confirmedGross: confirmed.length * plan.gross,
        error: extra.error || ""
      });
      function progress(batch, result) {
        onProgress?.({
          phase: "execute",
          batch,
          totalBatches: batches.length,
          confirmed: result.confirmed.length,
          unconfirmed: result.unconfirmed.length,
          failed: result.failed.length,
          remaining: result.remaining.length
        });
      }
      return locked(expected.uid, signal, async () => {
        if (stopped()) return outcome("stopped", 0, 0);
        const balance = ownBalance(await get("/me", expected, signal), expected.uid);
        if (balance < plan.totalGross)
          throw new Error("余额已变化，当前余额不足。未提交任何赠米，请重新预览");
        for (let index = 0; index < batches.length; index++) {
          if (stopped()) return outcome("stopped", index, index);
          const batch = batches[index];
          let current;
          try {
            const names = await currentNames(
              batch.map((recipient) => recipient.uid),
              expected,
              signal
            );
            if (stopped()) return outcome("stopped", index, index);
            assertRecipients(names, batch);
            // Pace the lookup, not the interval between name verification and the name-only write.
            current = sameSession(expected);
          } catch (error) {
            return outcome("stopped", index, index, {
              error: stopped() ? "" : error.message || "未能验证收款人，本批未提交"
            });
          }
          if (stopped()) return outcome("stopped", index, index);

          let keys = null;
          try {
            lastRequest = Date.now();
            const value = await current.request("/me/transfer-wealth", {
              method: "PUT",
              body: {
                userNames: batch.map((recipient) => recipient.name),
                wealth: plan.gross,
                reason
              },
              signal
            });
            keys = successfulRecipients(value, batch);
          } catch {
            // No reliable receipt: this group may already have been applied.
          }
          const attempted = index + 1;
          if (!keys) {
            const unknown = outcome("unknown", attempted, attempted, {
              unconfirmed: batch,
              error: "本批结果无法确认，后续批次未提交。请先核对原站转账记录，不要直接重试"
            });
            progress(attempted, unknown);
            return unknown;
          }
          confirmed.push(...batch.filter((recipient) => keys.has(nameKey(recipient.name))));
          const failed = batch.filter((recipient) => !keys.has(nameKey(recipient.name)));
          if (failed.length) {
            const partial = outcome("partial", attempted, attempted, {
              failed,
              error: "本批有收款人未收到，后续批次未提交"
            });
            progress(attempted, partial);
            return partial;
          }
          progress(attempted, outcome("complete", attempted, attempted));
        }
        return outcome("complete", batches.length, batches.length);
      });
    }

    return Object.freeze({ preview, execute });
  }

  const api = Object.freeze({ create });
  root.CC98RebornBulkGiftEngine = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
