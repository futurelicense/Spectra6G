import { describe, it, expect } from "vitest";
import { buildWifiImport, channelOf, bandOf, estimateSinr, overlaps, parseWifiCsv, longestHourRun } from "@/lib/wifi";
import { latestContiguous } from "@/lib/prediction/local";
import { runPrediction } from "@/lib/prediction/service";
import { AssetSchema, DatasetSchema } from "@/lib/schemas";
import { DEFAULT_MODELS } from "@/lib/prediction/engines";

const HEADER = "timestamp,interface,bssid,ssid,freq_mhz,signal_dbm,channel_util_255,station_count,connected,gateway_rtt_ms,gateway_loss_percent";
const A = "aa:bb:cc:00:00:01", B = "aa:bb:cc:00:00:02", C = "aa:bb:cc:00:00:03";

/** Synthetic collector output (test fixture): scans every 30 min for `hours`, skipping `skip` hours. */
function csv(hours: number, skip: number[] = []): string {
  const lines = [HEADER];
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  for (let h = 0; h < hours; h++) {
    if (skip.includes(h)) continue;
    for (const m of [0, 30]) {
      const ts = new Date(t0 + h * 3600e3 + m * 60e3).toISOString();
      const util = Math.round(60 + 40 * Math.sin((h / 24) * 2 * Math.PI));
      lines.push(`${ts},wlan0,${A},"Home, ""5G""",2437,-50.00,${util},4,1,2.5,0`);
      lines.push(`${ts},wlan0,${B},Neighbour,2442,-70.00,,,0,,`);
      if (m === 0) lines.push(`${ts},wlan0,${C},Office,5180,-80.00,10,1,0,,`);
    }
  }
  return lines.join("\n");
}
const opts = { workspaceId: "ws1", regionId: "r1", latitude: 40.7, longitude: -74, fileName: "wifi-scans.csv" };

describe("Wi-Fi proxy import", () => {
  it("parses collector CSV, including quoted SSIDs, and rejects bad rows", () => {
    const p = parseWifiCsv(csv(1) + "\nnot-a-time,wlan0,zz,x,2412,-40,,,0,,");
    expect(p.missingColumns).toEqual([]);
    expect(p.invalid).toBe(1);
    expect(p.rows[0].ssid).toBe('Home, "5G"');
    expect(p.rows[0].util).toBeCloseTo((Math.round(60) / 255) * 100, 5);
    expect(parseWifiCsv("a,b\n1,2").missingColumns).toContain("bssid");
  });

  it("maps frequencies to bands and channels and detects overlap", () => {
    expect([channelOf(2412), channelOf(2484), channelOf(5180), channelOf(5955)]).toEqual([1, 14, 36, 1]);
    expect([bandOf(2437), bandOf(5180), bandOf(6115)]).toEqual(["2.4 GHz", "5 GHz", "6 GHz"]);
    expect(overlaps(2437, 2442)).toBe(true);
    expect(overlaps(2412, 2437)).toBe(false);
    expect(overlaps(5180, 5200)).toBe(false);
  });

  it("estimates SINR from overlapping APs and the noise floor", () => {
    expect(estimateSinr(-50, [], -95)).toBe(45);
    expect(estimateSinr(-50, [-70], -95)).toBeCloseTo(20, 0);
  });

  it("builds valid assets and an hourly dataset; hides names by default", () => {
    const { rows } = parseWifiCsv(csv(3));
    const { assets, dataset, report } = buildWifiImport(rows, opts);
    for (const a of assets) expect(() => AssetSchema.parse(a)).not.toThrow();
    expect(() => DatasetSchema.parse(dataset)).not.toThrow();
    expect(report).toMatchObject({ scans: 6, hours: 3, apsSeen: 3, apsImported: 3, longestRunHours: 3, records: 9 });
    expect(JSON.stringify({ assets, dataset })).not.toMatch(/Home|Neighbour|aa:bb/);
    const a = assets.find((x) => x.spectrum.frequencyMHz === 2437)!;
    expect(a.technology).toBe("Wi-Fi proxy (2.4 GHz)");
    expect(a.network.latencyMs).toBe(2.5);
    expect(a.fieldProvenance["spectrum.sinrDb"].classification).toBe("estimated");
    expect(a.provenance.assumptions[0]).toMatch(/not 6G/);
    const c = assets.find((x) => x.spectrum.frequencyMHz === 5180)!;
    const rec = dataset.records.find((r) => r.assetId === c.id)!;
    expect(rec.availabilityPercent).toBe(50); // seen in 1 of 2 scans that hour
    expect(rec.latencyMs).toBeNull(); // not the connected AP
    const b = assets.find((x) => x.spectrum.frequencyMHz === 2442)!;
    expect(b.spectrum.utilizationPercent).toBeNull(); // no BSS Load advertised → stays null
    expect(buildWifiImport(rows, { ...opts, keepNames: true }).assets.map((x) => x.name).join()).toMatch(/Home/);
  });

  it("leaves gaps unfilled, merges re-imports and keeps asset IDs stable", () => {
    const first = buildWifiImport(parseWifiCsv(csv(30, [10])).rows, opts);
    expect(first.report.hours).toBe(29);
    expect(first.report.longestRunHours).toBe(19);
    const second = buildWifiImport(parseWifiCsv(csv(60)).rows, { ...opts, existing: first.dataset, existingAssets: first.assets });
    expect(second.dataset.id).toBe(first.dataset.id);
    expect(second.assets.map((a) => a.id).sort()).toEqual(first.assets.map((a) => a.id).sort());
    expect(second.report.records).toBe(60 * 3);
    expect(second.report.longestRunHours).toBe(60);
  });

  it("caps the number of access points by visibility", () => {
    const { assets } = buildWifiImport(parseWifiCsv(csv(2)).rows, { ...opts, maxAps: 2 });
    expect(assets.map((a) => a.spectrum.frequencyMHz).sort()).toEqual([2437, 2442]);
  });

  it("forecasts from the latest unbroken run when earlier hours have gaps", async () => {
    expect(longestHourRun([0, 3600e3, 3 * 3600e3])).toBe(2);
    const ts = ["2026-01-01T00:00:00Z", "2026-01-01T01:00:00Z", "2026-01-01T03:00:00Z", "2026-01-01T04:00:00Z"];
    expect(latestContiguous(ts, [1, 2, 3, null]).values).toEqual([3]);
    expect(latestContiguous(ts, [1, 2, 3, 4]).values).toEqual([3, 4]);

    const { assets, dataset } = buildWifiImport(parseWifiCsv(csv(80, [5])).rows, opts);
    const asset = assets.find((a) => a.spectrum.frequencyMHz === 2437)!;
    const out = await runPrediction({ workspaceId: "ws1", engineId: "SPE-01", modelId: "local-seasonal-naive", dataset, asset, horizon: 12, quantiles: [0.1, 0.5, 0.9], allowFallback: true, fallbackMethod: "local-seasonal-naive", remoteConsent: false, registry: DEFAULT_MODELS, cached: [] });
    expect(out.result.status).toBe("completed");
    expect(out.result.forecast).toHaveLength(12);
    expect(out.notes.join(" ")).toMatch(/latest 74 consecutive hourly points/);
  });
});

import { assetsForMode, MODE_LABELS } from "@/lib/modes";
describe("Live · Wi-Fi data mode", () => {
  it("shows only Wi-Fi proxy assets in live mode and everything otherwise", () => {
    const wifi = { provenance: { sourceId: "wifi-collector" } }, demo = { provenance: { sourceId: "demo-fixture" } };
    const list = [wifi, demo] as never[];
    expect(assetsForMode(list, "live")).toEqual([wifi]);
    for (const m of ["simulation", "uploaded", "hybrid", undefined] as const) expect(assetsForMode(list, m)).toHaveLength(2);
    expect(MODE_LABELS.live).toMatch(/Wi-Fi/);
  });
});
