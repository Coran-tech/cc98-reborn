const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const src = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");
const book = require("../src/draft-notebook-core.js");
function slice(from, to) {
  const i = src.indexOf(from),
    end = src.indexOf(to, i + 1);
  assert(i >= 0 && end > i, from);
  return src.slice(i, end);
}
const values = new Map(),
  handlers = {},
  editor = {},
  state = { title: "", content: "" };
let count = 0,
  profileLink = "",
  guest = false;
const bar = {
  __cc98NotebookEditor: editor,
  __cc98Notebook: {
    invalidate: () => {
      count++;
    }
  }
};
editor.querySelector = () => bar;
const ctx = vm.createContext({
  CC98RebornDraftNotebook: book,
  localStorage: { getItem: (k) => values.get(k) ?? null },
  window: {
    addEventListener: (k, fn) => {
      handlers[k] = fn;
    }
  },
  document: {
    querySelectorAll: () => [bar],
    querySelector: () => (profileLink ? { getAttribute: () => profileLink } : null)
  },
  hasVisibleCc98GuestLoginEntry: () => guest,
  getRichMarkdownEditor: () => null,
  getNativeEditorDraftPageKey: () => "cc98RebornDraft:v1:edit:77",
  EDITOR_DRAFT_STORAGE_PREFIX: "cc98RebornDraft:v1:",
  nativeNotebookState: () => state
});
vm.runInContext(
  slice("function parseStoredJsonLoose", "function parseJwtPayloadLoose") +
    slice("function normalizeObjectKey", "function normalizeCc98AccountId") +
    slice("const notebookProfileKeys", "function nativeNotebookState"),
  ctx
);
ctx.watchNativeNotebookAccounts();
// Unknown identity does not expose a shared guest book.
assert.equal(ctx.nativeNotebookKeys(editor).manual, undefined);
values.set("current_user", JSON.stringify({ profile: { user_id: 101 } }));
const manualA = book.key("101", "manual");
assert.equal(ctx.nativeNotebookKeys(editor).manual, manualA);
profileLink = "/user/id/101";
assert.equal(ctx.nativeNotebookKeys(editor, true).auto, book.key("101", "edit:77"));
state.content = "A 的未发表草稿";
values.clear();
profileLink = "";
handlers.storage({ key: null });
assert.equal(ctx.nativeNotebookKeys(editor).auto, undefined, "unknown identity suspends access");
values.set("current_user", JSON.stringify({ profile: { user_id: 101 } }));
profileLink = "/user/id/101";
handlers.focus();
assert.equal(
  ctx.nativeNotebookKeys(editor).manual,
  manualA,
  "same account resumes with nonempty text after a transient remount"
);
const previous = count;
values.delete("current_user");
values.set("profile", JSON.stringify({ data: { uid: 102 } }));
handlers.storage({ key: "current_user" });
assert(count > previous, "invalidate the visible old rows on a switch, even before next input");
assert.equal(ctx.nativeNotebookKeys(editor).auto, undefined, "mismatched account signals");
profileLink = "/user/id/102";
handlers.focus();
assert.equal(
  ctx.nativeNotebookKeys(editor).auto,
  undefined,
  "never transfer lingering editor text into the new account"
);
state.content = "";
assert.equal(ctx.nativeNotebookKeys(editor).manual, book.key("102", "manual"));
values.clear();
profileLink = "";
guest = true;
handlers.storage({ key: null });
assert.equal(ctx.nativeNotebookKeys(editor).manual, book.key("guest", "manual"));
values.set("userInfo", "obj-" + JSON.stringify({ profile: { id: 515 } }));
handlers.storage({ key: "userInfo" });
assert.equal(
  ctx.nativeNotebookKeys(editor).manual,
  undefined,
  "do not trust stale UID while logout link is visible"
);
guest = false;
handlers.focus();
assert.equal(ctx.nativeNotebookKeys(editor).manual, book.key("515", "manual"));
console.log(
  "Draft notebook identities: nested UID, cross-tab change, ambiguous owner, confirmed guest and stale editor isolation passed"
);
