/** Zod schemas mirroring the SPECTRA-6G contracts ($defs). Types are inferred from them. */
import { z } from "zod";

const iso = z.string().min(1);
const nn = (s: z.ZodNumber) => s.nullable();

export const Classification = z.enum(["observed", "estimated", "predicted", "simulated"]);
export type Classification = z.infer<typeof Classification>;

export const ProvenanceSchema = z.object({
  classification: Classification,
  originClassifications: z.array(Classification),
  sourceId: z.string().min(1),
  sourceReference: z.string().min(1),
  datasetId: z.string().min(1).nullable(),
  observedAt: iso.nullable(),
  generatedAt: iso.nullable(),
  methodVersion: z.string().min(1).nullable(),
  assumptions: z.array(z.string().min(1)),
  validationStatus: z.enum(["not_evaluated", "evaluated", "failed"]),
}).strict();
export type Provenance = z.infer<typeof ProvenanceSchema>;

export const WeightsSchema = z.object({
  spectrum: z.number().min(0).max(1),
  energy: z.number().min(0).max(1),
  resilience: z.number().min(0).max(1),
}).strict();

export const DataMode = z.enum(["live", "simulation", "uploaded", "hybrid"]);
export type DataMode = z.infer<typeof DataMode>;

const recordBase = {
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  createdAt: iso,
  updatedAt: iso,
  revision: z.number().int().min(1),
};

export const WorkspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  researchObjective: z.string().min(1),
  regionIds: z.array(z.string().min(1)),
  mode: DataMode,
  weights: WeightsSchema,
  createdAt: iso,
  updatedAt: iso,
  revision: z.number().int().min(1),
}).strict();
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const SpectrumMetricsSchema = z.object({
  frequencyMHz: nn(z.number().positive()),
  bandwidthMHz: nn(z.number().positive()),
  utilizationPercent: nn(z.number().min(0).max(100)),
  sinrDb: nn(z.number()),
  txPowerDbm: nn(z.number()),
  throughputMbps: nn(z.number().min(0)),
}).strict();
export type SpectrumMetrics = z.infer<typeof SpectrumMetricsSchema>;

export const EnergyMetricsSchema = z.object({
  powerKw: nn(z.number().min(0)),
  energyKwh: nn(z.number().min(0)),
  renewableSharePercent: nn(z.number().min(0).max(100)),
  batteryCapacityKwh: nn(z.number().min(0)),
  batteryReserveKwh: nn(z.number().min(0)),
  tariffUsdPerKwh: nn(z.number().min(0)),
}).strict();
export type EnergyMetrics = z.infer<typeof EnergyMetricsSchema>;

export const NetworkMetricsSchema = z.object({
  throughputMbps: nn(z.number().min(0)),
  capacityMbps: nn(z.number().min(0)),
  latencyMs: nn(z.number().min(0)),
  packetLossPercent: nn(z.number().min(0).max(100)),
  availabilityPercent: nn(z.number().min(0).max(100)),
}).strict();
export type NetworkMetrics = z.infer<typeof NetworkMetricsSchema>;

export const ResilienceMetricsSchema = z.object({
  redundancyScore: nn(z.number().min(0).max(100)),
  failureProbability: nn(z.number().min(0).max(1)),
  recoveryHours: nn(z.number().min(0)),
  backupHours: nn(z.number().min(0)),
  availabilityPercent: nn(z.number().min(0).max(100)),
}).strict();
export type ResilienceMetrics = z.infer<typeof ResilienceMetricsSchema>;

export const AssetType = z.enum([
  "macro_base_station", "small_cell", "experimental_node", "edge_node",
  "data_center", "backhaul", "renewable_system", "backup_power",
]);
export type AssetType = z.infer<typeof AssetType>;

export const AssetSchema = z.object({
  ...recordBase,
  name: z.string().min(1),
  type: AssetType,
  technology: z.string().min(1),
  regionId: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  status: z.enum(["active", "inactive", "archived", "unknown"]),
  spectrum: SpectrumMetricsSchema,
  energy: EnergyMetricsSchema,
  network: NetworkMetricsSchema,
  resilience: ResilienceMetricsSchema,
  provenance: ProvenanceSchema,
  fieldProvenance: z.record(z.string(), ProvenanceSchema),
}).strict();
export type Asset = z.infer<typeof AssetSchema>;

export const DatasetSchema = z.object({
  ...recordBase,
  name: z.string().min(1),
  kind: z.enum(["timeseries", "tabular", "geojson", "authorization", "hazard"]),
  fields: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number().int().min(0),
  contentHash: z.string().min(1),
  storageMode: z.enum(["inline", "seeded_fixture", "external_file_required"]),
  records: z.array(z.record(z.string(), z.unknown())),
  fixtureSeed: z.number().int().nullable(),
  provenance: ProvenanceSchema,
}).strict();
export type Dataset = z.infer<typeof DatasetSchema>;

export const EngineId = z.enum(["SPE-01", "SPE-02", "SPE-03", "SPE-04", "SPE-05", "SPE-06", "SPE-07", "SPE-08", "SPE-09", "SPE-10"]);
export type EngineId = z.infer<typeof EngineId>;

export const PredictionRequestSchema = z.object({
  schemaVersion: z.literal("1.0"),
  requestId: z.string().min(1),
  workspaceId: z.string().min(1),
  engineId: EngineId,
  modelId: z.string().min(1),
  datasetId: z.string().min(1),
  assetIds: z.array(z.string().min(1)),
  frequency: z.enum(["hourly", "daily", "weekly", "minute"]),
  forecastHorizon: z.number().int().min(1).max(168),
  target: z.string().min(1),
  unit: z.string().min(1),
  quantiles: z.array(z.number().min(0).max(1)),
  series: z.object({
    timestamps: z.array(z.string()),
    values: z.array(z.number()),
    pastCovariates: z.record(z.string(), z.unknown()),
    futureCovariates: z.record(z.string(), z.unknown()),
  }).strict(),
  options: z.object({ saveResult: z.boolean(), allowFallback: z.boolean(), includeMetadata: z.boolean() }).strict(),
}).strict();
export type PredictionRequest = z.infer<typeof PredictionRequestSchema>;

export const ForecastPointSchema = z.object({
  timestamp: z.string(),
  value: z.number(),
  quantiles: z.record(z.string(), z.number()),
}).strict();
export type ForecastPoint = z.infer<typeof ForecastPointSchema>;

export const ExecutionSource = z.enum(["huggingface", "cached", "local_statistical", "local_derived", "simulated_example", "none"]);
export type ExecutionSource = z.infer<typeof ExecutionSource>;

export const PredictionResultSchema = z.object({
  ...recordBase,
  requestId: z.string().min(1),
  engineId: z.string().min(1),
  modelId: z.string().min(1),
  modelRevision: z.string().min(1).nullable(),
  datasetId: z.string().min(1),
  datasetHash: z.string().min(1),
  status: z.enum(["completed", "failed", "cancelled", "unavailable"]),
  executionSource: ExecutionSource,
  originalExecutionSource: z.string().min(1).nullable(),
  forecastHorizon: z.number().int().min(1),
  unit: z.string().min(1),
  forecast: z.array(ForecastPointSchema),
  riskProbability: z.number().min(0).max(1).nullable(),
  riskScore: z.number().min(0).max(100).nullable(),
  provenance: ProvenanceSchema,
  error: z.string().min(1).nullable(),
  generatedAt: iso,
}).strict();
export type PredictionResult = z.infer<typeof PredictionResultSchema>;

export const ModifiersSchema = z.object({
  trafficMultiplier: z.number().min(0),
  bandwidthMultiplier: z.number().min(0),
  gridPowerMultiplier: z.number().min(0),
  temperatureDeltaC: z.number(),
  simulatedOutageRate: z.number().min(0).max(1),
}).strict();
export type Modifiers = z.infer<typeof ModifiersSchema>;

export const ScenarioSchema = z.object({
  ...recordBase,
  name: z.string().min(1),
  baselineDatasetId: z.string().min(1),
  baselineHash: z.string().min(1),
  durationHours: z.number().positive(),
  timeStepMinutes: z.number().positive(),
  randomSeed: z.number().int(),
  repetitions: z.number().int().min(1).max(100),
  modifiers: ModifiersSchema,
  weights: WeightsSchema,
  constraintSetId: z.string().min(1).nullable(),
  optimize: z.boolean(),
}).strict();
export type Scenario = z.infer<typeof ScenarioSchema>;

export const ConstraintSetSchema = z.object({
  ...recordBase,
  name: z.string().min(1),
  frequencyMinMHz: nn(z.number().min(0)),
  frequencyMaxMHz: nn(z.number().positive()),
  maxBandwidthMHz: nn(z.number().positive()),
  maxTxPowerDbm: nn(z.number()),
  minThroughputMbps: nn(z.number().min(0)),
  maxLatencyMs: nn(z.number().min(0)),
  maxPowerKw: nn(z.number().min(0)),
  minReserveKwh: nn(z.number().min(0)),
  minAvailabilityPercent: nn(z.number().min(0).max(100)),
  minSinrDb: nn(z.number()),
  authorizationIds: z.array(z.string().min(1)),
  experimentalOnly: z.boolean(),
}).strict();
export type ConstraintSet = z.infer<typeof ConstraintSetSchema>;

export const CandidateSchema = z.object({
  id: z.string().min(1),
  variables: z.record(z.string(), z.number()),
  metrics: z.record(z.string(), z.number().nullable()),
  objectiveValues: z.object({
    spectrum: z.number().min(0).max(1),
    energyCost: z.number().min(0).max(1),
    resilience: z.number().min(0).max(1),
  }).strict(),
  feasibility: z.enum(["feasible", "infeasible", "unevaluable"]),
  violations: z.array(z.string().min(1)),
  weightedScore: z.number().nullable(),
}).strict();
export type Candidate = z.infer<typeof CandidateSchema>;

export const OptimizationResultSchema = z.object({
  ...recordBase,
  baselineHash: z.string().min(1),
  inputSnapshot: z.record(z.string(), z.unknown()),
  algorithmVersion: z.string().min(1),
  seed: z.number().int(),
  status: z.enum(["completed", "infeasible", "failed", "cancelled"]),
  weights: WeightsSchema,
  candidates: z.array(CandidateSchema),
  paretoIds: z.array(z.string().min(1)),
  selectedCandidateId: z.string().min(1).nullable(),
  rejectionSummary: z.record(z.string(), z.unknown()),
  provenance: ProvenanceSchema,
}).strict();
export type OptimizationResult = z.infer<typeof OptimizationResultSchema>;

export const SimulationResultSchema = z.object({
  ...recordBase,
  scenarioId: z.string().min(1),
  inputSnapshot: z.record(z.string(), z.unknown()),
  inputHash: z.string().min(1),
  engineVersion: z.string().min(1),
  status: z.enum(["completed", "failed", "cancelled"]),
  baseline: z.record(z.string(), z.unknown()),
  stressed: z.record(z.string(), z.unknown()),
  optimized: z.record(z.string(), z.unknown()).nullable(),
  timeSeries: z.array(z.record(z.string(), z.unknown())),
  distribution: z.record(z.string(), z.unknown()),
  violations: z.array(z.string().min(1)),
  provenance: ProvenanceSchema,
}).strict();
export type SimulationResult = z.infer<typeof SimulationResultSchema>;

export const ValidationResultSchema = z.object({
  ...recordBase,
  datasetHash: z.string().min(1),
  modelRevision: z.string().min(1).nullable(),
  evaluationType: z.enum(["forecast", "classification", "optimization", "simulation"]),
  status: z.enum(["not_evaluated", "evaluated", "failed"]),
  folds: z.array(z.record(z.string(), z.unknown())),
  metrics: z.record(z.string(), z.unknown()),
  limitations: z.array(z.string().min(1)),
  configuration: z.record(z.string(), z.unknown()),
}).strict();
export type ValidationResult = z.infer<typeof ValidationResultSchema>;

export const AuthorizationSchema = z.object({
  ...recordBase,
  sourceRecordId: z.string().min(1),
  frequencyMinMHz: z.number().min(0),
  frequencyMaxMHz: z.number().positive(),
  geography: z.record(z.string(), z.unknown()),
  maxPowerDbm: z.number().nullable(),
  effectiveAt: iso.nullable(),
  expiresAt: iso.nullable(),
  provenance: ProvenanceSchema,
}).strict();
export type Authorization = z.infer<typeof AuthorizationSchema>;

export const AlertSchema = z.object({
  ...recordBase,
  category: z.string().min(1),
  severity: z.enum(["info", "low", "moderate", "high"]),
  title: z.string().min(1),
  metric: z.string().min(1),
  value: z.number(),
  threshold: z.number(),
  operator: z.enum(["gt", "gte", "lt", "lte"]),
  status: z.enum(["new", "reviewed", "mitigation_configured", "resolved", "dismissed"]),
  supportingRecordIds: z.array(z.string().min(1)),
  provenance: ProvenanceSchema,
}).strict();
export type Alert = z.infer<typeof AlertSchema>;

export const ReportSchema = z.object({
  ...recordBase,
  title: z.string().min(1),
  template: z.string().min(1),
  sections: z.array(z.string().min(1)),
  recordIds: z.array(z.string().min(1)),
  formats: z.array(z.enum(["pdf", "csv", "xlsx", "json"])),
  limitations: z.array(z.string().min(1)),
}).strict();
export type Report = z.infer<typeof ReportSchema>;

/** Additional collections (non-contract shapes) */
export const RegionSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  name: z.string().min(1),
  state: z.string().min(1),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]), // [west, south, east, north]
  center: z.tuple([z.number(), z.number()]),
  geojsonRef: z.string().nullable(),
}).passthrough();
export type Region = z.infer<typeof RegionSchema>;

export const EnvironmentRecordSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  assetId: z.string().nullable(),
  regionId: z.string().nullable(),
  hazardType: z.string().min(1),
  severity: z.enum(["minor", "moderate", "severe", "extreme", "unknown"]),
  observedAt: iso.nullable(),
  forecastFor: iso.nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  radiusKm: z.number().nullable(),
  description: z.string(),
  provenance: ProvenanceSchema,
}).passthrough();
export type EnvironmentRecord = z.infer<typeof EnvironmentRecordSchema>;

export const ModelEntrySchema = z.object({
  id: z.string().min(1),
  repository: z.string().nullable(),
  task: z.enum(["time_series_forecasting", "classification", "regression"]),
  deployment: z.string().optional(),
  enabled: z.boolean(),
  status: z.string(),
  revision: z.string().nullable(),
  isDefault: z.boolean().optional(),
}).passthrough();
export type ModelEntry = z.infer<typeof ModelEntrySchema>;

export const ApiCacheEntrySchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  provider: z.string(),
  requestHash: z.string(),
  fetchedAt: iso,
  expiresAt: iso,
  payload: z.unknown(),
  provenance: ProvenanceSchema,
}).passthrough();
export type ApiCacheEntry = z.infer<typeof ApiCacheEntrySchema>;

export const ActivitySchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  timestamp: iso,
  event: z.string(),
  entityId: z.string().nullable(),
  status: z.enum(["ok", "warning", "error", "info"]),
  details: z.string(),
}).passthrough();
export type Activity = z.infer<typeof ActivitySchema>;

export const PreferencesSchema = z.object({
  theme: z.enum(["light", "dark", "system"]),
  units: z.enum(["si", "si_with_imperial_temperature"]),
  defaultRegionId: z.string().nullable(),
  defaultWeights: WeightsSchema,
  persona: z.string().nullable(),
  cacheTtlOverrides: z.record(z.string(), z.number()),
  reducedMotion: z.boolean(),
  remoteConsentAcknowledged: z.boolean(),
  normalization: z.record(z.string(), z.unknown()).optional(),
  alertThresholds: z.record(z.string(), z.number()).optional(),
  defaultModelId: z.string().optional(),
  wifiLive: z.object({
    enabled: z.boolean(), workspaceId: z.string(), regionId: z.string(), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
    intervalSec: z.number().int().min(60).max(3600), keepNames: z.boolean(), maxAps: z.number().int().min(1).max(60), lastSyncedAt: z.string().nullable(),
  }).optional(),
}).passthrough();
export type Preferences = z.infer<typeof PreferencesSchema>;

/** Generic time-series point stored per asset in spectrum/energy/network/resilience collections */
export const MetricSnapshotSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  assetId: z.string(),
  timestamp: iso,
  metrics: z.record(z.string(), z.number().nullable()),
  provenance: ProvenanceSchema,
}).passthrough();
export type MetricSnapshot = z.infer<typeof MetricSnapshotSchema>;

export const COLLECTION_SCHEMAS = {
  workspaces: WorkspaceSchema,
  assets: AssetSchema,
  datasets: DatasetSchema,
  predictions: PredictionResultSchema,
  scenarios: ScenarioSchema,
  simulations: SimulationResultSchema,
  optimization: OptimizationResultSchema,
  validation: ValidationResultSchema,
  regulatory: AuthorizationSchema,
  reports: ReportSchema,
  alerts: AlertSchema,
  regions: RegionSchema,
  environment: EnvironmentRecordSchema,
  models: ModelEntrySchema,
  apiCache: ApiCacheEntrySchema,
  activity: ActivitySchema,
  spectrum: MetricSnapshotSchema,
  energy: MetricSnapshotSchema,
  network: MetricSnapshotSchema,
  resilience: MetricSnapshotSchema,
  constraints: ConstraintSetSchema,
} as const;
