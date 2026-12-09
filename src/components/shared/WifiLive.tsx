import { useEffect } from "react";
import { create } from "zustand";
import { useActiveWorkspace, useData } from "@/store/data";
import { estimateStorage, BUDGET_BYTES } from "@/lib/storage/storage";
import { buildWifiImport, parseWifiCsv, WIFI_SOURCE_ID } from "@/lib/wifi";
import { bridgeConnect, bridgeScans, bridgeStatus, syncFrom, type BridgeStatus, type WifiLiveConfig } from "@/lib/wifiBridge";

interface LiveState { status: BridgeStatus | null; checked: boolean; lastSyncAt: string | null; error: string | null; set: (p: Partial<LiveState>) => void }
/** Shared live-connection state for the header, banner and Settings panel. */
export const useWifiLive = create<LiveState>((set) => ({ status: null, checked: false, lastSyncAt: null, error: null, set: (p) => set(p) }));

export const wifiConfig = () => useData.getState().preferences.wifiLive as WifiLiveConfig | undefined;

/** Pull new scans from the bridge into localStorage. Returns the number of scan rows read. */
export async function syncWifi(): Promise<number> {
  const s = useData.getState();
  const cfg = wifiConfig();
  const ws = s.data.workspaces.find((w) => w.id === s.activeWorkspaceId);
  if (!cfg?.enabled || !ws || cfg.workspaceId !== ws.id) return 0;
  const p = parseWifiCsv(await bridgeScans(syncFrom(cfg.lastSyncedAt)));
  if (!p.rows.length) return 0;
  const newest = new Date(Math.max(...p.rows.map((r) => r.t))).toISOString();
  if (cfg.lastSyncedAt && newest <= cfg.lastSyncedAt) return 0;
  const existing = s.data.datasets.find((d) => d.workspaceId === ws.id && d.provenance.sourceId === WIFI_SOURCE_ID) ?? null;
  const built = buildWifiImport(p.rows, {
    workspaceId: ws.id, regionId: cfg.regionId, latitude: cfg.latitude, longitude: cfg.longitude, fileName: "Wi-Fi bridge on this computer",
    keepNames: cfg.keepNames, maxAps: cfg.maxAps, existing, existingAssets: s.data.assets.filter((a) => a.workspaceId === ws.id),
  }, p.invalid);
  const priorBytes = existing ? JSON.stringify(existing.records).length * 2 : 0;
  if (estimateStorage().totalBytes - priorBytes + built.report.bytes > BUDGET_BYTES) throw new Error("Browser storage budget (3 MB) reached. Lower the number of access points, or delete older Wi-Fi data in Settings → Data.");
  if (!s.upsert("assets", built.assets) || !s.upsert("datasets", built.dataset)) throw new Error("Could not save Wi-Fi data to browser storage.");
  s.setPreferences({ wifiLive: { ...cfg, lastSyncedAt: newest } });
  useData.getState().evaluateAlerts(); // thresholds (utilization, SINR, latency, availability) apply to fresh Wi-Fi values
  if (!cfg.lastSyncedAt) s.log("wifi.connected", built.dataset.id, "ok", `${built.report.apsImported} access points from the Wi-Fi bridge`);
  return p.rows.length;
}

/** Mounted once in the app shell: while Live · Wi-Fi is connected, keeps the bridge collecting and syncs new scans. */
export function WifiLiveRunner() {
  const ws = useActiveWorkspace();
  const enabled = useData((s) => (s.preferences.wifiLive as WifiLiveConfig | undefined)?.enabled === true && (s.preferences.wifiLive as WifiLiveConfig).workspaceId === s.activeWorkspaceId);
  const waiting = useData((s) => !(s.preferences.wifiLive as WifiLiveConfig | undefined)?.lastSyncedAt);
  const active = ws?.mode === "live" && enabled;
  useEffect(() => {
    if (!active) return;
    const live = useWifiLive.getState();
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        let st = await bridgeStatus();
        if (st?.available && !st.collecting) st = await bridgeConnect(wifiConfig()?.intervalSec ?? 300); // resume after a server restart
        live.set({ status: st, checked: true, error: st ? (st.available ? st.lastError : st.reason) : "The Wi-Fi bridge is not running on this computer." });
        if (st?.available) { await syncWifi(); live.set({ lastSyncAt: new Date().toISOString() }); }
      } catch (e) {
        live.set({ checked: true, error: e instanceof Error ? e.message : String(e) });
      } finally { busy = false; }
    };
    void tick();
    const id = setInterval(tick, waiting ? 8_000 : 30_000);
    return () => clearInterval(id);
  }, [active, waiting]);
  return null;
}
