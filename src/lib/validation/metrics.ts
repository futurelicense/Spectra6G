/** Validation metrics (computation.validationMetrics). All return null when undefined. */
import { isNum } from "../compute/formulas";

const pairs = (y: number[], yhat: number[]) => {
  if (y.length !== yhat.length) throw new RangeError("Actual and predicted lengths differ");
  return y.map((v, i) => [v, yhat[i]] as const).filter(([a, b]) => isNum(a) && isNum(b));
};

export function mae(y: number[], yhat: number[]): number | null {
  const p = pairs(y, yhat);
  return p.length ? p.reduce((s, [a, b]) => s + Math.abs(a - b), 0) / p.length : null;
}
export function rmse(y: number[], yhat: number[]): number | null {
  const p = pairs(y, yhat);
  return p.length ? Math.sqrt(p.reduce((s, [a, b]) => s + (a - b) ** 2, 0) / p.length) : null;
}
/** MAPE excluding zero actuals; reports excluded count. */
export function mape(y: number[], yhat: number[]): { value: number | null; excludedZeroActuals: number } {
  const p = pairs(y, yhat);
  const nz = p.filter(([a]) => a !== 0);
  return { value: nz.length ? (nz.reduce((s, [a, b]) => s + Math.abs((a - b) / a), 0) / nz.length) * 100 : null, excludedZeroActuals: p.length - nz.length };
}
/** MASE = MAE / in-sample seasonal naive MAE on training data. */
export function mase(y: number[], yhat: number[], train: number[], season = 24): number | null {
  const m = mae(y, yhat);
  if (m === null || train.length <= season) return null;
  let s = 0, n = 0;
  for (let i = season; i < train.length; i++) {
    if (isNum(train[i]) && isNum(train[i - season])) { s += Math.abs(train[i] - train[i - season]); n++; }
  }
  const d = n ? s / n : 0;
  return d > 0 ? m / d : null;
}
export function pinball(y: number[], yq: number[], q: number): number | null {
  const p = pairs(y, yq);
  return p.length ? p.reduce((s, [a, b]) => s + Math.max(q * (a - b), (q - 1) * (a - b)), 0) / p.length : null;
}
export function coverage(y: number[], lower: number[], upper: number[]): number | null {
  const n = Math.min(y.length, lower.length, upper.length);
  let c = 0, k = 0;
  for (let i = 0; i < n; i++) {
    if (isNum(y[i]) && isNum(lower[i]) && isNum(upper[i])) { k++; if (lower[i] <= y[i] && y[i] <= upper[i]) c++; }
  }
  return k ? c / k : null;
}
export function brier(p: number[], y: number[]): number | null {
  const z = pairs(y, p);
  return z.length ? z.reduce((s, [a, b]) => s + (b - a) ** 2, 0) / z.length : null;
}
export function classification(yTrue: number[], yPred: number[]) {
  if (!yTrue.length) return null;
  let tp = 0, fp = 0, fn = 0, tn = 0;
  yTrue.forEach((t, i) => {
    const p = yPred[i];
    if (t && p) tp++; else if (!t && p) fp++; else if (t && !p) fn++; else tn++;
  });
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  const f1 = precision !== null && recall !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : null;
  return { tp, fp, fn, tn, precision, recall, f1 };
}
