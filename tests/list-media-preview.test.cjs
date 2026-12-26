// Exercise the viewer-only transformation, including off-screen virtual records.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../src/content.js"), "utf8");
const file = "https://file.cc98.org";
const gateway = "https://webvpn.zju.edu.cn";
const mount = gateway + "/https/mockFile";
const original = file + "/v4-upload/d/photo.jpg?x=2#test";
const thumb = file + "/v4-upload/t/photo.jpg?x=2#test";
const link = {
  removeAttribute(name) {
    delete this[name];
  }
};
const ctx = {
  URL,
  location: new URL(gateway + "/https/forum/newTopics"),
  getWebVpnProxyPrefixFromUrl(src) {
    return src.split("/v4-upload/")[0];
  },
  getCurrentWebVpnFileResourcePrefix: () => mount,
  getCc98RoutePathFromHref: (href) => new URL(href).pathname,
  buildCc98RouteHref: (route) => gateway + "/https/forum" + route,
  imageViewerItems: [
    { src: thumb, sourceHref: "https://www.cc98.org/topic/119/1", sourceTitle: "主题一" },
    { src: thumb, sourceHref: "https://www.cc98.org/topic/120/1", sourceTitle: "主题二" }
  ],
  imageViewerIndex: 0,
  updateImageViewerSource() {
    ctx.syncListViewerSource(link, ctx.imageViewerItems[ctx.imageViewerIndex]);
  }
};
vm.runInNewContext(
  source.slice(
    source.indexOf("function getListViewerOriginal("),
    source.indexOf("function updateImageViewerSource(")
  ),
  ctx
);
const resolve = ctx.getListViewerOriginal;
assert.equal(resolve(thumb), original);
for (const sub of ["thumbnail/", "thumbnail/earlier/"]) {
  assert.equal(resolve(file + "/v2-upload/" + sub + "foo.jpg"), file + "/v2-upload/foo.jpg");
}
assert.equal(resolve(mount + "/v4-upload/t/test.jpg"), mount + "/v4-upload/d/test.jpg");
for (const url of [
  gateway + "/https/other/v4-upload/t/demo.jpg",
  "https://other.test/v4-upload/t/a.png",
  file + "/unrelated?u=/v4-upload/t/a.png",
  file + "/v4-upload/p/demo.jpg"
]) {
  assert.equal(resolve(url), url);
}
ctx.updateImageViewerSource();
assert.equal(link.href, gateway + "/https/forum/topic/119/1");
assert.equal(ctx.imageViewerItems[1].src, thumb);
ctx.imageViewerIndex = 1;
ctx.updateImageViewerSource();
assert.equal(link.href, gateway + "/https/forum/topic/120/1");
assert.match(link.textContent, /主题二/);
const image = { isConnected: true, src: original };
ctx.onListViewerError({ currentTarget: image });
assert.equal(ctx.imageViewerItems[1].src, thumb);
assert.equal(ctx.imageViewerItems[0].src, original);
assert.match(link.textContent, /缩略图/);
ctx.updateImageViewerSource();
assert.equal(ctx.imageViewerItems[1].src, thumb);
console.log("List media: CC98 and WebVPN originals, per-slide topic, one-time fallback passed.");
