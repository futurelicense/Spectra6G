/**
 * Client for the local Wi-Fi bridge (tools/wifi-bridge). Tries the app's own server first
 * (Vite dev/preview), then a standalone bridge on 127.0.0.1:8765.
 */
export interface BridgeStatus {
  bridge: "spectra-wifi"; version: number; available: boolean | null; reason: string | null; iface: string | null;
  collecting: boolean; scanning: boolean; intervalSec: number; lastScanAt: string | null; lastApCount: number; lastError: string | null; rows: number;
  connected: { bssid: string; ssid: string; freq: number | null; signal: number | null; txBitrateMbps: number | null } | null;
}
export interface WifiLiveConfig {
  enabled: boolean; workspaceId: string; regionId: string; latitude: number; longitude: number;
  intervalSec: number; keepNames: boolean; maxAps: number; lastSyncedAt: string | null;
}

const BASES = ["/wifi-bridge", "http://127.0.0.1:8765/wifi-bridge"];
let base: string | null = null;

async function call(path: string, init?: RequestInit, b = base): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try { return await fetch(`${b}/${path}`, { ...init, signal: ctrl.signal, headers: { "content-type": "application/json" } }); }
  finally { clearTimeout(t); }
}

/** Find a reachable bridge; null when none is running. */
export async function bridgeStatus(): Promise<BridgeStatus | null> {
  for (const b of base ? [base, ...BASES.filter((x) => x !== base)] : BASES) {
    try {
      const r = await call("status", undefined, b);
      if (!r.ok && r.status !== 503) continue;
      const j = (await r.json()) as BridgeStatus;
      if (j.bridge === "spectra-wifi") { base = b; return j; }
    } catch { /* try next */ }
  }
  base = null;
  return null;
}
export async function bridgeConnect(intervalSec: number): Promise<BridgeStatus> {
  if (!base && !(await bridgeStatus())) throw new Error("Wi-Fi bridge not running");
  const r = await call("connect", { method: "POST", body: JSON.stringify({ intervalSec }) });
  const j = (await r.json()) as BridgeStatus;
  if (!r.ok) throw new Error(j.reason ?? "Bridge could not start");
  return j;
}
export async function bridgeDisconnect(): Promise<void> {
  if (base) await call("disconnect", { method: "POST" }).catch(() => undefined);
}
export async function bridgeScans(since: string | null): Promise<string> {
  if (!base) throw new Error("Wi-Fi bridge not running");
  const r = await call(`scans${since ? `?since=${encodeURIComponent(since)}` : ""}`);
  if (!r.ok) throw new Error(`Bridge returned ${r.status}`);
  return r.text();
}

/** Re-read whole hours: fetch from the start of the hour of the last synced scan so hourly means stay complete. */
export const syncFrom = (lastSyncedAt: string | null) => (lastSyncedAt ? new Date(Math.floor(Date.parse(lastSyncedAt) / 3_600_000) * 3_600_000).toISOString() : null);
