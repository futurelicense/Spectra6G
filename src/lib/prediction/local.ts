/**
 * Local statistical forecasting fallback. Labeled local_statistical; quantiles come from empirical
 * residuals of the same method on the training history (never fabricated).
 */
import type { ForecastPoint } from "../schemas";
import { quantile } from "../util";
import { isNum } from "../compute/formulas";

export type LocalMethod = "local-seasonal-naive" | "local-moving-average";

export interface SeriesValidation { ok: boolean; issues: string[]; stepMs: number | null }

/** Validate ascending unique UTC timestamps, finite values and consistent cadence. */
export function validateSeries(timestamps: string[], values: (number | null)[], minHistory: number): SeriesValidation {
  const issues: string[] = [];
  if (timestamps.length !== values.length) issues.push("timestamps and values have different lengths");
  if (values.length < minHistory) issues.push(`insufficient history: ${values.length} points, need ≥ ${minHistory}`);
  const nonFinite = values.filter((v) => !isNum(v)).length;
  if (nonFinite) issues.push(`${nonFinite} non-finite or missing values`);
  let step: number | null = null;
  for (let i = 1; i < timestamps.length; i++) {
    const d = Date.parse(timestamps[i]) - Date.parse(timestamps[i - 1]);
    if (!(d > 0)) { issues.push(`timestamps not strictly ascending at index ${i}`); break; }
    if (step === null) step = d;
    else if (d !== step) { issues.push(`irregular cadence at index ${i}`); break; }
  }
  return { ok: issues.length === 0, issues, stepMs: step };
}

/**
 * The most recent stretch of evenly spaced, complete points (e.g. hourly Wi-Fi data with gaps).
 * Nothing is filled or interpolated; earlier points are simply left out.
 */
export function latestContiguous(timestamps: string[], values: (number | null)[], stepMs = 3_600_000): { timestamps: string[]; values: number[] } {
  let i = values.length - 1;
  while (i >= 0 && !isNum(values[i])) i--;
  if (i < 0) return { timestamps: [], values: [] };
  let start = i;
  while (start > 0 && isNum(values[start - 1]) && Date.parse(timestamps[start]) - Date.parse(timestamps[start - 1]) === stepMs) start--;
  return { timestamps: timestamps.slice(start, i + 1), values: values.slice(start, i + 1) as number[] };
}

function fitted(values: number[], method: LocalMethod, season: number, window: number): (number | null)[] {
  return values.map((_, i) => {
    if (method === "local-seasonal-naive") return i >= season ? values[i - season] : null;
    if (i < window) return null;
    let s = 0;
    for (let k = i - window; k < i; k++) s += values[k];
    return s / window;
  });
}

export function localForecast(
  timestamps: string[], values: number[], horizon: number, method: LocalMethod,
  quantiles: number[] = [0.1, 0.5, 0.9], season = 24, window = 24,
): { points: ForecastPoint[]; residualCount: number } {
  const v = validateSeries(timestamps, values, Math.max(season, window) + 1);
  if (!v.ok || v.stepMs === null) throw new Error(`Series invalid: ${v.issues.join("; ")}`);
  const fit = fitted(values, method, season, window);
  const resid = values.map((y, i) => (fit[i] === null ? null : y - (fit[i] as number))).filter(isNum).sort((a, b) => a - b);
  const last = Date.parse(timestamps[timestamps.length - 1]);
  const hist = [...values];
  const points: ForecastPoint[] = [];
  for (let h = 1; h <= horizon; h++) {
    let yhat: number;
    if (method === "local-seasonal-naive") yhat = hist[hist.length - season];
    else {
      let s = 0;
      for (let k = hist.length - window; k < hist.length; k++) s += hist[k];
      yhat = s / window;
    }
    hist.push(yhat);
    const q: Record<string, number> = {};
    // widen residual quantiles with sqrt(horizon steps in seasons) for multi-step uncertainty
    const scale = method === "local-seasonal-naive" ? Math.sqrt(Math.ceil(h / season)) : Math.sqrt(h / window + 1);
    for (const qq of quantiles) {
      const r = quantile(resid, qq);
      if (r !== null) q[String(qq)] = yhat + r * scale;
    }
    points.push({ timestamp: new Date(last + h * v.stepMs).toISOString(), value: yhat, quantiles: q });
  }
  return { points, residualCount: resid.length };
}

/** Validate a forecast: exact length, expected timestamps, ordered quantiles (M12-F07). */
export function validateForecast(points: ForecastPoint[], horizon: number, lastTs: string, stepMs: number): string[] {
  const issues: string[] = [];
  if (points.length !== horizon) issues.push(`expected ${horizon} points, got ${points.length}`);
  points.forEach((p, i) => {
    const expected = Date.parse(lastTs) + (i + 1) * stepMs;
    if (Date.parse(p.timestamp) !== expected) issues.push(`unexpected timestamp at step ${i + 1}`);
    if (!isNum(p.value)) issues.push(`non-finite value at step ${i + 1}`);
    const qs = Object.entries(p.quantiles).map(([k, v]) => [Number(k), v] as const).sort((a, b) => a[0] - b[0]);
    for (let k = 1; k < qs.length; k++) if (qs[k][1] < qs[k - 1][1]) { issues.push(`quantile crossing at step ${i + 1}`); break; }
  });
  return issues;
}

/** Threshold assessment for classification fallbacks — produces a boolean/score, never a probability. */
export function thresholdAssessment(values: number[], threshold: number, op: "gt" | "lt" = "gt") {
  const breaches = values.map((v, i) => ({ i, v, breach: op === "gt" ? v > threshold : v < threshold })).filter((x) => x.breach);
  return { breachCount: breaches.length, total: values.length, firstBreachIndex: breaches[0]?.i ?? null, share: values.length ? breaches.length / values.length : null };
}
