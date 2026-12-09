/** Per-asset and portfolio index computation with full calculation breakdown (M01-F02, F10; AC02, AC04). */
import type { Asset, Classification } from "../schemas";
import {
  NORMALIZATION_DEFAULTS as N, normalize, utilizationDesirability, recoveryCapability, spectralEfficiency,
  energyEfficiency, sei, eei, iri, spi, isNum, ratioOfSums, dbToLinear, linearToDb, type Weights, DEFAULT_WEIGHTS,
} from "./formulas";

export interface IndexBreakdown {
  value: number | null;
  inputs: Record<string, number | null>;
  missing: string[];
  formula: string;
  denominator?: string;
}

export interface AssetIndices {
  assetId: string;
  se: number | null;
  ee: number | null;
  SEI: IndexBreakdown;
  EEI: IndexBreakdown;
  IRI: IndexBreakdown;
  SPI: IndexBreakdown;
}

const missingOf = (o: Record<string, number | null>) => Object.entries(o).filter(([, v]) => v === null).map(([k]) => k);

export function energyIntensityKwhPerGb(throughputMbps: number | null, powerKw: number | null): number | null {
  if (!isNum(throughputMbps) || !isNum(powerKw) || throughputMbps <= 0) return null;
  const gbPerHour = (throughputMbps * 3600) / 8 / 1000;
  return powerKw / gbPerHour;
}

export function assetIndices(a: Asset, w: Weights = DEFAULT_WEIGHTS): AssetIndices {
  const se = spectralEfficiency(a.spectrum.throughputMbps, a.spectrum.bandwidthMHz);
  const thr = a.network.throughputMbps ?? a.spectrum.throughputMbps;
  const ee = energyEfficiency(thr, a.energy.powerKw);

  const sIn = {
    S_n: normalize(se, N.spectrumEfficiency.lower, N.spectrumEfficiency.upper),
    U_n: a.spectrum.utilizationPercent === null ? null : utilizationDesirability(a.spectrum.utilizationPercent / 100, N.utilizationDesirability.idealLow, N.utilizationDesirability.idealHigh),
    Q_n: normalize(a.spectrum.sinrDb, N.sinr.lower, N.sinr.upper),
  };
  const eIn = {
    E_n: normalize(ee, N.energyEfficiency.lower, N.energyEfficiency.upper),
    G_n: a.energy.renewableSharePercent === null ? null : a.energy.renewableSharePercent / 100,
    W_n: normalize(energyIntensityKwhPerGb(thr, a.energy.powerKw), N.energyIntensity.lower, N.energyIntensity.upper, true),
  };
  const avail = a.resilience.availabilityPercent ?? a.network.availabilityPercent;
  const rIn = {
    A: avail === null ? null : avail / 100,
    D: a.resilience.redundancyScore === null ? null : a.resilience.redundancyScore / 100,
    C: recoveryCapability(a.resilience.recoveryHours, N.recoveryCapability.targetMaximumHours),
    F: a.resilience.failureProbability,
  };
  const SEI = { value: sei(sIn.S_n, sIn.U_n, sIn.Q_n), inputs: sIn, missing: missingOf(sIn), formula: "100·(0.4·S_n + 0.3·U_n + 0.3·Q_n)", denominator: "SE = throughput / bandwidth" };
  const EEI = { value: eei(eIn.E_n, eIn.G_n, eIn.W_n), inputs: eIn, missing: missingOf(eIn), formula: "100·(0.5·E_n + 0.3·G_n + 0.2·W_n)", denominator: "EE = throughput / power" };
  const IRI = { value: iri(rIn.A, rIn.D, rIn.C, rIn.F), inputs: rIn, missing: missingOf(rIn), formula: "100·(0.35A + 0.25D + 0.20C + 0.20(1−F))" };
  const spIn = { SEI: SEI.value, EEI: EEI.value, IRI: IRI.value };
  const SPI = { value: spi(SEI.value, EEI.value, IRI.value, w), inputs: spIn, missing: missingOf(spIn), formula: `${w.spectrum.toFixed(2)}·SEI + ${w.energy.toFixed(2)}·EEI + ${w.resilience.toFixed(2)}·IRI` };
  return { assetId: a.id, se, ee, SEI, EEI, IRI, SPI };
}

export interface PortfolioIndices {
  eligible: number;
  total: number;
  classifications: Classification[];
  aggregateSE: number | null;
  aggregateEE: number | null;
  totalPowerKw: number | null;
  totalThroughputMbps: number | null;
  SEI: IndexBreakdown;
  EEI: IndexBreakdown;
  IRI: IndexBreakdown;
  SPI: IndexBreakdown;
  missingCounts: Record<string, number>;
}

/**
 * Portfolio indices: physical efficiencies are aggregated as ratios of sums (M01-F10).
 * SEI/EEI are computed from aggregated physical quantities; IRI is the mean of eligible asset IRIs (stated in breakdown).
 */
export function portfolioIndices(assets: Asset[], w: Weights = DEFAULT_WEIGHTS): PortfolioIndices {
  const active = assets.filter((a) => a.status !== "archived");
  const radio = active.filter((a) => isNum(a.spectrum.bandwidthMHz) && isNum(a.spectrum.throughputMbps));
  const aggSE = ratioOfSums(radio.map((a) => a.spectrum.throughputMbps), radio.map((a) => a.spectrum.bandwidthMHz));
  const thrs = active.map((a) => a.network.throughputMbps ?? a.spectrum.throughputMbps);
  const pws = active.map((a) => a.energy.powerKw);
  // EE as ratio of sums over assets with both values, converted: Mbps/kW → bit/J
  const eeRatio = ratioOfSums(thrs.map((t, i) => (isNum(t) && isNum(pws[i]) ? t : null)), pws.map((p, i) => (isNum(p) && isNum(thrs[i]) ? p : null)));
  const aggEE = eeRatio === null ? null : (eeRatio * 1e6) / 1000;
  const totalPowerKw = pws.some(isNum) ? pws.filter(isNum).reduce((x, y) => x + y, 0) : null;
  const totalThr = thrs.some(isNum) ? thrs.filter(isNum).reduce((x, y) => x + y, 0) : null;

  const bwWeightedUtil = ratioOfSums(radio.map((a) => (isNum(a.spectrum.utilizationPercent) ? (a.spectrum.utilizationPercent / 100) * (a.spectrum.bandwidthMHz as number) : null)), radio.map((a) => (isNum(a.spectrum.utilizationPercent) ? a.spectrum.bandwidthMHz : null)));
  const sinrLin = ratioOfSums(radio.map((a) => (isNum(a.spectrum.sinrDb) ? dbToLinear(a.spectrum.sinrDb) * (a.spectrum.bandwidthMHz as number) : null)), radio.map((a) => (isNum(a.spectrum.sinrDb) ? a.spectrum.bandwidthMHz : null)));
  const sIn = {
    S_n: normalize(aggSE, N.spectrumEfficiency.lower, N.spectrumEfficiency.upper),
    U_n: utilizationDesirability(bwWeightedUtil),
    Q_n: sinrLin === null || sinrLin <= 0 ? null : normalize(linearToDb(sinrLin), N.sinr.lower, N.sinr.upper),
  };
  const energyTot = active.map((a) => a.energy.energyKwh);
  const renewTot = active.map((a) => (isNum(a.energy.energyKwh) && isNum(a.energy.renewableSharePercent) ? (a.energy.energyKwh * a.energy.renewableSharePercent) / 100 : null));
  const G = ratioOfSums(renewTot, renewTot.map((v, i) => (v === null ? null : energyTot[i])));
  const eIn = {
    E_n: normalize(aggEE, N.energyEfficiency.lower, N.energyEfficiency.upper),
    G_n: G,
    W_n: normalize(energyIntensityKwhPerGb(totalThr, totalPowerKw), N.energyIntensity.lower, N.energyIntensity.upper, true),
  };
  const per = active.map((a) => assetIndices(a, w));
  const iris = per.map((p) => p.IRI.value).filter(isNum);
  const IRIv = iris.length ? iris.reduce((x, y) => x + y, 0) / iris.length : null;
  const SEIv = sei(sIn.S_n, sIn.U_n, sIn.Q_n);
  const EEIv = eei(eIn.E_n, eIn.G_n, eIn.W_n);
  const missingCounts: Record<string, number> = {
    "spectrum.bandwidthMHz (radio)": active.filter((a) => ["macro_base_station", "small_cell", "experimental_node"].includes(a.type) && !isNum(a.spectrum.bandwidthMHz)).length,
    "energy.powerKw": active.filter((a) => !isNum(a.energy.powerKw)).length,
    "resilience.failureProbability": active.filter((a) => !isNum(a.resilience.failureProbability)).length,
    "resilience.recoveryHours": active.filter((a) => !isNum(a.resilience.recoveryHours)).length,
    "network.latencyMs": active.filter((a) => a.network.throughputMbps !== null && !isNum(a.network.latencyMs)).length,
    "IRI unavailable": per.filter((p) => p.IRI.value === null).length,
  };
  const cls = Array.from(new Set(active.map((a) => a.provenance.classification)));
  const spIn = { SEI: SEIv, EEI: EEIv, IRI: IRIv };
  return {
    eligible: active.length, total: assets.length, classifications: cls,
    aggregateSE: aggSE, aggregateEE: aggEE, totalPowerKw, totalThroughputMbps: totalThr,
    SEI: { value: SEIv, inputs: { ...sIn, aggregateSE: aggSE, bandwidthWeightedUtilization: bwWeightedUtil }, missing: missingOf(sIn), formula: "100·(0.4·S_n + 0.3·U_n + 0.3·Q_n) on aggregated quantities", denominator: `Σ throughput / Σ bandwidth over ${radio.length} radio assets` },
    EEI: { value: EEIv, inputs: { ...eIn, aggregateEE: aggEE }, missing: missingOf(eIn), formula: "100·(0.5·E_n + 0.3·G_n + 0.2·W_n) on aggregated quantities", denominator: "Σ throughput / Σ power (ratio of sums)" },
    IRI: { value: IRIv, inputs: { eligibleAssets: iris.length, excludedAssets: per.length - iris.length }, missing: iris.length ? [] : ["no asset with complete IRI inputs"], formula: "mean of eligible asset IRI = 100·(0.35A + 0.25D + 0.20C + 0.20(1−F))", denominator: `${iris.length} eligible of ${per.length}` },
    SPI: { value: spi(SEIv, EEIv, IRIv, w), inputs: spIn, missing: missingOf(spIn), formula: `${w.spectrum.toFixed(2)}·SEI + ${w.energy.toFixed(2)}·EEI + ${w.resilience.toFixed(2)}·IRI` },
    missingCounts,
  };
}

export type RiskBand = "low" | "moderate" | "elevated" | "high" | "unknown";
export function riskBand(iriValue: number | null): RiskBand {
  if (iriValue === null) return "unknown";
  if (iriValue >= 80) return "low";
  if (iriValue >= 65) return "moderate";
  if (iriValue >= 50) return "elevated";
  return "high";
}
