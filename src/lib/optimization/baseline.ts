/** Builds an immutable optimization baseline from an asset (and optional validated forecast). */
import type { Asset, PredictionResult } from "../schemas";
import { assetModel, regionDef } from "../demo/generator";
import type { Baseline, DecisionVariable, VariableRange } from "./engine";

export const ENGINEERING_DEFAULTS = {
  paEfficiency: 0.3,
  sectors: 3,
  packetBits: 12000,
  renewableCapexUsdPerKwDay: 1500 / (20 * 365),
  batteryCapexUsdPerKwhDay: 300 / (10 * 365),
  redundancyUnavailabilityFactor: 0.6,
  status: "research_assumptions_require_review",
};

export function buildBaseline(asset: Asset, forecast?: PredictionResult | null): Baseline {
  const m = assetModel(asset);
  const reg = regionDef(asset.regionId);
  const peakForecast = forecast && forecast.status === "completed" && forecast.unit === "Mbps" && forecast.forecast.length
    ? Math.max(...forecast.forecast.map((p) => p.value)) : null;
  const demand = peakForecast ?? (asset.network.throughputMbps !== null ? asset.network.throughputMbps / 0.75 : null);
  const bw = asset.spectrum.bandwidthMHz ?? 20;
  return {
    label: asset.name,
    assetIds: [asset.id],
    regionId: asset.regionId,
    frequencyMHz: asset.spectrum.frequencyMHz,
    sinrDb: asset.spectrum.sinrDb,
    demandMbps: demand,
    idleKw: m.idleKw,
    activeKw: m.activeKw,
    backhaulMbps: m.backhaulMbps,
    implEfficiency: m.implEfficiency,
    solarCapacityFactor: reg?.solarCf ?? 0.2,
    tariffUsdPerKwh: asset.energy.tariffUsdPerKwh ?? reg?.tariff ?? 0.12,
    batteryCapacityKwh: asset.energy.batteryCapacityKwh ?? 0,
    criticalLoadKw: m.criticalLoadKw,
    baseLatencyMs: asset.network.latencyMs !== null ? asset.network.latencyMs * 0.6 : null,
    baseAvailabilityPercent: asset.resilience.availabilityPercent ?? asset.network.availabilityPercent,
    paEfficiency: ENGINEERING_DEFAULTS.paEfficiency,
    sectors: ENGINEERING_DEFAULTS.sectors,
    packetBits: ENGINEERING_DEFAULTS.packetBits,
    renewableCapexUsdPerKwDay: ENGINEERING_DEFAULTS.renewableCapexUsdPerKwDay,
    batteryCapexUsdPerKwhDay: ENGINEERING_DEFAULTS.batteryCapexUsdPerKwhDay,
    redundancyKwEach: m.idleKw * 0.08,
    redundancyUnavailabilityFactor: ENGINEERING_DEFAULTS.redundancyUnavailabilityFactor,
    variables: {
      bandwidthMHz: bw,
      txPowerDbm: asset.spectrum.txPowerDbm ?? 40,
      dutyCycle: 1,
      renewableCapacityKw: m.solarKwp,
      batteryReserveKwh: asset.energy.batteryReserveKwh ?? 0,
      trafficAllocationMbps: demand ?? 0,
      redundancyResources: 1,
    },
  };
}

export function defaultRanges(b: Baseline, maxBw: number | null): Record<DecisionVariable, VariableRange> {
  const v = b.variables;
  const bwMax = Math.max(v.bandwidthMHz, maxBw ?? v.bandwidthMHz * 1.5);
  const d = b.demandMbps ?? v.trafficAllocationMbps;
  return {
    bandwidthMHz: { min: Math.max(5, Math.round(v.bandwidthMHz * 0.5)), max: Math.round(bwMax), steps: 4 },
    txPowerDbm: { min: Math.round(v.txPowerDbm - 6), max: Math.round(v.txPowerDbm + 2), steps: 3 },
    dutyCycle: { min: 0.6, max: 1, steps: 3 },
    renewableCapacityKw: { min: 0, max: Math.max(10, Math.round(v.renewableCapacityKw * 2) || 10), steps: 3 },
    batteryReserveKwh: { min: 0, max: Math.round(b.batteryCapacityKwh), steps: 3 },
    trafficAllocationMbps: { min: Math.round(d * 0.7), max: Math.round(d), steps: 2 },
    redundancyResources: { min: 0, max: 3, steps: 4 },
  };
}
