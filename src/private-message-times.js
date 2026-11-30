// Recent contacts already carry their last message time in CC98's batch API.
// Keep only UID/time pairs for this mounted contact list; never fetch a person's chat history.
(() => {
  const DAY = 86_400_000,
    MINUTE = 60_000;
  let current = null;
  const pad = (n) => String(n).padStart(2, "0");
  function parse(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return NaN;
    return Date.parse(value);
  }
  function display(ms, now) {
    const date = new Date(ms),
      today = new Date(now),
      age = now - ms;
    const clock = pad(date.getHours()) + ":" + pad(date.getMinutes());
    const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
    const days = day(today) - day(date);
    const md = pad(date.getMonth() + 1) + "-" + pad(date.getDate());
    const text =
      age >= 0 && age < 60 * MINUTE
        ? age < MINUTE
          ? "刚刚"
          : Math.floor(age / MINUTE) + "分钟前"
        : days === 0
          ? clock
          : days > 0 && days < 7
            ? "周" + "日一二三四五六"[date.getDay()] + " " + clock
            : md + " " + clock;
    return {
      text,
      full: date.getFullYear() + "-" + md + " " + clock + ":" + pad(date.getSeconds())
    };
  }
  function stop() {
    if (!current) return;
    const s = current;
    current = null;
    clearTimeout(s.timer);
    clearTimeout(s.refresh);
    s.request?.abort();
    s.list.querySelectorAll(".cc98-dm-contact-time").forEach((n) => n.remove());
  }
  function active(s) {
    return current === s && s.list.isConnected && s.ownerId() === s.owner;
  }
  function rows(list) {
    return [...list.children].filter((r) => /^contact_[1-9]\d*$/.test(r.id));
  }
  function paint(s) {
    if (!active(s)) {
      if (current === s) stop();
      return;
    }
    clearTimeout(s.timer);
    const now = Date.now();
    for (const row of s.list.children) {
      const id = row.id?.match(/^contact_(\d+)$/)?.[1] || row.dataset.cc98PinnedUid;
      const info = id && row.querySelector(".message-message-pInfo");
      if (!info) continue;
      let el = info.querySelector(":scope > .cc98-dm-contact-time");
      const ms = s.times.get(id);
      if (!Number.isFinite(ms)) {
        el?.remove();
        continue;
      }
      const { text, full } = display(ms, now);
      if (!el) {
        el = document.createElement("time");
        el.className = "cc98-dm-contact-time";
        info.append(el);
      }
      if (el.textContent !== text) el.textContent = text;
      if (el.title !== full) {
        el.title = full;
        el.dateTime = new Date(ms).toISOString();
      }
    }
    // Only the labels tick. There is no background server poll.
    if (s.times.size) s.timer = setTimeout(() => paint(s), MINUTE - (now % MINUTE) + 20);
  }
  // The native tab cache contains message[0] only for already-opened chats.
  // A lastContent match and both participant IDs are needed: the storage key alone is not account-scoped.
  function nativeTimes(s) {
    const found = new Set();
    try {
      const raw = sessionStorage.getItem("recentContact");
      if (!raw?.startsWith("obj-")) return found;
      const contacts = JSON.parse(raw.slice(4));
      if (!Array.isArray(contacts)) return found;
      for (const c of contacts) {
        const id = String(c?.id),
          m = c?.message?.[0],
          ms = parse(m?.time);
        if (!Number.isFinite(ms) || typeof m.content !== "string" || c.lastContent !== m.content)
          continue;
        if (!(
          (String(m.senderId) === s.owner && String(m.receiverId) === id) ||
          (String(m.receiverId) === s.owner && String(m.senderId) === id)
        ))
          continue;
        if (!/^[1-9]\d*$/.test(id)) continue;
        const preview = s.list.querySelector("#contact_" + id + " .message-message-pMessage");
        // The site may have repainted a newer preview before it updates recentContact.
        // Rich previews (UBB, images, etc.) cannot reliably be compared with source;
        // use the aggregate API for those instead of guessing from the tab cache.
        if (
          !preview ||
          !m.content.trim() ||
          preview.querySelector("img, video, audio, iframe, picture, br") ||
          preview.textContent.trim() !== m.content.trim()
        )
          continue;
        if (ms > (s.times.get(id) ?? -Infinity)) {
          s.times.set(id, ms);
          found.add(id);
        }
      }
    } catch {
      /* No usable native cache. The batch endpoint remains authoritative. */
    }
    return found;
  }
  async function read(s) {
    if (!active(s) || s.request || s.exhausted || s.from >= s.count) return;
    const base = globalThis.CC98RebornHomeLive?.apiBase(location);
    const token = (localStorage.getItem("accessToken") || "").replace(/^str-/, "");
    const expiry = Number(localStorage.getItem("accessToken_expirationTime"));
    if (!base || !/^Bearer\s+\S+$/i.test(token) || (expiry && expiry * 1000 <= Date.now())) return;
    const from = s.from,
      size = Math.min(20, s.count - from);
    const req = new AbortController();
    s.request = req;
    const timeout = setTimeout(() => req.abort(), 10000);
    try {
      const res = await fetch(
        base + "/message/recent-contact-users?from=" + from + "&size=" + size,
        {
          headers: { Authorization: token, Accept: "application/json" },
          credentials: /(^|\.)webvpn\.zju\.edu\.cn$/.test(location.hostname)
            ? "include"
            : "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: req.signal
        }
      );
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (s.request !== req || !active(s)) return;
      if (!Array.isArray(data)) throw new Error();
      for (const c of data) {
        const ms = parse(c?.time),
          id = String(c?.userId);
        if (/^[1-9]\d*$/.test(id) && Number.isFinite(ms))
          s.times.set(id, Math.max(s.times.get(id) ?? -Infinity, ms));
      }
      s.from += size;
      s.exhausted = data.length < size;
      paint(s);
    } catch {
      if (s.request === req) s.exhausted = true;
    } finally {
      clearTimeout(timeout);
      if (s.request === req) {
        s.request = null;
        if (active(s) && !s.exhausted && s.from < s.count) read(s);
      }
    }
  }
  function mount(source, ownerId) {
    const list = source.querySelector(".message-message-pList"),
      owner = ownerId();
    if (!list || !/^[1-9]\d*$/.test(owner)) {
      stop();
      return;
    }
    if (current?.list !== list || current.owner !== owner) {
      stop();
      current = {
        list,
        owner,
        ownerId,
        times: new Map(),
        from: 0,
        count: 0,
        exhausted: false,
        request: null,
        dirty: new Set(),
        native: true
      };
    }
    const s = current,
      contacts = rows(list),
      ids = contacts.map((r) => r.id.slice(8));
    const cached = s.native ? nativeTimes(s) : new Set();
    s.native = false;
    const reordered = s.ids?.some((id, i) => ids[i] !== id);
    const stale = [...s.dirty].filter((id) => !cached.has(id));
    s.dirty.clear();
    s.ids = ids;
    if (stale.length || reordered) {
      if (s.request) {
        const req = s.request;
        s.request = null;
        req.abort();
      }
      s.from = 0;
      s.exhausted = false;
      stale.forEach((id) => s.times.delete(id));
    } else if (ids.length > s.count) s.exhausted = false;
    s.count = ids.length;
    paint(s);
    if (s.from < s.count && !s.exhausted && !s.request) {
      if (!s.refresh)
        s.refresh = setTimeout(() => {
          s.refresh = null;
          read(s);
        }, 120);
    }
  }
  function changed(records) {
    const s = current;
    if (!s) return;
    for (const r of records) {
      const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (el?.closest(".message-message-wContent")) {
        s.native = true;
        continue;
      }
      if (!s.list.contains(el)) continue;
      if (
        el.closest(".message-message-pMessage") ||
        [...r.addedNodes].some((n) => n.nodeType === 1 && n.matches(".message-message-pMessage"))
      ) {
        const id = el.closest("[id^='contact_']")?.id.slice(8);
        if (id) {
          s.native = true;
          s.dirty.add(id);
        }
      }
    }
  }
  globalThis.CC98RebornPrivateMessageTimes = { mount, changed, stop };
})();
