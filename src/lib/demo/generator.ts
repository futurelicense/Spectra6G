/**
 * Bundled deterministic fixture generator: "SPECTRA-6G U.S. Infrastructure Research".
 * 250 synthetic assets, 5 regions, 30 days hourly history regenerated in memory from seed 2048.
 * Every record is classified "simulated". Locations are synthetic and do NOT represent real sites.
 * Only metadata, seeds and compact results are persisted; history is regenerated on demand.
 */
import { mulberry32, deriveSeed, uniform, normal, pick, type Rng } from "../rng";
import type { Asset, AssetType, Authorization, Dataset, EnvironmentRecord, Provenance, Region } from "../schemas";
import { hashObject, nowIso } from "../util";
import { backupHours as backupHoursF } from "../compute/formulas";

export const DEMO = {
  name: "SPECTRA-6G U.S. Infrastructure Research",
  assetCount: 250,
  historicalDays: 30,
  cadence: "hourly" as const,
  seed: 2048,
  generatorVersion: "demo-fixture-1.0",
  /** Fixed anchor so history is reproducible regardless of when it is regenerated. */
  historyEnd: "2026-11-30T23:00:00.000Z",
};

export const SIM_SOURCE = "demo-fixture";
export const simulatedProv = (extra: Partial<Provenance> = {}): Provenance => ({
  classification: "simulated",
  originClassifications: ["simulated"],
  sourceId: SIM_SOURCE,
  sourceReference: `${DEMO.name} — deterministic fixture generator ${DEMO.generatorVersion}, seed ${DEMO.seed}`,
  datasetId: null,
  observedAt: null,
  generatedAt: nowIso(),
  methodVersion: DEMO.generatorVersion,
  assumptions: ["Synthetic location and metrics; not an observed asset", "Illustrative engineering ranges for research demonstration"],
  validationStatus: "not_evaluated",
  ...extra,
});

interface RegionDef { id: string; name: string; state: string; bounds: [number, number, number, number]; metros: { name: string; lat: number; lon: number; w: number }[]; tempBaseC: number; solarCf: number; tariff: number }

export const REGION_DEFS: RegionDef[] = [
  { id: "us-tx", name: "Texas", state: "TX", bounds: [-106.65, 25.84, -93.51, 36.5], tempBaseC: 24, solarCf: 0.24, tariff: 0.087,
    metros: [{ name: "Dallas", lat: 32.78, lon: -96.8, w: 3 }, { name: "Houston", lat: 29.76, lon: -95.37, w: 3 }, { name: "Austin", lat: 30.27, lon: -97.74, w: 2 }, { name: "San Antonio", lat: 29.42, lon: -98.49, w: 2 }, { name: "El Paso", lat: 31.76, lon: -106.44, w: 1 }] },
  { id: "us-ca", name: "California", state: "CA", bounds: [-124.41, 32.53, -114.13, 42.01], tempBaseC: 19, solarCf: 0.26, tariff: 0.21,
    metros: [{ name: "Los Angeles", lat: 34.05, lon: -118.24, w: 4 }, { name: "San Francisco", lat: 37.77, lon: -122.42, w: 3 }, { name: "San Diego", lat: 32.72, lon: -117.16, w: 2 }, { name: "Sacramento", lat: 38.58, lon: -121.49, w: 1 }, { name: "Fresno", lat: 36.74, lon: -119.79, w: 1 }] },
  { id: "us-va", name: "Virginia", state: "VA", bounds: [-83.68, 36.54, -75.24, 39.47], tempBaseC: 15, solarCf: 0.19, tariff: 0.1,
    metros: [{ name: "Ashburn", lat: 39.04, lon: -77.49, w: 4 }, { name: "Richmond", lat: 37.54, lon: -77.44, w: 2 }, { name: "Norfolk", lat: 36.85, lon: -76.29, w: 2 }, { name: "Roanoke", lat: 37.27, lon: -79.94, w: 1 }] },
  { id: "us-il", name: "Illinois", state: "IL", bounds: [-91.51, 36.97, -87.49, 42.51], tempBaseC: 11, solarCf: 0.17, tariff: 0.11,
    metros: [{ name: "Chicago", lat: 41.88, lon: -87.63, w: 5 }, { name: "Springfield", lat: 39.78, lon: -89.65, w: 1 }, { name: "Peoria", lat: 40.69, lon: -89.59, w: 1 }, { name: "Rockford", lat: 42.27, lon: -89.09, w: 1 }] },
  { id: "us-ny", name: "New York", state: "NY", bounds: [-79.76, 40.5, -71.86, 45.02], tempBaseC: 10, solarCf: 0.16, tariff: 0.19,
    metros: [{ name: "New York City", lat: 40.71, lon: -74.0, w: 5 }, { name: "Buffalo", lat: 42.89, lon: -78.88, w: 1 }, { name: "Albany", lat: 42.65, lon: -73.76, w: 1 }, { name: "Rochester", lat: 43.16, lon: -77.61, w: 1 }] },
];

export const regionDef = (id: string) => REGION_DEFS.find((r) => r.id === id);

/** Synthetic spectrum bands used by the demo (experimental modeling only — not license records). */
export const DEMO_BANDS = [
  { id: "b600", label: "600 MHz (low-band)", centerMHz: 617, minMHz: 600, maxMHz: 652, maxBwMHz: 20, maxPowerDbm: 46 },
  { id: "b2500", label: "2.5 GHz (mid-band)", centerMHz: 2600, minMHz: 2496, maxMHz: 2690, maxBwMHz: 100, maxPowerDbm: 46 },
  { id: "b3700", label: "3.7 GHz (C-band)", centerMHz: 3800, minMHz: 3700, maxMHz: 3980, maxBwMHz: 100, maxPowerDbm: 47 },
  { id: "b7ghz", label: "7.125–8.4 GHz (upper mid-band, 6G candidate)", centerMHz: 7750, minMHz: 7125, maxMHz: 8400, maxBwMHz: 200, maxPowerDbm: 43 },
  { id: "b28", label: "28 GHz (mmWave)", centerMHz: 27925, minMHz: 27500, maxMHz: 28350, maxBwMHz: 400, maxPowerDbm: 35 },
];

const TYPE_MIX: { type: AssetType; w: number }[] = [
  { type: "macro_base_station", w: 34 }, { type: "small_cell", w: 26 }, { type: "experimental_node", w: 8 },
  { type: "edge_node", w: 10 }, { type: "data_center", w: 4 }, { type: "backhaul", w: 8 },
  { type: "renewable_system", w: 5 }, { type: "backup_power", w: 5 },
];

const TECH: Record<AssetType, string[]> = {
  macro_base_station: ["5G NR SA", "5G NR NSA", "LTE-A"],
  small_cell: ["5G NR mmWave", "5G NR mid-band"],
  experimental_node: ["6G research testbed (sub-THz)", "6G upper mid-band prototype"],
  edge_node: ["MEC edge compute"],
  data_center: ["Core / colocation"],
  backhaul: ["Fiber aggregation", "Microwave backhaul"],
  renewable_system: ["Solar PV + inverter"],
  backup_power: ["Li-ion BESS", "Diesel genset"],
};

const RADIO: AssetType[] = ["macro_base_station", "small_cell", "experimental_node"];

function weightedPick<T extends { w: number }>(r: Rng, arr: T[]): T {
  const total = arr.reduce((a, b) => a + b.w, 0);
  let x = r() * total;
  for (const a of arr) {
    if ((x -= a.w) <= 0) return a;
  }
  return arr[arr.length - 1];
}

/** Coefficients used by the history generator and simulation (explicit, editable research assumptions). */
export interface AssetModel {
  idleKw: number; activeKw: number; coolingKwPerC: number; refTempC: number;
  peakTrafficMbps: number; backhaulMbps: number; implEfficiency: number;
  solarKwp: number; batteryKwh: number; reserveKwh: number; criticalLoadKw: number;
}

export function assetModel(a: Asset): AssetModel {
  const r = mulberry32(deriveSeed(DEMO.seed, hashIdx(a.id)));
  const base = {
    macro_base_station: [2.2, 5.2], small_cell: [0.15, 0.5], experimental_node: [0.8, 2.6], edge_node: [6, 14],
    data_center: [90, 220], backhaul: [0.4, 1.1], renewable_system: [0.05, 0.12], backup_power: [0.05, 0.1],
  }[a.type] as [number, number];
  const peak = a.spectrum.throughputMbps ?? a.network.throughputMbps ?? 0;
  return {
    idleKw: base[0], activeKw: base[1], coolingKwPerC: base[1] * 0.012, refTempC: 25,
    peakTrafficMbps: peak > 0 ? peak / 0.75 : 0,
    backhaulMbps: a.network.capacityMbps ?? 10000,
    implEfficiency: 0.55 + 0.15 * r(),
    solarKwp: a.type === "renewable_system" ? 20 + 60 * r() : a.type === "macro_base_station" && r() < 0.35 ? 3 + 5 * r() : 0,
    batteryKwh: a.energy.batteryCapacityKwh ?? 0,
    reserveKwh: a.energy.batteryReserveKwh ?? 0,
    criticalLoadKw: base[0] + 0.5 * (base[1] - base[0]),
  };
}

function hashIdx(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

export function buildRegions(workspaceId: string): Region[] {
  return REGION_DEFS.map((d) => ({
    id: d.id, workspaceId, name: d.name, state: d.state, bounds: d.bounds,
    center: [(d.bounds[0] + d.bounds[2]) / 2, (d.bounds[1] + d.bounds[3]) / 2] as [number, number],
    geojsonRef: null, tempBaseC: d.tempBaseC, solarCapacityFactor: d.solarCf, tariffUsdPerKwh: d.tariff,
  }));
}

export function generateAssets(workspaceId: string, regionIds: string[] = REGION_DEFS.map((r) => r.id), count = DEMO.assetCount, seed = DEMO.seed): Asset[] {
  const r = mulberry32(seed);
  const regions = REGION_DEFS.filter((d) => regionIds.includes(d.id));
  if (!regions.length) return [];
  const ts = nowIso();
  const assets: Asset[] = [];
  for (let i = 0; i < count; i++) {
    const reg = regions[i % regions.length];
    const metro = weightedPick(r, reg.metros);
    const type = weightedPick(r, TYPE_MIX).type;
    const spread = type === "data_center" ? 0.15 : 0.55;
    const lat = clampTo(metro.lat + normal(r, 0, spread * 0.6), reg.bounds[1], reg.bounds[3]);
    const lon = clampTo(metro.lon + normal(r, 0, spread), reg.bounds[0], reg.bounds[2]);
    const isRadio = RADIO.includes(type);
    const band = type === "small_cell" ? pick(r, [DEMO_BANDS[2], DEMO_BANDS[4]]) : type === "experimental_node" ? pick(r, [DEMO_BANDS[3], DEMO_BANDS[4]]) : pick(r, DEMO_BANDS.slice(0, 3));
    const bw = isRadio ? Math.min(band.maxBwMHz, Math.round(uniform(r, 0.4, 1) * band.maxBwMHz / 5) * 5 || 5) : null;
    const util = isRadio ? round(uniform(r, 25, 92), 1) : null;
    const sinr = isRadio ? round(normal(r, 14, 5), 1) : null;
    const se = isRadio ? Math.max(0.5, Math.log2(1 + Math.pow(10, (sinr as number) / 10)) * 0.6) : null;
    const thr = isRadio ? round((bw as number) * (se as number) * ((util as number) / 100), 1) : type === "backhaul" ? round(uniform(r, 2000, 9000), 0) : type === "edge_node" ? round(uniform(r, 800, 4000), 0) : type === "data_center" ? round(uniform(r, 20000, 80000), 0) : null;
    const powerRanges: Record<AssetType, [number, number]> = {
      macro_base_station: [3.2, 6.1], small_cell: [0.2, 0.6], experimental_node: [1.1, 3.4], edge_node: [7, 15],
      data_center: [110, 260], backhaul: [0.5, 1.2], renewable_system: [0.05, 0.15], backup_power: [0.05, 0.12],
    };
    const pw = round(uniform(r, ...powerRanges[type]), 2);
    const batteryCap = type === "backup_power" ? round(uniform(r, 100, 600), 0) : ["macro_base_station", "edge_node", "experimental_node"].includes(type) ? round(uniform(r, 10, 40), 1) : type === "data_center" ? round(uniform(r, 500, 2000), 0) : null;
    const reserve = batteryCap !== null ? round(batteryCap * uniform(r, 0.15, 0.3), 1) : null;
    const renewable = type === "renewable_system" ? 100 : r() < 0.3 ? round(uniform(r, 5, 45), 1) : 0;
    const avail = round(Math.min(100, uniform(r, 99.0, 99.995)), 3);
    const failureKnown = r() > 0.15;
    const recKnown = r() > 0.1;
    const id = `ast_demo_${String(i + 1).padStart(3, "0")}`;
    const asset: Asset = {
      id, workspaceId, createdAt: ts, updatedAt: ts, revision: 1,
      name: `${metro.name} ${labelFor(type)} ${String(i + 1).padStart(3, "0")}`,
      type, technology: pick(r, TECH[type]), regionId: reg.id,
      latitude: round(lat, 5), longitude: round(lon, 5),
      status: r() < 0.04 ? "inactive" : "active",
      spectrum: {
        frequencyMHz: isRadio ? band.centerMHz : null,
        bandwidthMHz: bw,
        utilizationPercent: util,
        sinrDb: sinr,
        txPowerDbm: isRadio ? round(Math.min(band.maxPowerDbm, uniform(r, band.maxPowerDbm - 8, band.maxPowerDbm)), 1) : null,
        throughputMbps: isRadio ? thr : null,
      },
      energy: {
        powerKw: pw,
        energyKwh: round(pw * 24 * DEMO.historicalDays, 1),
        renewableSharePercent: renewable,
        batteryCapacityKwh: batteryCap,
        batteryReserveKwh: reserve,
        tariffUsdPerKwh: reg.tariff,
      },
      network: {
        throughputMbps: thr,
        capacityMbps: thr !== null ? round(thr / uniform(r, 0.35, 0.9), 0) : null,
        latencyMs: thr !== null ? round(uniform(r, type === "data_center" ? 1 : 6, type === "small_cell" ? 18 : 35), 1) : null,
        packetLossPercent: thr !== null ? round(Math.abs(normal(r, 0.15, 0.2)), 3) : null,
        availabilityPercent: avail,
      },
      resilience: {
        redundancyScore: round(uniform(r, 20, 95), 0),
        failureProbability: failureKnown ? round(uniform(r, 0.002, 0.08), 4) : null,
        recoveryHours: recKnown ? round(uniform(r, 1, 30), 1) : null,
        backupHours: batteryCap !== null && reserve !== null ? round(backupHoursF(batteryCap, reserve, 0.95, pw * 0.7) ?? 0, 2) : null,
        availabilityPercent: avail,
      },
      provenance: simulatedProv({ datasetId: "ds_demo_fixture" }),
      fieldProvenance: failureKnown
        ? { "resilience.failureProbability": simulatedProv({ assumptions: ["Synthetic fixture value, NOT a calibrated failure probability"] }) }
        : {},
    };
    assets.push(asset);
  }
  return assets;
}

const labelFor = (t: AssetType) => ({ macro_base_station: "Macro", small_cell: "Small Cell", experimental_node: "6G Testbed", edge_node: "Edge", data_center: "Data Center", backhaul: "Backhaul", renewable_system: "Solar Array", backup_power: "BESS" })[t];
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const clampTo = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface HourPoint {
  timestamp: string;
  trafficMbps: number;
  utilizationPercent: number | null;
  powerKw: number;
  generationKw: number;
  temperatureC: number;
  availabilityPercent: number;
  sinrDb: number | null;
  latencyMs: number | null;
}

/** Regenerate an asset's hourly history deterministically in memory. */
export function generateHistory(asset: Asset, days = DEMO.historicalDays, seed = DEMO.seed): HourPoint[] {
  const r = mulberry32(deriveSeed(seed, hashIdx(asset.id)));
  const m = assetModel(asset);
  const reg = regionDef(asset.regionId);
  const end = Date.parse(DEMO.historyEnd);
  const n = days * 24;
  const out: HourPoint[] = [];
  const peak = asset.network.throughputMbps ?? 0;
  const cap = asset.network.capacityMbps ?? (peak || 1);
  for (let i = 0; i < n; i++) {
    const t = end - (n - 1 - i) * 3600_000;
    const d = new Date(t);
    const hourLocal = (d.getUTCHours() + 24 - 6) % 24; // approximate U.S. local time
    const dow = d.getUTCDay();
    const diurnal = 0.35 + 0.65 * Math.max(0, Math.sin(((hourLocal - 6) / 24) * 2 * Math.PI) * 0.5 + 0.5) ** 1.4;
    const weekly = dow === 0 || dow === 6 ? 0.85 : 1;
    const trend = 1 + (0.06 * i) / n;
    const traffic = Math.max(0, peak * diurnal * weekly * trend * (1 + normal(r, 0, 0.06)));
    const load = cap > 0 ? Math.min(1, traffic / cap) : 0;
    const temp = (reg?.tempBaseC ?? 15) + 6 * Math.sin(((hourLocal - 9) / 24) * 2 * Math.PI) + normal(r, 0, 1.2);
    const power = m.idleKw + (m.activeKw - m.idleKw) * load + m.coolingKwPerC * Math.max(0, temp - m.refTempC);
    const sun = Math.max(0, Math.sin(((hourLocal - 6) / 12) * Math.PI));
    const gen = m.solarKwp * sun * (0.75 + 0.25 * r()) * ((reg?.solarCf ?? 0.2) / 0.2) * 0.8;
    const outage = r() < 0.0015;
    out.push({
      timestamp: new Date(t).toISOString(),
      trafficMbps: outage ? 0 : round(traffic, 3),
      utilizationPercent: asset.spectrum.utilizationPercent !== null ? round(Math.min(100, (asset.spectrum.utilizationPercent / 0.75) * diurnal * weekly * trend * 0.75 + normal(r, 0, 2)), 2) : null,
      powerKw: round(Math.max(0, power * (1 + normal(r, 0, 0.02))), 4),
      generationKw: round(gen, 4),
      temperatureC: round(temp, 2),
      availabilityPercent: outage ? 0 : 100,
      sinrDb: asset.spectrum.sinrDb !== null ? round(asset.spectrum.sinrDb + normal(r, 0, 1.5) - 3 * load, 2) : null,
      latencyMs: asset.network.latencyMs !== null ? round(asset.network.latencyMs * (1 + 0.8 * load ** 3) + Math.abs(normal(r, 0, 0.8)), 2) : null,
    });
  }
  return out;
}

export function demoDataset(workspaceId: string, assets: Asset[]): Dataset {
  const ts = nowIso();
  const fields = [
    { name: "timestamp", type: "datetime", unit: "UTC" }, { name: "trafficMbps", type: "number", unit: "Mbps" },
    { name: "utilizationPercent", type: "number", unit: "percent" }, { name: "powerKw", type: "number", unit: "kW" },
    { name: "generationKw", type: "number", unit: "kW" }, { name: "temperatureC", type: "number", unit: "°C" },
    { name: "availabilityPercent", type: "number", unit: "percent" }, { name: "sinrDb", type: "number", unit: "dB" },
    { name: "latencyMs", type: "number", unit: "ms" },
  ];
  return {
    id: "ds_demo_fixture", workspaceId, createdAt: ts, updatedAt: ts, revision: 1,
    name: `${DEMO.name} — hourly history (${DEMO.historicalDays} days)`,
    kind: "timeseries", fields, rowCount: assets.length * DEMO.historicalDays * 24,
    contentHash: hashObject({ seed: DEMO.seed, v: DEMO.generatorVersion, ids: assets.map((a) => a.id), end: DEMO.historyEnd }),
    storageMode: "seeded_fixture", records: [], fixtureSeed: DEMO.seed,
    provenance: simulatedProv({ datasetId: "ds_demo_fixture" }),
  };
}

export function demoAuthorizations(workspaceId: string): Authorization[] {
  const ts = nowIso();
  return DEMO_BANDS.flatMap((b, i) =>
    REGION_DEFS.slice(0, i === 3 ? 2 : 5).map((reg, j) => ({
      id: `auth_demo_${b.id}_${reg.state.toLowerCase()}`, workspaceId, createdAt: ts, updatedAt: ts, revision: 1,
      sourceRecordId: `DEMO-EXP-${b.id.toUpperCase()}-${reg.state}`,
      frequencyMinMHz: b.minMHz, frequencyMaxMHz: b.maxMHz,
      geography: { regionId: reg.id, state: reg.state, scope: "statewide (modeled)" },
      maxPowerDbm: b.maxPowerDbm,
      effectiveAt: "2025-01-01T00:00:00.000Z",
      expiresAt: i === 3 && j === 1 ? "2026-06-30T00:00:00.000Z" : "2030-12-31T00:00:00.000Z",
      provenance: simulatedProv({
        assumptions: ["Experimental permission assumption for modeling — NOT an FCC license or legal authorization", i === 3 ? "Upper mid-band modeled as experimental research allocation" : "Band edges approximate public allocation tables"],
      }),
    })),
  );
}

export function demoEnvironment(workspaceId: string, seed = DEMO.seed): EnvironmentRecord[] {
  const r = mulberry32(deriveSeed(seed, 99));
  const hazards = [
    { reg: "us-tx", type: "Excessive heat", sev: "severe" as const, km: 180 },
    { reg: "us-tx", type: "Hurricane / tropical storm", sev: "moderate" as const, km: 220 },
    { reg: "us-ca", type: "Wildfire smoke / red flag", sev: "severe" as const, km: 120 },
    { reg: "us-ca", type: "Earthquake (M4.6)", sev: "moderate" as const, km: 60 },
    { reg: "us-va", type: "Severe thunderstorm", sev: "moderate" as const, km: 90 },
    { reg: "us-il", type: "Winter storm", sev: "severe" as const, km: 160 },
    { reg: "us-ny", type: "Coastal flood", sev: "moderate" as const, km: 50 },
    { reg: "us-ny", type: "Winter storm", sev: "minor" as const, km: 140 },
  ];
  return hazards.map((h, i) => {
    const d = regionDef(h.reg)!;
    const metro = d.metros[Math.floor(r() * d.metros.length)];
    const observed = i % 2 === 0;
    return {
      id: `env_demo_${i + 1}`, workspaceId, assetId: null, regionId: h.reg, hazardType: h.type, severity: h.sev,
      observedAt: observed ? new Date(Date.parse(DEMO.historyEnd) - Math.floor(r() * 72) * 3600_000).toISOString() : null,
      forecastFor: observed ? null : new Date(Date.parse(DEMO.historyEnd) + Math.floor(12 + r() * 60) * 3600_000).toISOString(),
      latitude: round(metro.lat + normal(r, 0, 0.3), 4), longitude: round(metro.lon + normal(r, 0, 0.3), 4), radiusKm: h.km,
      description: `Synthetic ${observed ? "observed" : "forecast"} ${h.type.toLowerCase()} footprint near ${metro.name}. Demo hazard — not an NWS/USGS/FEMA record.`,
      provenance: simulatedProv({ assumptions: ["Synthetic hazard footprint for exposure modeling", "Hazard intersection does not assert asset failure"] }),
    };
  });
}
