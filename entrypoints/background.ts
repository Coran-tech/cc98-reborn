// Legacy background modules. `importScripts()` cannot run inside a bundled
// module service worker, so their load order moves here.
import "../src/forum-route.js";
import "../src/ui/install-legacy-globals";
import "../src/semantic-client.js";
import "../src/semantic-filter-core.js";
import * as SemanticBackground from "../src/semantic-background.js";
import "../src/topic-archive-store.js";
import "../src/image-favorites-core.js";
import * as ImageFavoritesStore from "../src/image-favorites-store.js";
import "../experiments/question-mark/admin-key-store.js";
import "../experiments/question-mark/background.js";
import "../src/background.js";

// Only the service worker should start the semantic background; the shared
// bridge omits it so the popup does not register a second instance.
const semanticBackground =
  (SemanticBackground as { default?: unknown }).default ?? SemanticBackground;
const semanticBackgroundUsable =
  typeof semanticBackground === "function" ||
  (typeof semanticBackground === "object" &&
    semanticBackground !== null &&
    Object.keys(semanticBackground).length > 0);
if (semanticBackgroundUsable) {
  (globalThis as unknown as Record<string, unknown>).CC98RebornSemanticBackground =
    semanticBackground;
}

// The bundled UMD exports a factory; classic scripts already install the store.
// Keep one instance in the worker so writes for each account share the same queue.
const imageFavoritesStore =
  (ImageFavoritesStore as { default?: typeof ImageFavoritesStore }).default ?? ImageFavoritesStore;
if (typeof imageFavoritesStore.createStore === "function") {
  (globalThis as unknown as Record<string, unknown>).CC98RebornImageFavoritesStore =
    imageFavoritesStore.createStore();
}

export default defineBackground(() => {});
