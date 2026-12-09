import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Download, LocateFixed, Plug, Unplug, Upload, Wifi } from "lucide-react";
import { Button, Callout, Card, Checkbox, Field, KV, NumberInput, Select } from "@/components/ui";
import { useActiveWorkspace, useAllWsAssets, useData, useWs } from "@/store/data";
import { estimateStorage, BUDGET_BYTES } from "@/lib/storage/storage";
import { buildWifiImport, parseWifiCsv, WIFI_SOURCE_ID, type WifiRow } from "@/lib/wifi";
import { fmt, fmtDate } from "@/lib/util";
import { bandOf, channelOf } from "@/lib/wifi";
import { bridgeConnect, bridgeDisconnect, bridgeStatus, type WifiLiveConfig } from "@/lib/wifiBridge";
import { syncWifi, useWifiLive } from "./WifiLive";

/** Import the Wi-Fi collector CSV as proxy telemetry (access-point assets + hourly dataset), saved to localStorage. */
export function WifiImport() {
  const ws = useActiveWorkspace()!;
  const regions = useWs("regions");
  const assets = useAllWsAssets();
  const datasets = useWs("datasets");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [file, setFile] = useState<{ name: string; rows: WifiRow[]; invalid: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const setPreferences = useData((s) => s.setPreferences);
  const live = useData((s) => s.preferences.wifiLive as WifiLiveConfig | undefined);
  const cfg = live?.workspaceId === ws.id ? live : undefined;
  const [regionId, setRegionId] = useState(cfg?.regionId ?? regions[0]?.id ?? "");
  const [lat, setLat] = useState<number | null>(cfg?.latitude ?? null);
  const [lon, setLon] = useState<number | null>(cfg?.longitude ?? null);
  const [keepNames, setKeepNames] = useState(cfg?.keepNames ?? false);
  const [maxAps, setMaxAps] = useState<number | null>(cfg?.maxAps ?? 25);
  const [intervalSec, setIntervalSec] = useState(cfg?.intervalSec ?? 300);
  const [connecting, setConnecting] = useState(false);
  const { status, checked, error: liveErr, lastSyncAt } = useWifiLive();
  const connected = !!cfg?.enabled && ws.mode === "live";

  // Poll the bridge while this panel is open (the app-wide runner takes over once connected).
  useEffect(() => {
    if (connected) return;
    let on = true;
    const check = async () => { const st = await bridgeStatus(); if (on) useWifiLive.getState().set({ status: st, checked: true, error: st ? (st.available ? null : st.reason) : null }); };
    void check();
    const id = setInterval(check, 5000);
    return () => { on = false; clearInterval(id); };
  }, [connected]);
  const existing = datasets.find((d) => d.provenance.sourceId === WIFI_SOURCE_ID) ?? null;

  const onFile = async (f?: File) => {
    setErr(null); setFile(null);
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { setErr("File is over 20 MB. Split it, or import the most recent part."); return; }
    const p = parseWifiCsv(await f.text());
    if (p.missingColumns.length) { setErr(`This is not a collector CSV: missing ${p.missingColumns.join(", ")}.`); return; }
    if (!p.rows.length) { setErr("No valid scan rows found."); return; }
    setFile({ name: f.name, rows: p.rows, invalid: p.invalid });
  };

  const latErr = lat === null ? "Required" : lat < -90 || lat > 90 ? "−90 to 90" : null;
  const lonErr = lon === null ? "Required" : lon < -180 || lon > 180 ? "−180 to 180" : null;
  const apsErr = maxAps === null || maxAps < 1 || maxAps > 60 ? "1–60" : null;
  const placeOk = !!regionId && !latErr && !lonErr && !apsErr;
  const ready = !!file && placeOk;
  const built = useMemo(() => (ready ? buildWifiImport(file!.rows, { workspaceId: ws.id, regionId, latitude: lat!, longitude: lon!, fileName: file!.name, keepNames, maxAps: maxAps!, existing, existingAssets: assets }, file!.invalid) : null), [ready, file, ws.id, regionId, lat, lon, keepNames, maxAps, existing, assets]);
  const est = estimateStorage();
  const priorBytes = existing ? JSON.stringify(existing.records).length * 2 : 0;
  const tooBig = built ? est.totalBytes - priorBytes + built.report.bytes > BUDGET_BYTES : false;
  const forecastReady = built ? built.report.longestRunHours >= 48 : false;

  const locate = () => navigator.geolocation?.getCurrentPosition(
    (p) => { setLat(Math.round(p.coords.latitude * 1e5) / 1e5); setLon(Math.round(p.coords.longitude * 1e5) / 1e5); },
    (e) => toast("warning", `Location not available (${e.message}). Enter it by hand.`),
  );

  const connect = async () => {
    if (!placeOk) return;
    setConnecting(true);
    try {
      const next: WifiLiveConfig = { enabled: true, workspaceId: ws.id, regionId, latitude: lat!, longitude: lon!, intervalSec, keepNames, maxAps: maxAps!, lastSyncedAt: cfg?.lastSyncedAt ?? null };
      const st = await bridgeConnect(intervalSec);
      setPreferences({ wifiLive: next });
      if (ws.mode !== "live") upsert("workspaces", { ...ws, mode: "live", updatedAt: new Date().toISOString(), revision: ws.revision + 1 });
      useWifiLive.getState().set({ status: st, error: null });
      toast("success", "Connected to this computer's Wi-Fi. The first scan takes about 10 seconds.");
      setTimeout(() => { void syncWifi().catch(() => undefined); }, 9000);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally { setConnecting(false); }
  };
  const disconnect = async () => {
    await bridgeDisconnect();
    if (cfg) setPreferences({ wifiLive: { ...cfg, enabled: false } });
    toast("info", "Disconnected. Data already collected stays in this browser.");
  };

  const doImport = () => {
    if (!built || tooBig) return;
    if (!upsert("assets", built.assets)) return;
    if (!upsert("datasets", built.dataset)) return;
    useData.getState().evaluateAlerts();
    log("wifi.imported", built.dataset.id, "ok", `${built.report.apsImported} APs, ${built.report.scans} scans, ${built.report.records} hourly rows`);
    toast("success", `Imported ${built.report.apsImported} access points as Wi-Fi proxy telemetry`);
    setFile(null);
  };

  return (
    <Card title={<span className="inline-flex items-center gap-2"><Wifi className="h-4 w-4" aria-hidden />Wi-Fi (proxy telemetry)</span>} description="Real measurements from this computer's Wi-Fi and nearby access points, used in place of 6G telemetry. Labeled Wi-Fi proxy everywhere; never presented as 6G.">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Region" htmlFor="wf-region"><Select id="wf-region" value={regionId} onChange={(e) => setRegionId(e.target.value)}>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          <Field label="Your latitude" htmlFor="wf-lat" error={latErr}><NumberInput id="wf-lat" value={lat} onChange={setLat} step={0.0001} /></Field>
          <Field label="Your longitude" htmlFor="wf-lon" error={lonErr}><NumberInput id="wf-lon" value={lon} onChange={setLon} step={0.0001} /></Field>
          <Field label="Most-seen access points to keep" htmlFor="wf-max" error={apsErr}><NumberInput id="wf-max" value={maxAps} onChange={setMaxAps} min={1} max={60} step={1} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Button size="sm" variant="outline" onClick={locate}><LocateFixed className="h-4 w-4" />Use this browser's location</Button>
          <Checkbox checked={keepNames} onChange={setKeepNames} label="Keep network names (otherwise shown as AP + short code)" />
        </div>
        <p className="text-xs text-muted">Wi-Fi scans don't include positions, so every access point is placed at your location.</p>

        <section aria-labelledby="wf-live-h" className="rounded-lg border border-line p-3">
          <h3 id="wf-live-h" className="text-sm font-semibold">Connect to this computer's Wi-Fi</h3>
          {!checked ? <p className="mt-1 text-xs text-muted">Looking for the Wi-Fi bridge…</p>
            : !status ? (
              <Callout tone="warning" className="mt-2">The Wi-Fi bridge isn't running. It starts with the app when you run <code>npm run dev</code> or <code>npm run preview</code> on this computer. For a deployed copy, run <code>npm run wifi-bridge</code> here.</Callout>
            ) : !status.available ? (
              <Callout tone="warning" className="mt-2">Wi-Fi can't be read on this computer: {status.reason}</Callout>
            ) : (
              <div className="mt-2 space-y-3">
                <p className="text-sm">
                  {status.connected
                    ? <>Connected network: <strong>{status.connected.ssid || "(hidden network)"}</strong> · {status.connected.freq ? `${bandOf(status.connected.freq)} ch ${channelOf(status.connected.freq)}` : "—"} · {status.connected.signal ?? "—"} dBm{status.connected.txBitrateMbps ? ` · ${status.connected.txBitrateMbps} Mbit/s` : ""} <span className="text-xs text-muted">(on {status.iface}; the name is not saved unless you keep names)</span></>
                    : <>This computer is not connected to a Wi-Fi network ({status.iface}). Nearby access points can still be scanned.</>}
                </p>
                {connected ? (
                  <>
                    <KV cols={3} items={[
                      ["Scanning", status.collecting ? `every ${Math.round(status.intervalSec / 60)} min` : "starting…"], ["Last scan", status.lastScanAt ? fmtDate(status.lastScanAt) : status.scanning ? "in progress…" : "—"], ["Access points in last scan", status.lastApCount],
                      ["Scans saved on this computer", status.rows], ["Last synced to this browser", cfg?.lastSyncedAt ? fmtDate(cfg.lastSyncedAt) : "waiting for first scan"], ["Hourly rows in browser", existing?.rowCount ?? 0],
                    ]} />
                    {liveErr && <Callout tone="warning">{liveErr}</Callout>}
                    <p className="text-xs text-muted">Scanning continues while the app's server runs, even with this tab closed; the browser catches up when you return. Forecasts need 48 consecutive hours.{lastSyncAt ? ` Checked ${fmtDate(lastSyncAt)}.` : ""}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={!placeOk || connecting} loading={connecting} onClick={connect}><Plug className="h-4 w-4" />Apply settings</Button>
                      <Button size="sm" variant="outline" onClick={disconnect}><Unplug className="h-4 w-4" />Disconnect</Button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Scan every" htmlFor="wf-int"><Select id="wf-int" value={String(intervalSec)} onChange={(e) => setIntervalSec(Number(e.target.value))} className="w-36"><option value="60">1 minute</option><option value="300">5 minutes</option><option value="900">15 minutes</option></Select></Field>
                    <Button disabled={!placeOk || connecting} loading={connecting} onClick={connect}><Plug className="h-4 w-4" />Connect{ws.mode !== "live" ? " and switch to Live · Wi-Fi" : ""}</Button>
                    {!placeOk && <span className="text-xs text-muted">Enter your location above first.</span>}
                  </div>
                )}
              </div>
            )}
        </section>

        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Or import a collector CSV (another computer, or offline)</summary>
          <div className="mt-3 space-y-4">
        <div className="rounded-lg border border-line bg-subtle p-3 text-xs">
          <p className="font-medium">1. Collect on a Linux laptop</p>
          <p className="mt-1 text-muted">The collector scans every 5 minutes and appends to a CSV on your machine. Nothing is uploaded. Forecasts need about 48 hours of collection; interference and latency work after one scan.</p>
          <pre className="mt-2 overflow-x-auto rounded bg-card p-2 font-mono text-[11px]">{`chmod +x wifi-collector.sh\n./wifi-collector.sh -o wifi-scans.csv        # leave running; Ctrl+C to stop`}</pre>
          <a className="mt-2 inline-flex items-center gap-1 underline" href="/tools/wifi-collector.sh" download><Download className="h-3.5 w-3.5" aria-hidden />Download wifi-collector.sh</a>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium">2. Import the CSV {existing && <span className="font-normal text-muted">(merges with the {existing.rowCount} hourly rows already imported)</span>}</p>
          <input type="file" accept=".csv,text/csv" aria-label="Wi-Fi collector CSV" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
        </div>
        {err && <Callout tone="critical">{err}</Callout>}
        {file && !placeOk && <p className="text-xs text-muted">Enter your location above to preview the import.</p>}
        {file && (
          <>
            {built && (
              <>
                <KV cols={3} items={[
                  ["Scans", built.report.scans], ["Hours covered", built.report.hours], ["Period", built.report.firstAt ? `${fmtDate(built.report.firstAt)} → ${fmtDate(built.report.lastAt!)}` : "—"],
                  ["Access points seen", built.report.apsSeen], ["Access points imported", built.report.apsImported], ["Reporting channel use", built.report.apsWithUtilization],
                  ["Longest unbroken run", `${built.report.longestRunHours} h`], ["Invalid rows skipped", built.report.invalidRows], ["Estimated size", `${fmt(built.report.bytes / 1024, 0)} KB`],
                ]} />
                {!forecastReady && <Callout tone="info">Forecasts need 48 consecutive hours; this data has {built.report.longestRunHours}. Keep the collector running and import again. Interference and network figures are available now.</Callout>}
                {tooBig && <Callout tone="critical">This would exceed the 3 MB browser storage budget. Lower the number of access points or import a shorter period.</Callout>}
                <Button disabled={tooBig} onClick={doImport}><Upload className="h-4 w-4" />Import {built.report.apsImported} access points</Button>
              </>
            )}
          </>
        )}
          </div>
        </details>
        {existing && !file && ws.mode !== "live" && (
          <Callout tone="info">
            <span>Switch to Live · Wi-Fi mode to work only with your Wi-Fi access points. You can switch back in the header at any time.</span>
            <Button size="sm" className="ml-2" onClick={() => upsert("workspaces", { ...ws, mode: "live", updatedAt: new Date().toISOString(), revision: ws.revision + 1 })}><Wifi className="h-4 w-4" />Switch to Live · Wi-Fi</Button>
          </Callout>
        )}
        {existing && !file && <p className="text-xs text-muted">Imported Wi-Fi access points appear in <Link className="underline" to="/assets">Assets</Link> and <Link className="underline" to="/domains?view=interference">Domains → Interference</Link>.</p>}
      </div>
    </Card>
  );
}
