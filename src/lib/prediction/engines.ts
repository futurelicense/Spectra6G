/** Prediction engine and model registry (spec.prediction). Custom models stay unavailable until deployed. */
import type { EngineId, ModelEntry } from "../schemas";

export interface EngineDef {
  id: EngineId;
  name: string;
  task: "forecast" | "classification" | "classification_or_threshold" | "regression" | "derived";
  target: string;
  unit: string;
  defaultModel: string;
  availability: string;
  fallback: string;
  module: string;
  historyField: "utilizationPercent" | "trafficMbps" | "powerKw" | "generationKw" | "availabilityPercent" | null;
}

/** Forecasting engines only. Classification/regression targets (interference, congestion, failure, recovery) need
 *  trained models this platform does not have; the domain pages show labeled threshold checks for them instead. */
export const ENGINES: EngineDef[] = [
  { id: "SPE-01", name: "Spectrum demand", task: "forecast", target: "utilizationPercent", unit: "percent", defaultModel: "chronos-2", availability: "requires_compatible_data_and_configured_model", fallback: "seasonal naive or moving average", module: "M04", historyField: "utilizationPercent" },
  { id: "SPE-03", name: "Network traffic", task: "forecast", target: "trafficMbps", unit: "Mbps", defaultModel: "chronos-2", availability: "requires_compatible_data_and_configured_model", fallback: "seasonal naive or moving average", module: "M09", historyField: "trafficMbps" },
  { id: "SPE-05", name: "Energy demand", task: "forecast", target: "powerKw", unit: "kW", defaultModel: "chronos-2", availability: "requires_compatible_data_and_configured_model", fallback: "seasonal naive or moving average", module: "M07", historyField: "powerKw" },
  { id: "SPE-06", name: "Renewable generation", task: "forecast", target: "generationKw", unit: "kW", defaultModel: "chronos-2", availability: "requires_compatible_data_and_configured_model", fallback: "seasonal naive or moving average", module: "M08", historyField: "generationKw" },
  { id: "SPE-08", name: "Service continuity", task: "forecast", target: "availabilityPercent", unit: "percent", defaultModel: "chronos-2", availability: "requires_compatible_data_and_configured_model", fallback: "seasonal naive or moving average", module: "M10", historyField: "availabilityPercent" },
];

export const engineById = (id: string) => ENGINES.find((e) => e.id === id);

export const DEFAULT_MODELS: ModelEntry[] = [
  { id: "chronos-2", repository: "amazon/chronos-2", task: "time_series_forecasting", deployment: "dedicated_endpoint_or_custom_handler", enabled: false, status: "not_configured", revision: null, isDefault: true },
  { id: "timesfm", repository: "google/timesfm-2.5-200m-transformers", task: "time_series_forecasting", deployment: "dedicated_endpoint_or_custom_handler", enabled: false, status: "not_configured", revision: null },
  { id: "granite", repository: "ibm-granite/granite-timeseries-ttm-r2", task: "time_series_forecasting", deployment: "dedicated_endpoint_or_custom_handler", enabled: false, status: "not_configured", revision: null },
];

/** Local statistical models (always labeled local_statistical — never Hugging Face). */
export const LOCAL_MODELS = [
  { id: "local-seasonal-naive", name: "Seasonal naive (24 h)", revision: "local-1.0" },
  { id: "local-moving-average", name: "Moving average (24 h window)", revision: "local-1.0" },
] as const;

/** Runs in the browser with no server, so it is the default until a remote model is configured. */
export const DEFAULT_MODEL_ID = "local-seasonal-naive";
export const isLocalModel = (id: string) => LOCAL_MODELS.some((m) => m.id === id);

/**
 * Keep stored registry entries in step with the known remote models: drop retired entries
 * (e.g. the old custom-* classifiers) and add any that are missing, keeping stored status.
 */
export function reconcileModels(stored: ModelEntry[]): ModelEntry[] {
  return DEFAULT_MODELS.map((d) => { const s = stored.find((m) => m.id === d.id); return s ? { ...d, enabled: s.enabled, status: s.status, revision: s.revision } : d; });
}

export function compatibleModels(engine: EngineDef, registry: ModelEntry[]): ModelEntry[] {
  const taskMap: Record<string, ModelEntry["task"][]> = {
    forecast: ["time_series_forecasting"],
    classification: ["classification"],
    classification_or_threshold: ["classification"],
    regression: ["regression"],
    derived: [],
  };
  const ok = taskMap[engine.task];
  return registry.filter((m) => ok.includes(m.task) && (engine.task === "forecast" || m.id === engine.defaultModel));
}
