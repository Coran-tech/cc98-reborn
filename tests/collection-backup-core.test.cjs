"use strict";
const assert = require("node:assert/strict");
const collections = require("../src/collection-backup-core.js");
const images = require("../src/image-favorites-core.js");
const imgKey = images.storageKey("123");
const laterKey = "cc98RebornReadLater:v1:uid:123";
assert.deepEqual(collections.parseKey(imgKey), { kind: "images", owner: "123" });
assert.deepEqual(collections.parseKey(laterKey), { kind: "readLater", owner: "123" });
assert.equal(collections.parseKey("cc98RebornReadLater:v1:uid:guest").owner, "guest");
for (const bad of [
  images.PREFIX + "guest",
  images.PREFIX + "0123",
  "cc98RebornReadLater:v1:migratedTo",
  "cc98RebornReadLater:v1:uid:123:",
  "cc98RebornReadLater:v1:uid:9007199254740992",
  "__proto__"
])
  assert.equal(collections.parseKey(bad), null);

const image = images.item({
  url: "https://file.cc98.org/2026/12/test.webp",
  note: "收好这张照片",
  sourceHref: "https://www.cc98.org/topic/6677179/119#1182",
  sourceTitle: "帖子标题",
  createdAt: 123456
});
assert.deepEqual(
  collections.validate(imgKey, [{ ...image, code: "[url]fake[/url]", extraneous: 1 }]),
  [image]
);
const second = images.item({ ...image, url: "https://example.com/2.jpg", note: "乙" });
assert.deepEqual(
  collections.merge(imgKey, [image], [{ ...image, note: "旧备注" }, second, second]),
  [image, second]
);
assert.deepEqual(collections.merge(images.storageKey("456"), undefined, [second]), [second]);
assert.throws(() => collections.validate(imgKey, [{ ...image, url: "javascript:void(0)" }]));
assert.throws(() =>
  collections.validate(imgKey, [{ ...image, sourceHref: "https://example.com/topic/1" }])
);
assert.throws(() => collections.validate(imgKey, [{ ...image, note: {} }]));
const many = Array.from({ length: images.MAX_ITEMS }, (_, n) => ({
  url: "https://example.com/" + n
}));
assert.equal(collections.merge(imgKey, many, [many[0]]).length, images.MAX_ITEMS);
assert.throws(() => collections.merge(imgKey, many, [image]), /上限/);

const later = {
  key: "topic:13",
  href: "https://www.cc98.org/topic/13/3#24",
  title: "已读帖",
  board: "版面",
  boardHref: "https://www.cc98.org/board/8",
  user: "甲",
  uid: "24",
  meta: "11 回复",
  addedAt: 123,
  readAt: 222
};
assert.deepEqual(collections.validate(laterKey, [later]), [later]);
const extra = { ...later, key: "topic:23", href: "https://www.cc98.org/topic/23/2", readAt: 111 };
const unread = { ...later, readAt: 0 };
assert.deepEqual(collections.merge(laterKey, [unread], [later, extra]), [unread, extra]);
assert.deepEqual(collections.merge(laterKey, [], [later]), [later]);
assert.deepEqual(
  collections.validate(laterKey, [
    {
      ...later,
      href: "https://webvpn.zju.edu.cn/https/777264/topic/13/3#24",
      boardHref: "/board/8",
      secret: "not copied"
    }
  ]),
  [later]
);
for (const patch of [
  { key: "topic:12" },
  { href: "//attacker.test/topic/13" },
  { href: "https://admin:secret@www.cc98.org/topic/13" },
  { href: "data:text/html,/topic/13" },
  { boardHref: "javascript:void(0)" },
  { readAt: -1 },
  { href: {} }
])
  assert.throws(() => collections.validate(laterKey, [{ ...later, ...patch }]));
assert.throws(() => collections.merge(laterKey, "bad-existing-data", [later]));
console.log(
  "Collection backups: per-owner keys, image and read-later round trips, safe URLs and non-destructive merges passed."
);
