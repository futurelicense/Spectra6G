/** Standalone battery + PV dispatch model for the Renewable Energy Optimizer (M08). */
export interface BatteryConfig {
  capacityKwh: number;
  reserveKwh: number;
  chargeEfficiency: number;
  dischargeEfficiency: number;
  maxChargeKw: number;
  maxDischargeKw: number;
  initialSocKwh: number;
}

export interface DispatchStep {
  timestamp: string;
  demandKw: number;
  generationKw: number;
  renewableDirectKwh: number;
  chargeKwh: number; // energy drawn into battery (pre-loss)
  dischargeKwh: number; // energy delivered to load (post-loss)
  gridKwh: number;
  curtailedKwh: number;
  unservedKwh: number;
  socKwh: number;
}

export interface DispatchResult {
  steps: DispatchStep[];
  totals: { demandKwh: number; renewableConsumedKwh: number; gridKwh: number; curtailedKwh: number; unservedKwh: number; losses: number; conservationError: number };
  renewableSharePercent: number | null;
  minSocKwh: number;
  maxSocKwh: number;
}

export function validateBattery(c: BatteryConfig): string[] {
  const e: string[] = [];
  if (c.capacityKwh < 0) e.push("capacity must be ≥ 0");
  if (c.reserveKwh < 0 || c.reserveKwh > c.capacityKwh) e.push("reserve must be within 0 and capacity");
  for (const [k, v] of [["charge efficiency", c.chargeEfficiency], ["discharge efficiency", c.dischargeEfficiency]] as const) if (!(v > 0 && v <= 1)) e.push(`${k} must be in (0, 1]`);
  if (c.maxChargeKw < 0 || c.maxDischargeKw < 0) e.push("power limits must be ≥ 0");
  if (c.initialSocKwh < c.reserveKwh || c.initialSocKwh > c.capacityKwh) e.push("initial SOC must be between reserve and capacity");
  return e;
}

/**
 * Dispatch: renewable serves load first; surplus charges battery (renewable-only charging);
 * deficit discharges battery down to reserve, then grid up to gridLimitKw; remainder is unserved.
 * Grid never charges the battery here, so stored energy counted renewable is genuinely renewable.
 */
export function dispatch(timestamps: string[], demandKw: number[], generationKw: number[], cfg: BatteryConfig, stepH = 1, gridLimitKw = Infinity): DispatchResult {
  const errs = validateBattery(cfg);
  if (errs.length) throw new Error(errs.join("; "));
  let soc = cfg.initialSocKwh;
  const soc0 = soc;
  let tIn = 0, tOut = 0, tDem = 0, tRen = 0, tGrid = 0, tCurt = 0, tUns = 0, renewableInBattery = 0;
  let minSoc = soc, maxSoc = soc;
  const steps: DispatchStep[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const dem = Math.max(0, demandKw[i]) * stepH;
    const gen = Math.max(0, generationKw[i]) * stepH;
    const direct = Math.min(dem, gen);
    let surplus = gen - direct;
    let deficit = dem - direct;
    let charge = 0;
    if (surplus > 0) {
      charge = Math.min(surplus, cfg.maxChargeKw * stepH, (cfg.capacityKwh - soc) / cfg.chargeEfficiency);
      soc += charge * cfg.chargeEfficiency;
      renewableInBattery += charge * cfg.chargeEfficiency;
      surplus -= charge;
    }
    let discharge = 0;
    if (deficit > 0) {
      discharge = Math.min(deficit, cfg.maxDischargeKw * stepH, Math.max(0, soc - cfg.reserveKwh) * cfg.dischargeEfficiency);
      soc -= discharge / cfg.dischargeEfficiency;
      deficit -= discharge;
    }
    const grid = Math.min(deficit, gridLimitKw * stepH);
    deficit -= grid;
    tIn += charge; tOut += discharge / cfg.dischargeEfficiency;
    tDem += dem; tRen += direct + discharge; tGrid += grid; tCurt += surplus; tUns += deficit;
    minSoc = Math.min(minSoc, soc); maxSoc = Math.max(maxSoc, soc);
    steps.push({ timestamp: timestamps[i], demandKw: demandKw[i], generationKw: generationKw[i], renewableDirectKwh: direct, chargeKwh: charge, dischargeKwh: discharge, gridKwh: grid, curtailedKwh: surplus, unservedKwh: deficit, socKwh: soc });
  }
  void renewableInBattery;
  const conservationError = Math.abs(soc - soc0 - (tIn * cfg.chargeEfficiency - tOut));
  const losses = tIn * (1 - cfg.chargeEfficiency) + tOut * (1 - cfg.dischargeEfficiency);
  const served = tDem - tUns;
  return {
    steps,
    totals: { demandKwh: tDem, renewableConsumedKwh: tRen, gridKwh: tGrid, curtailedKwh: tCurt, unservedKwh: tUns, losses, conservationError },
    renewableSharePercent: served > 0 ? Math.min(100, Math.max(0, (100 * tRen) / served)) : null,
    minSocKwh: minSoc, maxSocKwh: maxSoc,
  };
}

/** Documented local PV model (used when PVWatts is not configured): P = kWp·sun(h)·CF/0.2·(1−losses). */
export function localPvModel(timestamps: string[], systemKw: number, capacityFactor: number, lossesPercent: number, tiltDeg: number, azimuthDeg: number): number[] {
  const orient = Math.max(0.6, Math.cos(((tiltDeg - 25) * Math.PI) / 180) * (0.85 + 0.15 * Math.cos(((azimuthDeg - 180) * Math.PI) / 180)));
  return timestamps.map((t) => {
    const h = (new Date(t).getUTCHours() + 24 - 6) % 24;
    const sun = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
    return systemKw * sun * (capacityFactor / 0.2) * 0.8 * (1 - lossesPercent / 100) * orient;
  });
}
