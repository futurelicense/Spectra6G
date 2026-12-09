import { describe, it, expect, beforeEach } from "vitest";
import { dominates, paretoFront, runOptimization, type OptimizationInput } from "@/lib/optimization/engine";
import { buildBaseline, defaultRanges } from "@/lib/optimization/baseline";
import { generateAssets, generateHistory, demoAuthorizations, DEMO } from "@/lib/demo/generator";
import { runSimulation, TEMPLATES, type SimInput } from "@/lib/simulation/engine";
import { toSimAsset } from "@/lib/simulation/snapshot";
import { localForecast, validateForecast } from "@/lib/prediction/local";
import { runPrediction } from "@/lib/prediction/service";
import { demoDataset } from "@/lib/demo/generator";
import { DEFAULT_MODELS, DEFAULT_MODELS as DM, reconcileModels } from "@/lib/prediction/engines";
import { writeRecords, readRecords, StorageFullError } from "@/lib/storage/storage";
import { buildBackup, previewRestore, remapBackup } from "@/lib/storage/backup";
import type { Candidate, Workspace } from "@/lib/schemas";

const assets = generateAssets("ws_test");
const macro = assets.find((a) => a.type === "macro_base_station" && a.spectrum.sinrDb !== null)!;

function optInput(over: Partial<OptimizationInput> = {}): OptimizationInput {
  const b = buildBaseline(macro, null);
  return {
    baseline: b, ranges: defaultRanges(b, 100),
    constraints: { frequencyMinMHz: null, frequencyMaxMHz: null, maxBandwidthMHz: 100, maxTxPowerDbm: 48, minThroughputMbps: 1, maxLatencyMs: null, maxPowerKw: null, minReserveKwh: null, minAvailabilityPercent: null, minSinrDb: null, authorizationIds: [], experimentalOnly: true },
    authorizations: [], weights: { spectrum: 0.4, energy: 0.3, resilience: 0.3 }, seed: 2048, candidateBudget: 1000, objectivePolicy: "weighted", asOf: "2026-12-01T00:00:00.000Z",
    ...over,
  };
}

describe("demo fixture", () => {
  it("is deterministic and labeled simulated", () => {
    const again = generateAssets("ws_test");
    expect(assets.length).toBe(DEMO.assetCount);
    expect(again.map((a) => [a.id, a.latitude, a.spectrum.sinrDb])).toEqual(assets.map((a) => [a.id, a.latitude, a.spectrum.sinrDb]));
    expect(assets.every((a) => a.provenance.classification === "simulated")).toBe(true);
    const h = generateHistory(macro);
    expect(h.length).toBe(DEMO.historicalDays * 24);
    expect(generateHistory(macro)[100]).toEqual(h[100]);
  });
});

describe("optimization", () => {
  it("T-006 Pareto dominance: known dominated fixture excluded", () => {
    const mk = (id: string, s: number, e: number, r: number, f: Candidate["feasibility"] = "feasible"): Candidate => ({ id, variables: {}, metrics: {}, objectiveValues: { spectrum: s, energyCost: e, resilience: r }, feasibility: f, violations: [], weightedScore: null });
    const a = mk("A", 0.8, 0.2, 0.7), b = mk("B", 0.7, 0.3, 0.6), c = mk("C", 0.9, 0.5, 0.5), d = mk("D", 1, 0, 1, "infeasible");
    expect(dominates(a.objectiveValues, b.objectiveValues)).toBe(true);
    const ids = paretoFront([a, b, c, d]).map((x) => x.id).sort();
    expect(ids).toEqual(["A", "C"]);
  });
  it("M13-AC01/AC04 recommendations feasible and deterministic", () => {
    const r1 = runOptimization(optInput());
    const r2 = runOptimization(optInput());
    expect(r1.status).toBe("completed");
    expect(r1.candidates.map((c) => c.id + c.weightedScore)).toEqual(r2.candidates.map((c) => c.id + c.weightedScore));
    const sel = r1.candidates.find((c) => c.id === r1.selectedCandidateId)!;
    expect(sel.feasibility).toBe("feasible");
    expect(sel.variables.bandwidthMHz).toBeLessThanOrEqual(100);
    for (const id of r1.paretoIds) expect(r1.candidates.find((c) => c.id === id)!.feasibility).toBe("feasible");
  });
  it("M13-AC03 zero total weights rejected", () => {
    expect(() => runOptimization(optInput({ weights: { spectrum: 0, energy: 0, resilience: 0 } }))).toThrow();
  });
  it("M13-AC05 no feasible case returns explicit infeasible", () => {
    const r = runOptimization(optInput({ constraints: { ...optInput().constraints, minThroughputMbps: 1e9 } }));
    expect(r.status).toBe("infeasible");
    expect(r.selectedCandidateId).toBeNull();
  });
  it("unknown authorization is unevaluable, not compliant", () => {
    const r = runOptimization(optInput({ constraints: { ...optInput().constraints, experimentalOnly: false, authorizationIds: [] } }));
    expect(r.status).toBe("infeasible");
    expect(r.candidates.every((c) => c.feasibility !== "feasible")).toBe(true);
  });
  it("authorized evidence enables feasibility", () => {
    const auths = demoAuthorizations("ws_test");
    const ids = auths.filter((a) => a.geography.regionId === macro.regionId).map((a) => a.id);
    const r = runOptimization(optInput({ authorizations: auths, constraints: { ...optInput().constraints, experimentalOnly: false, authorizationIds: ids } }));
    expect(r.status).toBe("completed");
  });
});

describe("simulation", () => {
  const input = (): SimInput => ({
    scenarioId: "sc", modifiers: TEMPLATES[7].modifiers, renewableCapacityMultiplier: 1, durationHours: 48, timeStepMinutes: 60, repetitions: 3, randomSeed: 2048,
    assets: assets.slice(0, 20).map(toSimAsset), strategy: { id: "s", label: "s", bandwidthMultiplier: 1, dutyCycle: 0.9, solarMultiplier: 1.5, reserveFraction: 0.3, targetAssetIds: null },
    serviceThreshold: 0.95, minAvailabilityPercent: 99, startIso: DEMO.historyEnd, battery: { chargeEfficiency: 0.95, dischargeEfficiency: 0.95, cRate: 0.5 },
  });
  it("M15-AC01 same seed reproduces outputs", () => {
    expect(runSimulation(input())).toEqual(runSimulation(input()));
  });
  it("M15-AC03 unserved demand / violations visible under combined stress; conservation holds", () => {
    const r = runSimulation(input());
    expect(r.stressed.unservedTrafficGb).toBeGreaterThan(0);
    expect(r.violations.length).toBeGreaterThan(0);
    expect(r.stressed.conservationErrorKwh).toBeLessThan(1e-6);
  });
  it("rejects workloads above limits", () => {
    expect(() => runSimulation({ ...input(), durationHours: 24 * 40 })).toThrow(/exceeds limit/);
  });
});

describe("prediction", () => {
  it("M12-AC02 24-hour hourly forecast contains exactly 24 points with ordered quantiles", () => {
    const h = generateHistory(macro);
    const r = localForecast(h.map((p) => p.timestamp), h.map((p) => p.trafficMbps), 24, "local-seasonal-naive");
    expect(r.points.length).toBe(24);
    expect(validateForecast(r.points, 24, h[h.length - 1].timestamp, 3600_000)).toEqual([]);
  });
  it("T-010 unconfigured model returns unavailable, not fake data; fallback never labeled Hugging Face", async () => {
    const ds = demoDataset("ws_test", assets);
    const base = { workspaceId: "ws_test", engineId: "SPE-03", modelId: "chronos-2", dataset: ds, asset: macro, horizon: 24, quantiles: [0.1, 0.5, 0.9], fallbackMethod: "local-seasonal-naive" as const, remoteConsent: false, registry: DEFAULT_MODELS, cached: [] };
    const noFb = await runPrediction({ ...base, allowFallback: false });
    expect(noFb.result.status).toBe("unavailable");
    expect(noFb.result.forecast).toEqual([]);
    const fb = await runPrediction({ ...base, allowFallback: true });
    expect(fb.result.status).toBe("completed");
    expect(fb.result.executionSource).toBe("local_statistical");
    expect(fb.result.provenance.originClassifications).toContain("simulated"); // T-021
  });
});

describe("storage", () => {
  beforeEach(() => localStorage.clear());
  it("records survive reload (round-trip)", () => {
    writeRecords("assets", assets.slice(0, 3));
    expect(readRecords("assets").records.length).toBe(3);
  });
  it("T-012 quota failure retains previous record", () => {
    writeRecords("assets", assets.slice(0, 2));
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function () { throw new DOMException("full", "QuotaExceededError"); };
    try {
      expect(() => writeRecords("assets", assets.slice(0, 5))).toThrow(StorageFullError);
    } finally {
      Storage.prototype.setItem = orig;
    }
    expect(readRecords("assets").records.length).toBe(2);
  });
  it("invalid records rejected on write", () => {
    expect(() => writeRecords("assets", [{ ...assets[0], latitude: 200 }])).toThrow();
  });
  it("T-013 backup restore preserves references (with remap)", () => {
    const ws: Workspace = { id: "ws_test", name: "T", description: "", researchObjective: "x", regionIds: [], mode: "simulation", weights: { spectrum: 0.4, energy: 0.3, resilience: 0.3 }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", revision: 1 };
    const ds = demoDataset("ws_test", assets);
    const file = buildBackup(ws, { assets: assets.slice(0, 5) as never, datasets: [ds] as never });
    const p = previewRestore(JSON.stringify(file), ["ws_test"], new Set([assets[0].id]));
    expect(p.ok).toBe(true);
    expect(p.conflict.workspaceIdExists).toBe(true);
    const re = remapBackup(p.file!);
    expect(re.workspace.id).not.toBe("ws_test");
    expect((re.collections.assets as { workspaceId: string }[]).every((a) => a.workspaceId === re.workspace.id)).toBe(true);
    expect((re.collections.assets as { provenance: { datasetId: string } }[])[0].provenance.datasetId).toBe((re.collections.datasets as { id: string }[])[0].id);
    expect(previewRestore("<script>alert(1)</script>", [], new Set()).ok).toBe(false);
  });
});


describe("model registry reconciliation", () => {
  it("drops retired custom classifiers and keeps stored status of known models", () => {
    const stored = [
      { ...DM[0], enabled: true, status: "configured", revision: "abc" },
      { id: "custom-interference", repository: null, task: "classification", deployment: "custom", enabled: false, status: "requires_training_and_deployment", revision: null },
    ] as never;
    const out = reconcileModels(stored);
    expect(out.map((m) => m.id)).toEqual(DM.map((m) => m.id));
    expect(out[0]).toMatchObject({ enabled: true, status: "configured", revision: "abc" });
  });
});
