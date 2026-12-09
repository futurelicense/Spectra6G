/**
 * Alert evaluation: only from actual trigger evaluation during active-session sync, prediction or simulation.
 * Deduplicated by workspace, metric, asset and threshold episode. No impact estimate without computation.
 */
import type { Alert, Asset, PredictionResult, Provenance, SimulationResult } from "../schemas";
import { newId, nowIso } from "../util";
import { assetIndices } from "../compute/indices";
import { isNum } from "../compute/formulas";

export const ALERT_CATEGORIES = [
  "spectrum congestion", "interference exposure", "energy demand", "renewable shortfall", "network congestion",
  "service degradation", "resilience vulnerability", "backup capacity", "environmental exposure", "data quality",
] as const;

export const DEFAULT_THRESHOLDS = {
  utilizationPercent: 85,
  sinrDbMin: 3,
  backupHoursMin: 4,
  iriMin: 55,
  availabilityPercentMin: 99.5,
  capacityPressureFraction: 0.9,
  latencyMsMax: 30,
};
export type Thresholds = typeof DEFAULT_THRESHOLDS;

export const RECOMMENDED_ACTIONS: Record<string, string> = {
  "spectrum congestion": "Search bandwidth and power candidates in Optimize.",
  "interference exposure": "Run a coexistence assessment in Domains → Interference.",
  "energy demand": "Review the load profile and evaluate duty-cycle candidates in Optimize.",
  "renewable shortfall": "Compare hybrid configurations in Domains → Renewable.",
  "network congestion": "Forecast traffic (SPE-03) and transfer QoS constraints to optimization.",
  "service degradation": "Inspect availability trend and run an infrastructure failure scenario (SC-007).",
  "resilience vulnerability": "Assess redundancy and recovery capability in Domains → Resilience.",
  "backup capacity": "Size the battery reserve in Domains → Resilience, then re-run the simulation.",
  "environmental exposure": "Create a hazard stress scenario from Domains → Hazards.",
  "data quality": "Complete missing fields in Assets or import measurements.",
};

type Draft = Omit<Alert, "id" | "workspaceId" | "createdAt" | "updatedAt" | "revision" | "status">;

function prov(sourceId: string, ref: string, cls: Provenance["classification"], assumptions: string[] = []): Provenance {
  return { classification: cls, originClassifications: [cls], sourceId, sourceReference: ref, datasetId: null, observedAt: null, generatedAt: nowIso(), methodVersion: "alerts-1.0", assumptions, validationStatus: "not_evaluated" };
}

export function evaluateAssetAlerts(assets: Asset[], t: Thresholds = DEFAULT_THRESHOLDS): Draft[] {
  const out: Draft[] = [];
  for (const a of assets) {
    if (a.status === "archived") continue;
    const cls = a.provenance.classification;
    const sp = a.spectrum;
    if (isNum(sp.utilizationPercent) && sp.utilizationPercent > t.utilizationPercent)
      out.push({ category: "spectrum congestion", severity: sp.utilizationPercent > 92 ? "high" : "moderate", title: `${a.name}: spectrum utilization above threshold`, metric: "spectrum.utilizationPercent", value: sp.utilizationPercent, threshold: t.utilizationPercent, operator: "gt", supportingRecordIds: [a.id], provenance: prov("asset-registry", a.id, cls) });
    if (isNum(sp.sinrDb) && sp.sinrDb < t.sinrDbMin)
      out.push({ category: "interference exposure", severity: sp.sinrDb < 0 ? "high" : "moderate", title: `${a.name}: low SINR (heuristic exposure, not a probability)`, metric: "spectrum.sinrDb", value: sp.sinrDb, threshold: t.sinrDbMin, operator: "lt", supportingRecordIds: [a.id], provenance: prov("asset-registry", a.id, cls) });
    if (isNum(a.resilience.backupHours) && a.resilience.backupHours < t.backupHoursMin && (a.energy.batteryCapacityKwh ?? 0) > 0)
      out.push({ category: "backup capacity", severity: a.resilience.backupHours < 1 ? "high" : "moderate", title: `${a.name}: backup autonomy below ${t.backupHoursMin} h`, metric: "resilience.backupHours", value: a.resilience.backupHours, threshold: t.backupHoursMin, operator: "lt", supportingRecordIds: [a.id], provenance: prov("asset-registry", a.id, cls) });
    const idx = assetIndices(a);
    if (isNum(idx.IRI.value) && idx.IRI.value < t.iriMin)
      out.push({ category: "resilience vulnerability", severity: idx.IRI.value < 45 ? "high" : "moderate", title: `${a.name}: IRI below ${t.iriMin}`, metric: "IRI", value: idx.IRI.value, threshold: t.iriMin, operator: "lt", supportingRecordIds: [a.id], provenance: prov("computed", "IRI formula 1.0-proposed", cls) });
    if (isNum(a.network.throughputMbps) && isNum(a.network.capacityMbps) && a.network.capacityMbps > 0 && a.network.throughputMbps / a.network.capacityMbps > t.capacityPressureFraction)
      out.push({ category: "network congestion", severity: "moderate", title: `${a.name}: throughput near capacity`, metric: "network.utilizationFraction", value: a.network.throughputMbps / a.network.capacityMbps, threshold: t.capacityPressureFraction, operator: "gt", supportingRecordIds: [a.id], provenance: prov("asset-registry", a.id, cls) });
    if (isNum(a.network.latencyMs) && a.network.latencyMs > t.latencyMsMax)
      out.push({ category: "service degradation", severity: "low", title: `${a.name}: latency above ${t.latencyMsMax} ms`, metric: "network.latencyMs", value: a.network.latencyMs, threshold: t.latencyMsMax, operator: "gt", supportingRecordIds: [a.id], provenance: prov("asset-registry", a.id, cls) });
  }
  const missingF = assets.filter((a) => a.status !== "archived" && a.resilience.failureProbability === null).length;
  if (missingF > 0)
    out.push({ category: "data quality", severity: "info", title: `${missingF} asset(s) missing failure probability — IRI unavailable for them`, metric: "missing.failureProbability", value: missingF, threshold: 0, operator: "gt", supportingRecordIds: [], provenance: prov("asset-registry", "completeness check", "estimated") });
  return out;
}

export function evaluatePredictionAlerts(p: PredictionResult, threshold: number | null, category: string, assetName: string): Draft[] {
  if (p.status !== "completed" || threshold === null) return [];
  const breach = p.forecast.find((f) => f.value > threshold);
  if (!breach) return [];
  return [{ category, severity: "moderate", title: `${assetName}: forecast (${p.engineId}) breaches ${threshold} ${p.unit} at ${breach.timestamp.slice(0, 16)}Z`, metric: `${p.engineId}.forecast`, value: breach.value, threshold, operator: "gt", supportingRecordIds: [p.id], provenance: prov(p.executionSource, p.id, "predicted", [`Forecast source: ${p.executionSource}`]) }];
}

export function evaluateSimulationAlerts(s: SimulationResult): Draft[] {
  const out: Draft[] = [];
  const st = s.stressed as { unservedTrafficGb?: number; availabilityPercent?: number | null; unmetEnergyKwh?: number };
  if ((st.unservedTrafficGb ?? 0) > 0) out.push({ category: "service degradation", severity: "moderate", title: `Simulation ${s.id.slice(-6)}: unserved demand under stress`, metric: "simulation.unservedTrafficGb", value: st.unservedTrafficGb ?? 0, threshold: 0, operator: "gt", supportingRecordIds: [s.id], provenance: prov("simulation", s.id, "simulated") });
  if ((st.unmetEnergyKwh ?? 0) > 0) out.push({ category: "energy demand", severity: "high", title: `Simulation ${s.id.slice(-6)}: energy deficit / load shed`, metric: "simulation.unmetEnergyKwh", value: st.unmetEnergyKwh ?? 0, threshold: 0, operator: "gt", supportingRecordIds: [s.id], provenance: prov("simulation", s.id, "simulated") });
  return out;
}

/** Merge new drafts into existing alerts, deduplicating active episodes. */
export function mergeAlerts(existing: Alert[], drafts: Draft[], workspaceId: string): { next: Alert[]; added: number } {
  const ts = nowIso();
  const key = (a: { metric: string; supportingRecordIds: string[]; threshold: number }) => `${a.metric}|${a.supportingRecordIds.join(",")}|${a.threshold}`;
  const active = new Map(existing.filter((a) => a.workspaceId === workspaceId && a.status !== "resolved" && a.status !== "dismissed").map((a) => [key(a), a]));
  const next = [...existing];
  let added = 0;
  for (const d of drafts) {
    const k = key(d);
    const ex = active.get(k);
    if (ex) {
      if (ex.value !== d.value) {
        const i = next.indexOf(ex);
        next[i] = { ...ex, value: d.value, updatedAt: ts, revision: ex.revision + 1 };
      }
      continue;
    }
    const a: Alert = { ...d, id: newId("alr"), workspaceId, createdAt: ts, updatedAt: ts, revision: 1, status: "new" };
    next.push(a);
    active.set(k, a);
    added++;
  }
  return { next, added };
}
