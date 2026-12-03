const assert = require("node:assert/strict");
const { create } = require("../src/auto-signin.js");

const setting = (uid) => "cc98RebornAutoSignIn:v1:" + uid;
const result = (uid) => "cc98RebornAutoSignInDay:v1:" + uid;
const times = ["2026-12-02T15:59:59Z", "2026-12-02T16:00:00Z"].map(Date.parse);

function simulate(initial = {}) {
  const values = { ...initial };
  const calls = [];
  const signed = new Set();
  let time = times[0];
  let uid = "123";
  let key = "login-A";
  const settingApi = {
    async get(key) {
      return Object.hasOwn(values, key) ? { [key]: values[key] } : {};
    },
    async set(patch) {
      Object.assign(values, patch);
    }
  };
  const defaultApi = ({ method, uid }) => {
    if (method === "POST") signed.add(uid);
    else return { hasSignedInToday: signed.has(uid) };
  };
  let serve = defaultApi;
  const configure = {
    storage: settingApi,
    now: () => time,
    getSession: () =>
      uid
        ? {
            uid,
            key,
            async request(method, signal) {
              signal.throwIfAborted();
              const call = { uid: this.uid, key: this.key, method, signal };
              calls.push(call);
              return serve(call);
            }
          }
        : null
  };
  return {
    values,
    signed,
    calls,
    opts: configure,
    engine: () => create(configure),
    methods: () => calls.map(({ method }) => method),
    nextDay() {
      time = times[1];
      signed.clear();
    },
    session(newUid, nextKey = key) {
      uid = newUid;
      key = nextKey;
    },
    respond(fn) {
      serve = (call) => fn(call, defaultApi);
    }
  };
}

async function main() {
  {
    const s = simulate();
    const engine = s.engine();
    const events = [];
    const stop = engine.subscribe((snapshot) => events.push(snapshot.status));
    assert.deepEqual(await engine.refresh(), { uid: "123", enabled: false, status: "idle" });
    assert.deepEqual(s.methods(), []);
    assert.equal(Object.keys(s.values).length, 0);
    assert.equal((await engine.setEnabled(true)).status, "signed");
    assert.equal(s.values[setting("123")], true);
    assert.deepEqual(s.values[result("123")], { day: "2026-12-02", status: "signed" });
    assert.deepEqual(s.methods(), ["GET", "POST", "GET"]);
    assert.deepEqual(events.slice(-2), ["checking", "signed"]);
    await Promise.all([engine.refresh(), engine.refresh(), s.engine().refresh()]);
    assert.deepEqual(s.methods(), ["GET", "POST", "GET"]);
    stop();
    const afterStop = events.length;
    s.nextDay();
    assert.equal((await engine.refresh()).status, "signed");
    assert.deepEqual(s.values[result("123")], { day: "2026-12-03", status: "signed" });
    assert.deepEqual(s.methods(), ["GET", "POST", "GET", "GET", "POST", "GET"]);
    assert.equal(events.length, afterStop);
    s.session("");
    assert.equal((await engine.refresh()).status, "unavailable");
    assert.equal((await engine.setEnabled(false)).status, "unavailable");
    assert.equal(s.values[setting("123")], true);
  }
  {
    const s = simulate({ [setting("123")]: true });
    s.respond(() => ({ data: { hasSignedInToday: true } }));
    assert.equal((await s.engine().refresh()).status, "already-signed");
    assert.deepEqual(s.methods(), ["GET"]);
  }
  {
    const s = simulate({ [setting("123")]: true });
    s.respond(() => ({ hasSignedInToday: "false" }));
    const engine = s.engine();
    assert.equal((await engine.refresh()).status, "error");
    await engine.refresh();
    assert.deepEqual(s.methods(), ["GET"]);
    assert.equal(s.values[result("123")], undefined);
  }
  {
    const s = simulate({ [setting("123")]: true });
    s.respond(({ method }) => {
      if (method === "POST") throw new Error("connection lost");
      return { hasSignedInToday: false };
    });
    assert.equal((await s.engine().refresh()).detail, "unconfirmed");
    assert.deepEqual(s.methods(), ["GET", "POST", "GET"]);
    assert.equal((await s.engine().refresh()).detail, "unconfirmed");
    assert.deepEqual(s.methods(), ["GET", "POST", "GET", "GET"]);
    assert.deepEqual(s.values[result("123")], { day: "2026-12-02", status: "attempted" });
  }
  {
    const s = simulate({ [setting("123")]: true });
    s.respond((call, base) => {
      if (call.method === "POST") {
        base(call);
        throw new Error("success response lost");
      }
      return base(call);
    });
    assert.equal((await s.engine().refresh()).status, "already-signed");
    assert.deepEqual(s.methods(), ["GET", "POST", "GET"]);
  }
  {
    const s = simulate({ [setting("123")]: true });
    const outcomes = await Promise.all([s.engine().refresh(), s.engine().refresh()]);
    assert.deepEqual(s.methods(), ["GET", "POST", "GET"]);
    assert.ok(outcomes.every((state) => state.status === "signed"));
  }
  for (const reason of ["account", "same-uid-session", "disable", "other-tab", "day-changed"]) {
    const s = simulate({ [setting("123")]: true });
    const engine = s.engine();
    const arrived = Promise.withResolvers();
    const release = Promise.withResolvers();
    s.respond(async (call) => {
      arrived.resolve(call);
      await release.promise;
      return { hasSignedInToday: false };
    });
    const running = engine.refresh();
    const call = await arrived.promise;
    if (reason === "account") {
      s.session("456");
      assert.deepEqual(await engine.refresh(), { uid: "456", enabled: false, status: "idle" });
    } else if (reason === "same-uid-session") {
      s.session("123", "login-B");
    } else if (reason === "disable") {
      assert.equal((await engine.setEnabled(false)).enabled, false);
    } else if (reason === "other-tab") {
      assert.equal((await s.engine().setEnabled(false)).enabled, false);
    } else {
      s.nextDay();
    }
    release.resolve();
    await running;
    assert.deepEqual(s.methods(), ["GET"], reason);
    assert.equal(s.values[result("123")], undefined, reason);
    if (reason === "account" || reason === "disable") assert.equal(call.signal.aborted, true);
  }
  {
    const s = simulate({ [setting("123")]: true });
    const engine = s.engine();
    const pending = Promise.withResolvers();
    s.opts.storage.set = () => pending.promise;
    const off = engine.setEnabled(false);
    const on = engine.setEnabled(true);
    pending.reject(new Error("storage unavailable"));
    await Promise.all([off, on]);
    assert.equal(engine.getState().detail, "storage");
    assert.deepEqual(s.methods(), []);
  }

  console.log(
    "Auto-sign-in: opt-in, isolation, day boundary, deduplication and confirmation passed"
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
