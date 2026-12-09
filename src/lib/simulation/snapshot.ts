import type { Asset, OptimizationResult } from "../schemas";
import { assetModel, regionDef } from "../demo/generator";
import type { SimAsset, Strategy } from "./engine";

export function toSimAsset(a: Asset): SimAsset {
  const m = assetModel(a);
  const reg = regionDef(a.regionId);
  return {
    id: a.id, idleKw: m.idleKw, activeKw: m.activeKw, coolingKwPerC: m.coolingKwPerC, refTempC: m.refTempC,
    peakTrafficMbps: m.peakTrafficMbps, backhaulMbps: m.backhaulMbps, bandwidthMHz: a.spectrum.bandwidthMHz, sinrDb: a.spectrum.sinrDb,
    implEfficiency: m.implEfficiency, solarKwp: m.solarKwp, batteryKwh: m.batteryKwh, reserveKwh: m.reserveKwh,
    tempBaseC: reg?.tempBaseC ?? 15, solarCf: reg?.solarCf ?? 0.2, tariffUsdPerKwh: a.energy.tariffUsdPerKwh ?? reg?.tariff ?? 0.12,
  };
}

export const LOCAL_STRATEGIES: Strategy[] = [
  { id: "renewable_storage", label: "Local strategy: +50% solar, 30% battery reserve", bandwidthMultiplier: 1, dutyCycle: 1, solarMultiplier: 1.5, reserveFraction: 0.3, targetAssetIds: null },
  { id: "adaptive_duty", label: "Local strategy: 85% duty cycle (energy saving)", bandwidthMultiplier: 1, dutyCycle: 0.85, solarMultiplier: 1, reserveFraction: null, targetAssetIds: null },
];

/** Derive a strategy from a saved optimization candidate, scaled relative to its baseline. */
export function strategyFromOptimization(opt: OptimizationResult, candidateId: string, scope: "target" | "portfolio"): Strategy | null {
  const c = opt.candidates.find((x) => x.id === candidateId);
  const base = (opt.inputSnapshot.baseline as { variables?: Record<string, number>; assetIds?: string[]; batteryCapacityKwh?: number } | undefined);
  if (!c || !base?.variables) return null;
  const bv = base.variables;
  const cap = base.batteryCapacityKwh ?? 0;
  return {
    id: `opt:${opt.id}:${candidateId}`,
    label: `Optimization ${candidateId} (${scope === "target" ? "target assets" : "portfolio, ratio-scaled"})`,
    bandwidthMultiplier: bv.bandwidthMHz > 0 && Number.isFinite(c.variables.bandwidthMHz) ? c.variables.bandwidthMHz / bv.bandwidthMHz : 1,
    dutyCycle: c.variables.dutyCycle ?? 1,
    solarMultiplier: c.variables.renewableCapacityKw === undefined ? 1 : bv.renewableCapacityKw > 0 ? c.variables.renewableCapacityKw / bv.renewableCapacityKw : c.variables.renewableCapacityKw > 0 ? 1.5 : 1,
    reserveFraction: cap > 0 && c.variables.batteryReserveKwh !== undefined ? c.variables.batteryReserveKwh / cap : null,
    targetAssetIds: scope === "target" ? base.assetIds ?? null : null,
  };
}
