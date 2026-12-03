(function (root, factory) {
  const routes =
    typeof module === "object" && module.exports
      ? require("./forum-route.js")
      : root.CC98RebornForumRoute;
  const api = factory(routes);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CC98RebornBulkGiftCore = api;
})(globalThis, function (routes) {
  "use strict";

  const batchSize = 10;
  const officialBase = "https://www.cc98.org";
  const unsafeText = /[\p{Cc}\p{Cf}]/u;

  function integer(value, minimum = 1) {
    if (typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value)) value = Number(value);
    return Number.isSafeInteger(value) && value >= minimum ? value : null;
  }

  function identifier(value) {
    const n = integer(value);
    return n === null ? "" : String(n);
  }

  function parseTopicLink(input, forumBase) {
    if (input.includes("\\") || unsafeText.test(input)) return "";
    const id = identifier(input);
    if (id) return id;

    let href = input;
    if (/^\/topic\//i.test(input)) {
      const base = routes?.parse(forumBase);
      if (!base || base.transport === "local" || base.pathname !== "/") return "";
      href = base.base + input;
    } else if (/^(?:www\.)?cc98\.org\/topic\//i.test(input)) {
      href = "https://" + input;
    }
    if (!/^https?:\/\//i.test(href)) return "";
    const route = routes?.parse(href);
    if (!route || route.transport === "local") return "";
    const match = /^\/topic\/([1-9]\d*)(?:\/([1-9]\d*))?\/?$/i.exec(route.pathname);
    if (!match || (match[2] && !identifier(match[2]))) return "";
    return identifier(match[1]);
  }

  function parseTopic(value, forumBase = officialBase) {
    if (typeof value !== "string") return identifier(value);
    const input = value.trim();
    if (!input || input.length > 4096) return "";
    const bare = parseTopicLink(input, forumBase);
    if (bare) return bare;

    // CC98 adds the board and title before the link and a fixed instruction
    // after it. Only that link slot, not URLs in the title, selects a topic.
    const share = input.replace(/[\t\r\n]/g, " ");
    if (unsafeText.test(share)) return "";
    const match =
      /^【[^】]+】(.*?)\s+(https?(?:\\)?:\/\/\S+)\s+复制本链接到浏览器或者打开【CC98】微信小程序查看(?:\\?[~～])?$/i.exec(
        share
      );
    if (!match || match[1].includes("复制本链接到浏览器或者打开【CC98】微信小程序查看")) return "";
    // Markdown can escape the scheme colon and dots when copying a share.
    return parseTopicLink(match[2].replace(/\\([:.])/g, "$1"), forumBase);
  }

  function splitAmount(gross) {
    const fee = Math.max(10, Math.floor(gross / 10));
    return { gross, net: gross - fee, fee };
  }

  function amountOf(amount, basis = "gross") {
    const value = integer(amount);
    if (value === null) throw new Error("每笔财富值必须为正整数");
    if (basis === "gross") {
      const result = splitAmount(value);
      if (result.net < 1) throw new Error("含手续费的金额至少为 11，才能送出财富值");
      return result;
    }
    if (basis !== "net") throw new Error("请选择费前或费后金额");

    // At each integer step, the net increases by one or holds steady at a fee
    // boundary. The lower bound returns the least gross that achieves the net.
    let low = 11;
    let high = Number.MAX_SAFE_INTEGER;
    if (value > splitAmount(high).net) throw new Error("费后金额过大");
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (splitAmount(mid).net < value) low = mid + 1;
      else high = mid;
    }
    return splitAmount(low);
  }

  function getName(value) {
    return typeof value === "string" &&
      value.length > 0 &&
      value.length <= 30 &&
      value === value.trim() &&
      !unsafeText.test(value)
      ? value
      : "";
  }

  function readCandidates(posts, senderUid, repeat, includeOriginal) {
    const skipped = { original: 0, anonymous: 0, deleted: 0, self: 0, invalid: 0, duplicates: 0 };
    const byFloor = new Map();
    for (const post of posts) {
      const floor = integer(post?.floor);
      if (!floor) {
        skipped.invalid++;
        continue;
      }
      const row = {
        floor,
        uid: identifier(post?.uid),
        name: getName(post?.name),
        anonymous: Boolean(post?.isAnonymous),
        deleted: Boolean(post?.isDeleted)
      };
      // Suppress identities from omitted rows regardless of API payload shape.
      if (row.anonymous || row.deleted) {
        row.uid = "";
        row.name = "";
      }
      const previous = byFloor.get(floor);
      if (previous) {
        if (
          previous.uid !== row.uid ||
          previous.name !== row.name ||
          previous.anonymous !== row.anonymous ||
          previous.deleted !== row.deleted
        )
          throw new Error(`第 ${floor} 楼返回了不一致的收款人，请重新预览`);
      } else {
        byFloor.set(floor, row);
      }
    }

    const candidates = [];
    const byUid = new Map();
    const byName = new Map();
    for (const { floor, uid, name, anonymous, deleted } of [...byFloor.values()].sort(
      (a, b) => a.floor - b.floor
    )) {
      if (floor === 1 && !includeOriginal) skipped.original++;
      else if (deleted) skipped.deleted++;
      else if (anonymous) skipped.anonymous++;
      else if (uid === senderUid) skipped.self++;
      else if (!uid || !name) skipped.invalid++;
      else {
        const key = name.toLowerCase();
        const previousUid = byName.get(key);
        const previousName = byUid.get(uid);
        if ((previousUid && previousUid !== uid) || (previousName && previousName !== key))
          throw new Error("收款人的用户名与 UID 不一致，请重新预览");
        byName.set(key, uid);
        byUid.set(uid, key);
        if (!repeat && previousName) skipped.duplicates++;
        else candidates.push({ uid, name, floor });
      }
    }
    return { candidates, skipped };
  }

  function makeBatches(recipients) {
    const batches = [];
    let batch = [];
    const uidSet = new Set();
    const nameSet = new Set();
    for (const recipient of recipients) {
      const key = recipient.name.toLowerCase();
      if (batch.length === batchSize || uidSet.has(recipient.uid) || nameSet.has(key)) {
        batches.push(batch);
        batch = [];
        uidSet.clear();
        nameSet.clear();
      }
      batch.push(recipient);
      uidSet.add(recipient.uid);
      nameSet.add(key);
    }
    if (batch.length) batches.push(batch);
    return batches;
  }

  function plan(posts, options = {}) {
    if (!Array.isArray(posts)) throw new Error("没有有效的帖子楼层");
    const { mode, count, repeat, includeOriginal, amount, basis } = options;
    const senderUid = identifier(options.senderUid);
    const balance = integer(options.balance, 0);
    if (!senderUid || balance === null) throw new Error("无法核对当前账号或财富值余额");
    const perGift = amountOf(amount, basis);
    let limit;
    if (mode === "first") {
      limit = integer(count);
      if (limit === null) throw new Error("前 N 个的数量必须为正整数");
    } else if (mode === "budget") {
      limit = Math.floor(balance / perGift.gross);
    } else if (mode === "all") limit = Infinity;
    else throw new Error("请选择赠米范围");

    const { candidates, skipped } = readCandidates(posts, senderUid, repeat, includeOriginal);
    const recipients = candidates.slice(0, limit);
    const totalGross = perGift.gross * recipients.length;
    if (!Number.isSafeInteger(totalGross)) throw new Error("总支出过大，请缩小赠米范围");
    return {
      ...perGift,
      recipients,
      batches: makeBatches(recipients),
      totalGross,
      totalNet: perGift.net * recipients.length,
      totalFee: perGift.fee * recipients.length,
      remainingBalance: balance - totalGross,
      affordable: recipients.length > 0 && totalGross <= balance,
      skipped,
      limitReached: recipients.length < candidates.length
    };
  }

  return { parseTopic, amountOf, plan };
});
