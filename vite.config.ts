import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
import type { Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createWifiBridge } from "./tools/wifi-bridge/bridge.mjs";

/** Serves the local Wi-Fi bridge at /wifi-bridge/* from `vite` and `vite preview` (this machine only). */
function wifiBridge(): Plugin {
  const fixtureDir = process.env.SPECTRA_WIFI_FIXTURE || undefined;
  const bridge = createWifiBridge({ file: process.env.SPECTRA_WIFI_FILE || "wifi-scans.csv", fixtureDir, minIntervalSec: fixtureDir ? 2 : 60 });
  const mw = (req: IncomingMessage, res: ServerResponse, next: () => void) => { void bridge.handle(req, res, next); };
  return { name: "spectra-wifi-bridge", configureServer: (s) => { s.middlewares.use(mw); }, configurePreviewServer: (s) => { s.middlewares.use(mw); } };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), wifiBridge()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  worker: { format: "es" },
  test: { environment: "jsdom", include: ["tests/unit/**/*.test.ts"] },
} as never);
