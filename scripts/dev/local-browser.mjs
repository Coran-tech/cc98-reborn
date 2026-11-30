import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Local loop for manual testing:
//
//   node scripts/dev/local-browser.mjs               watch build + Chromium (dev)
//   node scripts/dev/local-browser.mjs --production  production build + Chromium
//   node scripts/dev/local-browser.mjs --check       headless load check, then exit
//
// The browser always comes from Playwright's Chromium. Chrome 137+ ignores
// --load-extension in official builds, so it cannot load the unpacked build
// this way.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const flags = new Set(process.argv.slice(2));
const production = flags.has("--production") || flags.has("--prod");
const check = flags.has("--check");
const headless = check || flags.has("--headless");
const extensionDir = path.join(root, "dist", production ? "chrome-mv3" : "chrome-mv3-dev");
const profileDir = path.resolve(process.env.CC98_DEV_PROFILE || defaultProfileDir());
const startUrl = process.env.CC98_DEV_URL || "https://www.cc98.org/";
const wxtBin = path.join(root, "node_modules", "wxt", "bin", "wxt.mjs");

let devServer = null;
let context = null;
let closing = false;

function log(message) {
  process.stdout.write(`[dev] ${message}\n`);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function defaultProfileDir() {
  if (process.platform === "win32") {
    return path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "cc98-reborn",
      "dev-profile"
    );
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "cc98-reborn", "dev-profile");
  }
  return path.join(
    process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"),
    "cc98-reborn",
    "dev-profile"
  );
}

function chromiumExecutable() {
  const executable = path.resolve(
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath()
  );
  if (!existsSync(executable)) {
    throw new Error(
      `找不到 Playwright Chromium：${executable}\n` +
        "请先运行：pnpm exec playwright install chromium"
    );
  }
  return executable;
}

function freshOutput() {
  try {
    rmSync(extensionDir, { recursive: true, force: true });
  } catch (error) {
    throw new Error(`无法清理 ${extensionDir}，请关闭正在使用它的浏览器后重试：${error.message}`, {
      cause: error
    });
  }
}

function startDevServer() {
  if (!existsSync(wxtBin)) throw new Error(`找不到 WXT：${wxtBin}\n请先运行：pnpm install`);
  freshOutput();
  log("启动 WXT 开发服务器…");
  devServer = spawn(process.execPath, [wxtBin], {
    cwd: root,
    env: process.env,
    stdio: ["inherit", "pipe", "pipe"]
  });
  devServer.stdout.on("data", (chunk) => process.stdout.write(chunk));
  devServer.stderr.on("data", (chunk) => process.stderr.write(chunk));
  devServer.on("exit", (code) => {
    if (closing) return;
    log(`WXT 已退出（code ${code ?? "unknown"}）。`);
    void shutdown(code ?? 1);
  });
}

async function buildProduction() {
  if (!existsSync(wxtBin)) throw new Error(`找不到 WXT：${wxtBin}\n请先运行：pnpm install`);
  freshOutput();
  log("执行生产构建…");
  await new Promise((resolve, reject) => {
    const build = spawn(process.execPath, [wxtBin, "build"], {
      cwd: root,
      env: process.env,
      stdio: "inherit"
    });
    build.on("error", reject);
    build.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`生产构建失败（code ${code ?? "unknown"}）`));
    });
  });
}

async function waitForBuild() {
  const manifestPath = path.join(extensionDir, "manifest.json");
  const deadline = Date.now() + 180_000;
  log("等待首次构建完成（首次可能约一分钟）…");
  while (Date.now() < deadline) {
    if (devServer?.exitCode !== null) {
      throw new Error("WXT 在构建完成前退出，请查看上面的输出。");
    }
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
        const files = [manifest.background?.service_worker, manifest.action?.default_popup].filter(
          Boolean
        );
        if (files.length && files.every((file) => existsSync(path.join(extensionDir, file)))) {
          log(`构建完成：${path.relative(root, extensionDir)}`);
          return manifest;
        }
      } catch {
        // The manifest is still being written; retry.
      }
    }
    await delay(250);
  }
  throw new Error(`等待构建超时：${extensionDir}`);
}

async function waitForBackgroundWorker() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const worker = context
      .serviceWorkers()
      .find((candidate) => candidate.url().startsWith("chrome-extension://"));
    if (worker) return worker;
    await delay(200);
  }
  throw new Error(
    "扩展的 service worker 没有启动。请确认没有其他程序占用开发配置，并查看 Chromium 的扩展页面。"
  );
}

async function waitForDevContentScripts(worker, required) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const count = await worker
      .evaluate(
        async () => (await globalThis.chrome.scripting.getRegisteredContentScripts()).length
      )
      .catch(() => 0);
    if (count > 0) {
      log(`开发内容脚本已注册（${count} 个）。`);
      return true;
    }
    await delay(200);
  }
  if (required) {
    throw new Error("开发内容脚本没有注册；后台可能未连接到 WXT 开发服务器。");
  }
  log("警告：未检测到动态注册的内容脚本，打开页面后可能需要手动刷新。");
  return false;
}

async function checkPopup(extensionId) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`chrome-extension://${extensionId}/popup.html`, {
    waitUntil: "domcontentloaded",
    timeout: 15_000
  });
  try {
    await page.locator("#enabled").waitFor({ state: "visible", timeout: 15_000 });
  } catch (error) {
    const screenshot = path.join(root, "outputs", "dev-popup-failure.png");
    mkdirSync(path.dirname(screenshot), { recursive: true });
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    const details = errors.length ? `\n页面错误：\n${errors.join("\n")}` : "";
    throw new Error(`设置弹窗没有渲染（截图：${screenshot}）${details}`, { cause: error });
  }
  await page.close();
}

async function launch() {
  mkdirSync(profileDir, { recursive: true });
  log(`启动 Chromium（${headless ? "无界面" : "有界面"}），配置目录：${profileDir}`);
  context = await chromium.launchPersistentContext(profileDir, {
    executablePath: chromiumExecutable(),
    headless,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1440,1000"
    ],
    viewport: null
  });
  context.on("close", () => {
    if (closing) return;
    log("浏览器已关闭。");
    void shutdown(0);
  });

  const worker = await waitForBackgroundWorker();
  const extensionId = new URL(worker.url()).host;
  log(`扩展已加载：${extensionId}`);

  const semanticBackground = await worker.evaluate(
    () => typeof globalThis.CC98RebornSemanticBackground?.handle === "function"
  );
  if (!semanticBackground) {
    throw new Error("语义后台桥接没有挂载到 service worker；请检查 background 入口。");
  }
  log("语义后台桥接已挂载。");

  if (!production) await waitForDevContentScripts(worker, check);

  if (check) {
    await checkPopup(extensionId);
    log("本地加载检查通过。");
    await shutdown(0);
    return;
  }

  const page = await context.newPage();
  try {
    await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    log(`已打开 ${startUrl}`);
  } catch (error) {
    log(`打开 ${startUrl} 失败：${error.message}`);
  }
  for (const other of context.pages()) {
    if (other !== page && other.url() === "about:blank") await other.close().catch(() => {});
  }
  log("修改源码后会自动重新构建并重载；关闭浏览器或按 Ctrl+C 结束。");
}

async function shutdown(code) {
  if (closing) return;
  closing = true;
  if (context) {
    await Promise.race([context.close().catch(() => {}), delay(3000)]);
  }
  if (devServer && devServer.exitCode === null) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(devServer.pid), "/T", "/F"], {
        stdio: "ignore"
      });
    } else {
      devServer.kill("SIGTERM");
    }
  }
  process.exit(code);
}

process.on("SIGINT", () => {
  log("收到 Ctrl+C，正在退出…");
  void shutdown(0);
});
process.on("SIGTERM", () => void shutdown(0));

async function main() {
  chromiumExecutable();
  if (production) {
    await buildProduction();
  } else {
    startDevServer();
    await waitForBuild();
  }
  await launch();
}

main().catch(async (error) => {
  process.stderr.write(`[dev] ${error.message}\n`);
  await shutdown(1);
});
