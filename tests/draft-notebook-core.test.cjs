const assert = require("node:assert/strict");
const book = require("../src/draft-notebook-core.js");
const own = book.key("123", "vote:758"),
  m = book.key("123", "manual");
const body = "一篇长帖".repeat(10000);
const states = Array.from({ length: 64 }, (_, i) => ({
  at: 100 + i,
  title: "标题",
  content: body + "x".repeat(i)
}));
const history = book.pack(states);
assert.equal(history.steps.length, 50);
assert.deepEqual(book.unpack(history), states.slice(-51));
assert.ok(JSON.stringify(history).length < body.length * 2);
assert.deepEqual(book.merge(own, history, history), history);
assert.deepEqual(book.merge(own, book.pack(states.slice(0, 20)), history), history);
assert.deepEqual(book.unpack(book.pack([states[1], { at: 900, title: "", content: "" }])).at(-1), {
  at: 900,
  title: "",
  content: ""
});
const unusual = [
  { title: "emoji😀", at: 10, content: "[img]abc[/img] 然后 abc" },
  { title: "emoji⭐", at: 10, content: "[img]bd[/img] 然后 bc" },
  { title: "", at: 11, content: "短" }
];
assert.deepEqual(book.unpack(book.pack(unusual)), unusual);
const manual = { ...states[0], id: "7fba5194-e701-431a-b2fa-ff5a7a68dded", doc: "reply:42" };
assert.deepEqual(book.merge(m, [manual], [{ ...manual, content: "older" }]), [manual]);
assert.throws(() =>
  book.validate(own, { base: states[0], steps: [{ at: 3, t: null, c: [0, 500000000, "a"] }] })
);
assert.throws(() => book.validate(m, [{ ...manual, doc: "invalid" }]));
assert.equal(book.info("cc98RebornNotebook:v1:abc:post:1"), null);
console.log(
  "draft notebook: automatic 50 transitions, long text deltas, manual preservation, idempotent import"
);
