const assert = require("node:assert/strict");
const core = require("../src/bulk-gift-core.js");

const gateway = "https://webvpn.zju.edu.cn";
const mount = "/https/77726476706e69737468656265737421e7e056d22433310830079bab";
const vpn = gateway + mount;
const dedicated = "https://www-cc98-org-s.webvpn.zju.edu.cn";

for (const input of [
  701,
  "  701  ",
  "https://www.cc98.org/topic/701",
  "http://cc98.org/topic/701/2#12",
  "www.cc98.org/topic/701/2",
  "/topic/701/?board=2#12",
  vpn + "/topic/701/7#62",
  dedicated + "/topic/701",
  dedicated + mount + "/topic/701"
])
  assert.equal(core.parseTopic(input), "701", String(input));
assert.equal(core.parseTopic("/topic/701/2", vpn), "701");
assert.equal(core.parseTopic("/topic/701/2", "https://example.org"), "");
const footer = "复制本链接到浏览器或者打开【CC98】微信小程序查看";
const share = (link, title = "这是一条帖子", space = " ", mark = "~") =>
  `【版面】${title}${space}${link}${space}${footer}${mark}`;
for (const input of [
  share("https://www.cc98.org/topic/701"),
  share("https://www.cc98.org/topic/701/2#12", "多行标题", "\r\n", "～"),
  share(vpn + "/topic/701", "WebVPN 分享", "\t", ""),
  share("https\\://www\\.cc98.org/topic/701", "带 Markdown 转义", " ", "\\~"),
  share("https://www.cc98.org/topic/701", "标题里提及 https://www.cc98.org/topic/702")
])
  assert.equal(core.parseTopic(input), "701", input);
for (const input of [
  share("https://www.cc98.org.evil.org/topic/701"),
  share("https://www.cc98.org@evil.org/topic/701"),
  share("https://www.cc98.org/search?keyword=/topic/701"),
  share("https://www.cc98.org/topic/<id>"),
  share("https://www.cc98.org/topic/701", "隐藏\u202e字符"),
  share("https://www.cc98.org/topic/701") + "\n" + share("https://www.cc98.org/topic/702"),
  "这是普通文字 https://www.cc98.org/topic/701"
])
  assert.equal(core.parseTopic(input), "", input);
for (const input of [
  "",
  0,
  -10,
  1.2,
  "1e10",
  "01",
  "9007199254740992",
  "https://www.cc98.org/topic/01",
  "https://www.cc98.org/topic/701/0",
  "https://www.cc98.org/topic/701/9007199254740992",
  "https://www.cc98.org/topic/701/2/quite-other-route",
  "https://www.cc98.org/search?keyword=/topic/701",
  "https://www.cc98.org.evil.org/topic/701",
  "https://www.cc98.org:8080/topic/701",
  "https://www.cc98.org@evil.org/topic/701",
  "https://someone@www.cc98.org/topic/701",
  "https:cc98.org/topic/701",
  "https://www.cc98.org\\topic\\701",
  "https://www.cc98.org/top\nic/701",
  "https://openid.cc98.org/topic/701",
  "//www.cc98.org/topic/701",
  "http://localhost:3000/topic/701",
  gateway + "/topic/701",
  gateway + "/https/unrelated/topic/701",
  vpn + "another/topic/701",
  dedicated + "/https/unrelated/topic/701",
  "http://www-cc98-org-s.webvpn.zju.edu.cn/topic/701"
])
  assert.equal(core.parseTopic(input), "", String(input));

assert.deepEqual(core.amountOf(11, "gross"), { gross: 11, net: 1, fee: 10 });
assert.deepEqual(core.amountOf(101, "gross"), { gross: 101, net: 91, fee: 10 });
assert.deepEqual(core.amountOf(110, "gross"), { gross: 110, net: 99, fee: 11 });
assert.deepEqual(core.amountOf(99, "net"), { gross: 109, net: 99, fee: 10 });
assert.deepEqual(core.amountOf("100", "net"), { gross: 111, net: 100, fee: 11 });
assert.deepEqual(core.amountOf(1, "net"), { gross: 11, net: 1, fee: 10 });
const max = Number.MAX_SAFE_INTEGER;
const largest = core.amountOf(max);
assert.equal(largest.fee, Number(BigInt(max) / 10n));
assert.equal(core.amountOf(largest.net, "net").gross, max);
assert.throws(() => core.amountOf(largest.net + 1, "net"), /过大/);
for (const amount of [10, 0, "11.1", "1e3", NaN, Infinity, max + 1])
  assert.throws(() => core.amountOf(amount, "gross"), /正整数|至少为 11/);
assert.throws(() => core.amountOf(20, "other"), /费前或费后/);

const person = (floor, uid, name = "用户" + uid) => ({ floor, uid: String(uid), name });
const rows = [
  person(12, 105),
  person(1, 101),
  person(3, 101),
  person(2, 102),
  person(7, 109),
  { ...person(8, 113, "不应展示的匿名用户"), isAnonymous: true },
  { ...person(9, 114), isDeleted: true },
  person(10, 0),
  person(11, 115, "未知\u202e用户"),
  person(4, 102),
  person(2, 102)
];
const options = { mode: "all", amount: 100, senderUid: "109", balance: 900 };
const full = core.plan(rows, options);
assert.deepEqual(
  full.recipients.map((r) => r.floor),
  [2, 3, 12]
);
assert.deepEqual(full.skipped, {
  original: 1,
  anonymous: 1,
  deleted: 1,
  self: 1,
  invalid: 2,
  duplicates: 1
});
assert.deepEqual(full.batches, [full.recipients]);
assert.equal(full.totalGross, 300);
assert.equal(full.totalFee, 30);
assert.equal(full.totalNet, 270);
assert.equal(full.remainingBalance, 600);
assert.equal(full.affordable, true);
assert.equal(full.limitReached, false);
assert.equal(
  full.recipients.some((r) => r.uid === "113"),
  false
);
assert.equal(JSON.stringify(full).includes("匿名用户"), false);
assert.deepEqual(
  core.plan(rows, { ...options, includeOriginal: true }).recipients.map((r) => r.floor),
  [1, 2, 12]
);
assert.equal(core.plan(rows, { ...options, balance: 250 }).affordable, false);
assert.equal(core.plan(rows, { ...options, balance: 250 }).remainingBalance, -50);
assert.deepEqual(
  core.plan(rows, { ...options, mode: "first", count: 2 }).recipients.map((r) => r.floor),
  [2, 3]
);
assert.equal(core.plan(rows, { ...options, mode: "first", count: 2 }).limitReached, true);
assert.equal(core.plan(rows, { ...options, mode: "first", count: 3 }).limitReached, false);
assert.deepEqual(
  core
    .plan(rows, { ...options, mode: "first", count: 3, repeat: true })
    .recipients.map((r) => r.floor),
  [2, 3, 4]
);

const budget = core.plan(rows, {
  ...options,
  mode: "budget",
  amount: 100,
  basis: "net",
  balance: 230
});
assert.deepEqual(
  budget.recipients.map((r) => r.floor),
  [2, 3]
);
assert.equal(budget.gross, 111);
assert.equal(budget.totalNet, 200);
assert.equal(budget.totalFee, 22);
assert.equal(budget.totalGross, 222);
assert.equal(budget.remainingBalance, 8);
assert.equal(budget.limitReached, true);
assert.equal(budget.affordable, true);
assert.equal(core.plan(rows, { ...options, mode: "budget", balance: 99 }).affordable, false);
assert.equal(core.plan([], options).affordable, false);
assert.deepEqual(core.plan([], options).batches, []);

const ordered = Array.from({ length: 21 }, (_, i) => person(i + 2, 201 + i));
assert.deepEqual(
  core.plan(ordered, options).batches.map((batch) => batch.length),
  [10, 10, 1]
);
const repeats = [
  person(2, 71, "Alice"),
  person(3, 72, "Betty"),
  person(4, 71, "ALICE"),
  person(5, 71, "Alice"),
  person(6, 73, "Cedric")
];
const split = core.plan(repeats, { ...options, repeat: true });
assert.deepEqual(
  split.batches.map((batch) => batch.map((r) => r.floor)),
  [[2, 3], [4], [5, 6]]
);
assert.deepEqual(split.batches.flat(), split.recipients);
assert.equal(split.totalNet, 450);

assert.throws(
  () => core.plan([person(2, 1, "Alice"), person(3, 2, "ALICE")], options),
  /UID 不一致/
);
assert.throws(
  () => core.plan([person(2, 1, "Alice"), person(3, 1, "Name changed")], options),
  /UID 不一致/
);
assert.throws(() => core.plan([person(2, 1), person(2, 2)], options), /第 2 楼/);
assert.throws(
  () => core.plan([person(2, 1), { ...person(2, 1), isAnonymous: true }], options),
  /第 2 楼/
);
assert.throws(() => core.plan(repeats, { ...options, amount: max, repeat: true }), /总支出过大/);
assert.throws(() => core.plan(rows, { ...options, balance: -1 }), /余额/);
assert.throws(() => core.plan(rows, { ...options, senderUid: "" }), /当前账号/);
assert.throws(() => core.plan(rows, { ...options, mode: "first", count: 0 }), /数量/);
assert.throws(() => core.plan(rows, { ...options, mode: "unknown" }), /赠米范围/);
console.log(
  "Bulk gift: verified trusted topic routes, exact fees, floor selection, balance, and duplicate-safe batches"
);
