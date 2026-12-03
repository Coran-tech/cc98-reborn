import { createRoot } from "react-dom/client";
import App from "./App";
import "../../src/forum-route.js";
import "../../src/extension-frame.js";
import "./styles.css";

const extensionFrame = (
  globalThis as unknown as {
    CC98RebornExtensionFrame?: {
      trustedAncestors: (origins: ArrayLike<string>, extensionOrigin: string) => boolean;
    };
  }
).CC98RebornExtensionFrame;
const extensionOrigin = new URL(chrome.runtime.getURL("/")).origin;
const frameAllowed =
  extensionFrame?.trustedAncestors(location.ancestorOrigins, extensionOrigin) === true;

if (!frameAllowed) {
  document.body.replaceChildren(
    Object.assign(document.createElement("p"), {
      textContent: "此页面只能由 CC98 Reborn 自己打开。"
    })
  );
} else {
  const embedded = new URLSearchParams(location.search).get("embedded") === "1";
  document.documentElement.classList.toggle("cc98-reborn-embedded", embedded);
  document.documentElement.classList.toggle(
    "cc98-reborn-standalone",
    window.top === window && new URLSearchParams(location.search).has("forum")
  );
  createRoot(document.getElementById("root")!).render(<App />);
}
