#!/usr/bin/env node
/**
 * Standalone Wi-Fi bridge, for when the app is not served by Vite on this machine
 * (e.g. a deployed build). Listens on 127.0.0.1 only.
 *
 *   node tools/wifi-bridge/server.mjs [--port 8765] [--file wifi-scans.csv] [--allow-origin https://your-app.example]
 */
import { createServer } from "node:http";
import { createWifiBridge } from "./bridge.mjs";

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
const origins = process.argv.flatMap((a, i) => (a === "--allow-origin" ? [process.argv[i + 1]] : []));
const port = Number(arg("--port", "8765"));
const bridge = createWifiBridge({ file: arg("--file", "wifi-scans.csv"), allowOrigins: origins });
createServer((req, res) => bridge.handle(req, res, () => { res.writeHead(404); res.end(); }))
  .listen(port, "127.0.0.1", () => console.log(`SPECTRA-6G Wi-Fi bridge on http://127.0.0.1:${port}/wifi-bridge/status (Ctrl+C to stop)`));
