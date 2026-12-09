/** Modeled spectrum coexistence (M05). Heuristic exposure scores are NOT calibrated probabilities. */
import { dbmToWatts, sinrDb, isNum } from "./formulas";
import type { Asset } from "../schemas";
import { haversineKm } from "./geo";

export interface Signal { label: string; centerMHz: number; bandwidthMHz: number; powerDbm: number }

export function validateSignal(s: Partial<Signal>): string[] {
  const e: string[] = [];
  if (!isNum(s.centerMHz) || s.centerMHz <= 0) e.push("frequency must be a positive number in MHz");
  if (!isNum(s.bandwidthMHz) || s.bandwidthMHz <= 0) e.push("bandwidth must be a positive number in MHz");
  if (!isNum(s.powerDbm) || s.powerDbm < -200 || s.powerDbm > 90) e.push("power must be in dBm within −200…90");
  return e;
}

/** Spectral overlap fraction of the victim channel covered by the interferer channel (0–1). */
export function overlapFraction(victim: Signal, interferer: Signal): number {
  const vLo = victim.centerMHz - victim.bandwidthMHz / 2, vHi = victim.centerMHz + victim.bandwidthMHz / 2;
  const iLo = interferer.centerMHz - interferer.bandwidthMHz / 2, iHi = interferer.centerMHz + interferer.bandwidthMHz / 2;
  const ov = Math.max(0, Math.min(vHi, iHi) - Math.max(vLo, iLo));
  return victim.bandwidthMHz > 0 ? ov / victim.bandwidthMHz : 0;
}

/** SINR with interference scaled by overlap, summed in linear watts. */
export function coexistenceSinr(victim: Signal, interferers: Signal[], noiseDbm: number | null): { sinrDb: number | null; effectiveInterferenceDbm: (number | null)[]; linearInterferenceW: number } {
  if (!isNum(noiseDbm) || !isNum(victim.powerDbm)) return { sinrDb: null, effectiveInterferenceDbm: [], linearInterferenceW: 0 };
  const eff = interferers.map((i) => {
    const f = overlapFraction(victim, i);
    return f > 0 ? 10 * Math.log10(dbmToWatts(i.powerDbm) * f) + 30 : null;
  });
  const used = eff.filter(isNum);
  const lin = used.reduce((a, d) => a + dbmToWatts(d), 0);
  return { sinrDb: sinrDb(victim.powerDbm, used, noiseDbm), effectiveInterferenceDbm: eff, linearInterferenceW: lin };
}

/** Thermal noise floor dBm = −174 + 10·log10(BW Hz) + NF */
export const noiseFloorDbm = (bandwidthMHz: number, noiseFigureDb = 7) => -174 + 10 * Math.log10(bandwidthMHz * 1e6) + noiseFigureDb;

/**
 * Heuristic pairwise exposure score 0–100 (documented, not a probability):
 * overlap × proximity(1 at 0 km → 0 at radiusKm) × power-ratio factor.
 */
export function pairExposure(a: Asset, b: Asset, radiusKm = 25): number | null {
  const fa = a.spectrum.frequencyMHz, fb = b.spectrum.frequencyMHz, ba = a.spectrum.bandwidthMHz, bb = b.spectrum.bandwidthMHz;
  if (!isNum(fa) || !isNum(fb) || !isNum(ba) || !isNum(bb) || !isNum(a.spectrum.txPowerDbm) || !isNum(b.spectrum.txPowerDbm)) return null;
  const ov = overlapFraction({ label: "a", centerMHz: fa, bandwidthMHz: ba, powerDbm: a.spectrum.txPowerDbm }, { label: "b", centerMHz: fb, bandwidthMHz: bb, powerDbm: b.spectrum.txPowerDbm });
  if (ov === 0) return 0;
  const d = haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
  const prox = Math.max(0, 1 - d / radiusKm);
  const pr = Math.min(1, Math.pow(10, (b.spectrum.txPowerDbm - a.spectrum.txPowerDbm) / 20));
  return 100 * ov * prox * (0.5 + 0.5 * pr);
}
