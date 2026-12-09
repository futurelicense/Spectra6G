/**
 * Prediction orchestration (M12). Order: validate → remote (only if model enabled & gateway configured)
 * → cached (same request hash, model revision, dataset hash) → explicit local fallback (if permitted) → unavailable.
 * Never fabricates inference, intervals or probabilities.
 */
import type { Asset, Dataset, ModelEntry, PredictionRequest, PredictionResult, ForecastPoint } from "../schemas";
import { PredictionRequestSchema, ForecastPointSchema } from "../schemas";
import { engineById, LOCAL_MODELS } from "./engines";
import { latestContiguous, localForecast, validateForecast, validateSeries, type LocalMethod } from "./local";
import { gateway, GatewayRequestError } from "../gateway";
import { generateHistory, type HourPoint } from "../demo/generator";
import { hashObject, newId, nowIso, provenance } from "../util";
import { isNum } from "../compute/formulas";

export interface RunConfig {
  workspaceId: string;
  engineId: string;
  modelId: string; // registry model or local-* method
  dataset: Dataset;
  asset: Asset;
  horizon: number;
  quantiles: number[];
  allowFallback: boolean;
  fallbackMethod: LocalMethod;
  remoteConsent: boolean;
  registry: ModelEntry[];
  cached: PredictionResult[];
}

export interface RunOutcome { result: PredictionResult; history: { timestamp: string; value: number }[]; notes: string[] }

export function historyFor(asset: Asset, dataset: Dataset, field: keyof HourPoint): { timestamps: string[]; values: (number | null)[] } {
  if (dataset.storageMode === "seeded_fixture") {
    const h = generateHistory(asset, undefined, dataset.fixtureSeed ?? undefined);
    return { timestamps: h.map((p) => p.timestamp), values: h.map((p) => p[field] as number | null) };
  }
  const rows = dataset.records.filter((r) => !r.assetId || r.assetId === asset.id);
  return {
    timestamps: rows.map((r) => String(r.timestamp)),
    values: rows.map((r) => (isNum(Number(r[field as string])) && r[field as string] !== null && r[field as string] !== "" ? Number(r[field as string]) : null)),
  };
}

export function buildRequest(cfg: RunConfig, timestamps: string[], values: number[]): PredictionRequest {
  const engine = engineById(cfg.engineId)!;
  const req: PredictionRequest = {
    schemaVersion: "1.0",
    requestId: newId("req"),
    workspaceId: cfg.workspaceId,
    engineId: engine.id,
    modelId: cfg.modelId,
    datasetId: cfg.dataset.id,
    assetIds: [cfg.asset.id],
    frequency: "hourly",
    forecastHorizon: cfg.horizon,
    target: engine.target,
    unit: engine.unit,
    quantiles: [...cfg.quantiles].sort((a, b) => a - b),
    series: { timestamps, values, pastCovariates: {}, futureCovariates: {} },
    options: { saveResult: true, allowFallback: cfg.allowFallback, includeMetadata: true },
  };
  return PredictionRequestSchema.parse(req);
}

function baseResult(cfg: RunConfig, req: PredictionRequest, datasetHash: string): Omit<PredictionResult, "status" | "executionSource" | "forecast" | "provenance" | "error" | "modelRevision" | "modelId"> {
  const ts = nowIso();
  return {
    id: newId("pred"), workspaceId: cfg.workspaceId, createdAt: ts, updatedAt: ts, revision: 1,
    requestId: req.requestId, engineId: req.engineId, datasetId: cfg.dataset.id, datasetHash,
    originalExecutionSource: null, forecastHorizon: req.forecastHorizon, unit: req.unit,
    riskProbability: null, riskScore: null, generatedAt: ts,
  };
}

export async function runPrediction(cfg: RunConfig, signal?: AbortSignal): Promise<RunOutcome> {
  const engine = engineById(cfg.engineId);
  if (!engine) throw new Error(`Unknown engine ${cfg.engineId}`);
  const notes: string[] = [];
  const datasetHash = cfg.dataset.contentHash;
  const originCls = cfg.dataset.provenance.classification;

  if (engine.task !== "forecast" || !engine.historyField) {
    throw new Error(`${engine.id} is not a time-series forecasting engine; use its task-specific workflow.`);
  }
  let { timestamps, values } = historyFor(cfg.asset, cfg.dataset, engine.historyField);
  let v = validateSeries(timestamps, values, 48);
  if (!v.ok && cfg.dataset.storageMode === "inline") {
    const seg = latestContiguous(timestamps, values);
    const sv = validateSeries(seg.timestamps, seg.values, 48);
    if (sv.ok) {
      notes.push(`Used the latest ${seg.values.length} consecutive hourly points; ${values.length - seg.values.length} earlier points were left out because of gaps or missing values. Nothing was filled in.`);
      ({ timestamps, values } = seg); v = sv;
    }
  }
  const history = timestamps.map((t, i) => ({ timestamp: t, value: values[i] as number })).filter((p) => isNum(p.value));
  const scope = `Asset scope: ${cfg.asset.id}`;
  const unavailable = (reason: string, modelId = cfg.modelId): RunOutcome => {
    const req = { requestId: newId("req"), engineId: engine.id, forecastHorizon: cfg.horizon, unit: engine.unit } as PredictionRequest;
    return {
      history, notes: [...notes, reason],
      result: {
        ...baseResult(cfg, req, datasetHash), modelId, modelRevision: null, status: "unavailable", executionSource: "none", forecast: [],
        provenance: provenance({ classification: "predicted", originClassifications: [originCls], sourceId: "none", sourceReference: reason, datasetId: cfg.dataset.id, methodVersion: null, assumptions: [scope] }),
        error: reason,
      },
    };
  };
  if (!v.ok) return unavailable(`Input series failed validation: ${v.issues.join("; ")}`);
  const req = buildRequest(cfg, timestamps, values as number[]);
  const reqHash = hashObject({ e: req.engineId, m: req.modelId, d: datasetHash, a: req.assetIds, h: req.forecastHorizon, q: req.quantiles });

  const local = LOCAL_MODELS.find((m) => m.id === cfg.modelId);
  const model = cfg.registry.find((m) => m.id === cfg.modelId);

  // Remote path
  if (!local) {
    if (!model) return unavailable(`Model ${cfg.modelId} is not registered`);
    if (!model.enabled) {
      notes.push(`Model ${model.id} is ${model.status.replace(/_/g, " ")}; remote inference not attempted.`);
    } else if (!cfg.remoteConsent && originCls !== "simulated") {
      return unavailable("Remote transfer of imported records requires explicit consent");
    } else {
      try {
        const out = await gateway.predict<{ forecast: ForecastPoint[]; modelRevision: string | null }>(engine.id, req, signal);
        const pts = (out.forecast ?? []).map((p) => ForecastPointSchema.parse(p));
        const issues = validateForecast(pts, cfg.horizon, timestamps[timestamps.length - 1], v.stepMs!);
        if (issues.length) throw new GatewayRequestError({ code: "invalid_upstream", message: `Invalid forecast: ${issues.slice(0, 3).join("; ")}`, retryable: false, requestId: req.requestId, status: 502 });
        return {
          history, notes,
          result: {
            ...baseResult(cfg, req, datasetHash), modelId: model.id, modelRevision: out.modelRevision ?? model.revision, status: "completed", executionSource: "huggingface", forecast: pts,
            provenance: provenance({ classification: "predicted", originClassifications: [originCls], sourceId: "huggingface", sourceReference: `${model.repository}@${out.modelRevision ?? model.revision ?? "unknown"}`, datasetId: cfg.dataset.id, methodVersion: out.modelRevision ?? null, assumptions: [scope] }),
            error: null,
          },
        };
      } catch (e) {
        if (signal?.aborted) throw e;
        const msg = e instanceof GatewayRequestError ? `${e.detail.code}: ${e.message}` : String(e);
        notes.push(`Remote inference failed — ${msg}`);
      }
    }
    // cache
    const cached = cfg.cached.find((p) => p.status === "completed" && p.executionSource === "huggingface" && p.datasetHash === datasetHash && p.modelId === cfg.modelId && p.engineId === engine.id && p.forecastHorizon === cfg.horizon && p.modelRevision === model.revision);
    if (cached) {
      notes.push(`Showing cached result originally executed ${cached.generatedAt}`);
      return { history, notes, result: { ...cached, id: newId("pred"), executionSource: "cached", originalExecutionSource: `${cached.executionSource} @ ${cached.generatedAt}`, updatedAt: nowIso() } };
    }
    if (!cfg.allowFallback) return unavailable(notes.join(" ") + " Fallback not permitted; no result produced.");
  }

  // Local statistical path (explicit fallback or directly selected)
  const method: LocalMethod = local ? (local.id as LocalMethod) : cfg.fallbackMethod;
  try {
    const { points, residualCount } = localForecast(timestamps, values as number[], cfg.horizon, method, req.quantiles);
    const issues = validateForecast(points, cfg.horizon, timestamps[timestamps.length - 1], v.stepMs!);
    if (issues.length) return unavailable(`Local forecast failed validation: ${issues.join("; ")}`);
    const m = LOCAL_MODELS.find((x) => x.id === method)!;
    if (!local) notes.push(`Explicit statistical fallback used (${m.name}). This is NOT a Hugging Face result.`);
    void reqHash;
    return {
      history, notes,
      result: {
        ...baseResult(cfg, req, datasetHash), modelId: m.id, modelRevision: m.revision, status: "completed", executionSource: "local_statistical", forecast: points,
        provenance: provenance({
          classification: "predicted", originClassifications: [originCls], sourceId: "local_statistical", sourceReference: `${m.name} (${m.revision}) in browser`,
          datasetId: cfg.dataset.id, methodVersion: m.revision,
          assumptions: [scope, `Quantiles from ${residualCount} in-sample residuals of the same method, widened by horizon`, "Not validated unless a backtest exists in Forecast → Backtests"],
        }),
        error: null,
      },
    };
  } catch (e) {
    return unavailable(`Local forecast failed: ${e instanceof Error ? e.message : String(e)}`, method);
  }
}

/** Dataset holding time-series history for an asset. Fixture history is only ever used for demo-fixture assets. */
export function datasetForAsset(asset: Asset, datasets: Dataset[]): Dataset | null {
  const inline = datasets.find((d) => d.workspaceId === asset.workspaceId && d.kind === "timeseries" && d.storageMode === "inline" && d.records.some((r) => r.assetId === asset.id));
  if (inline) return inline;
  if (asset.provenance.sourceId === "demo-fixture") return datasets.find((d) => d.workspaceId === asset.workspaceId && d.storageMode === "seeded_fixture") ?? null;
  return null;
}

export const ASSET_SCOPE_PREFIX = "Asset scope: ";
/** PredictionResult has no assetIds field in the contract; the asset scope is recorded in provenance assumptions. */
export function predictionAssetId(p: PredictionResult): string | null {
  const a = p.provenance.assumptions.find((x) => x.startsWith(ASSET_SCOPE_PREFIX));
  return a ? a.slice(ASSET_SCOPE_PREFIX.length) : null;
}

export function thresholdBreaches(forecast: ForecastPoint[], threshold: number | null) {
  if (threshold === null) return [];
  return forecast.filter((p) => p.value > threshold).map((p) => p.timestamp);
}
