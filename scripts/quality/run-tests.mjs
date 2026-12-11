import { spawnSync } from "node:child_process";

// Keep unit and in-process integration checks here. Browser integration suites stay
// opt-in: they use the separately maintained local forum, not a live account.
const tests = [
  "tests/page-submit-monitor.test.js",
  "tests/openid-refresh.test.js",
  "tests/extension-security.test.js",
  "tests/security-watermark.test.js",
  "tests/extended-ubb-core.test.js",
  "tests/question-mark-integration.test.js",
  "tests/conversation-core.test.js",
  "tests/icons.test.js",
  "tests/media-resource-url.test.js",
  "tests/favorite-share-core.test.js",
  "tests/favorite-share-service.test.js",
  "tests/user-notes-core.test.js",
  "tests/image-favorites-core.test.cjs",
  "tests/settings-backup-core.test.js",
  "tests/collection-backup-core.test.cjs",
  "tests/site-backup-core.test.js",
  "tests/draft-notebook-core.test.cjs",
  "tests/draft-notebook-identity.test.cjs",
  "tests/theme-core.test.js",
  "tests/content-filter-core.test.js",
  "tests/title-filter.test.js",
  "tests/semantic-client.test.js",
  "tests/semantic-filter-core.test.js",
  "tests/semantic-background.test.js",
  "tests/semantic-filter.test.js",
  "tests/topic-live-api.test.js",
  "tests/home-live-core.test.cjs",
  "tests/auto-signin.test.cjs",
  "tests/bulk-gift-core.test.cjs",
  "tests/bulk-gift-engine.test.cjs",
  "tests/editor-mentions-data.test.cjs",
  "tests/editor-mentions-session.test.cjs",
  "tests/editor-gradient-color.test.cjs",
  "tests/editor-gradient-wheel.test.cjs",
  "tests/editor-gradient-wheel-gamut.test.cjs",
  "tests/editor-gradient-curves.test.cjs",
  "tests/forum-route.test.cjs",
  "tests/home-rank-identity.test.cjs",
  "tests/quality-tooling.test.mjs"
];
for (const file of tests) {
  console.log(`\n--- ${file} ---`);
  const result = spawnSync(process.execPath, [file], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`\nPassed ${tests.length} offline test programs.`);
