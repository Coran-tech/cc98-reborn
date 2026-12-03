/* A local worker for the STORE-only ZIP32 format produced by “导出 ZIP”.
 * Synchronous file slices here keep large page payloads off the UI thread and
 * let each IndexedDB success callback enqueue the next page in the same
 * transaction: no base64 copies, partial snapshots or abandoned staging data.
 */
"use strict";
importScripts("archive-zip.js", "../src/topic-archive-store.js");

const { DB_NAME, LIMITS, createSchema, forumUrl, safeMime } =
  globalThis.CC98RebornTopicArchiveStore;
const { updateCrc } = globalThis.CC98ArchiveZip;
const reader = new FileReaderSync();
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const MiB = 1024 * 1024;
const check = (condition, reason = "ZIP 文件损坏或不是 CC98 Reborn 原始导出包") => {
  if (!condition) throw new Error(reason);
};
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const text = (value, max) => typeof value === "string" && value.length <= max;
const read = (blob) => new Uint8Array(reader.readAsArrayBuffer(blob));

function directory(file) {
  check(file.size >= 22 && file.size <= 0xffffffff);
  const end = new DataView(reader.readAsArrayBuffer(file.slice(-22)));
  const count = end.getUint16(10, true),
    size = end.getUint32(12, true),
    start = end.getUint32(16, true);
  check(
    end.getUint32(0, true) === 0x06054b50 &&
      end.getUint32(4, true) === 0 &&
      count === end.getUint16(8, true) &&
      end.getUint16(20, true) === 0 &&
      size <= 8 * MiB &&
      start + size === file.size - 22
  );
  const bytes = read(file.slice(start, start + size)),
    view = new DataView(bytes.buffer),
    entries = new Map();
  let offset = 0,
    local = 0;
  for (let i = 0; i < count; i++) {
    check(offset + 46 <= size && view.getUint32(offset, true) === 0x02014b50);
    const length = view.getUint16(offset + 28, true),
      packed = view.getUint32(offset + 20, true);
    check(
      view.getUint16(offset + 8, true) === 0x800 &&
        view.getUint16(offset + 10, true) === 0 &&
        packed === view.getUint32(offset + 24, true) &&
        view.getUint32(offset + 30, true) === 0 &&
        view.getUint16(offset + 34, true) === 0 &&
        view.getUint32(offset + 42, true) === local &&
        length > 0 &&
        length <= 64 &&
        offset + 46 + length <= size &&
        local + 30 + length + packed <= start
    );
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + length));
    check(
      /^(?:(?:index|contents|page-\d{6})\.html|style\.css|(?:export|snapshot|resources)\.json|pages\/page-\d{6}\.json|media\/\d{6}\.[a-z0-9]+)$/.test(
        name
      ) && !entries.has(name)
    );
    entries.set(name, { local, length, packed, crc: view.getUint32(offset + 16, true) });
    local += 30 + length + packed;
    offset += 46 + length;
  }
  check(offset === size && local === start);
  // Only the JSON inventory, pages and directly referenced media are read.
  // HTML and CSS in the ZIP are never loaded or executed.
  function entry(name, limit) {
    const info = entries.get(name);
    check(info && info.packed <= limit, "存档缺少所需文件，或单个文件过大：" + name);
    const head = read(file.slice(info.local, info.local + 30 + info.length));
    const v = new DataView(head.buffer);
    check(
      v.getUint32(0, true) === 0x04034b50 &&
        v.getUint16(6, true) === 0x800 &&
        v.getUint16(8, true) === 0 &&
        v.getUint32(14, true) === info.crc &&
        v.getUint32(18, true) === info.packed &&
        v.getUint32(22, true) === info.packed &&
        v.getUint16(26, true) === info.length &&
        !v.getUint16(28, true) &&
        decoder.decode(head.subarray(30)) === name
    );
    const begin = info.local + head.length,
      blob = file.slice(begin, begin + info.packed);
    let crc = 0xffffffff;
    for (let i = 0; i < blob.size; i += MiB) crc = updateCrc(crc, read(blob.slice(i, i + MiB)));
    check((crc ^ 0xffffffff) >>> 0 === info.crc, "文件校验失败：" + name);
    return blob;
  }
  const json = (name, limit) => {
    const bytes = read(entry(name, limit));
    try {
      return JSON.parse(decoder.decode(bytes));
    } catch {
      throw new Error("存档 JSON 格式无效：" + name);
    }
  };
  return { entries, entry, json };
}

function snapshotInfo(raw, inventory) {
  check(raw && inventory, "帖子存档信息不完整");
  const {
    id,
    topicId,
    title,
    url,
    owner,
    status,
    captureMode,
    expectedPages,
    startedAt,
    completedAt,
    includeFiles,
    failures,
    error
  } = raw;
  check(
    inventory.format === "cc98-reborn-archive-zip" &&
      inventory.version === 1 &&
      raw.version === 1 &&
      typeof id === "string" &&
      /^[a-z0-9-]{12,80}$/i.test(id) &&
      id === inventory.snapshotId &&
      typeof topicId === "string" &&
      /^[1-9]\d{0,15}$/.test(topicId) &&
      forumUrl(url)?.pathname.match(/\/topic\/([1-9]\d*)(?:\/\d+)?\/?$/i)?.[1] === topicId &&
      text(title, 1000) &&
      text(owner, 200) &&
      ["complete", "partial", "cancelled", "error", "interrupted"].includes(status) &&
      Number.isSafeInteger(expectedPages) &&
      expectedPages >= 0 &&
      expectedPages <= 100000 &&
      positive(startedAt) &&
      (completedAt == null || positive(completedAt)) &&
      typeof includeFiles === "boolean" &&
      Array.isArray(failures) &&
      failures.length <= 5000 &&
      text(error, 1000),
    "帖子存档信息无效"
  );
  check(
    captureMode === undefined || captureMode === "first-post" || captureMode === "first-post-hot",
    "不支持的帖子存档范围"
  );
  // Allow only durable fields; never restore capture sessions, receipts or staging IDs.
  const snapshot = {
    version: 1,
    id,
    topicId,
    title,
    url,
    owner,
    status,
    ...(captureMode === undefined ? {} : { captureMode }),
    expectedPages,
    startedAt,
    completedAt,
    includeFiles,
    failures: failures.map((item) => {
      check(
        text(item.error, 1000) &&
          (item.url == null || text(item.url, 4096)) &&
          (item.page == null || positive(item.page)),
        "未保存内容记录无效"
      );
      return {
        error: item.error,
        ...(item.url ? { url: item.url } : {}),
        ...(item.page ? { page: item.page } : {})
      };
    }),
    error,
    pageCount: 0,
    assetCount: 0,
    recordCount: 0,
    bytes: 0
  };
  for (const field of ["revision", "updatedAt", "lastUpdateStartedAt"])
    if (positive(raw[field])) snapshot[field] = raw[field];
  return snapshot;
}

function pageRow(zip, path, snapshot) {
  const number = Number(path.slice(11, 17)),
    row = zip.json(path, LIMITS.page + 64);
  check(
    positive(number) &&
      number <= 100000 &&
      row.page === number &&
      row.snapshotId === snapshot.id &&
      row.key?.[0] === snapshot.id &&
      row.key[1] === number &&
      positive(row.capturedAt) &&
      Array.isArray(row.records) &&
      row.records.length <= 200,
    "不完整的存档页：" + path
  );
  for (const rec of row.records) {
    check(
      rec?.topicId === snapshot.topicId &&
        positive(rec.floor) &&
        typeof rec.contentHtml === "string" &&
        [rec.signatureHtml, rec.extraHtml, rec.user, rec.uid, rec.avatar, rec.publishedAt].every(
          (v) => v == null || typeof v === "string"
        ) &&
        (rec.references == null || Array.isArray(rec.references)),
      "楼层与帖子不匹配：" + path
    );
  }
  const data = {
    key: [snapshot.id, number],
    snapshotId: snapshot.id,
    page: number,
    records: row.records,
    capturedAt: row.capturedAt
  };
  data.bytes = encoder.encode(JSON.stringify(data)).length;
  check(data.bytes <= LIMITS.page, "单页内容超出存档上限");
  return data;
}

function mediaRows(zip, snapshot, inventory) {
  const records = zip.json("resources.json", 96 * MiB),
    urls = new Set(),
    paths = new Set();
  check(
    Array.isArray(records) &&
      records.length === inventory.assetCount &&
      records.length === [...zip.entries.keys()].filter((k) => k.startsWith("media/")).length,
    "媒体清单不完整"
  );
  const rows = [];
  for (const record of records) {
    const { path, url, mime, bytes, kind } = record;
    check(
      typeof path === "string" &&
        /^media\/\d{6}\.[a-z0-9]+$/.test(path) &&
        !paths.has(path) &&
        text(url, LIMITS.image * 1.4 + 200) &&
        /^(?:https?:\/\/|data:image\/|(?:chrome|moz)-extension:\/\/)/i.test(url) &&
        !urls.has(url) &&
        text(mime, 128) &&
        (kind === "image" || kind === "file") &&
        (kind === "image" || snapshot.includeFiles),
      "媒体清单格式无效"
    );
    paths.add(path);
    urls.add(url);
    const blob = zip.entry(path, LIMITS[kind]);
    check(
      bytes === blob.size && snapshot.bytes + bytes <= LIMITS.snapshot,
      "媒体大小不符或存档超出上限"
    );
    const head = read(blob.slice(0, 512));
    if (mime === "application/octet-stream" && kind === "file") {
      // Legacy opaque downloads stay opaque; apply the same active-file guards.
      safeMime("text/plain", head, kind, url);
    } else {
      check(safeMime(mime, head, kind, url) === mime, "不支持的媒体格式：" + path);
    }
    rows.push({
      key: [snapshot.id, url],
      snapshotId: snapshot.id,
      kind,
      url,
      mime,
      bytes,
      blob: blob.slice(0, blob.size, mime)
    });
    snapshot.assetCount++;
    snapshot.bytes += bytes;
  }
  check(snapshot.bytes === inventory.assetBytes, "媒体字节数与清单不一致");
  return rows;
}

function database() {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, 1);
    opening.onupgradeneeded = () => createSchema(opening.result);
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
}

async function restore(file) {
  const zip = directory(file),
    inventory = zip.json("export.json", 64 * MiB);
  const raw = zip.json("snapshot.json", 32 * MiB),
    snapshot = snapshotInfo(raw, inventory);
  const pages = [...zip.entries.keys()].filter((k) => k.startsWith("pages/")).sort();
  check(pages.length === inventory.pageCount, "分页清单不完整");
  const db = await database();
  try {
    // The final add(), never put(), also guards against a simultaneous import.
    if (
      await new Promise((resolve, reject) => {
        const r = db.transaction("snapshots").objectStore("snapshots").getKey(snapshot.id);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      })
    )
      return { duplicate: true, title: snapshot.title };
    const assets = mediaRows(zip, snapshot, inventory);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(["snapshots", "assets", "pages"], "readwrite");
      const targets = ["assets", "pages", "snapshots"].map((name) => tx.objectStore(name));
      let a = 0,
        p = 0,
        failure;
      const advance = () => {
        try {
          if (a < assets.length) {
            targets[0].add(assets[a++]).onsuccess = advance;
            return;
          }
          if (p < pages.length) {
            const row = pageRow(zip, pages[p++], snapshot);
            snapshot.recordCount += row.records.length;
            snapshot.bytes += row.bytes;
            snapshot.pageCount++;
            check(snapshot.bytes <= LIMITS.snapshot, "帖子存档超过本地大小限制");
            targets[1].add(row).onsuccess = advance;
            return;
          }
          check(snapshot.recordCount === inventory.recordCount, "楼层数与导出清单不一致");
          targets[2].add(snapshot);
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      tx.onabort = () =>
        reject(
          failure ||
            (tx.error?.name === "ConstraintError"
              ? new Error("同编号存档已存在，未覆盖")
              : new Error(
                  tx.error?.name === "QuotaExceededError"
                    ? "磁盘空间不足，未导入这份存档"
                    : "存档写入失败，已撤销本次导入"
                ))
        );
      tx.oncomplete = resolve;
      advance();
    });
    return { title: snapshot.title, pages: snapshot.pageCount };
  } finally {
    db.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ ok: true, ...(await restore(data)) });
  } catch (error) {
    self.postMessage({ ok: false, error: error.message });
  }
};
