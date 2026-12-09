/**
 * SPECTRA-6G Wi-Fi bridge (Linux).
 *
 * Browsers cannot read Wi-Fi, so this runs next to the app (inside the Vite dev/preview server,
 * or standalone via server.mjs) and reads the machine's own Wi-Fi with `iw` / `nmcli`:
 * the connected network, nearby access points and a gateway ping. Collection starts only when
 * the user clicks Connect in the app, then continues on a timer while the server runs, appending
 * to a local CSV (same format as public/tools/wifi-collector.sh). The app pulls rows from it.
 *
 * Fixed commands only (execFile, no shell, no user input in arguments). Answers loopback
 * requests only, and cross-origin requests only from allowed origins.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const HEADER = "timestamp,interface,bssid,ssid,freq_mhz,signal_dbm,channel_util_255,station_count,connected,gateway_rtt_ms,gateway_loss_percent,channel_width_mhz";
const OLD_HEADER = HEADER.slice(0, HEADER.lastIndexOf(","));
const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

/** Parse `iw dev <if> scan dump`. */
export function parseIwDump(text) {
  const out = [];
  let cur = null;
  for (const line of text.split("\n")) {
    const bss = /^BSS ([0-9a-fA-F:]{17})/.exec(line);
    if (bss) { cur = { bssid: bss[1].toLowerCase(), ssid: "", freq: null, signal: null, util255: null, stations: null, widthMHz: null, ht: null, htAny: false, htOffset: false, vht: null, vhtSeg2: 0 }; out.push(cur); continue; }
    if (!cur) continue;
    let m;
    if ((m = /^\tfreq: ([0-9.]+)/.exec(line))) cur.freq = Math.round(Number(m[1]));
    else if ((m = /^\tsignal: (-?[0-9.]+) dBm/.exec(line))) cur.signal = Number(m[1]);
    else if ((m = /^\tSSID: ?(.*)$/.exec(line))) cur.ssid = m[1];
    else if ((m = /\* station count: (\d+)/.exec(line))) cur.stations = Number(m[1]);
    else if ((m = /\* channel utilisation: (\d+)\/255/.exec(line))) cur.util255 = Number(m[1]);
    else if (/^\tHT operation:/.test(line)) cur.ht = true;
    else if ((m = /\* secondary channel offset: (\S+)/.exec(line))) cur.htOffset = m[1] === "above" || m[1] === "below";
    else if ((m = /\* STA channel width: (\S+)/.exec(line))) cur.htAny = m[1] === "any";
    else if ((m = /^\t\t \* channel width: (\d)/.exec(line))) cur.vht = Number(m[1]);
    else if ((m = /\* center freq segment 2: (\d+)/.exec(line))) cur.vhtSeg2 = Number(m[1]);
  }
  for (const r of out) r.widthMHz = channelWidth(r);
  return out.filter((r) => MAC.test(r.bssid) && r.freq);
}

/**
 * Operating channel width as the AP advertises it (HT / VHT operation elements).
 * VHT: 1 = 80 MHz (160 when a second centre segment is set), 2 = 160, 3 = 80+80.
 * HT only: 40 MHz with a secondary channel and "any" width, else 20. Neither element: unknown (null).
 */
function channelWidth(r) {
  if (r.vht === 1) return r.vhtSeg2 > 0 ? 160 : 80;
  if (r.vht === 2 || r.vht === 3) return 160;
  if (r.ht) return r.htAny && r.htOffset ? 40 : 20;
  return null;
}

/** Parse `iw dev <if> link`. */
export function parseLink(text) {
  const m = /^Connected to ([0-9a-fA-F:]{17})/m.exec(text);
  if (!m) return null;
  const g = (re) => re.exec(text)?.[1] ?? null;
  return { bssid: m[1].toLowerCase(), ssid: g(/^\s*SSID: (.*)$/m) ?? "", freq: Number(g(/^\s*freq: ([0-9.]+)/m)) || null, signal: Number(g(/^\s*signal: (-?[0-9.]+) dBm/m)) || null, txBitrateMbps: Number(g(/^\s*tx bitrate: ([0-9.]+) MBit/m)) || null };
}

/** Parse `ping -q` summary. */
export function parsePing(text) {
  const loss = /([0-9.]+)% packet loss/.exec(text);
  const rtt = /= [0-9.]+\/([0-9.]+)\//.exec(text);
  return { loss: loss ? Number(loss[1]) : null, rtt: rtt ? Number(rtt[1]) : null };
}

const csvCell = (s) => `"${String(s).replace(/"/g, '""')}"`;
export function toCsvRows(ts, iface, aps, link, ping) {
  return aps.map((a) => {
    const c = !!link && a.bssid === link.bssid && (!link.freq || a.freq === Math.round(link.freq));
    return [ts, iface, a.bssid, csvCell(a.ssid), a.freq, a.signal ?? "", a.util255 ?? "", a.stations ?? "", c ? 1 : 0, c ? ping?.rtt ?? "" : "", c ? ping?.loss ?? "" : "", a.widthMHz ?? ""].join(",");
  });
}

/** Split CSV text into lines, respecting quoted fields with newlines (SSIDs can contain anything). */
function csvLines(text) {
  const lines = []; let cur = "", q = false;
  for (const ch of text) {
    if (ch === '"') q = !q;
    if (ch === "\n" && !q) { lines.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Files written before channel width was recorded: add the column to the header (older rows leave it empty). */
async function upgradeHeader(file) {
  const text = await readFile(file, "utf8");
  if (text.startsWith(OLD_HEADER + "\n")) await writeFile(file, HEADER + text.slice(OLD_HEADER.length));
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * @param {{ file: string, allowOrigins?: string[], fixtureDir?: string, minIntervalSec?: number }} opts
 */
export function createWifiBridge(opts) {
  const allow = new Set(opts.allowOrigins ?? []);
  const fixture = opts.fixtureDir ?? null;
  const minInterval = opts.minIntervalSec ?? 60;
  const st = { collecting: false, intervalSec: 300, iface: null, lastScanAt: null, lastError: null, lastApCount: 0, link: null, timer: null, scanning: false, available: null, reason: null };

  async function sh(cmd, args) {
    const { stdout } = await run(cmd, args, { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  }
  async function detect() {
    if (st.available !== null) return;
    if (fixture) { st.available = true; st.iface = "fixture0"; return; }
    if (process.platform !== "linux") { st.available = false; st.reason = "The Wi-Fi bridge supports Linux (iw) only."; return; }
    try {
      const out = await sh("iw", ["dev"]);
      st.iface = /Interface (\S+)/.exec(out)?.[1] ?? null;
      st.available = !!st.iface;
      st.reason = st.iface ? null : "No wireless interface found.";
    } catch { st.available = false; st.reason = "`iw` is not installed (apt install iw)."; }
  }
  async function readLink() {
    try { return parseLink(fixture ? await readFile(`${fixture}/link.txt`, "utf8") : await sh("iw", ["dev", st.iface, "link"])); } catch { return null; }
  }
  async function scanOnce() {
    if (st.scanning) return;
    await detect();
    if (!st.available) return;
    st.scanning = true;
    try {
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      let dump, ping = null;
      if (fixture) {
        dump = await readFile(`${fixture}/scan.txt`, "utf8");
      } else {
        try { await sh("nmcli", ["dev", "wifi", "rescan", "ifname", st.iface]); await sleep(6000); }
        catch { try { await sh("iw", ["dev", st.iface, "scan", "trigger"]); await sleep(6000); } catch { /* use cached results */ } }
        dump = await sh("iw", ["dev", st.iface, "scan", "dump"]);
      }
      const link = await readLink();
      if (link && !fixture) {
        try {
          const route = await sh("ip", ["route", "show", "default", "dev", st.iface]);
          const gw = /default via (\S+)/.exec(route)?.[1];
          if (gw) ping = parsePing(await sh("ping", ["-c", "5", "-i", "0.3", "-W", "2", "-q", gw]).catch((e) => e.stdout ?? ""));
        } catch { /* no gateway */ }
      } else if (link) ping = { rtt: 2.5, loss: 0 };
      const aps = parseIwDump(dump);
      await mkdir(dirname(opts.file), { recursive: true });
      const exists = await stat(opts.file).then((s) => s.size > 0, () => false);
      if (!exists) await writeFile(opts.file, HEADER + "\n");
      else await upgradeHeader(opts.file);
      const rows = toCsvRows(ts, st.iface, aps, link, ping);
      if (rows.length) await appendFile(opts.file, rows.join("\n") + "\n");
      st.lastScanAt = ts; st.lastApCount = aps.length; st.link = link; st.lastError = null;
    } catch (e) {
      st.lastError = e instanceof Error ? e.message.split("\n")[0] : String(e);
    } finally { st.scanning = false; }
  }
  function start(intervalSec) {
    st.intervalSec = Math.max(minInterval, Math.min(3600, Math.round(intervalSec || 300)));
    if (st.timer) clearInterval(st.timer);
    st.collecting = true;
    st.timer = setInterval(scanOnce, st.intervalSec * 1000);
    st.timer.unref?.();
    void scanOnce();
  }
  function stop() { if (st.timer) clearInterval(st.timer); st.timer = null; st.collecting = false; }

  async function status() {
    await detect();
    if (st.available && !st.collecting) st.link = await readLink();
    const rows = await readFile(opts.file, "utf8").then((t) => Math.max(0, csvLines(t).length - 1), () => 0);
    return { bridge: "spectra-wifi", version: 1, available: st.available, reason: st.reason, iface: st.iface, collecting: st.collecting, scanning: st.scanning, intervalSec: st.intervalSec, lastScanAt: st.lastScanAt, lastApCount: st.lastApCount, lastError: st.lastError, rows, connected: st.link };
  }
  async function scansSince(since) {
    const text = await readFile(opts.file, "utf8").catch(() => "");
    const lines = csvLines(text);
    if (!lines.length) return HEADER + "\n";
    const t0 = Date.parse(since ?? "") || 0;
    return [HEADER, ...lines.slice(1).filter((l) => l && Date.parse(l.slice(0, l.indexOf(","))) >= t0)].join("\n") + "\n";
  }

  const send = (res, code, body, headers = {}) => {
    const json = typeof body !== "string";
    res.writeHead(code, { "content-type": json ? "application/json" : "text/csv; charset=utf-8", "cache-control": "no-store", ...headers });
    res.end(json ? JSON.stringify(body) : body);
  };
  const readBody = (req) => new Promise((resolve) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 4096) req.destroy(); }); req.on("end", () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } }); });

  /** Connect-style middleware: handles /wifi-bridge/*, otherwise calls next(). */
  async function handle(req, res, next) {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/wifi-bridge/")) return next?.();
    if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) return send(res, 403, { error: "The Wi-Fi bridge answers this machine only." });
    const origin = req.headers.origin;
    const cors = {};
    if (origin) {
      const host = `${req.headers["x-forwarded-proto"] ?? "http"}://${req.headers.host}`;
      if (origin !== host && !LOCAL_ORIGIN.test(origin) && !allow.has(origin)) return send(res, 403, { error: `Origin ${origin} is not allowed.` });
      Object.assign(cors, { "access-control-allow-origin": origin, vary: "Origin" });
    }
    if (req.method === "OPTIONS") {
      return send(res, 204, "", { ...cors, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-allow-private-network": "true" });
    }
    const route = url.pathname.slice("/wifi-bridge/".length);
    try {
      if (req.method === "GET" && route === "status") return send(res, 200, await status(), cors);
      if (req.method === "GET" && route === "scans") return send(res, 200, await scansSince(url.searchParams.get("since")), cors);
      if (req.method === "POST" && route === "connect") {
        await detect();
        if (!st.available) return send(res, 503, await status(), cors);
        const body = await readBody(req);
        start(Number(body.intervalSec) || 300);
        return send(res, 200, await status(), cors);
      }
      if (req.method === "POST" && route === "disconnect") { stop(); return send(res, 200, await status(), cors); }
      return send(res, 404, { error: "Unknown bridge route" }, cors);
    } catch (e) {
      return send(res, 500, { error: e instanceof Error ? e.message : String(e) }, cors);
    }
  }
  return { handle, status, stop, scanOnce };
}
