/**
 * Adaptive optimization engine v1.0-proposed.
 * Bounded grid / seeded sampling → engineering model → hard constraints → Pareto filter → weighted ranking.
 * Claim policy: best feasible sampled candidate, not a guaranteed global optimum.
 */
import type { Authorization, Candidate, ConstraintSet } from "../schemas";
import type { Weights } from "../compute/formulas";
import { mulberry32 } from "../rng";
import { dbmToWatts, normalize, normalizeWeights, backupHours, isNum } from "../compute/formulas";

export const OPTIMIZATION_VERSION = "1.0-proposed";
export const CANDIDATE_BUDGET = 1000;

export const DECISION_VARIABLES = ["bandwidthMHz", "txPowerDbm", "dutyCycle", "renewableCapacityKw", "batteryReserveKwh", "trafficAllocationMbps", "redundancyResources"] as const;
export type DecisionVariable = (typeof DECISION_VARIABLES)[number];
export type Variables = Record<DecisionVariable, number>;

export interface VariableRange { min: number; max: number; steps: number }

/** Explicit, editable engineering coefficients for the optimization target. */
export interface Baseline {
  label: string;
  assetIds: string[];
  regionId: string;
  frequencyMHz: number | null;
  sinrDb: number | null;
  demandMbps: number | null;
  idleKw: number;
  activeKw: number;
  backhaulMbps: number;
  implEfficiency: number;
  solarCapacityFactor: number;
  tariffUsdPerKwh: number;
  batteryCapacityKwh: number;
  criticalLoadKw: number;
  baseLatencyMs: number | null;
  baseAvailabilityPercent: number | null;
  paEfficiency: number;
  sectors: number;
  packetBits: number;
  renewableCapexUsdPerKwDay: number;
  batteryCapexUsdPerKwhDay: number;
  redundancyKwEach: number;
  redundancyUnavailabilityFactor: number;
  variables: Variables;
}

export interface OptimizationInput {
  baseline: Baseline;
  ranges: Record<DecisionVariable, VariableRange>;
  constraints: Omit<ConstraintSet, "id" | "workspaceId" | "createdAt" | "updatedAt" | "revision" | "name"> & { name?: string };
  authorizations: Authorization[];
  weights: Weights;
  seed: number;
  candidateBudget: number;
  objectivePolicy: "weighted" | "spi";
  asOf: string;
}

export interface Evaluated {
  metrics: Record<string, number | null>;
  objectives: { spectrum: number; energyCost: number; resilience: number } | null;
}

export function evaluate(v: Variables, b: Baseline): Evaluated {
  const m: Record<string, number | null> = {};
  if (!isNum(b.sinrDb) || !isNum(b.demandMbps)) {
    return { metrics: { sinrDb: null, capacityMbps: null }, objectives: null };
  }
  const baseTx = b.variables.txPowerDbm;
  const sinr = b.sinrDb + (v.txPowerDbm - baseTx); // noise-limited assumption, documented
  const sinrLin = Math.pow(10, sinr / 10);
  const radioCap = v.bandwidthMHz * b.implEfficiency * Math.log2(1 + sinrLin) * v.dutyCycle;
  const capacity = Math.min(radioCap, b.backhaulMbps);
  const served = Math.min(v.trafficAllocationMbps, capacity, b.demandMbps);
  const load = capacity > 0 ? served / capacity : 1;
  const radiatedKw = ((dbmToWatts(v.txPowerDbm) * b.sectors) / b.paEfficiency / 1000) * v.dutyCycle;
  const powerKw = b.idleKw + (b.activeKw - b.idleKw) * load * v.dutyCycle + radiatedKw + v.redundancyResources * b.redundancyKwEach;
  const dailyKwh = powerKw * 24;
  const renewableKwh = Math.min(dailyKwh, v.renewableCapacityKw * b.solarCapacityFactor * 24);
  const gridKwh = dailyKwh - renewableKwh;
  const dailyCost = gridKwh * b.tariffUsdPerKwh + v.renewableCapacityKw * b.renewableCapexUsdPerKwDay + v.batteryReserveKwh * b.batteryCapexUsdPerKwhDay;
  const mu = (capacity * 1e6) / b.packetBits;
  const lambda = (served * 1e6) / b.packetBits;
  const latency = isNum(b.baseLatencyMs) && mu > lambda ? b.baseLatencyMs + 1000 / (mu - lambda) : null;
  const availability = isNum(b.baseAvailabilityPercent) ? 100 - (100 - b.baseAvailabilityPercent) * Math.pow(b.redundancyUnavailabilityFactor, v.redundancyResources) : null;
  const backup = backupHours(v.batteryReserveKwh, 0, 0.95, b.criticalLoadKw);
  const se = v.bandwidthMHz > 0 ? served / v.bandwidthMHz : null;
  Object.assign(m, {
    sinrDb: sinr, capacityMbps: capacity, servedMbps: served, unmetMbps: Math.max(0, b.demandMbps - served), load,
    powerKw, dailyEnergyKwh: dailyKwh, renewableKwh, gridKwh, renewableSharePercent: dailyKwh > 0 ? (100 * renewableKwh) / dailyKwh : null,
    dailyCostUsd: dailyCost, latencyMs: latency, availabilityPercent: availability, backupHours: backup, spectralEfficiency: se,
    energyEfficiencyBitPerJ: powerKw > 0 ? (served * 1e6) / (powerKw * 1000) : null,
  });
  const baseCost = baselineCost(b);
  const S = 0.6 * (normalize(se, 0, 10) ?? 0) + 0.4 * (b.demandMbps > 0 ? Math.min(1, served / b.demandMbps) : 0);
  const E = normalize(dailyCost, 0, Math.max(1e-9, baseCost * 2)) ?? 1;
  const R = 0.4 * Math.min(1, v.redundancyResources / 3) + 0.3 * (normalize(backup, 0, 24) ?? 0) + 0.3 * (normalize(availability, 99, 100) ?? 0);
  return { metrics: m, objectives: { spectrum: S, energyCost: E, resilience: R } };
}

function baselineCost(b: Baseline): number {
  const v = b.variables;
  if (!isNum(b.sinrDb) || !isNum(b.demandMbps)) return 1;
  const sinrLin = Math.pow(10, b.sinrDb / 10);
  const cap = Math.min(v.bandwidthMHz * b.implEfficiency * Math.log2(1 + sinrLin) * v.dutyCycle, b.backhaulMbps);
  const served = Math.min(v.trafficAllocationMbps, cap, b.demandMbps);
  const load = cap > 0 ? served / cap : 1;
  const p = b.idleKw + (b.activeKw - b.idleKw) * load * v.dutyCycle + ((dbmToWatts(v.txPowerDbm) * b.sectors) / b.paEfficiency / 1000) * v.dutyCycle + v.redundancyResources * b.redundancyKwEach;
  const daily = p * 24;
  const grid = daily - Math.min(daily, v.renewableCapacityKw * b.solarCapacityFactor * 24);
  return grid * b.tariffUsdPerKwh + v.renewableCapacityKw * b.renewableCapexUsdPerKwDay + v.batteryReserveKwh * b.batteryCapexUsdPerKwhDay;
}

export function checkConstraints(v: Variables, e: Evaluated, input: Pick<OptimizationInput, "constraints" | "authorizations" | "baseline" | "asOf">): { feasibility: Candidate["feasibility"]; violations: string[] } {
  const c = input.constraints;
  const m = e.metrics;
  const violations: string[] = [];
  const unevaluable: string[] = [];
  if (!e.objectives) unevaluable.push("baseline SINR or demand missing — engineering model cannot evaluate");

  // Authorization / experimental scope
  if (!c.experimentalOnly) {
    const f = input.baseline.frequencyMHz;
    const auths = input.authorizations.filter((a) => c.authorizationIds.includes(a.id));
    if (!auths.length || !isNum(f)) unevaluable.push("authorization evidence missing (unknown authorization is not compliance)");
    else {
      const half = v.bandwidthMHz / 2;
      const ok = auths.some((a) => {
        const notExpired = !a.expiresAt || Date.parse(a.expiresAt) > Date.parse(input.asOf);
        const effective = !a.effectiveAt || Date.parse(a.effectiveAt) <= Date.parse(input.asOf);
        const inBand = f - half >= a.frequencyMinMHz && f + half <= a.frequencyMaxMHz;
        const pw = a.maxPowerDbm === null || v.txPowerDbm <= a.maxPowerDbm;
        const geo = !a.geography?.regionId || a.geography.regionId === input.baseline.regionId;
        return notExpired && effective && inBand && pw && geo;
      });
      if (!ok) violations.push("outside modeled authorized frequency, power, geography or validity period");
    }
  }
  if (isNum(c.frequencyMinMHz) && isNum(c.frequencyMaxMHz) && isNum(input.baseline.frequencyMHz)) {
    const f = input.baseline.frequencyMHz;
    if (f - v.bandwidthMHz / 2 < c.frequencyMinMHz || f + v.bandwidthMHz / 2 > c.frequencyMaxMHz) violations.push("allocated channel outside configured frequency bounds");
  }
  if (isNum(c.maxBandwidthMHz) && v.bandwidthMHz > c.maxBandwidthMHz) violations.push(`bandwidth ${v.bandwidthMHz} MHz > max ${c.maxBandwidthMHz} MHz`);
  if (isNum(c.maxTxPowerDbm) && v.txPowerDbm > c.maxTxPowerDbm) violations.push(`transmit power ${v.txPowerDbm} dBm > limit ${c.maxTxPowerDbm} dBm`);
  if (e.objectives) {
    if (isNum(c.minThroughputMbps) && (m.servedMbps ?? 0) < c.minThroughputMbps) violations.push(`throughput ${(m.servedMbps ?? 0).toFixed(1)} < min ${c.minThroughputMbps} Mbps`);
    if (isNum(c.maxLatencyMs)) {
      if (m.latencyMs === null) unevaluable.push("latency unknown (no queue model input or saturated)");
      else if (m.latencyMs > c.maxLatencyMs) violations.push(`latency ${m.latencyMs.toFixed(1)} > max ${c.maxLatencyMs} ms`);
    }
    if (isNum(c.minSinrDb) && (m.sinrDb ?? -Infinity) < c.minSinrDb) violations.push(`SINR ${(m.sinrDb ?? 0).toFixed(1)} < min ${c.minSinrDb} dB`);
    if (isNum(c.maxPowerKw) && (m.powerKw ?? Infinity) > c.maxPowerKw) violations.push(`power ${(m.powerKw ?? 0).toFixed(2)} > max ${c.maxPowerKw} kW`);
    if (isNum(c.minAvailabilityPercent)) {
      if (m.availabilityPercent === null) unevaluable.push("availability baseline missing");
      else if (m.availabilityPercent < c.minAvailabilityPercent) violations.push(`availability ${m.availabilityPercent.toFixed(3)}% < min ${c.minAvailabilityPercent}%`);
    }
  }
  if (isNum(c.minReserveKwh) && v.batteryReserveKwh < c.minReserveKwh) violations.push(`battery reserve ${v.batteryReserveKwh} < min ${c.minReserveKwh} kWh`);
  if (v.batteryReserveKwh > input.baseline.batteryCapacityKwh) violations.push("battery reserve exceeds installed capacity (conservation)");
  if (isNum(input.baseline.demandMbps) && v.trafficAllocationMbps > input.baseline.demandMbps * 1.0001) violations.push("traffic allocation exceeds requested demand (conservation)");
  if (violations.length) return { feasibility: "infeasible", violations };
  if (unevaluable.length) return { feasibility: "unevaluable", violations: unevaluable };
  return { feasibility: "feasible", violations: [] };
}

export function levels(r: VariableRange): number[] {
  if (r.steps <= 1 || r.max === r.min) return [r.min];
  return Array.from({ length: r.steps }, (_, i) => r.min + ((r.max - r.min) * i) / (r.steps - 1));
}

export function generateCandidates(ranges: Record<DecisionVariable, VariableRange>, budget: number, seed: number, baseline: Variables): Variables[] {
  const lv = DECISION_VARIABLES.map((k) => levels(ranges[k]));
  const total = lv.reduce((a, l) => a * l.length, 1);
  const out: Variables[] = [{ ...baseline }];
  if (total <= budget - 1) {
    const idx = new Array(lv.length).fill(0);
    for (let n = 0; n < total; n++) {
      const v = {} as Variables;
      DECISION_VARIABLES.forEach((k, i) => (v[k] = lv[i][idx[i]]));
      out.push(v);
      for (let i = lv.length - 1; i >= 0; i--) {
        if (++idx[i] < lv[i].length) break;
        idx[i] = 0;
      }
    }
  } else {
    const r = mulberry32(seed);
    const seen = new Set<string>();
    let guard = 0;
    while (out.length < budget && guard++ < budget * 20) {
      const v = {} as Variables;
      DECISION_VARIABLES.forEach((k, i) => (v[k] = lv[i][Math.floor(r() * lv[i].length)]));
      const key = DECISION_VARIABLES.map((k) => v[k]).join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(v);
    }
  }
  return out;
}

export function dominates(a: Candidate["objectiveValues"], b: Candidate["objectiveValues"]): boolean {
  const ge = a.spectrum >= b.spectrum && a.energyCost <= b.energyCost && a.resilience >= b.resilience;
  const strict = a.spectrum > b.spectrum || a.energyCost < b.energyCost || a.resilience > b.resilience;
  return ge && strict;
}

export function paretoFront(cands: Candidate[]): Candidate[] {
  const feas = cands.filter((c) => c.feasibility === "feasible");
  return feas.filter((c) => !feas.some((o) => o !== c && dominates(o.objectiveValues, c.objectiveValues)));
}

export function weightedScore(o: Candidate["objectiveValues"], w: Weights): number {
  return w.spectrum * o.spectrum - w.energy * o.energyCost + w.resilience * o.resilience;
}

/** Sort by score desc, tie-break higher resilience, lower energy, stable ID. */
export function rank(cands: Candidate[]): Candidate[] {
  return [...cands].sort((a, b) =>
    (b.weightedScore ?? -Infinity) - (a.weightedScore ?? -Infinity) ||
    b.objectiveValues.resilience - a.objectiveValues.resilience ||
    a.objectiveValues.energyCost - b.objectiveValues.energyCost ||
    a.id.localeCompare(b.id));
}

export interface RunOutput {
  status: "completed" | "infeasible";
  candidates: Candidate[];
  paretoIds: string[];
  rankedIds: string[];
  selectedCandidateId: string | null;
  baselineCandidateId: string;
  rejectionSummary: Record<string, unknown>;
  weights: Weights;
  generated: number;
}

export function runOptimization(input: OptimizationInput, onProgress?: (done: number, total: number) => void, shouldStop?: () => boolean): RunOutput {
  const w = normalizeWeights(input.weights); // throws on zero total
  const budget = Math.min(CANDIDATE_BUDGET, Math.max(2, input.candidateBudget));
  const vars = generateCandidates(input.ranges, budget, input.seed, input.baseline.variables);
  const cands: Candidate[] = [];
  const reasons: Record<string, number> = {};
  for (let i = 0; i < vars.length; i++) {
    if (shouldStop?.()) throw new Error("cancelled");
    const v = vars[i];
    const e = evaluate(v, input.baseline);
    const { feasibility, violations } = checkConstraints(v, e, input);
    for (const r of violations) {
      const k = r.replace(/[\d.]+/g, "#");
      reasons[k] = (reasons[k] ?? 0) + 1;
    }
    const ov = e.objectives ?? { spectrum: 0, energyCost: 1, resilience: 0 };
    cands.push({
      id: i === 0 ? "BASELINE" : `C${String(i).padStart(4, "0")}`,
      variables: { ...v }, metrics: e.metrics,
      objectiveValues: { spectrum: clamp01(ov.spectrum), energyCost: clamp01(ov.energyCost), resilience: clamp01(ov.resilience) },
      feasibility, violations, weightedScore: null,
    });
    if (onProgress && i % 50 === 0) onProgress(i, vars.length);
  }
  onProgress?.(vars.length, vars.length);
  const feasible = cands.filter((c) => c.feasibility === "feasible");
  for (const c of feasible) c.weightedScore = weightedScore(c.objectiveValues, w);
  const summary = {
    generated: cands.length, feasible: feasible.length,
    infeasible: cands.filter((c) => c.feasibility === "infeasible").length,
    unevaluable: cands.filter((c) => c.feasibility === "unevaluable").length,
    reasons, candidateLimit: budget, algorithmVersion: OPTIMIZATION_VERSION,
    claimPolicy: "Best feasible sampled candidate, not guaranteed global optimum.",
  };
  if (!feasible.length) {
    return { status: "infeasible", candidates: cands, paretoIds: [], rankedIds: [], selectedCandidateId: null, baselineCandidateId: "BASELINE", rejectionSummary: summary, weights: w, generated: cands.length };
  }
  const front = paretoFront(cands);
  const ranked = rank(front);
  return {
    status: "completed", candidates: cands, paretoIds: front.map((c) => c.id), rankedIds: ranked.map((c) => c.id),
    selectedCandidateId: ranked[0].id, baselineCandidateId: "BASELINE", rejectionSummary: summary, weights: w, generated: cands.length,
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Weight sweep over an evaluated candidate set: which candidate wins as one weight varies. */
export function weightSweep(cands: Candidate[], base: Weights, variable: keyof Weights, steps: number) {
  const front = paretoFront(cands);
  const out: { weight: number; winner: string | null; score: number | null }[] = [];
  for (let i = 0; i < steps; i++) {
    const x = steps === 1 ? base[variable] : i / (steps - 1);
    const others = (["spectrum", "energy", "resilience"] as const).filter((k) => k !== variable);
    const rest = others.reduce((a, k) => a + base[k], 0);
    const w = { ...base, [variable]: x } as Weights;
    for (const k of others) w[k] = rest > 0 ? (base[k] / rest) * (1 - x) : (1 - x) / others.length;
    const scored = front.map((c) => ({ ...c, weightedScore: weightedScore(c.objectiveValues, w) }));
    const top = rank(scored)[0];
    out.push({ weight: x, winner: top?.id ?? null, score: top?.weightedScore ?? null });
  }
  return out;
}

/** One-at-a-time parameter sensitivity around a candidate. */
export function parameterSensitivity(input: OptimizationInput, around: Variables, variable: DecisionVariable, range: VariableRange) {
  const w = normalizeWeights(input.weights);
  return levels(range).map((x) => {
    const v = { ...around, [variable]: x };
    const e = evaluate(v, input.baseline);
    const f = checkConstraints(v, e, input);
    return { value: x, feasibility: f.feasibility, score: e.objectives ? weightedScore(e.objectives, w) : null, ...e.objectives };
  });
}
