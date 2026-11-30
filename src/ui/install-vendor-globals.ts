import * as KatexModule from "../vendor/katex/katex.min.js";
import * as ShowdownModule from "../vendor/showdown/showdown.min.js";

/**
 * showdown and KaTeX are UMD bundles. Rollup takes their CommonJS branch, so
 * they never reach the browser globals that extended-ubb.js and
 * markup-converter.js read when rendering Markdown and formulas. Only the
 * content script needs them; keeping them out of install-legacy-globals avoids
 * pulling ~350 kB of vendor code into the popup and service worker bundles.
 */
function apiOf(module: unknown): any {
  const value = module as { default?: unknown };
  return value && typeof value === "object" && "default" in value ? value.default : module;
}

const globals = globalThis as unknown as Record<string, unknown>;
globals.showdown = apiOf(ShowdownModule);
globals.katex = apiOf(KatexModule);
