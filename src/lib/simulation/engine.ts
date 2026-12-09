/**
 * Simulation engine v1.0-proposed — simplified browser engineering model.
 * NOT a validated RF or commercial 6G network simulator. Same snapshot + seeds + engine version
 * reproduce outputs exactly (no wall-clock or Math.random use inside).
 */
import type { Modifiers } from "../schemas";
import { mulberry32, deriveSeed, normal } from "../rng";
import { quantile } from "../util";

export const SIMULATION_VERSION = "1.0-proposed";
export const SIM_LIMITS = { maxRepetitions: 100, maxTimeSteps: 720, maxAssetStepEvaluations: 2_000_000 };
export const SIM_DEFAULTS = { durationHours: 72, timeStepMinutes: 60, repetitions: 20, randomSeed: 2048 };

export const TEMPLATES: { id: string; name: string; modifiers: Modifiers; renewableCapacityMultiplier?: number; note?: string }[] = [
  { id: "SC-001", name: "Baseline", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0 } },
  { id: "SC-002", name: "High connectivity demand", modifiers: { trafficMultiplier: 1.4, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0 } },
  { id: "SC-003", name: "Spectrum congestion", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 0.75, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0 } },
  { id: "SC-004", name: "Energy supply disruption", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 1, gridPowerMultiplier: 0.65, temperatureDeltaC: 0, simulatedOutageRate: 0 } },
  { id: "SC-005", name: "Renewable transition", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0 }, renewableCapacityMultiplier: 1.5, note: "apply via editable decision variables; not a measured transition" },
  { id: "SC-006", name: "Extreme weather", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 5, simulatedOutageRate: 0.05 } },
  { id: "SC-007", name: "Infrastructure failure", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0.1 } },
  { id: "SC-008", name: "Combined stress", modifiers: { trafficMultiplier: 1.4, bandwidthMultiplier: 0.75, gridPowerMultiplier: 0.65, temperatureDeltaC: 5, simulatedOutageRate: 0.1 } },
  { id: "SC-009", name: "Future 6G demand", modifiers: { trafficMultiplier: 2, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0 } },
  { id: "SC-010", name: "Custom experiment", modifiers: { trafficMultiplier: 1, bandwidthMultiplier: 1, gridPowerMultiplier: 1, temperatureDeltaC: 0, simulatedOutageRate: 0 } },
];

/** Compact per-asset engineering snapshot (explicit coefficients). */
export interface SimAsset {
  id: string;
  idleKw: number; activeKw: number; coolingKwPerC: number; refTempC: number;
  peakTrafficMbps: number; backhaulMbps: number; bandwidthMHz: number | null; sinrDb: number | null; implEfficiency: number;
  solarKwp: number; batteryKwh: number; reserveKwh: number;
  tempBaseC: number; solarCf: number; tariffUsdPerKwh: number;
}

export interface Strategy {
  id: string;
  label: string;
  /** multipliers applied per asset (target subset or all) */
  bandwidthMultiplier: number;
  dutyCycle: number;
  solarMultiplier: number;
  reserveFraction: number | null; // reserve as fraction of battery capacity (null = unchanged)
  targetAssetIds: string[] | null; // null = all assets
}

export interface SimInput {
  scenarioId: string;
  modifiers: Modifiers;
  renewableCapacityMultiplier: number;
  durationHours: number;
  timeStepMinutes: number;
  repetitions: number;
  randomSeed: number;
  assets: SimAsset[];
  strategy: Strategy | null;
  serviceThreshold: number; // served/requested fraction for a "served" step
  minAvailabilityPercent: number | null;
  startIso: string;
  battery: { chargeEfficiency: number; dischargeEfficiency: number; cRate: number };
}

export interface VariantSummary {
  totalEnergyKwh: number; gridEnergyKwh: number; renewableUsedKwh: number; renewableSharePercent: number | null;
  costUsd: number; requestedTrafficGb: number; servedTrafficGb: number; unservedTrafficGb: number; unmetEnergyKwh: number;
  availabilityPercent: number | null; spectralEfficiency: number | null; energyEfficiencyBitPerJ: number | null;
  minSocKwh: number; conservationErrorKwh: number; outageSteps: number;
}

export interface SimOutput {
  baseline: VariantSummary; stressed: VariantSummary; optimized: VariantSummary | null;
  timeSeries: Record<string, number | string>[];
  distribution: Record<string, Record<string, { mean: number | null; p10: number | null; p50: number | null; p90: number | null }>>;
  violations: string[];
  workload: number;
}

export function estimateWorkload(i: Pick<SimInput, "durationHours" | "timeStepMinutes" | "repetitions" | "assets" | "strategy">) {
  const steps = Math.ceil((i.durationHours * 60) / i.timeStepMinutes);
  const variants = i.strategy ? 3 : 2;
  return { steps, evaluations: steps * i.repetitions * i.assets.length * variants, variants };
}

export function validateSimInput(i: SimInput): string[] {
  const e: string[] = [];
  const w = estimateWorkload(i);
  if (!(i.durationHours > 0)) e.push("duration must be > 0");
  if (!(i.timeStepMinutes > 0)) e.push("time step must be > 0");
  if (i.repetitions < 1 || i.repetitions > SIM_LIMITS.maxRepetitions || !Number.isInteger(i.repetitions)) e.push(`repetitions must be an integer 1–${SIM_LIMITS.maxRepetitions}`);
  if (w.steps > SIM_LIMITS.maxTimeSteps) e.push(`${w.steps} time steps exceeds limit ${SIM_LIMITS.maxTimeSteps} — reduce scope or aggregate before running`);
  if (w.evaluations > SIM_LIMITS.maxAssetStepEvaluations) e.push(`${w.evaluations.toLocaleString()} asset-step evaluations exceeds limit ${SIM_LIMITS.maxAssetStepEvaluations.toLocaleString()} — reduce scope or aggregate before running`);
  if (!i.assets.length) e.push("no assets in scope");
  const m = i.modifiers;
  if (m.trafficMultiplier < 0 || m.bandwidthMultiplier < 0 || m.gridPowerMultiplier < 0) e.push("multipliers must be ≥ 0");
  if (m.simulatedOutageRate < 0 || m.simulatedOutageRate > 1) e.push("outage rate must be within 0–1");
  return e;
}

interface Acc {
  total: number; grid: number; renew: number; cost: number; req: number; served: number; unmetE: number;
  servedSteps: number; eligible: number; bitsServed: number; hzSeconds: number; minSoc: number; consErr: number; outage: number;
}
const newAcc = (): Acc => ({ total: 0, grid: 0, renew: 0, cost: 0, req: 0, served: 0, unmetE: 0, servedSteps: 0, eligible: 0, bitsServed: 0, hzSeconds: 0, minSoc: Infinity, consErr: 0, outage: 0 });

function summarize(a: Acc): VariantSummary {
  return {
    totalEnergyKwh: a.total, gridEnergyKwh: a.grid, renewableUsedKwh: a.renew,
    renewableSharePercent: a.total > 0 ? (100 * a.renew) / a.total : null,
    costUsd: a.cost, requestedTrafficGb: a.req, servedTrafficGb: a.served, unservedTrafficGb: Math.max(0, a.req - a.served),
    unmetEnergyKwh: a.unmetE, availabilityPercent: a.eligible > 0 ? (100 * a.servedSteps) / a.eligible : null,
    spectralEfficiency: a.hzSeconds > 0 ? a.bitsServed / a.hzSeconds : null,
    energyEfficiencyBitPerJ: a.total > 0 ? a.bitsServed / (a.total * 3.6e6) : null,
    minSocKwh: Number.isFinite(a.minSoc) ? a.minSoc : 0, conservationErrorKwh: a.consErr, outageSteps: a.outage,
  };
}

interface Exo { demandNoise: Float64Array; tempNoise: Float64Array; outage: Uint8Array; cloud: Float64Array }

function exogenous(seed: number, steps: number, stepH: number, outageRate: number): Exo {
  const r = mulberry32(seed);
  const demandNoise = new Float64Array(steps), tempNoise = new Float64Array(steps), cloud = new Float64Array(steps);
  const outage = new Uint8Array(steps);
  let remaining = 0;
  for (let t = 0; t < steps; t++) {
    demandNoise[t] = normal(r, 0, 0.05);
    tempNoise[t] = normal(r, 0, 1);
    cloud[t] = 0.7 + 0.3 * r();
    // simulatedOutageRate = probability per asset per 24 h of a synthetic outage event (2–12 h, seeded)
    const p = 1 - Math.pow(1 - outageRate, stepH / 24);
    if (remaining > 0) { outage[t] = 1; remaining -= stepH; }
    else if (outageRate > 0 && r() < p) { remaining = 2 + 10 * r() - stepH; outage[t] = 1; }
  }
  return { demandNoise, tempNoise, outage, cloud };
}

interface VariantCfg { traffic: number; bw: number; grid: number; dT: number; useOutage: boolean; solarMult: number; strategy: Strategy | null }

function simulateAsset(a: SimAsset, exo: Exo, cfg: VariantCfg, input: SimInput, steps: number, stepH: number, acc: Acc, series: Float64Array[] | null) {
  const s = cfg.strategy && (!cfg.strategy.targetAssetIds || cfg.strategy.targetAssetIds.includes(a.id)) ? cfg.strategy : null;
  const bwMHz = a.bandwidthMHz !== null ? a.bandwidthMHz * cfg.bw * (s?.bandwidthMultiplier ?? 1) : null;
  const duty = s?.dutyCycle ?? 1;
  const solarKwp = a.solarKwp * cfg.solarMult * (s?.solarMultiplier ?? 1);
  const reserve = s?.reserveFraction !== null && s?.reserveFraction !== undefined ? a.batteryKwh * s.reserveFraction : a.reserveKwh;
  const { chargeEfficiency: etaC, dischargeEfficiency: etaD, cRate } = input.battery;
  const pLim = a.batteryKwh * cRate; // kW
  let soc = a.batteryKwh; // start full
  const soc0 = soc;
  let eIn = 0, eOut = 0;
  const startH = new Date(input.startIso).getUTCHours();
  const peakPowerNeed = a.activeKw + a.coolingKwPerC * Math.max(0, a.tempBaseC + 6 + cfg.dT + 3 - a.refTempC);
  const gridCap = peakPowerNeed * cfg.grid;
  for (let t = 0; t < steps; t++) {
    const hourLocal = (startH + t * stepH + 24 - 6) % 24;
    const diurnal = 0.35 + 0.65 * Math.max(0, Math.sin(((hourLocal - 6) / 24) * 2 * Math.PI) * 0.5 + 0.5) ** 1.4;
    const requested = Math.max(0, a.peakTrafficMbps * diurnal * cfg.traffic * (1 + exo.demandNoise[t]));
    const temp = a.tempBaseC + 6 * Math.sin(((hourLocal - 9) / 24) * 2 * Math.PI) + exo.tempNoise[t] + cfg.dT;
    const outageNow = cfg.useOutage && exo.outage[t] === 1;
    // capacity (estimated only)
    let capacity: number;
    if (bwMHz !== null && a.sinrDb !== null) {
      capacity = Math.min(bwMHz * a.implEfficiency * Math.log2(1 + Math.pow(10, a.sinrDb / 10)) * duty, a.backhaulMbps);
    } else capacity = a.backhaulMbps * duty;
    const servedTarget = outageNow ? 0 : Math.min(requested, capacity);
    const load = capacity > 0 ? servedTarget / capacity : 0;
    const demandKw = outageNow ? a.idleKw * 0.2 : a.idleKw * (0.7 + 0.3 * duty) + (a.activeKw - a.idleKw) * load + a.coolingKwPerC * Math.max(0, temp - a.refTempC);
    const sun = Math.max(0, Math.sin(((hourLocal - 6) / 12) * Math.PI));
    const genKw = solarKwp * sun * exo.cloud[t] * (a.solarCf / 0.2) * 0.8;
    // energy balance per step (kWh)
    const need = demandKw * stepH;
    const gen = genKw * stepH;
    const renewUsed = Math.min(need, gen);
    let deficit = need - renewUsed;
    let surplus = gen - renewUsed;
    const gridUsed = Math.min(deficit, gridCap * stepH);
    deficit -= gridUsed;
    // charge from surplus renewable only (grid-charged energy never counted renewable)
    if (surplus > 0 && a.batteryKwh > 0) {
      const room = a.batteryKwh - soc;
      const inKwh = Math.min(surplus, pLim * stepH, room / etaC);
      soc += inKwh * etaC; eIn += inKwh; surplus -= inKwh;
    }
    let fromBattery = 0;
    if (deficit > 0 && a.batteryKwh > 0) {
      const avail = Math.max(0, soc - reserve);
      const outKwh = Math.min(deficit, pLim * stepH, avail * etaD);
      soc -= outKwh / etaD; eOut += outKwh / etaD; fromBattery = outKwh; deficit -= outKwh;
    }
    const unmet = Math.max(0, deficit);
    const powered = unmet <= 1e-9;
    const served = powered ? servedTarget : servedTarget * Math.max(0, 1 - unmet / Math.max(need, 1e-9));
    const supplied = renewUsed + gridUsed + fromBattery;
    acc.total += supplied;
    acc.grid += gridUsed;
    acc.renew += renewUsed; // battery energy from renewable surplus is tracked via SOC, not double counted
    acc.cost += gridUsed * a.tariffUsdPerKwh;
    acc.unmetE += unmet;
    acc.req += (requested * stepH * 3600) / 1e3; // gigabits (Gb)
    acc.served += (served * stepH * 3600) / 1e3; // gigabits (Gb)
    acc.bitsServed += served * 1e6 * stepH * 3600;
    if (bwMHz !== null) acc.hzSeconds += bwMHz * 1e6 * stepH * 3600;
    if (requested > 0) { acc.eligible++; if (served >= input.serviceThreshold * requested) acc.servedSteps++; }
    if (outageNow) acc.outage++;
    if (a.batteryKwh > 0) acc.minSoc = Math.min(acc.minSoc, soc);
    if (series) {
      series[0][t] += requested; series[1][t] += served; series[2][t] += supplied / stepH; series[3][t] += gridUsed / stepH; series[4][t] += soc; series[5][t] += unmet;
    }
  }
  // energy conservation: soc_end = soc0 + ηc·in − out
  acc.consErr += Math.abs((soc - soc0) - (eIn * etaC - eOut));
}

export function runSimulation(input: SimInput, onProgress?: (done: number, total: number) => void, shouldStop?: () => boolean): SimOutput {
  const errs = validateSimInput(input);
  if (errs.length) throw new Error(errs.join("; "));
  const stepH = input.timeStepMinutes / 60;
  const { steps, evaluations } = estimateWorkload(input);
  const m = input.modifiers;
  const variants: { key: "baseline" | "stressed" | "optimized"; cfg: VariantCfg }[] = [
    { key: "baseline", cfg: { traffic: 1, bw: 1, grid: 1, dT: 0, useOutage: false, solarMult: 1, strategy: null } },
    { key: "stressed", cfg: { traffic: m.trafficMultiplier, bw: m.bandwidthMultiplier, grid: m.gridPowerMultiplier, dT: m.temperatureDeltaC, useOutage: true, solarMult: input.renewableCapacityMultiplier, strategy: null } },
  ];
  if (input.strategy) variants.push({ key: "optimized", cfg: { ...variants[1].cfg, strategy: input.strategy } });

  const perRep: Record<string, VariantSummary[]> = { baseline: [], stressed: [], optimized: [] };
  let firstSeries: Record<string, Float64Array[]> | null = null;
  const outageRate = m.simulatedOutageRate;
  for (let rep = 0; rep < input.repetitions; rep++) {
    if (shouldStop?.()) throw new Error("cancelled");
    const repSeed = deriveSeed(input.randomSeed, rep);
    const accs: Record<string, Acc> = { baseline: newAcc(), stressed: newAcc(), optimized: newAcc() };
    const series: Record<string, Float64Array[]> | null = rep === 0 ? Object.fromEntries(variants.map((v) => [v.key, Array.from({ length: 6 }, () => new Float64Array(steps))])) : null;
    input.assets.forEach((a, ai) => {
      const exo = exogenous(deriveSeed(repSeed, ai), steps, stepH, outageRate);
      for (const v of variants) simulateAsset(a, exo, v.cfg, input, steps, stepH, accs[v.key], series ? series[v.key] : null);
    });
    for (const v of variants) perRep[v.key].push(summarize(accs[v.key]));
    if (series) firstSeries = series;
    onProgress?.(rep + 1, input.repetitions);
  }
  const mean = (arr: VariantSummary[]): VariantSummary => {
    const keys = Object.keys(arr[0]) as (keyof VariantSummary)[];
    const out = {} as Record<string, number | null>;
    for (const k of keys) {
      const vals = arr.map((x) => x[k]).filter((x): x is number => x !== null);
      out[k] = vals.length === arr.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    }
    return out as unknown as VariantSummary;
  };
  const distribution: SimOutput["distribution"] = {};
  for (const v of variants) {
    distribution[v.key] = {};
    for (const k of ["gridEnergyKwh", "costUsd", "unservedTrafficGb", "availabilityPercent", "renewableSharePercent", "unmetEnergyKwh"] as (keyof VariantSummary)[]) {
      const vals = perRep[v.key].map((x) => x[k]).filter((x): x is number => x !== null).sort((a, b) => a - b);
      distribution[v.key][k] = { mean: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, p10: quantile(vals, 0.1), p50: quantile(vals, 0.5), p90: quantile(vals, 0.9) };
    }
  }
  const startMs = Date.parse(input.startIso);
  const ts: Record<string, number | string>[] = [];
  if (firstSeries) {
    for (let t = 0; t < steps; t++) {
      const row: Record<string, number | string> = { timestamp: new Date(startMs + t * stepH * 3600_000).toISOString(), requestedMbps: firstSeries.stressed[0][t] };
      for (const v of variants) {
        const s = firstSeries[v.key];
        row[`${v.key}_servedMbps`] = s[1][t];
        row[`${v.key}_powerKw`] = s[2][t];
        row[`${v.key}_gridKw`] = s[3][t];
        row[`${v.key}_socKwh`] = s[4][t];
        row[`${v.key}_unmetKwh`] = s[5][t];
      }
      row.baseline_requestedMbps = firstSeries.baseline[0][t];
      ts.push(row);
    }
  }
  const baseline = mean(perRep.baseline), stressed = mean(perRep.stressed);
  const optimized = input.strategy ? mean(perRep.optimized) : null;
  const violations: string[] = [];
  for (const [k, s] of [["stressed", stressed], ["optimized", optimized]] as const) {
    if (!s) continue;
    if (s.unservedTrafficGb > 1e-6) violations.push(`${k}: unserved demand ${s.unservedTrafficGb.toFixed(2)} Gb (mean per repetition)`);
    if (s.unmetEnergyKwh > 1e-6) violations.push(`${k}: unmet energy ${s.unmetEnergyKwh.toFixed(2)} kWh — load shed`);
    if (input.minAvailabilityPercent !== null && s.availabilityPercent !== null && s.availabilityPercent < input.minAvailabilityPercent) violations.push(`${k}: modeled availability ${s.availabilityPercent.toFixed(3)}% < required ${input.minAvailabilityPercent}%`);
    if (s.conservationErrorKwh > 1e-6) violations.push(`${k}: battery energy conservation error ${s.conservationErrorKwh.toExponential(2)} kWh`);
  }
  return { baseline, stressed, optimized, timeSeries: ts, distribution, violations, workload: evaluations };
}
