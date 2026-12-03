import process from "node:process";
import { build } from "wxt";

// Keep WXT/Vite in production mode even though the distribution channel differs.
process.env.CC98_CHROME_STORE_BUILD = "1";
await build({ mode: "production" });
