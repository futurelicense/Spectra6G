/** Rolling-origin backtesting with chronological folds (no future leakage). */
import { localForecast, type LocalMethod } from "../prediction/local";
import { mae, rmse, mape, mase, pinball, coverage } from "./metrics";

export interface BacktestConfig {
  trainWindow: number; // points
  testHorizon: number; // points per fold
  stride: number; // points between origins
  maxFolds: number;
  methods: (LocalMethod | "naive-last")[];
  quantiles: number[];
}

export interface Fold { fold: number; trainStart: string; trainEnd: string; testStart: string; testEnd: string; trainIdx: [number, number]; testIdx: [number, number] }

export function makeFolds(timestamps: string[], cfg: BacktestConfig): Fold[] {
  const folds: Fold[] = [];
  for (let origin = cfg.trainWindow; origin + cfg.testHorizon <= timestamps.length && folds.length < cfg.maxFolds; origin += cfg.stride) {
    const tr: [number, number] = [origin - cfg.trainWindow, origin - 1];
    const te: [number, number] = [origin, origin + cfg.testHorizon - 1];
    folds.push({ fold: folds.length + 1, trainStart: timestamps[tr[0]], trainEnd: timestamps[tr[1]], testStart: timestamps[te[0]], testEnd: timestamps[te[1]], trainIdx: tr, testIdx: te });
  }
  return folds;
}

export interface MethodScore { method: string; MAE: number | null; RMSE: number | null; MAPE: number | null; MAPEExcluded: number; MASE: number | null; pinball: Record<string, number | null>; coverage: number | null; folds: number }

export function backtest(timestamps: string[], values: number[], cfg: BacktestConfig) {
  const folds = makeFolds(timestamps, cfg);
  if (!folds.length) return { status: "not_evaluated" as const, reason: "Insufficient ground-truth history for the configured train window and horizon", folds: [], scores: [] as MethodScore[], perFold: [] as Record<string, unknown>[] };
  const perFold: Record<string, unknown>[] = [];
  const scores: MethodScore[] = [];
  for (const method of cfg.methods) {
    const allY: number[] = [], allP: number[] = [], allLo: number[] = [], allHi: number[] = [];
    const qPreds: Record<string, number[]> = Object.fromEntries(cfg.quantiles.map((q) => [String(q), []]));
    let lastTrain: number[] = [];
    for (const f of folds) {
      const trT = timestamps.slice(f.trainIdx[0], f.trainIdx[1] + 1);
      const trV = values.slice(f.trainIdx[0], f.trainIdx[1] + 1); // strictly before test origin
      const y = values.slice(f.testIdx[0], f.testIdx[1] + 1);
      let pred: number[]; let lo: number[] = []; let hi: number[] = [];
      if (method === "naive-last") {
        pred = y.map(() => trV[trV.length - 1]);
      } else {
        const fc = localForecast(trT, trV, cfg.testHorizon, method, cfg.quantiles);
        pred = fc.points.map((p) => p.value);
        const qs = [...cfg.quantiles].sort((a, b) => a - b);
        lo = fc.points.map((p) => p.quantiles[String(qs[0])]);
        hi = fc.points.map((p) => p.quantiles[String(qs[qs.length - 1])]);
        for (const q of cfg.quantiles) qPreds[String(q)].push(...fc.points.map((p) => p.quantiles[String(q)]));
      }
      allY.push(...y); allP.push(...pred); allLo.push(...lo); allHi.push(...hi);
      lastTrain = trV;
      perFold.push({ method, fold: f.fold, testStart: f.testStart, MAE: mae(y, pred), RMSE: rmse(y, pred) });
    }
    const mp = mape(allY, allP);
    scores.push({
      method, MAE: mae(allY, allP), RMSE: rmse(allY, allP), MAPE: mp.value, MAPEExcluded: mp.excludedZeroActuals,
      MASE: mase(allY, allP, lastTrain, 24),
      pinball: Object.fromEntries(cfg.quantiles.map((q) => [String(q), qPreds[String(q)].length === allY.length ? pinball(allY, qPreds[String(q)], q) : null])),
      coverage: allLo.length === allY.length ? coverage(allY, allLo, allHi) : null, folds: folds.length,
    });
  }
  return { status: "evaluated" as const, reason: null, folds, scores, perFold };
}
