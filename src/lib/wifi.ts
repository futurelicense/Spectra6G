/**
 * Wi-Fi proxy telemetry: turns the collector CSV (public/tools/wifi-collector.sh) into
 * access-point assets and an hourly time-series dataset. Wi-Fi is a stand-in for missing
 * 6G telemetry and is labeled as such everywhere; nothing here is presented as 6G.
 *
 * Per access point and per hour in which the collector ran:
 * - utilizationPercent: mean of the AP's own BSS Load "channel utilisation" (x/255), observed. Null if not advertised.
 * - sinrDb: estimated as signal ÷ (co-channel neighbours' received power + noise floor).
 * - availabilityPercent: share of that hour's scans in which the AP was visible.
 * - latencyMs / packetLoss: gateway ping, only for the AP the collector was connected to.
 * - bandwidthMHz (asset): channel width the AP advertises; null when it advertises none (older CSVs, 6 GHz-only APs).
 * Hours with no scans produce no row: gaps stay gaps.
 */
import Papa from "papaparse";
import type { Asset, Dataset, Provenance } from "./schemas";
import { hashObject, hashString, nowIso, provenance } from "./util";

export { WIFI_SOURCE_ID } from "./modes";
import { WIFI_SOURCE_ID } from "./modes";
export const WIFI_METHOD = "wifi-proxy-1.0";
export const WIFI_FIELDS = ["utilizationPercent", "sinrDb", "availabilityPercent", "latencyMs"] as const;
const HOUR = 3_600_000;

export interface WifiRow { t: number; bssid: string; ssid: string; freq: number; signal: number | null; util: number | null; stations: number | null; connected: boolean; rtt: number | null; loss: number | null; widthMHz: number | null }

const num = (s: unknown): number | null => { const v = String(s ?? "").trim(); if (v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

export function parseWifiCsv(text: string): { rows: WifiRow[]; invalid: number; missingColumns: string[] } {
  const res = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, dynamicTyping: false });
  const need = ["timestamp", "bssid", "freq_mhz", "signal_dbm"];
  const cols = res.meta.fields ?? [];
  const missingColumns = need.filter((c) => !cols.includes(c));
  if (missingColumns.length) return { rows: [], invalid: res.data.length, missingColumns };
  const rows: WifiRow[] = [];
  let invalid = 0;
  for (const r of res.data) {
    const t = Date.parse(r.timestamp);
    const bssid = String(r.bssid ?? "").trim().toLowerCase();
    const freq = num(r.freq_mhz);
    if (!Number.isFinite(t) || !/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(bssid) || freq === null || freq < 2400 || freq > 7200) { invalid++; continue; }
    const u = num(r.channel_util_255);
    rows.push({
      t, bssid, ssid: String(r.ssid ?? ""), freq, signal: num(r.signal_dbm),
      util: u !== null && u >= 0 && u <= 255 ? (u / 255) * 100 : null, stations: num(r.station_count),
      connected: String(r.connected).trim() === "1", rtt: num(r.gateway_rtt_ms), loss: num(r.gateway_loss_percent),
      widthMHz: [20, 40, 80, 160, 320].includes(num(r.channel_width_mhz) ?? -1) ? num(r.channel_width_mhz) : null, // absent in older files
    });
  }
  return { rows, invalid, missingColumns };
}

export function bandOf(freq: number): "2.4 GHz" | "5 GHz" | "6 GHz" {
  return freq < 2500 ? "2.4 GHz" : freq < 5925 ? "5 GHz" : "6 GHz";
}
export function channelOf(freq: number): number {
  if (freq === 2484) return 14;
  if (freq < 2500) return Math.round((freq - 2407) / 5);
  if (freq < 5925) return Math.round((freq - 5000) / 5);
  return Math.round((freq - 5950) / 5);
}
/** 20 MHz channels overlap in 2.4 GHz when fewer than 5 channels apart; 5/6 GHz counts the same primary channel only. */
export function overlaps(a: number, b: number): boolean {
  if (bandOf(a) !== bandOf(b)) return false;
  return bandOf(a) === "2.4 GHz" ? Math.abs(channelOf(a) - channelOf(b)) < 5 : a === b;
}
const dbmToMw = (d: number) => 10 ** (d / 10);
export function estimateSinr(signal: number, interferersDbm: number[], noiseFloorDbm: number): number {
  const i = interferersDbm.reduce((s, d) => s + dbmToMw(d), 0) + dbmToMw(noiseFloorDbm);
  return Math.round((signal - 10 * Math.log10(i)) * 10) / 10;
}

export interface WifiImportOptions {
  workspaceId: string; regionId: string; latitude: number; longitude: number; fileName: string;
  keepNames?: boolean; maxAps?: number; noiseFloorDbm?: number; existing?: Dataset | null; existingAssets?: Asset[];
}
export interface WifiReport {
  scans: number; hours: number; apsSeen: number; apsImported: number; apsWithUtilization: number; invalidRows: number;
  firstAt: string | null; lastAt: string | null; longestRunHours: number; records: number; bytes: number;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
/** One radio = hardware address + band (some routers reuse one address on 2.4 and 5 GHz). */
export const radioKey = (r: { bssid: string; freq: number }) => `${r.bssid}|${bandOf(r.freq)}`;
export const wifiAssetId = (key: string) => `wifi-${hashString(key).slice(0, 10)}`;

/** Longest run of consecutive hours (any AP) present in a record set. */
export function longestHourRun(hourStarts: number[]): number {
  const hs = [...new Set(hourStarts)].sort((a, b) => a - b);
  let best = 0, cur = 0;
  hs.forEach((h, i) => { cur = i && h - hs[i - 1] === HOUR ? cur + 1 : 1; best = Math.max(best, cur); });
  return best;
}

export function buildWifiImport(rows: WifiRow[], o: WifiImportOptions, invalidRows = 0): { assets: Asset[]; dataset: Dataset; report: WifiReport } {
  const noise = o.noiseFloorDbm ?? -95;
  const maxAps = o.maxAps ?? 25;
  const scans = new Map<number, WifiRow[]>();
  for (const r of rows) (scans.get(r.t) ?? scans.set(r.t, []).get(r.t)!).push(r);

  // Pick the most consistently visible APs to stay within the browser storage budget.
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(radioKey(r), (seen.get(radioKey(r)) ?? 0) + 1);
  const picked = [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxAps).map(([b]) => b);
  const pickedSet = new Set(picked);

  // Per scan: estimated SINR for each picked AP from every other AP heard in that scan.
  type Sample = { hour: number; util: number | null; sinr: number | null; rtt: number | null; loss: number | null };
  const samples = new Map<string, Sample[]>();
  const scansPerHour = new Map<number, number>();
  for (const [t, list] of scans) {
    const hour = Math.floor(t / HOUR) * HOUR;
    scansPerHour.set(hour, (scansPerHour.get(hour) ?? 0) + 1);
    for (const r of list) {
      const k = radioKey(r);
      if (!pickedSet.has(k)) continue;
      const inter = list.filter((x) => radioKey(x) !== k && x.signal !== null && overlaps(x.freq, r.freq)).map((x) => x.signal!);
      const s: Sample = { hour, util: r.util, sinr: r.signal === null ? null : estimateSinr(r.signal, inter, noise), rtt: r.connected ? r.rtt : null, loss: r.connected ? r.loss : null };
      (samples.get(k) ?? samples.set(k, []).get(k)!).push(s);
    }
  }

  const ts = nowIso();
  const hours = [...scansPerHour.keys()].sort((a, b) => a - b);
  const records: Record<string, unknown>[] = [];
  const assets: Asset[] = [];
  const latest = new Map<string, WifiRow>();
  for (const r of rows) { const k = radioKey(r); if (pickedSet.has(k) && (!latest.has(k) || latest.get(k)!.t <= r.t)) latest.set(k, r); }

  for (const key of picked) {
    const id = wifiAssetId(key);
    const ss = samples.get(key) ?? [];
    for (const h of hours) {
      const hs = ss.filter((s) => s.hour === h);
      const vals = (k: "util" | "sinr" | "rtt") => hs.map((s) => s[k]).filter((v): v is number => v !== null);
      records.push({
        timestamp: new Date(h).toISOString(), assetId: id,
        utilizationPercent: r1(mean(vals("util"))), sinrDb: r1(mean(vals("sinr"))),
        availabilityPercent: r1((hs.length / scansPerHour.get(h)!) * 100), latencyMs: r1(mean(vals("rtt"))),
      });
    }
    const last = latest.get(key)!;
    const allUtil = ss.map((s) => s.util).filter((v): v is number => v !== null);
    const allSinr = ss.map((s) => s.sinr).filter((v): v is number => v !== null);
    const allRtt = ss.map((s) => s.rtt).filter((v): v is number => v !== null);
    const allLoss = ss.map((s) => s.loss).filter((v): v is number => v !== null);
    const band = bandOf(last.freq), ch = channelOf(last.freq);
    const prior = o.existingAssets?.find((a) => a.id === id);
    const width = last.widthMHz ?? prior?.spectrum.bandwidthMHz ?? null;
    const label = o.keepNames ? `${last.ssid || "(hidden network)"}` : `AP ${id.slice(5, 9).toUpperCase()}`;
    const base = (classification: Provenance["classification"], ref: string, assumptions: string[] = []) =>
      provenance({ classification, sourceId: WIFI_SOURCE_ID, sourceReference: ref, methodVersion: WIFI_METHOD, observedAt: new Date(last.t).toISOString(), assumptions: ["Wi-Fi proxy telemetry — not 6G measurements", ...assumptions] });
    assets.push({
      id, workspaceId: o.workspaceId, createdAt: prior?.createdAt ?? ts, updatedAt: ts, revision: (prior?.revision ?? 0) + 1,
      name: `${label} · ${band} ch ${ch}`, type: "small_cell", technology: `Wi-Fi proxy (${band})`, regionId: o.regionId,
      latitude: o.latitude, longitude: o.longitude, status: "active",
      spectrum: { frequencyMHz: last.freq, bandwidthMHz: width, utilizationPercent: r1(mean(allUtil)), sinrDb: r1(mean(allSinr)), txPowerDbm: null, throughputMbps: null },
      energy: { powerKw: null, energyKwh: null, renewableSharePercent: null, batteryCapacityKwh: null, batteryReserveKwh: null, tariffUsdPerKwh: null },
      network: { throughputMbps: null, capacityMbps: null, latencyMs: r1(mean(allRtt)), packetLossPercent: r1(mean(allLoss)), availabilityPercent: r1((ss.length / scans.size) * 100) },
      resilience: { redundancyScore: null, failureProbability: null, recoveryHours: null, backupHours: null, availabilityPercent: null },
      provenance: base("observed", `${o.fileName} (${ss.length} scans)`, ["Location entered by the user for the collector site; the AP's own position is unknown", ...(o.keepNames ? [] : ["Network name and hardware address hidden"])]),
      fieldProvenance: {
        "spectrum.utilizationPercent": base("observed", "802.11 BSS Load element (channel utilisation / 255)"),
        ...(width !== null ? { "spectrum.bandwidthMHz": base("observed", "Operating channel width advertised in the AP's HT / VHT operation elements") } : {}),
        "spectrum.sinrDb": base("estimated", "Signal ÷ (overlapping APs' received power + noise floor)", [`Noise floor ${noise} dBm assumed`, "2.4 GHz: channels < 5 apart overlap; 5/6 GHz: same primary channel only"]),
        "network.availabilityPercent": base("observed", "Share of collector scans in which the AP was visible"),
        "network.latencyMs": base("observed", "Ping to the default gateway while connected to this AP"),
      },
    });
  }

  // Merge with an earlier Wi-Fi import: same (asset, hour) is replaced by the newer import.
  const key = (r: Record<string, unknown>) => `${r.assetId}|${r.timestamp}`;
  const merged = new Map<string, Record<string, unknown>>();
  for (const r of o.existing?.records ?? []) merged.set(key(r), r);
  for (const r of records) merged.set(key(r), r);
  const all = [...merged.values()].sort((a, b) => String(a.assetId).localeCompare(String(b.assetId)) || String(a.timestamp).localeCompare(String(b.timestamp)));

  const dataset: Dataset = {
    id: o.existing?.id ?? `ds-wifi-${o.workspaceId}`, workspaceId: o.workspaceId, createdAt: o.existing?.createdAt ?? ts, updatedAt: ts, revision: (o.existing?.revision ?? 0) + 1,
    name: "Wi-Fi proxy telemetry (hourly)", kind: "timeseries",
    fields: [{ name: "timestamp", type: "datetime", unit: "UTC" }, { name: "assetId", type: "string" }, { name: "utilizationPercent", type: "number", unit: "percent" }, { name: "sinrDb", type: "number", unit: "dB" }, { name: "availabilityPercent", type: "number", unit: "percent" }, { name: "latencyMs", type: "number", unit: "ms" }],
    rowCount: all.length, contentHash: hashObject(all), storageMode: "inline", records: all, fixtureSeed: null,
    provenance: provenance({ classification: "observed", sourceId: WIFI_SOURCE_ID, sourceReference: o.fileName, methodVersion: WIFI_METHOD, assumptions: ["Wi-Fi proxy telemetry — not 6G measurements", "sinrDb is estimated; utilization, visibility and latency are observed", "Hours without scans are absent, not filled"] }),
  };
  dataset.provenance.datasetId = dataset.id;

  return {
    assets, dataset,
    report: {
      scans: scans.size, hours: hours.length, apsSeen: seen.size, apsImported: picked.length,
      apsWithUtilization: assets.filter((a) => a.spectrum.utilizationPercent !== null).length, invalidRows,
      firstAt: hours.length ? new Date(hours[0]).toISOString() : null, lastAt: hours.length ? new Date(hours[hours.length - 1]).toISOString() : null,
      longestRunHours: longestHourRun(all.map((r) => Date.parse(String(r.timestamp)))), records: all.length, bytes: JSON.stringify(all).length * 2 + JSON.stringify(assets).length * 2,
    },
  };
}
