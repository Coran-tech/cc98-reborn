(function (root) {
  "use strict";

  const settingPrefix = "cc98RebornAutoSignIn:v1:";
  const dayPrefix = "cc98RebornAutoSignInDay:v1:";
  const beijingOffsetMs = 8 * 60 * 60 * 1000;
  const timeoutMs = 8000;
  const localLocks = new Map();
  const validUid = (value) => /^[1-9]\d{0,15}$/.test(String(value ?? ""));
  const dayOf = (time) => new Date(Number(time) + beijingOffsetMs).toISOString().slice(0, 10);
  const storedDay = (record, day) => (record?.day === day ? record.status : "");
  const confirmed = (status) => status === "signed" || status === "already-signed";

  function locked(name, signal, run) {
    if (root.navigator?.locks?.request) return root.navigator.locks.request(name, { signal }, run);
    // For environments without Web Locks, still serialize controllers in this realm.
    const prior = localLocks.get(name) || Promise.resolve();
    const result = prior
      .catch(() => {})
      .then(() => {
        signal.throwIfAborted();
        return run();
      });
    localLocks.set(name, result);
    return result.finally(() => {
      if (localLocks.get(name) === result) localLocks.delete(name);
    });
  }

  function signedToday(value) {
    const signed = value?.hasSignedInToday ?? value?.data?.hasSignedInToday;
    if (typeof signed !== "boolean") throw new Error("CC98 未返回有效的今日签到状态");
    return signed;
  }

  function create({ storage, getSession, now = Date.now }) {
    let context = null;
    let state = Object.freeze({ uid: "", enabled: false, status: "unavailable" });
    const listeners = new Set();

    function publish(uid, enabled, status, detail = "") {
      if (
        state.uid === uid &&
        state.enabled === enabled &&
        state.status === status &&
        (state.detail || "") === detail
      )
        return state;
      state = Object.freeze({ uid, enabled, status, ...(detail ? { detail } : {}) });
      for (const listener of listeners) listener(state);
      return state;
    }

    function currentSession() {
      const session = getSession();
      return validUid(session?.uid) && typeof session.request === "function" ? session : null;
    }

    function matches(ctx, session) {
      return session && ctx.uid === String(session.uid) && Object.is(ctx.key, session.key);
    }

    function syncContext() {
      const session = currentSession();
      if (context && matches(context, session)) return context;
      context?.run?.controller.abort();
      context = session
        ? {
            uid: String(session.uid),
            key: session.key,
            day: "",
            run: null,
            revision: 0,
            pending: false,
            writes: Promise.resolve()
          }
        : null;
      publish(context?.uid || "", false, context ? "idle" : "unavailable");
      return context;
    }

    function stillCurrent(ctx) {
      return context === ctx && matches(ctx, currentSession());
    }

    function valid(ctx, run) {
      return !run.controller.signal.aborted && stillCurrent(ctx) && run.day === dayOf(now());
    }

    async function readEnabled(uid) {
      const key = settingPrefix + uid;
      return (await storage.get(key))[key] === true;
    }

    async function readDay(uid, day) {
      const key = dayPrefix + uid;
      return storedDay((await storage.get(key))[key], day);
    }

    function writeDay(uid, day, status) {
      return storage.set({ [dayPrefix + uid]: { day, status } });
    }

    function request(ctx, run, method) {
      const session = currentSession();
      if (!valid(ctx, run) || !matches(ctx, session)) throw new Error("签到会话已变更");
      const signal = AbortSignal.any([run.controller.signal, AbortSignal.timeout(timeoutMs)]);
      return session.request(method, signal);
    }

    async function check(ctx, run) {
      const { uid } = ctx;
      const { day } = run;
      const enabled = await readEnabled(uid);
      if (!valid(ctx, run)) return;
      if (!enabled) {
        ctx.day = "";
        return publish(uid, false, "idle");
      }
      const prior = await readDay(uid, day);
      if (!valid(ctx, run)) return;
      if (confirmed(prior)) return publish(uid, true, prior);

      const signed = signedToday(await request(ctx, run, "GET"));
      if (!valid(ctx, run)) return;
      if (signed) {
        await writeDay(uid, day, "already-signed");
        if (valid(ctx, run)) return publish(uid, true, "already-signed");
        return;
      }
      // A lost response may have been preceded by a successful POST. A new
      // page can recheck its result, but never resubmit that day's attempt.
      if (prior === "attempted") return publish(uid, true, "error", "unconfirmed");

      const latest = await readDay(uid, day);
      if (!valid(ctx, run)) return;
      if (confirmed(latest)) return publish(uid, true, latest);
      if (latest === "attempted") return publish(uid, true, "error", "unconfirmed");

      if (!(await readEnabled(uid))) {
        if (valid(ctx, run)) {
          ctx.day = "";
          return publish(uid, false, "idle");
        }
        return;
      }
      if (!valid(ctx, run)) return;
      await writeDay(uid, day, "attempted");
      if (!valid(ctx, run)) return;
      if (!(await readEnabled(uid))) {
        if (valid(ctx, run)) {
          ctx.day = "";
          return publish(uid, false, "idle");
        }
        return;
      }
      if (!valid(ctx, run)) return;
      let submitted = false;
      try {
        await request(ctx, run, "POST");
        submitted = true;
      } catch {
        // An HTTP or transport failure isn't proof the forum did not record it.
      }
      if (!valid(ctx, run)) return;
      if (!signedToday(await request(ctx, run, "GET"))) {
        if (valid(ctx, run)) return publish(uid, true, "error", "unconfirmed");
        return;
      }
      if (!valid(ctx, run)) return;
      const result = submitted ? "signed" : "already-signed";
      await writeDay(uid, day, result);
      if (valid(ctx, run)) return publish(uid, true, result);
    }

    async function refresh() {
      const ctx = syncContext();
      if (!ctx || ctx.pending) return state;
      const revision = ctx.revision;
      let enabled;
      try {
        enabled = await readEnabled(ctx.uid);
      } catch {
        if (stillCurrent(ctx) && ctx.revision === revision)
          publish(ctx.uid, state.enabled, "error", "storage");
        return state;
      }
      if (!stillCurrent(ctx) || ctx.revision !== revision) return state;
      if (!enabled) {
        ctx.run?.controller.abort();
        ctx.day = "";
        return publish(ctx.uid, false, "idle");
      }

      const day = dayOf(now());
      if (ctx.day === day) {
        await ctx.run?.promise;
        return state;
      }
      ctx.run?.controller.abort();
      const run = { controller: new AbortController(), day, promise: null };
      ctx.run = run;
      ctx.day = day;
      run.promise = locked("cc98-reborn:auto-signin:" + ctx.uid, run.controller.signal, () =>
        check(ctx, run)
      )
        .catch(() => {
          if (valid(ctx, run)) publish(ctx.uid, true, "error", "connection");
        })
        .finally(() => {
          if (ctx.run === run) ctx.run = null;
        });
      publish(ctx.uid, true, "checking");
      await run.promise;
      return state;
    }

    async function setEnabled(value) {
      const ctx = syncContext();
      if (!ctx) return state;
      const enabled = value === true;
      const revision = ++ctx.revision;
      const previousDay = ctx.day;
      ctx.pending = true;
      if (!enabled) {
        ctx.run?.controller.abort();
        ctx.day = "";
      }
      const writing = ctx.writes
        .catch(() => {})
        .then(() => {
          if (stillCurrent(ctx) && revision === ctx.revision)
            return storage.set({ [settingPrefix + ctx.uid]: enabled });
        });
      ctx.writes = writing;
      try {
        await writing;
      } catch {
        if (stillCurrent(ctx) && revision === ctx.revision) {
          ctx.day = previousDay;
          publish(ctx.uid, state.enabled, "error", "storage");
        }
        return state;
      } finally {
        if (revision === ctx.revision) ctx.pending = false;
      }
      return stillCurrent(ctx) && revision === ctx.revision ? refresh() : state;
    }

    return {
      getState: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      refresh,
      setEnabled
    };
  }

  const api = { create };
  root.CC98RebornAutoSignIn = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
