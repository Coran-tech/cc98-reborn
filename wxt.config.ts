import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";
import baseManifest from "./manifest.json";
import { CC98_EXCLUDE_MATCHES, CC98_MATCHES } from "./src/extension-matches";

// The legacy manifest stays the source of truth for permissions, host access,
// icons and web-accessible resources. Entrypoints replace content_scripts, the
// background worker and the popup, so those fields are dropped or adapted here.
const {
  content_scripts: _contentScripts,
  background: _background,
  action: baseAction,
  web_accessible_resources: baseResources,
  ...manifest
} = baseManifest;
const { default_popup: _defaultPopup, ...action } = baseAction;
const webAccessibleResources = baseResources.map((entry) => ({
  ...entry,
  resources: entry.resources.map((resource) =>
    resource === "popup/popup.html" ? "popup.html" : resource
  )
}));
const githubUpdateHosts = new Set([
  "https://api.github.com/repos/Coran-tech/cc98-reborn/releases*",
  "https://github.com/Coran-tech/cc98-reborn/releases/*",
  "https://gh-proxy.com/*"
]);
const chromeStoreBuild = process.env.CC98_CHROME_STORE_BUILD === "1";

export default defineConfig({
  srcDir: ".",
  entrypointsDir: "entrypoints",
  outDir: "dist",
  outDirTemplate: chromeStoreBuild ? "{{browser}}-mv{{manifestVersion}}-chrome-store" : undefined,
  modules: ["@wxt-dev/module-react"],
  // scripts/dev/local-browser.mjs opens Playwright's Chromium itself; keep WXT
  // from trying to launch a second browser when web-ext happens to be installed.
  webExt: { disabled: true },
  manifest: ({ browser }) => {
    const shared = {
      ...manifest,
      action,
      web_accessible_resources: webAccessibleResources,
      minimum_chrome_version: "116"
    };
    if (!chromeStoreBuild) return shared;
    if (browser !== "chrome") throw new Error("The store build targets Chrome only.");
    // Store builds never check GitHub for updates. The missing API host
    // permission also gates the updater in the service worker.
    const { version_name: _versionName, ...store } = shared as typeof shared & {
      version_name?: string;
    };
    return {
      ...store,
      host_permissions: store.host_permissions.filter((host) => !githubUpdateHosts.has(host))
    };
  },
  vite: () => ({
    plugins: [tailwindcss()],
    build: {
      // Keep emitted chunk names readable for the manifest check and for
      // debugging a locally loaded extension.
      rollupOptions: {
        output: {
          // KaTeX's regex classes end at U+FFFF. Vite 8's Rolldown emitter
          // writes the raw noncharacter by default, which Chromium rejects;
          // ASCII output keeps it as an escape sequence.
          charset: "ascii",
          chunkFileNames: "chunks/[name]-[hash].js",
          entryFileNames: "entrypoints/[name].js"
        }
      }
    }
  }),
  hooks: {
    "build:manifestGenerated": (_wxt, generated) => {
      generated.content_scripts ??= [];
      const forum = {
        matches: CC98_MATCHES,
        exclude_matches: CC98_EXCLUDE_MATCHES
      };
      generated.content_scripts.push(
        // Keep Chromium's extension ID substitution out of Vite's CSS bundling.
        {
          ...forum,
          run_at: "document_start",
          css: ["assets/fonts/outfit/font-face.css", "assets/fonts/source-han-sans/font-face.css"]
        },
        // Keep KaTeX font URLs relative instead of inlining ~2 MB into the bundle.
        { ...forum, css: ["src/vendor/katex/katex.min.css"] }
      );
    }
  }
});
