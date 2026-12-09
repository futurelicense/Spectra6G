/** Asset field definitions, validation and construction (M03). */
import { AssetSchema, type Asset, type Classification, type MetricSnapshot } from "./schemas";
import { newId, nowIso, provenance } from "./util";
import { validLatLon } from "./compute/geo";

export interface FieldDef { path: string; label: string; unit?: string; kind: "number" | "text" | "enum"; min?: number; max?: number; exclusiveMin?: boolean; options?: string[]; section: "identity" | "spectrum" | "energy" | "network" | "resilience"; required?: boolean }

export const ASSET_FIELDS: FieldDef[] = [
  { path: "name", label: "Name", kind: "text", section: "identity", required: true },
  { path: "type", label: "Type", kind: "enum", options: ["macro_base_station", "small_cell", "experimental_node", "edge_node", "data_center", "backhaul", "renewable_system", "backup_power"], section: "identity", required: true },
  { path: "technology", label: "Technology", kind: "text", section: "identity", required: true },
  { path: "regionId", label: "Region ID", kind: "text", section: "identity", required: true },
  { path: "latitude", label: "Latitude", unit: "deg", kind: "number", min: -90, max: 90, section: "identity", required: true },
  { path: "longitude", label: "Longitude", unit: "deg", kind: "number", min: -180, max: 180, section: "identity", required: true },
  { path: "status", label: "Status", kind: "enum", options: ["active", "inactive", "archived", "unknown"], section: "identity" },
  { path: "spectrum.frequencyMHz", label: "Center frequency", unit: "MHz", kind: "number", min: 0, exclusiveMin: true, section: "spectrum" },
  { path: "spectrum.bandwidthMHz", label: "Bandwidth", unit: "MHz", kind: "number", min: 0, exclusiveMin: true, section: "spectrum" },
  { path: "spectrum.utilizationPercent", label: "Utilization", unit: "%", kind: "number", min: 0, max: 100, section: "spectrum" },
  { path: "spectrum.sinrDb", label: "SINR", unit: "dB", kind: "number", min: -50, max: 80, section: "spectrum" },
  { path: "spectrum.txPowerDbm", label: "Transmit power", unit: "dBm", kind: "number", min: -50, max: 90, section: "spectrum" },
  { path: "spectrum.throughputMbps", label: "Radio throughput", unit: "Mbps", kind: "number", min: 0, section: "spectrum" },
  { path: "energy.powerKw", label: "Power", unit: "kW", kind: "number", min: 0, section: "energy" },
  { path: "energy.energyKwh", label: "Energy (period)", unit: "kWh", kind: "number", min: 0, section: "energy" },
  { path: "energy.renewableSharePercent", label: "Renewable share", unit: "%", kind: "number", min: 0, max: 100, section: "energy" },
  { path: "energy.batteryCapacityKwh", label: "Battery capacity", unit: "kWh", kind: "number", min: 0, section: "energy" },
  { path: "energy.batteryReserveKwh", label: "Battery reserve", unit: "kWh", kind: "number", min: 0, section: "energy" },
  { path: "energy.tariffUsdPerKwh", label: "Tariff", unit: "USD/kWh", kind: "number", min: 0, section: "energy" },
  { path: "network.throughputMbps", label: "Network throughput", unit: "Mbps", kind: "number", min: 0, section: "network" },
  { path: "network.capacityMbps", label: "Capacity", unit: "Mbps", kind: "number", min: 0, section: "network" },
  { path: "network.latencyMs", label: "Latency", unit: "ms", kind: "number", min: 0, section: "network" },
  { path: "network.packetLossPercent", label: "Packet loss", unit: "%", kind: "number", min: 0, max: 100, section: "network" },
  { path: "network.availabilityPercent", label: "Availability", unit: "%", kind: "number", min: 0, max: 100, section: "network" },
  { path: "resilience.redundancyScore", label: "Redundancy score", unit: "0–100", kind: "number", min: 0, max: 100, section: "resilience" },
  { path: "resilience.failureProbability", label: "Failure probability (calibrated)", unit: "0–1", kind: "number", min: 0, max: 1, section: "resilience" },
  { path: "resilience.recoveryHours", label: "Recovery time", unit: "h", kind: "number", min: 0, section: "resilience" },
  { path: "resilience.backupHours", label: "Backup autonomy", unit: "h", kind: "number", min: 0, section: "resilience" },
  { path: "resilience.availabilityPercent", label: "Service availability", unit: "%", kind: "number", min: 0, max: 100, section: "resilience" },
];

export function getPath(o: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
}
export function setPath<T>(o: T, path: string, v: unknown): T {
  const ks = path.split(".");
  const clone = structuredClone(o) as Record<string, unknown>;
  let cur = clone;
  for (let i = 0; i < ks.length - 1; i++) cur = cur[ks[i]] as Record<string, unknown>;
  cur[ks[ks.length - 1]] = v;
  return clone as T;
}

/** Validate field values and physical units. Returns map path→error. */
export function validateAssetFields(a: Asset): Record<string, string> {
  const e: Record<string, string> = {};
  for (const f of ASSET_FIELDS) {
    const v = getPath(a, f.path);
    if (f.required && (v === null || v === undefined || v === "")) { e[f.path] = "Required"; continue; }
    if (f.kind === "number" && v !== null && v !== undefined) {
      if (typeof v !== "number" || !Number.isFinite(v)) e[f.path] = "Must be a finite number";
      else if (f.min !== undefined && (f.exclusiveMin ? v <= f.min : v < f.min)) e[f.path] = `Must be ${f.exclusiveMin ? ">" : "≥"} ${f.min}${f.unit ? ` ${f.unit}` : ""}`;
      else if (f.max !== undefined && v > f.max) e[f.path] = `Must be ≤ ${f.max}${f.unit ? ` ${f.unit}` : ""}`;
    }
    if (f.kind === "enum" && v !== null && v !== undefined && !f.options!.includes(String(v))) e[f.path] = `Must be one of ${f.options!.join(", ")}`;
  }
  if (!validLatLon(a.latitude, a.longitude)) e.latitude = e.latitude ?? "Invalid coordinates";
  if (a.energy.batteryReserveKwh !== null && a.energy.batteryCapacityKwh !== null && a.energy.batteryReserveKwh > a.energy.batteryCapacityKwh) e["energy.batteryReserveKwh"] = "Reserve cannot exceed capacity";
  if (a.spectrum.throughputMbps !== null && a.network.capacityMbps !== null && a.network.throughputMbps !== null && a.network.throughputMbps > a.network.capacityMbps * 1.0001) e["network.throughputMbps"] = "Throughput exceeds stated capacity";
  const parsed = AssetSchema.safeParse(a);
  if (!parsed.success && !Object.keys(e).length) for (const i of parsed.error.issues.slice(0, 5)) e[i.path.join(".")] = i.message;
  return e;
}

export function blankAsset(workspaceId: string, regionId: string, cls: Classification = "estimated"): Asset {
  const ts = nowIso();
  return {
    id: newId("ast"), workspaceId, createdAt: ts, updatedAt: ts, revision: 1, name: "", type: "macro_base_station", technology: "5G NR", regionId,
    latitude: 0, longitude: 0, status: "active",
    spectrum: { frequencyMHz: null, bandwidthMHz: null, utilizationPercent: null, sinrDb: null, txPowerDbm: null, throughputMbps: null },
    energy: { powerKw: null, energyKwh: null, renewableSharePercent: null, batteryCapacityKwh: null, batteryReserveKwh: null, tariffUsdPerKwh: null },
    network: { throughputMbps: null, capacityMbps: null, latencyMs: null, packetLossPercent: null, availabilityPercent: null },
    resilience: { redundancyScore: null, failureProbability: null, recoveryHours: null, backupHours: null, availabilityPercent: null },
    provenance: provenance({ classification: cls, sourceId: "manual-entry", sourceReference: "Entered in Assets page" }), fieldProvenance: {},
  };
}

/** Immutable snapshots of an asset's domain metrics (taken on archive). */
export function snapshotsFor(a: Asset): Record<"spectrum" | "energy" | "network" | "resilience", MetricSnapshot> {
  const ts = nowIso();
  const mk = (k: "spectrum" | "energy" | "network" | "resilience"): MetricSnapshot => ({
    id: newId(`snap_${k}`), workspaceId: a.workspaceId, assetId: a.id, timestamp: ts,
    metrics: a[k] as unknown as Record<string, number | null>,
    provenance: { ...a.provenance, assumptions: [...a.provenance.assumptions, `Snapshot taken at archive (asset revision ${a.revision})`] },
  });
  return { spectrum: mk("spectrum"), energy: mk("energy"), network: mk("network"), resilience: mk("resilience") };
}

/** Coerce a raw imported cell into a typed value (empty → null; non-numeric → NaN to trigger validation). */
export function coerce(f: FieldDef, raw: unknown): unknown {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return f.kind === "text" || f.kind === "enum" ? (f.required ? "" : null) : null;
  if (f.kind === "number") return typeof raw === "number" ? raw : Number(String(raw).trim());
  return String(raw).trim();
}
