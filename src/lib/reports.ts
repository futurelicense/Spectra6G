/** Report assembly (M19): templates × sections → PDF sections + machine-readable tables with provenance. */
import { MODE_LABELS } from "@/lib/modes";
import type { Asset, OptimizationResult, PredictionResult, Report, Scenario, SimulationResult, ValidationResult, Workspace } from "./schemas";
import type { ExportTable, PdfSection } from "./export/exporters";
import { FORMULA_REGISTRY, COMPUTATION_VERSION } from "./compute/formulas";
import { portfolioIndices } from "./compute/indices";
import { OPTIMIZATION_VERSION } from "./optimization/engine";
import { SIMULATION_VERSION } from "./simulation/engine";
import { predictionAssetId } from "./prediction/service";

export const REPORT_TEMPLATES = [
  { id: "executive", name: "Executive", sections: ["executive summary", "scope", "data sources and classifications", "comparative results", "limitations", "recommendations"] },
  { id: "spectrum", name: "Spectrum", sections: ["executive summary", "scope", "data sources and classifications", "mathematical methodology", "limitations"] },
  { id: "energy", name: "Energy", sections: ["executive summary", "scope", "data sources and classifications", "mathematical methodology", "limitations"] },
  { id: "resilience", name: "Resilience", sections: ["executive summary", "scope", "data sources and classifications", "mathematical methodology", "limitations"] },
  { id: "prediction", name: "Prediction", sections: ["executive summary", "data sources and classifications", "predictive methodology", "validation", "limitations", "reproducibility appendix"] },
  { id: "optimization", name: "Optimization", sections: ["executive summary", "mathematical methodology", "optimization results", "limitations", "recommendations", "reproducibility appendix"] },
  { id: "simulation", name: "Simulation", sections: ["executive summary", "scenario configuration", "comparative results", "limitations", "reproducibility appendix"] },
  { id: "validation", name: "Model validation", sections: ["executive summary", "predictive methodology", "validation", "limitations", "reproducibility appendix"] },
  { id: "comprehensive_research", name: "Comprehensive research", sections: ["executive summary", "scope", "data sources and classifications", "predictive methodology", "mathematical methodology", "scenario configuration", "optimization results", "comparative results", "validation", "limitations", "recommendations", "reproducibility appendix"] },
] as const;
export const REPORT_SECTIONS = ["executive summary", "scope", "data sources and classifications", "predictive methodology", "mathematical methodology", "scenario configuration", "optimization results", "comparative results", "validation", "limitations", "recommendations", "reproducibility appendix"] as const;

export interface ReportData { workspace: Workspace; assets: Asset[]; predictions: PredictionResult[]; optimization: OptimizationResult[]; simulations: SimulationResult[]; scenarios: Scenario[]; validation: ValidationResult[] }
export interface BuiltReport { sections: PdfSection[]; tables: ExportTable[]; classifications: string[]; sources: string[]; limitations: string[]; missing: string[]; json: unknown }

const n = (v: unknown, d = 3) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(d)) : null);

export function buildReport(r: Pick<Report, "title" | "template" | "sections" | "recordIds" | "limitations">, d: ReportData): BuiltReport {
  const sel = new Set(r.recordIds);
  const preds = d.predictions.filter((p) => sel.has(p.id));
  const opts = d.optimization.filter((o) => sel.has(o.id));
  const sims = d.simulations.filter((s) => sel.has(s.id));
  const vals = d.validation.filter((v) => sel.has(v.id));
  const scenarios = d.scenarios.filter((s) => sims.some((x) => x.scenarioId === s.id) || sel.has(s.id));
  const idx = portfolioIndices(d.assets.filter((a) => a.status !== "archived"), d.workspace.weights);
  const cls = new Set<string>(idx.classifications);
  for (const x of [...preds, ...opts, ...sims]) { cls.add(x.provenance.classification); x.provenance.originClassifications.forEach((c) => cls.add(c)); }
  const missing: string[] = [];
  if (!vals.length && (preds.length || r.template === "prediction" || r.template === "validation")) missing.push("No model validation (backtest) is included — predictive accuracy is NOT established.");
  if (preds.some((p) => p.status !== "completed")) missing.push(`${preds.filter((p) => p.status !== "completed").length} selected prediction(s) were unavailable/failed and contain no forecast.`);
  if (vals.some((v) => v.status === "not_evaluated")) missing.push("Some validations are not_evaluated (missing ground truth).");
  for (const [k, c] of Object.entries(idx.missingCounts)) if (c) missing.push(`${c} asset(s) missing ${k}.`);
  if (d.assets.some((a) => a.provenance.classification === "simulated")) missing.push("Asset data are simulated (synthetic fixture); no real measurements are included.");
  const limitations = [...r.limitations, "Research and advisory simulation only — not operational control, legal compliance certification or a demonstrated real-world benefit.", "Optimization returns best feasible sampled candidates, not guaranteed global optima.", ...missing];
  const sources = Array.from(new Set(["SPECTRA-6G asset registry", ...preds.map((p) => p.provenance.sourceReference || p.provenance.sourceId), ...opts.map((o) => o.algorithmVersion), ...sims.map((s) => s.engineVersion)]));

  const tables: ExportTable[] = [];
  const kpiTable: ExportTable = { title: "Portfolio indices", columns: [{ key: "k", label: "Indicator" }, { key: "v", label: "Value" }, { key: "u", label: "Unit" }], rows: [
    { k: "Assets (eligible/total)", v: `${idx.eligible}/${idx.total}`, u: "count" }, { k: "Aggregate spectral efficiency", v: n(idx.aggregateSE), u: "bit/s/Hz" }, { k: "Aggregate energy efficiency", v: n(idx.aggregateEE, 0), u: "bit/J" },
    { k: "SEI", v: n(idx.SEI.value, 1), u: "index" }, { k: "EEI", v: n(idx.EEI.value, 1), u: "index" }, { k: "IRI (mean of eligible)", v: n(idx.IRI.value, 1), u: "index" }, { k: "SPI", v: n(idx.SPI.value, 1), u: "index" },
  ] };
  const predTable: ExportTable = { title: "Predictions", columns: [{ key: "engine", label: "Engine" }, { key: "asset", label: "Asset" }, { key: "model", label: "Model@revision" }, { key: "source", label: "Execution source" }, { key: "status", label: "Status" }, { key: "horizon", label: "Horizon", unit: "h" }, { key: "unit", label: "Unit" }, { key: "mean", label: "Mean forecast" }, { key: "hash", label: "Dataset hash" }, { key: "generated", label: "Generated (UTC)" }],
    rows: preds.map((p) => ({ engine: p.engineId, asset: d.assets.find((a) => a.id === predictionAssetId(p))?.name ?? predictionAssetId(p), model: `${p.modelId}@${p.modelRevision ?? "n/a"}`, source: p.executionSource, status: p.status, horizon: p.forecastHorizon, unit: p.unit, mean: p.forecast.length ? n(p.forecast.reduce((s, f) => s + f.value, 0) / p.forecast.length) : null, hash: p.datasetHash, generated: p.generatedAt })) };
  const optTable: ExportTable = { title: "Optimization results", columns: [{ key: "baseline", label: "Baseline" }, { key: "status", label: "Status" }, { key: "selected", label: "Selected" }, { key: "S", label: "Spectrum objective" }, { key: "E", label: "Energy-cost objective" }, { key: "R", label: "Resilience objective" }, { key: "pareto", label: "Pareto size" }, { key: "version", label: "Algorithm" }, { key: "seed", label: "Seed" }],
    rows: opts.map((o) => { const c = o.candidates.find((x) => x.id === o.selectedCandidateId); return { baseline: String((o.inputSnapshot.baseline as { label?: string } | undefined)?.label ?? o.id), status: o.status, selected: o.selectedCandidateId ?? "none (no feasible)", S: n(c?.objectiveValues.spectrum), E: n(c?.objectiveValues.energyCost), R: n(c?.objectiveValues.resilience), pareto: o.paretoIds.length, version: o.algorithmVersion, seed: o.seed }; }) };
  const simRows = sims.flatMap((s) => (["baseline", "stressed", "optimized"] as const).filter((v) => s[v] && Object.keys(s[v] as object).length).map((v) => { const x = s[v] as Record<string, number | null>; return { run: String((s.inputSnapshot as { scenarioName?: string }).scenarioName ?? s.id), variant: v, served: n(x.servedTrafficGb, 1), unserved: n(x.unservedTrafficGb, 2), energy: n(x.totalEnergyKwh, 1), grid: n(x.gridEnergyKwh, 1), cost: n(x.costUsd, 2), availability: n(x.availabilityPercent, 3), renewable: n(x.renewableSharePercent, 1) }; }));
  const simTable: ExportTable = { title: "Simulation results", columns: [{ key: "run", label: "Scenario" }, { key: "variant", label: "Variant" }, { key: "served", label: "Served", unit: "Gb" }, { key: "unserved", label: "Unserved", unit: "Gb" }, { key: "energy", label: "Energy", unit: "kWh" }, { key: "grid", label: "Grid", unit: "kWh" }, { key: "cost", label: "Cost", unit: "USD" }, { key: "availability", label: "Availability", unit: "%" }, { key: "renewable", label: "Renewable share", unit: "%" }], rows: simRows };
  const valTable: ExportTable = { title: "Validation", columns: [{ key: "type", label: "Type" }, { key: "status", label: "Status" }, { key: "target", label: "Target" }, { key: "method", label: "Method" }, { key: "MAE", label: "MAE" }, { key: "RMSE", label: "RMSE" }, { key: "MASE", label: "MASE" }, { key: "coverage", label: "Coverage" }],
    rows: vals.flatMap((v) => { const sc = (v.metrics.scores as { method: string; MAE: number | null; RMSE: number | null; MASE: number | null; coverage: number | null }[] | undefined) ?? []; return sc.length ? sc.map((s) => ({ type: v.evaluationType, status: v.status, target: String(v.configuration.target ?? ""), method: s.method, MAE: n(s.MAE), RMSE: n(s.RMSE), MASE: n(s.MASE), coverage: n(s.coverage) })) : [{ type: v.evaluationType, status: v.status, target: String(v.configuration.target ?? v.configuration.optimizationId ?? ""), method: "—", MAE: null, RMSE: null, MASE: null, coverage: null }]; }) };
  const formulaTable: ExportTable = { title: "Formulas", columns: [{ key: "id", label: "ID" }, { key: "expression", label: "Expression" }, { key: "unit", label: "Unit" }, { key: "guards", label: "Guards" }], rows: FORMULA_REGISTRY.map((f) => ({ ...f })) };
  const reproTable: ExportTable = { title: "Reproducibility", columns: [{ key: "record", label: "Record" }, { key: "kind", label: "Kind" }, { key: "version", label: "Version" }, { key: "seed", label: "Seed" }, { key: "hash", label: "Input / dataset hash" }, { key: "created", label: "Created (UTC)" }],
    rows: [...preds.map((p) => ({ record: p.id, kind: "prediction", version: `${p.modelId}@${p.modelRevision ?? "n/a"}`, seed: null, hash: p.datasetHash, created: p.createdAt })), ...opts.map((o) => ({ record: o.id, kind: "optimization", version: o.algorithmVersion, seed: o.seed, hash: o.baselineHash, created: o.createdAt })), ...sims.map((s) => ({ record: s.id, kind: "simulation", version: s.engineVersion, seed: (s.inputSnapshot as { randomSeed?: number }).randomSeed ?? null, hash: s.inputHash, created: s.createdAt })), ...vals.map((v) => ({ record: v.id, kind: "validation", version: v.modelRevision ?? "—", seed: null, hash: v.datasetHash, created: v.createdAt }))] };

  const sections: PdfSection[] = [];
  for (const s of r.sections) {
    switch (s) {
      case "executive summary": sections.push({ heading: "Executive summary", paragraphs: [`Workspace "${d.workspace.name}" — objective: ${d.workspace.researchObjective}.`, `${idx.total} assets in scope; SPI ${n(idx.SPI.value, 1) ?? "unavailable"} (weights S ${d.workspace.weights.spectrum}, E ${d.workspace.weights.energy}, R ${d.workspace.weights.resilience}). Selected records: ${preds.length} prediction(s), ${opts.length} optimization(s), ${sims.length} simulation(s), ${vals.length} validation(s).`, cls.has("simulated") ? "Findings derive from SIMULATED data and models; they indicate modeled behaviour only and do not demonstrate real-world improvement or institutional adoption." : "Findings derive from the classified sources listed below."], table: kpiTable }); tables.push(kpiTable); break;
      case "scope": sections.push({ heading: "Scope", paragraphs: [`Regions: ${d.workspace.regionIds.join(", ")}. Data mode: ${MODE_LABELS[d.workspace.mode]}${d.workspace.mode === "live" ? " (Wi-Fi access points standing in for 6G telemetry; not 6G measurements)" : ""}. Assets: ${d.assets.length} (${d.assets.filter((a) => a.status === "archived").length} archived excluded from indices).`] }); break;
      case "data sources and classifications": sections.push({ heading: "Data sources and classifications", paragraphs: [`Classifications present: ${[...cls].join(", ")}.`, `Sources: ${sources.join("; ")}.`, ...missing] }); break;
      case "predictive methodology": sections.push({ heading: "Predictive methodology", paragraphs: ["Remote models (Chronos-2, TimesFM, Granite TTM) execute only via the server gateway after explicit consent; none is configured unless stated in the table. Local fallbacks (seasonal naive, moving average) are labeled local_statistical; intervals are empirical residual quantiles widened by horizon. Classification engines without trained models produce no probability."], table: preds.length ? predTable : undefined }); if (preds.length) tables.push(predTable); break;
      case "mathematical methodology": sections.push({ heading: "Mathematical methodology", paragraphs: [`Computation version ${COMPUTATION_VERSION}. Portfolio efficiencies use ratios of sums; missing inputs yield null (never zero).`], table: formulaTable }); tables.push(formulaTable); break;
      case "scenario configuration": sections.push({ heading: "Scenario configuration", paragraphs: scenarios.length ? scenarios.map((sc) => `${sc.name}: ${sc.durationHours} h @ ${sc.timeStepMinutes} min, seed ${sc.randomSeed}, ${sc.repetitions} repetitions; modifiers ${JSON.stringify(sc.modifiers)}; baseline hash ${sc.baselineHash}.`) : ["No scenarios selected."] }); break;
      case "optimization results": sections.push({ heading: "Optimization results", paragraphs: [`Algorithm ${OPTIMIZATION_VERSION}: bounded deterministic candidate generation, hard-constraint filtering, Pareto dominance (S ≥, E ≤, R ≥, one strict), weighted ranking with documented tie-breaks.`, ...opts.filter((o) => o.status === "infeasible").map(() => "One or more runs found no feasible candidate; no recommendation was forced.")], table: opts.length ? optTable : undefined }); if (opts.length) tables.push(optTable); break;
      case "comparative results": sections.push({ heading: "Comparative results", paragraphs: [`Simulation engine ${SIMULATION_VERSION}; variants share exogenous random draws. Values are means across repetitions. Unserved demand is reported explicitly.`, ...sims.flatMap((s) => s.violations.slice(0, 5))], table: simRows.length ? simTable : undefined }); if (simRows.length) tables.push(simTable); break;
      case "validation": sections.push({ heading: "Validation", paragraphs: vals.length ? ["Rolling-origin backtests with chronological folds (no future leakage). MAPE excludes zero actuals; coverage refers to the q0.1–q0.9 interval."] : ["NO VALIDATION RECORDS SELECTED. Predictive accuracy and calibration are not established."], table: vals.length ? valTable : undefined }); if (vals.length) tables.push(valTable); break;
      case "limitations": sections.push({ heading: "Limitations", paragraphs: limitations }); break;
      case "recommendations": sections.push({ heading: "Recommendations (research)", paragraphs: [opts.some((o) => o.selectedCandidateId) ? "Modeled recommendations should be validated with observed measurements and expert review before any operational consideration." : "No feasible optimization recommendation is included.", "Collect observed measurements for assets with missing inputs; configure and validate remote models before relying on forecasts."] }); break;
      case "reproducibility appendix": sections.push({ heading: "Reproducibility appendix", paragraphs: ["Re-run any record with the stored input snapshot, seed and version listed below."], table: reproTable }); tables.push(reproTable); break;
    }
  }
  return { sections, tables, classifications: [...cls], sources, limitations, missing, json: { report: r, predictions: preds, optimization: opts, simulations: sims, validation: vals, scenarios, indices: idx } };
}
