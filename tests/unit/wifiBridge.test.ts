import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { HEADER, createWifiBridge, parseIwDump, parseLink, parsePing, toCsvRows } from "../../tools/wifi-bridge/bridge.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aggregateDaily } from "@/lib/demo/aggregate";
import { bandOf } from "@/lib/bands";
import { evaluateAssetAlerts, DEFAULT_THRESHOLDS } from "@/lib/alerts/engine";
import { parseWifiCsv, buildWifiImport } from "@/lib/wifi";
import { syncFrom } from "@/lib/wifiBridge";

const dump = readFileSync("tests/fixtures/wifi/scan.txt", "utf8");
const linkText = readFileSync("tests/fixtures/wifi/link.txt", "utf8");

describe("Wi-Fi bridge parsing", () => {
  it("reads iw scan dump, link and ping output", () => {
    const aps = parseIwDump(dump);
    expect(aps).toHaveLength(4);
    expect(aps[0]).toMatchObject({ bssid: "02:00:00:00:00:01", freq: 2452, signal: -58, util255: 41, stations: 7, ssid: "FixtureNet" });
    expect(aps[2].util255).toBeNull();
    expect(parseLink(linkText)).toMatchObject({ bssid: "02:00:00:00:00:01", freq: 2452, signal: -58, txBitrateMbps: 144.4 });
    expect(parseLink("Not connected.")).toBeNull();
    expect(parsePing("5 packets transmitted, 5 received, 0% packet loss, time 1205ms\nrtt min/avg/max/mdev = 1.9/2.335/3.1/0.4 ms")).toEqual({ loss: 0, rtt: 2.335 });
  });

  it("marks only the radio in use as connected when one address serves two bands", () => {
    const rows = toCsvRows("2026-12-08T10:00:00Z", "wlan0", parseIwDump(dump), parseLink(linkText), { rtt: 2, loss: 0 });
    expect(rows.filter((r) => r.split(",")[8] === "1")).toHaveLength(1);
    const p = parseWifiCsv([HEADER, ...rows].join("\n"));
    expect(p.invalid).toBe(0);
    expect(p.rows.find((r) => r.bssid === "02:00:00:00:00:02")!.ssid).toBe('Neighbour "A", B');
    const { assets } = buildWifiImport(p.rows, { workspaceId: "w", regionId: "r", latitude: 1, longitude: 1, fileName: "x" });
    expect(assets).toHaveLength(4); // the dual-band router counts as two radios
    expect(assets.filter((a) => a.network.latencyMs !== null)).toHaveLength(1);
  });

  it("re-reads from the start of the last synced hour", () => {
    expect(syncFrom(null)).toBeNull();
    expect(syncFrom("2026-12-08T10:42:13Z")).toBe("2026-12-08T10:00:00.000Z");
  });

  it("reads the advertised channel width (HT / VHT) and carries it to the asset", () => {
    const aps = parseIwDump(dump);
    expect(aps.map((a) => a.widthMHz)).toEqual([20, 80, null, null]);
    const rows = toCsvRows("2026-12-08T10:00:00Z", "wlan0", aps, parseLink(linkText), null);
    expect(rows[1].split(",").at(-1)).toBe("80");
    const { assets } = buildWifiImport(parseWifiCsv([HEADER, ...rows].join("\n")).rows, { workspaceId: "w", regionId: "r", latitude: 1, longitude: 1, fileName: "x" });
    const five = assets.find((a) => a.spectrum.frequencyMHz === 5280)!;
    expect(five.spectrum.bandwidthMHz).toBe(80);
    expect(five.fieldProvenance["spectrum.bandwidthMHz"].classification).toBe("observed");
    const none = assets.find((a) => a.spectrum.frequencyMHz === 2437)!;
    expect(none.spectrum.bandwidthMHz).toBeNull();
    expect(none.fieldProvenance["spectrum.bandwidthMHz"]).toBeUndefined();
  });

  it("still reads files written before channel width was recorded, and upgrades their header", async () => {
    const old = HEADER.slice(0, HEADER.lastIndexOf(","));
    const p = parseWifiCsv(`${old}\n2026-12-08T10:00:00Z,wlan0,02:00:00:00:00:09,x,2412,-60,10,1,0,,`);
    expect(p.invalid).toBe(0);
    expect(p.rows[0].widthMHz).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), "wifi-bridge-"));
    const file = join(dir, "scans.csv");
    writeFileSync(file, `${old}\n2026-12-08T09:00:00Z,wlan0,02:00:00:00:00:09,x,2412,-60,10,1,0,,\n`);
    const bridge = createWifiBridge({ file, fixtureDir: "tests/fixtures/wifi" });
    await bridge.scanOnce();
    const text = readFileSync(file, "utf8");
    expect(text.split("\n")[0]).toBe(HEADER);
    const all = parseWifiCsv(text);
    expect(all.invalid).toBe(0);
    expect(all.rows).toHaveLength(5);
    expect(all.rows.find((r) => r.freq === 5280)!.widthMHz).toBe(80);
  });
});

describe("Wi-Fi data across the platform", () => {
  const rows = parseWifiCsv([HEADER, ...toCsvRows("2026-12-08T10:00:00Z", "wlan0", parseIwDump(dump), parseLink(linkText), { rtt: 45, loss: 0 }), ...toCsvRows("2026-12-08T11:00:00Z", "wlan0", parseIwDump(dump), parseLink(linkText), { rtt: 45, loss: 0 })].join("\n")).rows;
  const { assets, dataset } = buildWifiImport(rows, { workspaceId: "w", regionId: "r", latitude: 1, longitude: 1, fileName: "x" });

  it("places Wi-Fi radios in Wi-Fi bands, never in the 6G study bands", () => {
    expect(assets.map((a) => bandOf(a.spectrum.frequencyMHz)?.id).sort()).toEqual(["wifi24", "wifi24", "wifi5", "wifi5"]);
    expect(bandOf(3800)?.id).toBe("b3700");
    expect(bandOf(2452)?.label).toContain("not 6G");
  });

  it("feeds the daily trend charts from the imported history, leaving absent quantities null", () => {
    const agg = aggregateDaily(assets, null, null, [dataset]);
    expect(agg.included).toBe(4);
    expect(agg.classifications).toEqual(["observed"]);
    expect(agg.days).toHaveLength(1);
    const d = agg.days[0];
    expect(d.trafficGb).toBeNull();
    expect(d.energyKwh).toBeNull();
    expect(d.ee).toBeNull();
    expect(d.peakUtil).toBeCloseTo((41 / 255) * 100, 0);
    expect(d.availabilityPercent).toBe(100);
    expect(aggregateDaily(assets).included).toBe(0); // without datasets only demo fixture history counts
  });

  it("raises threshold alerts from Wi-Fi values", () => {
    const drafts = evaluateAssetAlerts(assets, DEFAULT_THRESHOLDS);
    expect(drafts.some((a) => a.metric === "network.latencyMs" && a.value === 45)).toBe(true);
  });
});
