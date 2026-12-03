// Styles keep the cascade order from the previous manifest. Vite emits one
// content.css and WXT adds it to the same content_scripts entry as this bundle.
import "../src/theme-tokens.css";
import "../src/ui/icons.css";
import "../src/styles.css";
import "../src/draft-notebook.css";
import "../src/editor-mentions.css";
import "../src/transfer-recipients.css";
import "../src/bulk-gift.css";
import "../src/image-favorites.css";
import "../src/image-favorite-controls.css";
import "../src/image-favorites-picker.css";
import "../src/user-notes.css";
import "../src/topic-search.css";
import "../src/topic-archive.css";
import "../src/topic-live.css";
import "../src/topic-drawer.css";
import "../src/extended-ubb.css";
import "../experiments/question-mark/content.css";
import "../src/interface-styles.css";
import "../src/native-messages.css";
import "../src/onboarding-guide.css";

// Legacy content-script modules. They communicate through globalThis, so the
// import order below is the same order the previous manifest used.
import "../src/forum-route.js";
import "../src/forum-storage.js";
import "../src/ui/install-legacy-globals";
import "../src/ui/install-icons";
import "../src/ui/install-vendor-globals";
import "../src/theme-core.js";
import "../src/interface-style.js";
import "../src/native-messages.js";
import "../src/extended-ubb-core.js";
import "../src/extended-ubb.js";
import "../src/conversation-core.js";
import "../src/conversation.js";
import "../src/topic-search.js";
import "../src/topic-archive.js";
import "../src/topic-live-api.js";
import "../src/topic-live.js";
import "../src/favorite-share-core.js";
import "../src/favorite-share-service.js";
import "../src/favorite-share.js";
import "../src/image-favorites-core.js";
import "../src/image-favorites.js";
import "../src/image-favorite-controls.js";
import "../src/user-notes-core.js";
import "../src/user-notes.js";
import "../src/private-message-pins-core.js";
import "../src/private-message-pins.js";
import "../src/private-message-times.js";
import "../src/content-filter-core.js";
import "../src/content-filter.js";
import "../src/semantic-filter-core.js";
import "../src/semantic-filter.js";
import "../src/new-topics-virtual.js";
import "../src/home-live.js";
import "../src/auto-signin.js";
import "../src/editor-mentions-data.js";
import "../src/transfer-recipients.js";
import "../src/bulk-gift-core.js";
import "../src/bulk-gift-engine.js";
import "../src/bulk-gift-ui.js";
import "../src/editor-mentions.js";
import "../src/extension-frame.js";
import "../src/draft-notebook-ui.js";
import "../src/content.js";
import "../src/onboarding-guide-content.js";
import "../src/onboarding-guide.js";
import "../experiments/question-mark/content.js";

import { CC98_EXCLUDE_MATCHES, CC98_MATCHES } from "../src/extension-matches";

export default defineContentScript({
  matches: CC98_MATCHES,
  excludeMatches: CC98_EXCLUDE_MATCHES,
  runAt: "document_start",
  allFrames: false,
  main() {}
});
