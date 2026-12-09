/**
 * SPECTRA-6G computation library — formula set version 1.0-proposed.
 * Rules: SI units internally, null (never zero) for missing inputs or zero denominators,
 * raw unrounded values stored, rounding only at display time.
 */
export const COMPUTATION_VERSION = "1.0-proposed";

export type Num = number | null | undefined;

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const all = (...v: Num[]): boolean => v.every(isNum);

/** Spectral efficiency, bit/s/Hz. Guard: bandwidthMHz > 0 */
export function spectralEfficiency(throughputMbps: Num, bandwidthMHz: Num): number | null {
  if (!all(throughputMbps, bandwidthMHz) || (bandwidthMHz as number) <= 0 || (throughputMbps as number) < 0) return null;
  return ((throughputMbps as number) * 1e6) / ((bandwidthMHz as number) * 1e6);
}

export const dbmToWatts = (dbm: number): number => Math.pow(10, (dbm - 30) / 10);
export const wattsToDbm = (w: number): number => 10 * Math.log10(w) + 30;
export const dbToLinear = (db: number): number => Math.pow(10, db / 10);
export const linearToDb = (x: number): number => 10 * Math.log10(x);

/** SINR in dB from dBm inputs; interference summed in linear watts. */
export function sinrDb(signalDbm: Num, interferenceDbm: Num[], noiseDbm: Num): number | null {
  if (!isNum(signalDbm) || !isNum(noiseDbm)) return null;
  if (!interferenceDbm.every(isNum)) return null;
  const s = dbmToWatts(signalDbm);
  const denom = (interferenceDbm as number[]).reduce((a, d) => a + dbmToWatts(d), 0) + dbmToWatts(noiseDbm);
  if (!(s > 0) || !(denom > 0)) return null;
  return 10 * Math.log10(s / denom);
}

export interface PowerSample { powerKw: Num; deltaHours: Num }
/** Energy kWh = Σ powerKw·Δh. Returns null when any interval invalid; reports gaps. */
export function energyKwh(samples: PowerSample[]): { value: number | null; gaps: number } {
  let sum = 0;
  let gaps = 0;
  for (const s of samples) {
    if (!isNum(s.powerKw) || !isNum(s.deltaHours)) { gaps++; continue; }
    if (s.powerKw < 0 || s.deltaHours <= 0) return { value: null, gaps };
    sum += s.powerKw * s.deltaHours;
  }
  if (samples.length === 0 || gaps === samples.length) return { value: null, gaps };
  return { value: sum, gaps };
}

/** Energy efficiency, bit/J. Guard: powerKw > 0 */
export function energyEfficiency(throughputMbps: Num, powerKw: Num): number | null {
  if (!all(throughputMbps, powerKw) || (powerKw as number) <= 0 || (throughputMbps as number) < 0) return null;
  return ((throughputMbps as number) * 1e6) / ((powerKw as number) * 1000);
}

/** Cost USD = Σ energyKwh[t]·tariff[t]; intervals must align. */
export function energyCost(energy: Num[], tariff: Num[]): number | null {
  if (energy.length !== tariff.length || energy.length === 0) return null;
  let s = 0;
  for (let i = 0; i < energy.length; i++) {
    const e = energy[i], t = tariff[i];
    if (!isNum(e) || !isNum(t) || e < 0 || t < 0) return null;
    s += e * t;
  }
  return s;
}

/** clip((x-L)/(U-L),0,1). Rejects U<=L. lowerIsBetter → 1-NORM */
export function normalize(x: Num, lower: number, upper: number, lowerIsBetter = false): number | null {
  if (!isNum(x) || !isNum(lower) || !isNum(upper)) return null;
  if (upper <= lower) throw new RangeError(`Invalid normalization range: U (${upper}) must exceed L (${lower})`);
  const n = Math.min(1, Math.max(0, (x - lower) / (upper - lower)));
  return lowerIsBetter ? 1 - n : n;
}

/** Utilization desirability: 1 inside [idealLow, idealHigh], linear to 0 at 0 and 1. u is a fraction 0–1. */
export function utilizationDesirability(u: Num, idealLow = 0.5, idealHigh = 0.8): number | null {
  if (!isNum(u) || u < 0 || u > 1) return null;
  if (u >= idealLow && u <= idealHigh) return 1;
  if (u < idealLow) return idealLow === 0 ? 1 : u / idealLow;
  return idealHigh === 1 ? 1 : (1 - u) / (1 - idealHigh);
}

export function recoveryCapability(recoveryHours: Num, targetMaximumHours = 24): number | null {
  const n = normalize(recoveryHours, 0, targetMaximumHours);
  return n === null ? null : 1 - n;
}

/** SEI = 100(0.4·S_n + 0.3·U_n + 0.3·Q_n) */
export function sei(Sn: Num, Un: Num, Qn: Num): number | null {
  if (!all(Sn, Un, Qn)) return null;
  return 100 * (0.4 * (Sn as number) + 0.3 * (Un as number) + 0.3 * (Qn as number));
}

/** EEI = 100(0.5·E_n + 0.3·G_n + 0.2·W_n) */
export function eei(En: Num, Gn: Num, Wn: Num): number | null {
  if (!all(En, Gn, Wn)) return null;
  return 100 * (0.5 * (En as number) + 0.3 * (Gn as number) + 0.2 * (Wn as number));
}

/** IRI = 100(0.35A + 0.25D + 0.20C + 0.20(1-F)); F must be a calibrated failure probability. */
export function iri(A: Num, D: Num, C: Num, F: Num): number | null {
  if (!all(A, D, C, F)) return null;
  for (const v of [A, D, C, F] as number[]) if (v < 0 || v > 1) return null;
  return 100 * (0.35 * (A as number) + 0.25 * (D as number) + 0.2 * (C as number) + 0.2 * (1 - (F as number)));
}

export interface Weights { spectrum: number; energy: number; resilience: number }
export const DEFAULT_WEIGHTS: Weights = { spectrum: 0.4, energy: 0.3, resilience: 0.3 };

/** Normalize nonnegative weights to sum 1. Throws when all zero or any negative. */
export function normalizeWeights(w: Weights): Weights {
  const vals = [w.spectrum, w.energy, w.resilience];
  if (vals.some((v) => !isNum(v) || v < 0)) throw new RangeError("Weights must be finite and nonnegative");
  const total = vals.reduce((a, b) => a + b, 0);
  if (total <= 0) throw new RangeError("Total weight must be greater than zero");
  return { spectrum: w.spectrum / total, energy: w.energy / total, resilience: w.resilience / total };
}

/** SPI = ws·SEI + we·EEI + wr·IRI; requires complete component scores and weights summing to 1. */
export function spi(SEI: Num, EEI: Num, IRI: Num, w: Weights = DEFAULT_WEIGHTS): number | null {
  if (!all(SEI, EEI, IRI)) return null;
  const sum = w.spectrum + w.energy + w.resilience;
  if (Math.abs(sum - 1) > 1e-9 || [w.spectrum, w.energy, w.resilience].some((v) => v < 0)) return null;
  return w.spectrum * (SEI as number) + w.energy * (EEI as number) + w.resilience * (IRI as number);
}

/** Backup autonomy hours = max(0, stored − reserve)·η_discharge / criticalLoadKw */
export function backupHours(storedKwh: Num, reserveKwh: Num, dischargeEfficiency: Num, criticalLoadKw: Num): number | null {
  if (!all(storedKwh, reserveKwh, dischargeEfficiency, criticalLoadKw)) return null;
  if ((criticalLoadKw as number) <= 0) return null; // not applicable
  return (Math.max(0, (storedKwh as number) - (reserveKwh as number)) * (dischargeEfficiency as number)) / (criticalLoadKw as number);
}

export function delta(comparison: Num, baseline: Num): number | null {
  if (!all(comparison, baseline)) return null;
  return (comparison as number) - (baseline as number);
}

export function percentDelta(comparison: Num, baseline: Num): number | null {
  if (!all(comparison, baseline) || baseline === 0) return null;
  return (100 * ((comparison as number) - (baseline as number))) / Math.abs(baseline as number);
}

/** Aggregate efficiency as ratio of sums (not mean of ratios). */
export function ratioOfSums(num: Num[], den: Num[]): number | null {
  let n = 0, d = 0, used = 0;
  for (let i = 0; i < num.length; i++) {
    if (isNum(num[i]) && isNum(den[i])) { n += num[i] as number; d += den[i] as number; used++; }
  }
  if (used === 0 || d <= 0) return null;
  return n / d;
}

export const NORMALIZATION_DEFAULTS = {
  status: "research_assumptions_require_review",
  spectrumEfficiency: { lower: 0, upper: 10, unit: "bit/s/Hz" },
  energyEfficiency: { lower: 0, upper: 200000, unit: "bit/J" },
  sinr: { lower: -10, upper: 30, unit: "dB" },
  utilizationDesirability: { idealLow: 0.5, idealHigh: 0.8 },
  recoveryCapability: { targetMaximumHours: 24 },
  /** W_n reference for energy-per-traffic weighting: documented assumption (kWh per GB served lower is better). */
  energyIntensity: { lower: 0, upper: 0.5, unit: "kWh/GB" },
} as const;

export type NormalizationConfig = typeof NORMALIZATION_DEFAULTS;

export const FORMULA_REGISTRY = [
  { id: "SE", expression: "throughputMbps·1e6 / (bandwidthMHz·1e6)", unit: "bit/s/Hz", guards: "bandwidthMHz > 0" },
  { id: "SINR", expression: "10·log10(signalW / (Σ interferenceW + noiseW))", unit: "dB", guards: "positive signal and denominator; dBm→W via 10^((dBm−30)/10)" },
  { id: "ENERGY", expression: "Σ powerKw[t]·Δh[t]", unit: "kWh", guards: "valid intervals, nonnegative power; gaps disclosed" },
  { id: "EE", expression: "throughputMbps·1e6 / (powerKw·1000)", unit: "bit/J", guards: "powerKw > 0" },
  { id: "COST", expression: "Σ energyKwh[t]·tariffUsdPerKwh[t]", unit: "USD", guards: "aligned intervals; tariff assumptions documented" },
  { id: "NORM", expression: "clip((x−L)/(U−L),0,1)", unit: "—", guards: "finite inputs and U > L; lower-is-better uses 1−NORM" },
  { id: "SEI", expression: "100·(0.4·S_n + 0.3·U_n + 0.3·Q_n)", unit: "index", guards: "all normalized inputs available" },
  { id: "EEI", expression: "100·(0.5·E_n + 0.3·G_n + 0.2·W_n)", unit: "index", guards: "G_n renewable consumed / total; W_n against documented reference" },
  { id: "IRI", expression: "100·(0.35A + 0.25D + 0.20C + 0.20(1−F))", unit: "index", guards: "all inputs in [0,1]; F calibrated failure probability" },
  { id: "SPI", expression: "ws·SEI + we·EEI + wr·IRI", unit: "index", guards: "weights nonnegative, sum = 1; complete components" },
  { id: "BACKUP", expression: "max(0, stored − reserve)·η_d / criticalLoadKw", unit: "hours", guards: "criticalLoadKw > 0" },
  { id: "DELTA", expression: "comparison − baseline", unit: "unit of metric", guards: "aligned units and scope" },
  { id: "PERCENT_DELTA", expression: "100·(comparison − baseline)/|baseline|", unit: "%", guards: "baseline ≠ 0" },
] as const;
