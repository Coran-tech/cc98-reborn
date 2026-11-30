const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { chromium } = require("playwright");
const ts = require("typescript");
const { PNG } = require("pngjs");

// The local mock forum provides the real CC98 React cropper. Only its HTTP/Redux boundaries are replaced.
const native = path.resolve(
  process.env.CC98_NATIVE_FRONTEND || path.join(__dirname, "../../cc98-local-forum/frontend")
);
const extension = path.resolve(process.argv[2] || path.join(__dirname, "../dist/chrome-mv3"));
const screenshotDir = process.env.CC98_AVATAR_SCREENSHOTS;
const origin = "https://www.cc98.org";
function sample(width, height) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      png.data[i] = x % 256;
      png.data[i + 1] = y % 256;
      png.data[i + 2] = 160;
      png.data[i + 3] = 255;
    }
  return PNG.sync.write(png);
}
async function fixture() {
  const tsx = await fs.readFile(
    path.join(native, "Components/UserCenter/ConfigAvatar.tsx"),
    "utf8"
  );
  const component = ts.transpileModule(tsx, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2018
    }
  }).outputText;
  const boot = `(()=>{const exports={};const utility={getMyInfo:()=>({}),getToken:async()=>"fixture-only",cc98Fetch:(url,options)=>fetch("/offline"+url,options)};const require=name=>{if(name==="react")return window.React;if(name==="react-redux")return {connect:()=>C=>C};if(name.endsWith("/Utility"))return utility;if(name==="../../AsyncActions/UserCenter")return {refreshCurrentUserInfo:()=>{}};throw Error("Unexpected native import: "+name);};${component}
  ReactDOM.render(React.createElement(exports.default,{userInfo:{portraitUrl:"/fixture/portrait.png"},refreshUserInfo:()=>{}}),document.getElementById("avatar-host"));})();`;
  const markup =
    '<div class="user-center-config"><div id="avatar-host"></div><hr><div class="config-submit"><h2>提交修改</h2><div class="config-buttons"><button type="button" class="config-submit-button" onclick="window.profileSubmits++">提交</button><button type="button">重置</button></div></div></div>';
  const template = (
    await fs.readFile(path.join(__dirname, "user-settings-page.html"), "utf8")
  ).split("  <script>")[0];
  const html =
    template.replace(/<section class="user-center-exact">.*?<\/section>/, markup) +
    '<script src="/fixture/react.js"></script><script src="/fixture/dom.js"></script><script>window.profileSubmits=0;</script><script src="/fixture/native-avatar.js"></script></body></html>';
  return { boot, html };
}

async function test(context, worker, style, width) {
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [],
    problems = [],
    writes = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/offline/")) writes.push(r.method() + " " + u.pathname);
  });
  try {
    await page.setViewportSize({ width, height: 900 });
    await worker.evaluate(
      (themeStyle) =>
        chrome.storage.local.set({
          cc98ComfortSettings: { enabled: true, rebuildUi: true, themeStyle, themeMode: "light" },
          "cc98RebornOpenIdBinding:v1": {
            bound: true,
            userId: "12345",
            userName: "测试用户",
            boundAt: 42
          },
          "cc98RebornUpdateStatus:v1": { ok: true, checkedAt: Date.now() }
        }),
      style
    );
    await page.goto(origin + "/usercenter/config");
    const app = page.locator("#cc98-comfort-app"),
      block = app.locator(".user-center-config-avatar");
    const crop = block.locator(".user-center-config-avatar-preview"),
      input = block.locator("input[type=file]"),
      picker = block.locator("label[for=uploadAvatar]"),
      submit = block.locator(".config-submit-button"),
      region = crop.locator("#selector");
    await picker.waitFor();
    await page.locator(`html[data-cc98-comfort-style="${style}"]`).waitFor({ state: "attached" });
    async function snap(phase) {
      if (!screenshotDir) return;
      await fs.mkdir(screenshotDir, { recursive: true });
      await block.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(screenshotDir, [style, width, phase].join("-") + ".png")
      });
    }
    const hidden = async (stage) => {
      await page
        .waitForFunction(
          () => {
            const block = document.querySelector("#cc98-comfort-app .user-center-config-avatar");
            return (
              block &&
              !block.querySelector(".user-center-config-avatar-preview").checkVisibility() &&
              !block.querySelector(".config-submit-button").checkVisibility()
            );
          },
          null,
          { timeout: 800 }
        )
        .catch(() => {});
      if ((await crop.isVisible()) || (await submit.isVisible()))
        problems.push(stage + ": crop or avatar submit remains visible");
    };
    await hidden("initial");
    const cancelPicker = async () => {
      const pending = page.waitForEvent("filechooser");
      await picker.click();
      const chooser = await pending;
      // Playwright intercepts the OS picker. Dismissal dispatches cancel, not change with a fake empty FileList.
      await (await chooser.element()).dispatchEvent("cancel");
    };
    await cancelPicker();
    await hidden("cancelled");
    const makeFile = (name, size) => ({ name, mimeType: "image/png", buffer: sample(...size) });
    await input.setInputFiles(makeFile("small.png", [32, 32]));
    await block.getByText("图片至少为 160*160", { exact: true }).waitFor();
    await hidden("rejected small image");
    await input.setInputFiles({
      name: "broken.png",
      mimeType: "image/png",
      buffer: Buffer.from("not a png")
    });
    await block.getByText("无法读取这张图片，请重新选择。", { exact: true }).waitFor();
    await hidden("undecodable image");
    await input.setInputFiles(makeFile("crop.png", [440, 260]));
    await block.getByText("请选择要显示的区域", { exact: true }).waitFor();
    await region.waitFor();
    await submit.waitFor();
    await cancelPicker();
    assert(
      await region.isVisible(),
      "cancelling a replacement picker should preserve the valid crop"
    );
    await snap("crop");
    const geometry = await block.evaluate((b) => {
      const p = b.querySelector(".user-center-config-avatar-preview"),
        canvas = p.querySelector("canvas:not(#newAvatar)"),
        bb = b.getBoundingClientRect(),
        r = p.getBoundingClientRect();
      return {
        blockWidth: bb.width,
        pageWidth: document.documentElement.scrollWidth,
        right: r.right,
        stageW: r.width,
        stageH: r.height,
        scrollW: p.scrollWidth,
        scrollH: p.scrollHeight,
        imageHeight: canvas.getBoundingClientRect().height,
        imageWidth: canvas.getBoundingClientRect().width
      };
    });
    if (
      geometry.stageH > geometry.imageHeight + 140 ||
      geometry.scrollH > geometry.imageHeight + 180
    )
      problems.push("oversized crop area " + JSON.stringify(geometry));
    if (geometry.right > width + 1 || geometry.pageWidth > width + 1)
      problems.push("horizontal page overflow " + JSON.stringify(geometry));
    await region.scrollIntoViewIfNeeded();
    const coords = () =>
      region.evaluate((el) => ({
        x: parseFloat(el.style.left),
        y: parseFloat(el.style.top),
        size: parseFloat(el.style.width)
      }));
    const before = await coords(),
      hit = await region.boundingBox();
    await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2);
    await page.mouse.down();
    await page.mouse.move(hit.x + hit.width / 2 + 16, hit.y + hit.height / 2 + 13, { steps: 4 });
    await page.mouse.up();
    const after = await coords(),
      moved = await region.boundingBox();
    if (Math.abs(moved.x - hit.x - 16) > 2 || Math.abs(moved.y - hit.y - 13) > 2)
      problems.push(
        "crop failed to follow pointer delta " + JSON.stringify({ before, after, hit, moved })
      );
    await region.press("ArrowRight");
    if ((await coords()).x <= after.x) problems.push("keyboard failed to move selection");
    const handle = crop.locator("#resize");
    await handle.scrollIntoViewIfNeeded();
    const h = await handle.boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 12, h.y + h.height / 2 + 12, { steps: 4 });
    await page.mouse.up();
    const resized = await coords();
    if (resized.size === after.size) problems.push("resize handle did not resize");
    await handle.press("ArrowRight");
    const selection = await coords();
    if (selection.size <= resized.size) problems.push("keyboard failed to resize");
    const posted = page.waitForRequest(
      (r) => r.url() === origin + "/offline/file/portrait" && r.method() === "POST"
    );
    const change = page.waitForRequest(
      (r) => r.url() === origin + "/offline/me/portrait" && r.method() === "PUT"
    );
    await submit.click();
    const [post, put] = await Promise.all([posted, change]);
    // Decode the actual multipart payload produced by native canvas.toBlob.
    const form = await new Response(post.postDataBuffer(), {
      headers: { "content-type": post.headers()["content-type"] }
    }).formData();
    const png = PNG.sync.read(Buffer.from(await form.get("files").arrayBuffer()));
    assert.equal(png.width, Math.floor(selection.size));
    assert.equal(png.height, png.width);
    // A fractional native crop coordinate is sampled by canvas with bilinear filtering.
    const firstPixel = [...png.data.slice(0, 4)];
    assert.ok(
      Math.abs(firstPixel[0] - (selection.x % 256)) <= 1 &&
        Math.abs(firstPixel[1] - (selection.y % 256)) <= 1 &&
        firstPixel[2] === 160 &&
        firstPixel[3] === 255,
      "posted PNG must match the selection, not the full image"
    );
    assert.equal(put.postDataJSON(), origin + "/fixture/saved.png");
    await block.getByText("修改成功", { exact: true }).waitFor();
    assert.equal(
      await block.locator(":scope > img").getAttribute("src"),
      origin + "/fixture/saved.png"
    );
    await hidden("success");
    await snap("saved");
    assert.ok(
      (await block.innerText()).includes("修改成功") &&
        !(await block.innerText()).includes("无法读取这张图片"),
      "saving a valid crop must show success without a stale decode error"
    );
    const choose = block.locator("#chooseDefaultAvatar"),
      preset = block.locator('img[role="button"][src*="default_avatar_boy.png"]');
    await choose.click();
    await preset.waitFor();
    await snap("presets");
    await choose.click();
    await preset.waitFor({ state: "hidden" });
    await choose.click();
    await preset.waitFor();
    const next = page.waitForRequest(
      (r) => r.url() === origin + "/offline/me/portrait" && r.method() === "PUT"
    );
    await preset.press("Enter");
    const picked = await next;
    assert.ok(picked.postDataJSON().endsWith("/static/images/default_avatar_boy.png"));
    await preset.waitFor({ state: "hidden" });
    assert.equal(
      await page.evaluate(() => window.profileSubmits),
      0,
      "avatar submission must not submit profile"
    );
    assert.deepEqual(writes, [
      "POST /offline/file/portrait",
      "PUT /offline/me/portrait",
      "PUT /offline/me/portrait"
    ]);
    if (errors.length) problems.push(...errors);
    return problems.map((s) => style + " " + width + ": " + s);
  } catch (e) {
    throw new Error(
      [
        style,
        width,
        e.message,
        ...errors,
        "Native host: " + (await page.locator("#avatar-host").allTextContents())
      ].join("\n"),
      { cause: e }
    );
  } finally {
    await page.close();
  }
}

async function main() {
  const { html, boot } = await fixture();
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      `--load-extension=${extension}`,
      `--disable-extensions-except=${extension}`
    ]
  });
  try {
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await context.setOffline(true);
    await context.addInitScript(() => {
      if (location.origin === "https://www.cc98.org")
        localStorage.setItem("userInfo", "obj-" + JSON.stringify({ id: 12345, name: "测试用户" }));
    });
    await context.route("**/*", (r) => {
      const { origin: host, pathname, protocol } = new URL(r.request().url());
      if (protocol === "chrome-extension:") return r.continue();
      if (host !== origin) return r.abort();
      switch (pathname) {
        case "/usercenter/config":
          return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
        case "/fixture/native-avatar.js":
          return r.fulfill({ contentType: "application/javascript", body: boot });
        case "/fixture/react.js":
          return r.fulfill({
            path: path.join(native, "node_modules/react/umd/react.production.min.js")
          });
        case "/fixture/dom.js":
          return r.fulfill({
            path: path.join(native, "node_modules/react-dom/umd/react-dom.production.min.js")
          });
        case "/tests/fixtures/native-forum.css":
          return r.fulfill({ path: path.join(__dirname, "fixtures/native-forum.css") });
        case "/offline/file/portrait":
          return r.fulfill({ json: [origin + "/fixture/saved.png"] });
        case "/offline/me/portrait":
          return r.fulfill({ status: 200, body: "" });
        case "/fixture/portrait.png":
        case "/fixture/saved.png":
          return r.fulfill({ contentType: "image/png", body: sample(160, 160) });
        default:
          if (/^\/static\/images\/default_avatar_(?:boy|girl)\d?\.(png|jpg)$/.test(pathname))
            return r.fulfill({
              path: path.join(native, "dist/static/images", path.basename(pathname))
            });
          return r.abort();
      }
    });
    const problems = [];
    for (const [style, width] of [
      ["modern", 1280],
      ["ascii", 390],
      ["modern", 390],
      ["ascii", 1280]
    ])
      problems.push(...(await test(context, worker, style, width)));
    assert.deepEqual(problems, []);
    console.log(
      "Native ConfigAvatar: cancel, invalid files, drag, resize and independent upload passed in both themes at both widths."
    );
  } finally {
    await context.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
