import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { create } from "zustand";
import { Play, Save, Send, Square, Trash2 } from "lucide-react";
import { Robustness } from "./M17Validation";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab, AssetSelector, OptimizationWeights } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard, Delta } from "@/components/shared/core";
import { ParetoChart, TimeSeriesChart, PALETTE } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Checkbox, Dialog, Drawer, Field, KV, NumberInput, Progress, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { DECISION_VARIABLES, OPTIMIZATION_VERSION, CANDIDATE_BUDGET, levels, parameterSensitivity, weightSweep, type Baseline, type DecisionVariable, type OptimizationInput, type RunOutput, type VariableRange } from "@/lib/optimization/engine";
import { buildBaseline, defaultRanges, ENGINEERING_DEFAULTS } from "@/lib/optimization/baseline";
import { normalizeWeights, NORMALIZATION_DEFAULTS, type Weights } from "@/lib/compute/formulas";
import { blankConstraintSet } from "@/lib/constraints";
import { DEMO_BANDS } from "@/lib/demo/generator";
import { predictionAssetId } from "@/lib/prediction/service";
import type { Candidate, ConstraintSet, OptimizationResult } from "@/lib/schemas";
import { fmt, fmtDate, hashObject, newId, nowIso, provenance } from "@/lib/util";

type Tab = "overview" | "objectives" | "decision-variables" | "constraints" | "candidate-evaluation" | "pareto-frontier" | "recommended-configuration" | "sensitivity" | "robustness";
/** Old tab ids stay valid in links; they are shown grouped in four sections plus saved runs. */
type Group = "setup" | "results" | "sensitivity" | "robustness" | "overview";
const GROUP_OF: Record<Tab, Group> = { overview: "overview", objectives: "setup", "decision-variables": "setup", constraints: "setup", "candidate-evaluation": "results", "pareto-frontier": "results", "recommended-configuration": "results", sensitivity: "sensitivity", robustness: "robustness" };
const GROUP_TAB: Record<Group, Tab> = { setup: "decision-variables", results: "candidate-evaluation", sensitivity: "sensitivity", robustness: "robustness", overview: "overview" };
type ConstraintFields = Omit<ConstraintSet, "id" | "workspaceId" | "createdAt" | "updatedAt" | "revision" | "name">;

const VAR_META: Record<DecisionVariable, { label: string; unit: string }> = {
  bandwidthMHz: { label: "Bandwidth", unit: "MHz" }, txPowerDbm: { label: "Transmit power", unit: "dBm" }, dutyCycle: { label: "Duty cycle", unit: "0–1" },
  renewableCapacityKw: { label: "Renewable capacity", unit: "kW" }, batteryReserveKwh: { label: "Battery reserve", unit: "kWh" },
  trafficAllocationMbps: { label: "Traffic allocation", unit: "Mbps" }, redundancyResources: { label: "Redundancy resources", unit: "units" },
};
const METRIC_META: [string, string, string, "higher" | "lower"][] = [
  ["servedMbps", "Served throughput", "Mbps", "higher"], ["unmetMbps", "Unmet demand", "Mbps", "lower"], ["spectralEfficiency", "Spectral efficiency", "bit/s/Hz", "higher"],
  ["sinrDb", "SINR", "dB", "higher"], ["powerKw", "Power", "kW", "lower"], ["dailyEnergyKwh", "Daily energy", "kWh", "lower"], ["renewableSharePercent", "Renewable share", "%", "higher"],
  ["dailyCostUsd", "Daily cost (incl. capex)", "USD", "lower"], ["energyEfficiencyBitPerJ", "Energy efficiency", "bit/J", "higher"], ["latencyMs", "Latency", "ms", "lower"],
  ["availabilityPercent", "Availability", "%", "higher"], ["backupHours", "Backup", "h", "higher"],
];

interface Draft {
  assetId: string | null; predictionId: string | null; weights: Weights; policy: "weighted" | "spi";
  ranges: Record<DecisionVariable, VariableRange> | null; constraints: ConstraintFields; constraintSetId: string | null;
  seed: number; budget: number; result: RunOutput | null; input: OptimizationInput | null; savedId: string | null; selected: string | null;
}
const emptyConstraints = (): ConstraintFields => { const { id: _i, workspaceId: _w, createdAt: _c, updatedAt: _u, revision: _r, name: _n, ...rest } = blankConstraintSet("x"); return rest; };
const useDraft = create<Draft & { set: (p: Partial<Draft>) => void }>((set) => ({
  assetId: null, predictionId: null, weights: { spectrum: 0.4, energy: 0.3, resilience: 0.3 }, policy: "weighted", ranges: null, constraints: emptyConstraints(), constraintSetId: null,
  seed: 2048, budget: CANDIDATE_BUDGET, result: null, input: null, savedId: null, selected: null, set: (p) => set(p),
}));

export default function Optimization() {
  const [tab, setTab] = useTab<Tab>("decision-variables");
  const group = GROUP_OF[tab] ?? "setup";
  const [sp] = useSearchParams();
  const d = useDraft();
  const ws = useActiveWorkspace()!;
  const assets = useWs("assets");
  const preds = useWs("predictions");
  const opts = useWs("optimization");
  const constraintSets = useWs("constraints");

  // URL intake: ?prediction= (from M07/M09/M12), ?id= (open saved run)
  useEffect(() => {
    const pid = sp.get("prediction");
    if (pid && pid !== d.predictionId) { const p = preds.find((x) => x.id === pid); if (p) d.set({ predictionId: pid, assetId: predictionAssetId(p), ranges: null }); }
    const id = sp.get("id");
    if (id && id !== d.savedId) loadSaved(opts.find((o) => o.id === id));
  }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!d.result) d.set({ weights: ws.weights }); }, [ws.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const working = constraintSets.find((c) => c.name === "Working constraints");
    if (working && !d.constraintSetId) { const { id, workspaceId: _w, createdAt: _c, updatedAt: _u, revision: _r, name: _n, ...rest } = working; d.set({ constraints: rest, constraintSetId: id }); }
  }, [constraintSets]); // eslint-disable-line react-hooks/exhaustive-deps

  const asset = assets.find((a) => a.id === d.assetId) ?? null;
  const prediction = preds.find((p) => p.id === d.predictionId) ?? null;
  const baseline: Baseline | null = useMemo(() => (asset ? buildBaseline(asset, prediction && predictionAssetId(prediction) === asset.id ? prediction : null) : null), [asset, prediction]);
  const band = asset ? DEMO_BANDS.find((b) => asset.spectrum.frequencyMHz !== null && asset.spectrum.frequencyMHz >= b.minMHz && asset.spectrum.frequencyMHz <= b.maxMHz) : null;
  const ranges = d.ranges ?? (baseline ? defaultRanges(baseline, band?.maxBwMHz ?? null) : null);

  function loadSaved(o?: OptimizationResult) {
    if (!o || o.inputSnapshot.kind === "spectrum_allocation") return;
    const inp = o.inputSnapshot as unknown as OptimizationInput & { assetId?: string; predictionId?: string | null };
    const rejection = o.rejectionSummary as RunOutput["rejectionSummary"];
    const ranked = o.candidates.filter((c) => o.paretoIds.includes(c.id)).sort((a, b) => (b.weightedScore ?? -Infinity) - (a.weightedScore ?? -Infinity));
    d.set({ assetId: inp.baseline?.assetIds?.[0] ?? null, predictionId: inp.predictionId ?? null, weights: o.weights, ranges: inp.ranges, constraints: inp.constraints, seed: o.seed, input: inp, savedId: o.id, selected: o.selectedCandidateId,
      result: { status: o.status === "infeasible" ? "infeasible" : "completed", candidates: o.candidates, paretoIds: o.paretoIds, rankedIds: ranked.map((c) => c.id), selectedCandidateId: o.selectedCandidateId, baselineCandidateId: "BASELINE", rejectionSummary: rejection, weights: o.weights, generated: Number(rejection.generated ?? o.candidates.length) } });
  }

  const tabs: { id: Group; label: string }[] = [
    { id: "setup", label: "Setup" }, { id: "results", label: "Run and results" }, { id: "sensitivity", label: "Sensitivity" }, { id: "robustness", label: "Robustness" }, { id: "overview", label: "Saved runs" },
  ];
  return (
    <PageContainer>
      <PageHeader moduleId="M13" title="Optimize" description="Bounded multi-objective search over decision variables with hard constraints. Results are the best feasible sampled candidates — not a guaranteed global optimum — and are never sent to equipment." />
      <Tabs label="Optimization views" value={group} onChange={(g) => setTab(GROUP_TAB[g])} tabs={tabs} />
      <div role="tabpanel" id={`panel-${group}`} aria-labelledby={`tab-${group}`} className="space-y-5">
        {tab === "overview" && <Overview onLoad={(o) => { loadSaved(o); setTab("recommended-configuration"); }} onNew={() => { d.set({ result: null, input: null, savedId: null, selected: null, ranges: null }); setTab("decision-variables"); }} />}
        {group === "setup" && <>
          <Variables baseline={baseline} ranges={ranges} prediction={prediction} />
          <Objectives />
          <Constraints baseline={baseline} />
          <div className="flex justify-end"><Button onClick={() => setTab("candidate-evaluation")}>Continue to run</Button></div>
        </>}
        {group === "results" && <>
          <Evaluation baseline={baseline} ranges={ranges} />
          {d.result && d.result.status === "completed" && <Frontier />}
          {d.result && <Recommended />}
        </>}
        {group === "sensitivity" && <Sensitivity />}
        {group === "robustness" && <Robustness />}
      </div>
    </PageContainer>
  );
}

function Overview({ onLoad, onNew }: { onLoad: (o: OptimizationResult) => void; onNew: () => void }) {
  const opts = useWs("optimization").slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const remove = useData((s) => s.remove);
  const [del, setDel] = useState<string | null>(null);
  const general = opts.filter((o) => o.inputSnapshot.kind !== "spectrum_allocation");
  const last = general[0];
  const sel = last?.candidates.find((c) => c.id === last.selectedCandidateId);
  return (
    <div className="space-y-5">
      <div className="flex gap-2"><Button onClick={onNew}><Play className="h-4 w-4" />New optimization</Button></div>
      <div className="grid gap-3 sm:grid-cols-4">
        <MetricCard label="Saved runs" value={opts.length} digits={0} tone="nav" />
        <MetricCard label="Latest: spectrum objective" value={sel ? sel.objectiveValues.spectrum : null} digits={3} tone="spectrum" classification={["simulated"]} missingReason="no feasible selection" />
        <MetricCard label="Latest: energy-cost objective" value={sel ? sel.objectiveValues.energyCost : null} digits={3} tone="energy" hint="lower is better" missingReason="no feasible selection" />
        <MetricCard label="Latest: resilience objective" value={sel ? sel.objectiveValues.resilience : null} digits={3} tone="resilience" missingReason="no feasible selection" />
      </div>
      <Card title="Saved optimization runs">
        <DataTable caption="Saved optimization runs" rows={opts} empty="No runs yet." columns={[
          { key: "createdAt", header: "Created", value: (o) => fmtDate(o.createdAt) }, { key: "kind", header: "Kind", value: (o) => (o.inputSnapshot.kind === "spectrum_allocation" ? "Spectrum allocation (M06)" : "Asset configuration") },
          { key: "label", header: "Baseline", value: (o) => String((o.inputSnapshot.baseline as { label?: string } | undefined)?.label ?? "—") },
          { key: "status", header: "Status", render: (o) => <Badge tone={o.status === "completed" ? "success" : "critical"}>{o.status}</Badge> },
          { key: "n", header: "Candidates stored", align: "right", value: (o) => o.candidates.length }, { key: "sel", header: "Selected", value: (o) => o.selectedCandidateId ?? "none" },
          { key: "a", header: "", render: (o) => <span className="flex gap-1">{o.inputSnapshot.kind !== "spectrum_allocation" && <Button size="sm" variant="ghost" onClick={() => onLoad(o)}>Load</Button>}<Button size="icon" variant="ghost" aria-label="Delete run" onClick={() => setDel(o.id)}><Trash2 className="h-4 w-4" /></Button></span> },
        ]} />
      </Card>
      <Dialog open={!!del} onClose={() => setDel(null)} title="Delete optimization run?" size="sm" footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button><Button variant="danger" onClick={() => { remove("optimization", [del!]); setDel(null); }}>Delete</Button></>}><p className="text-sm">Simulations derived from it keep their own snapshots.</p></Dialog>
    </div>
  );
}

function Objectives() {
  const d = useDraft();
  let err: string | null = null;
  try { normalizeWeights(d.weights); } catch (e) { err = e instanceof Error ? e.message : String(e); }
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Strategic weights" description="Non-negative; normalized to sum 1. Zero total is rejected.">
        <OptimizationWeights value={d.weights} onChange={(w) => d.set({ weights: w })} />
        {err && <Callout tone="critical" className="mt-3">{err}</Callout>}
        <Field label="Objective policy" htmlFor="ob-pol" className="mt-4"><Select id="ob-pol" value={d.policy} onChange={(e) => d.set({ policy: e.target.value as Draft["policy"] })}><option value="weighted">Weighted objective: wS·S − wE·E + wR·R</option><option value="spi">SPI-aligned (same weights, labeled)</option></Select></Field>
      </Card>
      <Card title="Objective definitions and normalization" description="Normalization bounds used for candidate objectives (read-only here; edit defaults in Settings).">
        <KV cols={1} items={[
          ["Spectrum S", "0.6 · norm(SE, 0–10 bit/s/Hz) + 0.4 · served/demand"],
          ["Energy cost E", "norm(daily cost incl. capex, 0–2× baseline cost); minimized"],
          ["Resilience R", "0.4 · redundancy/3 + 0.3 · norm(backup, 0–24 h) + 0.3 · norm(availability, 99–100%)"],
          ["Pareto rule", "dominates if S ≥, E ≤, R ≥ with one strict"],
          ["Tie-break", "higher R, lower E, then candidate ID"],
          ["Index normalization (SEI/EEI)", `SE ${NORMALIZATION_DEFAULTS.spectrumEfficiency.lower}–${NORMALIZATION_DEFAULTS.spectrumEfficiency.upper}; SINR ${NORMALIZATION_DEFAULTS.sinr.lower}–${NORMALIZATION_DEFAULTS.sinr.upper} dB`],
        ]} />
      </Card>
    </div>
  );
}

function Variables({ baseline, ranges, prediction }: { baseline: Baseline | null; ranges: Record<DecisionVariable, VariableRange> | null; prediction: ReturnType<typeof useWs<"predictions">>[number] | null }) {
  const d = useDraft();
  const preds = useWs("predictions").filter((p) => p.status === "completed" && p.unit === "Mbps" && predictionAssetId(p) === d.assetId);
  const total = ranges ? DECISION_VARIABLES.reduce((a, k) => a * Math.max(1, ranges[k].steps), 1) : 0;
  const setR = (k: DecisionVariable, p: Partial<VariableRange>) => ranges && d.set({ ranges: { ...ranges, [k]: { ...ranges[k], ...p } }, result: null });
  const errs = ranges ? DECISION_VARIABLES.filter((k) => !(Number.isFinite(ranges[k].min) && Number.isFinite(ranges[k].max) && ranges[k].max >= ranges[k].min && ranges[k].steps >= 1 && ranges[k].steps <= 10)).map((k) => `${VAR_META[k].label}: min ≤ max and 1–10 steps`) : [];
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title="Baseline (immutable snapshot)">
        <div className="space-y-3">
          <AssetSelector value={d.assetId} onChange={(id) => d.set({ assetId: id, ranges: null, result: null, predictionId: null })} filter={(a) => ["macro_base_station", "small_cell", "experimental_node"].includes(a.type)} id="dv-asset" label="Baseline asset" />
          <Field label="Demand forecast (optional)" htmlFor="dv-pred" hint="Only completed Mbps forecasts (SPE-03) for this asset; peak forecast becomes demand."><Select id="dv-pred" value={d.predictionId ?? ""} onChange={(e) => d.set({ predictionId: e.target.value || null, result: null })}><option value="">Current throughput / 0.75</option>{preds.map((p) => <option key={p.id} value={p.id}>{p.engineId} {fmtDate(p.createdAt)} ({p.executionSource.replace("_", " ")})</option>)}</Select></Field>
          {prediction && prediction.unit !== "Mbps" && <Callout tone="warning">Imported prediction {prediction.engineId} has unit {prediction.unit}; only Mbps traffic forecasts set demand. It is recorded for context only.</Callout>}
          {baseline && <KV cols={1} items={[["Frequency", fmt(baseline.frequencyMHz, 0, "MHz")], ["SINR", fmt(baseline.sinrDb, 1, "dB")], ["Demand", fmt(baseline.demandMbps, 1, "Mbps")], ["Idle / active power", `${fmt(baseline.idleKw, 2)} / ${fmt(baseline.activeKw, 2)} kW`], ["Tariff", fmt(baseline.tariffUsdPerKwh, 3, "USD/kWh")], ["Battery", fmt(baseline.batteryCapacityKwh, 1, "kWh")], ["Assumptions", ENGINEERING_DEFAULTS.status.replace(/_/g, " ")]]} />}
          {baseline && (baseline.sinrDb === null || baseline.demandMbps === null) && <Callout tone="critical">Baseline SINR or demand is missing — every candidate will be unevaluable.</Callout>}
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        {!ranges || !baseline ? <EmptyState title="Select a baseline asset" /> : (
          <Card title="Candidate ranges" description={`Grid of ${total.toLocaleString()} combinations; ${total + 1 <= d.budget ? "exhaustive grid" : `seeded sampling of ${d.budget}`} (budget ≤ ${CANDIDATE_BUDGET}).`} actions={<Button size="sm" variant="ghost" onClick={() => d.set({ ranges: null })}>Reset defaults</Button>}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm"><caption className="sr-only">Decision variable ranges</caption>
                <thead><tr className="text-left text-xs text-muted"><th className="py-1">Variable</th><th>Baseline</th><th>Min</th><th>Max</th><th>Steps</th><th>Levels</th></tr></thead>
                <tbody>{DECISION_VARIABLES.map((k) => (
                  <tr key={k} className="border-t border-line">
                    <th scope="row" className="py-1.5 pr-2 text-left font-medium">{VAR_META[k].label} <span className="text-xs text-muted">({VAR_META[k].unit})</span></th>
                    <td className="num">{fmt(baseline.variables[k], 2)}</td>
                    <td><NumberInput aria-label={`${VAR_META[k].label} min`} value={ranges[k].min} onChange={(v) => setR(k, { min: v ?? NaN })} className="h-8 w-24" /></td>
                    <td><NumberInput aria-label={`${VAR_META[k].label} max`} value={ranges[k].max} onChange={(v) => setR(k, { max: v ?? NaN })} className="h-8 w-24" /></td>
                    <td><NumberInput aria-label={`${VAR_META[k].label} steps`} value={ranges[k].steps} onChange={(v) => setR(k, { steps: Math.round(v ?? 1) })} className="h-8 w-16" /></td>
                    <td className="num text-xs text-muted">{levels(ranges[k]).slice(0, 5).map((x) => fmt(x, 2)).join(", ")}{levels(ranges[k]).length > 5 ? "…" : ""}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            {errs.length > 0 && <Callout tone="critical" className="mt-3">{errs.join(" · ")}</Callout>}
            <div className="mt-4 grid grid-cols-2 gap-3 sm:w-1/2">
              <Field label="Seed" htmlFor="dv-seed"><NumberInput id="dv-seed" value={d.seed} onChange={(v) => d.set({ seed: Math.round(v ?? 0) })} /></Field>
              <Field label="Candidate budget" htmlFor="dv-b"><NumberInput id="dv-b" value={d.budget} onChange={(v) => d.set({ budget: Math.min(CANDIDATE_BUDGET, Math.max(2, Math.round(v ?? CANDIDATE_BUDGET))) })} /></Field>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

function Constraints({ baseline }: { baseline: Baseline | null }) {
  const d = useDraft();
  const ws = useActiveWorkspace()!;
  const auths = useWs("regulatory");
  const sets = useWs("constraints");
  const upsert = useData((s) => s.upsert);
  const [name, setName] = useState("Constraint set");
  const c = d.constraints;
  const set = (p: Partial<ConstraintFields>) => d.set({ constraints: { ...c, ...p }, result: null });
  const num = (k: keyof ConstraintFields, label: string, unit: string) => (
    <Field key={k} label={`${label} (${unit})`} htmlFor={`cn-${k}`} hint="empty = not constrained"><NumberInput id={`cn-${k}`} value={c[k] as number | null} onChange={(v) => set({ [k]: v } as Partial<ConstraintFields>)} /></Field>
  );
  const summary = [
    c.experimentalOnly ? "Experimental scope: authorization not required (stated in results)" : c.authorizationIds.length ? `${c.authorizationIds.length} authorization record(s) required` : "Authorization required but none selected → all candidates unevaluable",
    ...(["frequencyMinMHz", "frequencyMaxMHz", "maxBandwidthMHz", "maxTxPowerDbm", "minThroughputMbps", "maxLatencyMs", "maxPowerKw", "minReserveKwh", "minAvailabilityPercent", "minSinrDb"] as const).filter((k) => c[k] !== null).map((k) => `${k} = ${c[k]}`),
    "Always: reserve ≤ battery capacity; traffic allocation ≤ demand (conservation)",
  ];
  const freqErr = c.frequencyMinMHz !== null && c.frequencyMaxMHz !== null && c.frequencyMaxMHz <= c.frequencyMinMHz ? "Max frequency must exceed min" : null;
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <Card title="Load constraint set">
          <Select aria-label="Constraint set" value={d.constraintSetId ?? ""} onChange={(e) => { const s = sets.find((x) => x.id === e.target.value); if (s) { const { id, workspaceId: _w, createdAt: _c, updatedAt: _u, revision: _r, name: _n, ...rest } = s; d.set({ constraints: rest, constraintSetId: id, result: null }); } else d.set({ constraintSetId: null }); }}>
            <option value="">— unsaved —</option>{sets.map((s) => <option key={s.id} value={s.id}>{s.name} (rev {s.revision})</option>)}
          </Select>
        </Card>
        <Card title="Authorization and spectrum">
          <Checkbox checked={c.experimentalOnly} onChange={(v) => set({ experimentalOnly: v })} label="Experimental scope only (no authorization evidence required)" />
          {!c.experimentalOnly && (
            <div className="mt-2 max-h-40 space-y-1 overflow-auto rounded-md border border-line p-2">{auths.map((a) => <label key={a.id} className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-spectrum" checked={c.authorizationIds.includes(a.id)} onChange={(e) => set({ authorizationIds: e.target.checked ? [...c.authorizationIds, a.id] : c.authorizationIds.filter((x) => x !== a.id) })} />{a.sourceRecordId} · {a.frequencyMinMHz}–{a.frequencyMaxMHz} MHz {a.expiresAt && Date.parse(a.expiresAt) < Date.now() && <Badge tone="critical">expired</Badge>}</label>)}</div>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{num("frequencyMinMHz", "Min frequency", "MHz")}{num("frequencyMaxMHz", "Max frequency", "MHz")}{num("maxBandwidthMHz", "Max bandwidth", "MHz")}{num("maxTxPowerDbm", "Max transmit power", "dBm")}{num("minSinrDb", "Interference: min SINR", "dB")}</div>
          {freqErr && <p className="mt-2 text-xs text-critical">{freqErr}</p>}
        </Card>
        <Card title="Capacity, QoS, energy and continuity">
          <div className="grid gap-3 sm:grid-cols-2">{num("minThroughputMbps", "Min throughput", "Mbps")}{num("maxLatencyMs", "Max latency", "ms")}{num("maxPowerKw", "Max power", "kW")}{num("minReserveKwh", "Min battery reserve", "kWh")}{num("minAvailabilityPercent", "Min availability", "%")}</div>
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Validation summary">
          <ul className="list-disc space-y-1 pl-4 text-xs">{summary.map((s) => <li key={s}>{s}</li>)}</ul>
          {baseline && c.minReserveKwh !== null && c.minReserveKwh > baseline.batteryCapacityKwh && <Callout tone="warning" className="mt-2">Min reserve exceeds the baseline battery ({baseline.batteryCapacityKwh} kWh): no candidate can be feasible.</Callout>}
        </Card>
        <Card title="Save as constraint set">
          <Field label="Name" htmlFor="cn-name"><input id="cn-name" className="h-9 w-full rounded-md border border-line bg-card px-2 text-sm" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button size="sm" className="mt-2" disabled={!!freqErr || !name.trim()} onClick={() => { const ts = nowIso(); const rec: ConstraintSet = { ...c, id: newId("cs"), workspaceId: ws.id, createdAt: ts, updatedAt: ts, revision: 1, name: name.trim() }; if (upsert("constraints", rec)) d.set({ constraintSetId: rec.id }); }}><Save className="h-4 w-4" />Save</Button>
          <p className="mt-2 text-xs text-muted">Stored in the "constraints" extension collection and usable in Assets → Authorizations assessments.</p>
        </Card>
      </div>
    </div>
  );
}

function Evaluation({ baseline, ranges }: { baseline: Baseline | null; ranges: Record<DecisionVariable, VariableRange> | null }) {
  const d = useDraft();
  const ws = useActiveWorkspace()!;
  const auths = useWs("regulatory");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const worker = useRef<Worker | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [inspect, setInspect] = useState<Candidate | null>(null);
  const [filter, setFilter] = useState<"feasible" | "infeasible" | "unevaluable" | "all">("feasible");
  useEffect(() => () => worker.current?.terminate(), []);
  let weightErr: string | null = null;
  try { normalizeWeights(d.weights); } catch (e) { weightErr = e instanceof Error ? e.message : String(e); }
  const blockers = [!baseline && "Select a baseline asset (Decision variables)", weightErr, !ranges && "Ranges not set"].filter(Boolean) as string[];

  const persist = (out: RunOutput, input: OptimizationInput) => {
    // bounded storage: baseline + Pareto + top 150 feasible + 50 rejected examples
    const keep = new Set<string>(["BASELINE", ...out.paretoIds, ...out.candidates.filter((c) => c.feasibility === "feasible").sort((a, b) => (b.weightedScore ?? 0) - (a.weightedScore ?? 0)).slice(0, 150).map((c) => c.id), ...out.candidates.filter((c) => c.feasibility !== "feasible").slice(0, 50).map((c) => c.id)]);
    const ts = nowIso();
    const rec: OptimizationResult = {
      id: newId("opt"), workspaceId: ws.id, createdAt: ts, updatedAt: ts, revision: 1, baselineHash: hashObject(input.baseline), inputSnapshot: { ...input, predictionId: d.predictionId } as unknown as Record<string, unknown>,
      algorithmVersion: OPTIMIZATION_VERSION, seed: input.seed, status: out.status, weights: out.weights, candidates: out.candidates.filter((c) => keep.has(c.id)).map((c) => ({ ...c, metrics: Object.fromEntries(Object.entries(c.metrics).map(([k, v]) => [k, v === null || Number.isFinite(v) ? v : null])) })),
      paretoIds: out.paretoIds, selectedCandidateId: out.selectedCandidateId, rejectionSummary: { ...out.rejectionSummary, storedCandidates: keep.size },
      provenance: provenance({ classification: "simulated", originClassifications: [useData.getState().data.assets.find((a) => a.id === d.assetId)?.provenance.classification ?? "simulated"], sourceId: "local-optimizer", sourceReference: OPTIMIZATION_VERSION, methodVersion: OPTIMIZATION_VERSION, assumptions: ["Engineering model assumptions require review", d.constraints.experimentalOnly ? "Experimental scope — no authorization evidence" : "Authorization records applied"] }),
    };
    if (upsert("optimization", rec)) { d.set({ savedId: rec.id }); log("optimization.completed", rec.id, out.status === "completed" ? "ok" : "warning", `${out.generated} candidates, ${out.paretoIds.length} Pareto`); }
  };

  const run = () => {
    if (blockers.length || !baseline || !ranges) return;
    const input: OptimizationInput = { baseline, ranges, constraints: d.constraints, authorizations: auths, weights: d.weights, seed: d.seed, candidateBudget: d.budget, objectivePolicy: d.policy, asOf: nowIso() };
    worker.current?.terminate();
    const w = new Worker(new URL("../workers/optimization.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    setRunning(true); setProgress({ done: 0, total: d.budget }); d.set({ result: null, savedId: null, selected: null, input });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "progress") setProgress({ done: m.done, total: m.total });
      else if (m.type === "result") { setRunning(false); d.set({ result: m.output, selected: m.output.selectedCandidateId }); persist(m.output, input); w.terminate(); }
      else if (m.type === "error") { setRunning(false); w.terminate(); if (m.message === "cancelled") { toast("info", "Optimization cancelled; nothing was saved."); log("optimization.cancelled", null, "info"); } else toast("error", m.message); }
    };
    w.postMessage({ type: "start", input });
  };
  // The engine is synchronous inside the worker; terminate immediately (a posted "cancel" would be read only after completion).
  const cancel = () => {
    const w = worker.current;
    if (!w) return;
    w.terminate(); worker.current = null; setRunning(false);
    toast("info", "Optimization cancelled; nothing was saved."); log("optimization.cancelled", null, "info");
  };
  const r = d.result;
  const rows = r ? r.candidates.filter((c) => filter === "all" || c.feasibility === filter).sort((a, b) => (b.weightedScore ?? -Infinity) - (a.weightedScore ?? -Infinity)) : [];
  const reasons = r ? Object.entries((r.rejectionSummary.reasons as Record<string, number>) ?? {}).sort((a, b) => b[1] - a[1]) : [];
  return (
    <div className="space-y-5">
      <Card title="Run">
        {blockers.length > 0 && <Callout tone="warning" className="mb-3">{blockers.join(" · ")}</Callout>}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={run} disabled={!!blockers.length || running}><Play className="h-4 w-4" />Run optimization</Button>
          {running && <Button variant="outline" onClick={cancel}><Square className="h-4 w-4" />Cancel</Button>}
          <span className="text-xs text-muted">Web Worker · seed {d.seed} · budget {d.budget} · weights {fmt(d.weights.spectrum, 2)}/{fmt(d.weights.energy, 2)}/{fmt(d.weights.resilience, 2)}</span>
        </div>
        {progress && running && <div className="mt-3"><Progress value={progress.total ? (100 * progress.done) / progress.total : null} label={`Evaluating ${progress.done}/${progress.total}`} /></div>}
      </Card>
      {r && (
        <>
          {r.status === "infeasible" && <Callout tone="critical" title="No feasible solution">All {r.generated} candidates violate hard constraints or are unevaluable. No recommendation is forced. Relax constraints or widen ranges.</Callout>}
          <div className="grid gap-3 sm:grid-cols-4">
            <MetricCard label="Generated" value={r.generated} digits={0} tone="nav" />
            <MetricCard label="Feasible" value={Number(r.rejectionSummary.feasible ?? 0)} digits={0} tone="resilience" />
            <MetricCard label="Infeasible" value={Number(r.rejectionSummary.infeasible ?? 0)} digits={0} tone="critical" />
            <MetricCard label="Unevaluable" value={Number(r.rejectionSummary.unevaluable ?? 0)} digits={0} tone="energy" />
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <Card title="Rejection reasons" className="xl:col-span-1">{reasons.length ? <ul className="space-y-1 text-xs">{reasons.slice(0, 10).map(([k, n]) => <li key={k} className="flex justify-between gap-2"><span className="text-muted">{k}</span><span className="num">{n}</span></li>)}</ul> : <p className="text-sm text-muted">No rejections.</p>}</Card>
            <Card title="Candidates" className="xl:col-span-2" actions={<><Select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="h-8 w-36"><option value="feasible">Feasible</option><option value="infeasible">Infeasible</option><option value="unevaluable">Unevaluable</option><option value="all">All</option></Select></>}>
              <DataTable caption="Candidates" rows={rows} dense pageSize={12} onRowClick={setInspect} columns={[
                { key: "id", header: "ID", render: (c) => <span className="num">{c.id}{r.paretoIds.includes(c.id) && <Badge tone="prediction" className="ml-1">Pareto</Badge>}</span> },
                { key: "score", header: "Score", align: "right", value: (c) => (c.weightedScore === null ? null : Number(c.weightedScore.toFixed(4))) },
                { key: "S", header: "S", align: "right", value: (c) => Number(c.objectiveValues.spectrum.toFixed(3)) }, { key: "E", header: "E", align: "right", value: (c) => Number(c.objectiveValues.energyCost.toFixed(3)) }, { key: "R", header: "R", align: "right", value: (c) => Number(c.objectiveValues.resilience.toFixed(3)) },
                { key: "bw", header: "BW", unit: "MHz", align: "right", value: (c) => c.variables.bandwidthMHz }, { key: "tx", header: "Tx", unit: "dBm", align: "right", value: (c) => c.variables.txPowerDbm },
                { key: "f", header: "Feasibility", render: (c) => <Badge tone={c.feasibility === "feasible" ? "success" : c.feasibility === "infeasible" ? "critical" : "warning"}>{c.feasibility}</Badge> },
              ]} />
            </Card>
          </div>
        </>
      )}
      <CandidateDrawer c={inspect} onClose={() => setInspect(null)} />
    </div>
  );
}

function CandidateDrawer({ c, onClose }: { c: Candidate | null; onClose: () => void }) {
  return (
    <Drawer open={!!c} onClose={onClose} title={`Candidate ${c?.id ?? ""}`}>
      {c && (
        <div className="space-y-4">
          <Badge tone={c.feasibility === "feasible" ? "success" : "critical"}>{c.feasibility}</Badge>
          {c.violations.length > 0 && <Callout tone={c.feasibility === "infeasible" ? "critical" : "warning"} title="Violations">{c.violations.map((v) => <div key={v}>{v}</div>)}</Callout>}
          <KV cols={1} items={DECISION_VARIABLES.map((k) => [`${VAR_META[k].label} (${VAR_META[k].unit})`, fmt(c.variables[k], 2)])} />
          <KV cols={1} items={METRIC_META.map(([k, l, u]) => [`${l} (${u})`, fmt(c.metrics[k] ?? null, 3)])} />
        </div>
      )}
    </Drawer>
  );
}

function Frontier() {
  const d = useDraft();
  const r = d.result;
  const [axes, setAxes] = useState<"S-E" | "S-R" | "E-R">("S-E");
  const [inspect, setInspect] = useState<Candidate | null>(null);
  if (!r) return <EmptyState title="No results" description="Run an optimization in Candidate evaluation." />;
  if (r.status === "infeasible") return <Callout tone="critical">No feasible candidates — the Pareto set is empty.</Callout>;
  const map = { S: ["spectrum", "Spectrum objective S (higher better)"], E: ["energyCost", "Energy-cost objective E (lower better)"], R: ["resilience", "Resilience objective R (higher better)"] } as const;
  const [xa, ya] = axes.split("-") as ["S" | "E" | "R", "S" | "E" | "R"];
  const pts = r.candidates.filter((c) => c.feasibility === "feasible").map((c) => ({ id: c.id, pareto: r.paretoIds.includes(c.id), feasible: true, spectrum: c.objectiveValues.spectrum, energyCost: c.objectiveValues.energyCost, resilience: c.objectiveValues.resilience }));
  const front = r.candidates.filter((c) => r.paretoIds.includes(c.id)).sort((a, b) => r.rankedIds.indexOf(a.id) - r.rankedIds.indexOf(b.id));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Objective axes" htmlFor="pf-ax"><Select id="pf-ax" value={axes} onChange={(e) => setAxes(e.target.value as typeof axes)} className="w-56"><option value="S-E">Spectrum vs energy cost</option><option value="S-R">Spectrum vs resilience</option><option value="E-R">Energy cost vs resilience</option></Select></Field>
        <p className="pb-2 text-xs text-muted">{front.length} non-dominated of {pts.length} feasible (dominance over all three objectives; 2-D views are projections).</p>
      </div>
      <ChartFrame title="Pareto frontier" description="Click a point to select it as the recommendation" height={360} classification={["simulated"]}>
        <ParetoChart points={pts} xKey={map[xa][0]} yKey={map[ya][0]} xLabel={map[xa][1]} yLabel={map[ya][1]} onSelect={(id) => d.set({ selected: id })} selectedId={d.selected} />
      </ChartFrame>
      <Card title="Non-dominated solutions (ranked)">
        <DataTable caption="Pareto solutions" rows={front} dense onRowClick={setInspect} columns={[
          { key: "rank", header: "#", value: (c) => r.rankedIds.indexOf(c.id) + 1 }, { key: "id", header: "ID" }, { key: "score", header: "Score", align: "right", value: (c) => (c.weightedScore === null ? null : Number(c.weightedScore.toFixed(4))) },
          { key: "S", header: "S", align: "right", value: (c) => Number(c.objectiveValues.spectrum.toFixed(3)) }, { key: "E", header: "E", align: "right", value: (c) => Number(c.objectiveValues.energyCost.toFixed(3)) }, { key: "R", header: "R", align: "right", value: (c) => Number(c.objectiveValues.resilience.toFixed(3)) },
          { key: "sel", header: "", render: (c) => <input type="radio" name="pf-sel" aria-label={`Select ${c.id}`} checked={d.selected === c.id} onChange={() => d.set({ selected: c.id })} className="accent-spectrum" /> },
        ]} />
      </Card>
      <CandidateDrawer c={inspect} onClose={() => setInspect(null)} />
    </div>
  );
}

function Recommended() {
  const d = useDraft();
  const nav = useNavigate();
  const opts = useWs("optimization");
  const upsert = useData((s) => s.upsert);
  const r = d.result;
  if (!r) return <EmptyState title="No results" description="Run or load an optimization." />;
  if (r.status === "infeasible" || !d.selected) return <Callout tone="critical" title="No recommendation">No feasible candidate exists for these inputs; nothing is recommended.</Callout>;
  const base = r.candidates.find((c) => c.id === "BASELINE")!;
  const sel = r.candidates.find((c) => c.id === d.selected)!;
  const saved = opts.find((o) => o.id === d.savedId);
  const persistSelection = () => { if (saved && saved.selectedCandidateId !== sel.id) upsert("optimization", { ...saved, selectedCandidateId: sel.id, updatedAt: nowIso(), revision: saved.revision + 1 }); };
  const rows = METRIC_META.map(([k, l, u, better]) => ({ id: k, metric: l, unit: u, better, base: base.metrics[k] ?? null, cand: sel.metrics[k] ?? null }));
  const explain = [
    `Selected ${sel.id} ${r.rankedIds[0] === sel.id ? "ranks #1 of the Pareto set" : `was chosen manually (rank #${r.rankedIds.indexOf(sel.id) + 1})`} under weights S ${fmt(r.weights.spectrum, 2)} · E ${fmt(r.weights.energy, 2)} · R ${fmt(r.weights.resilience, 2)}.`,
    ...DECISION_VARIABLES.filter((k) => sel.variables[k] !== base.variables[k]).map((k) => `${VAR_META[k].label}: ${fmt(base.variables[k], 2)} → ${fmt(sel.variables[k], 2)} ${VAR_META[k].unit}`),
    ...rows.filter((x) => x.base !== null && x.cand !== null && x.cand !== x.base && ((x.better === "higher" && x.cand < x.base) || (x.better === "lower" && x.cand > x.base))).map((x) => `Trade-off: ${x.metric} worsens (${fmt(x.base, 2)} → ${fmt(x.cand, 2)} ${x.unit})`),
    base.feasibility !== "feasible" ? `Baseline itself is ${base.feasibility}: ${base.violations.join("; ")}` : "Baseline is feasible under the same constraints.",
  ];
  return (
    <div className="space-y-5">
      <Callout tone="simulated" title="Simulated recommendation">This configuration is a modeled research recommendation. It is not validated in the field and no command is sent to any equipment.</Callout>
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Spectrum objective" value={sel.objectiveValues.spectrum} digits={3} tone="spectrum" hint={<Delta value={sel.objectiveValues.spectrum - base.objectiveValues.spectrum} betterWhen="higher" digits={3} />} />
        <MetricCard label="Energy-cost objective" value={sel.objectiveValues.energyCost} digits={3} tone="energy" hint={<Delta value={sel.objectiveValues.energyCost - base.objectiveValues.energyCost} betterWhen="lower" digits={3} />} />
        <MetricCard label="Resilience objective" value={sel.objectiveValues.resilience} digits={3} tone="resilience" hint={<Delta value={sel.objectiveValues.resilience - base.objectiveValues.resilience} betterWhen="higher" digits={3} />} />
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Baseline comparison" className="xl:col-span-2" actions={<>
          <Button size="sm" variant="outline" onClick={persistSelection} disabled={!saved}><Save className="h-4 w-4" />Save selection</Button>
          <ExportButton title={`Optimization recommendation ${sel.id}`} filename="spectra6g-optimization" classifications={["simulated"]} sources={[OPTIMIZATION_VERSION]} tables={[{ title: "Baseline vs recommendation", columns: [{ key: "metric", label: "Metric" }, { key: "unit", label: "Unit" }, { key: "base", label: "Baseline" }, { key: "cand", label: sel.id }], rows }, { title: "Decision variables", columns: [{ key: "k", label: "Variable" }, { key: "b", label: "Baseline" }, { key: "c", label: sel.id }], rows: DECISION_VARIABLES.map((k) => ({ k: `${VAR_META[k].label} (${VAR_META[k].unit})`, b: base.variables[k], c: sel.variables[k] })) }]} jsonData={saved ?? r} assumptions={explain} limitations={["Best feasible sampled candidate, not guaranteed global optimum.", "Engineering coefficients are research assumptions."]} />
          <Button size="sm" disabled={!saved} onClick={() => { persistSelection(); nav(`/simulate?view=scenarios&tab=scenario-editor&optimization=${d.savedId}&candidate=${sel.id}`); }}><Send className="h-4 w-4" />Send to simulation</Button>
        </>}>
          <DataTable caption="Baseline vs recommendation" rows={rows} dense pageSize={20} columns={[
            { key: "metric", header: "Metric" }, { key: "unit", header: "Unit" }, { key: "base", header: "Baseline", align: "right", value: (x) => (x.base === null ? null : Number(x.base.toFixed(3))) },
            { key: "cand", header: sel.id, align: "right", value: (x) => (x.cand === null ? null : Number(x.cand.toFixed(3))) },
            { key: "delta", header: "Δ", align: "right", render: (x) => <Delta value={x.base !== null && x.cand !== null ? x.cand - x.base : null} betterWhen={x.better} /> },
          ]} />
        </Card>
        <Card title="Explanation and trade-offs"><ul className="list-disc space-y-1 pl-4 text-sm">{explain.map((e) => <li key={e}>{e}</li>)}</ul>{!saved && <p className="mt-2 text-xs text-muted">Run was not saved (storage error?). Re-run to save before sending to simulation.</p>}</Card>
      </div>
      {saved && <p className="text-xs text-muted">Saved as {saved.id} · <Link className="underline" to={`/assets?view=authorizations&tab=assessment`}>Assess against authorization records</Link></p>}
    </div>
  );
}

function Sensitivity() {
  const d = useDraft();
  const r = d.result, input = d.input;
  const [wVar, setWVar] = useState<keyof Weights>("energy");
  const [steps, setSteps] = useState(11);
  const [pVar, setPVar] = useState<DecisionVariable>("bandwidthMHz");
  const [prange, setPrange] = useState<VariableRange | null>(null);
  const [runP, setRunP] = useState<ReturnType<typeof parameterSensitivity> | null>(null);
  const sweep = useMemo(() => (r && r.status === "completed" ? weightSweep(r.candidates, r.weights, wVar, Math.max(2, Math.min(21, steps))) : []), [r, wVar, steps]);
  if (!r || !input) return <EmptyState title="No results" description="Run an optimization first." />;
  const around = r.candidates.find((c) => c.id === (d.selected ?? "BASELINE"))!.variables as Record<DecisionVariable, number>;
  const pr = prange ?? { ...input.ranges[pVar], steps: 9 };
  const changes = sweep.filter((s, i) => i > 0 && s.winner !== sweep[i - 1].winner).length;
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card title="Weight sweep" description="Winner among Pareto candidates as one weight varies (others rescaled proportionally)">
        <div className="mb-3 flex flex-wrap gap-3">
          <Field label="Weight" htmlFor="sw-w"><Select id="sw-w" value={wVar} onChange={(e) => setWVar(e.target.value as keyof Weights)} className="w-36"><option value="spectrum">Spectrum</option><option value="energy">Energy</option><option value="resilience">Resilience</option></Select></Field>
          <Field label="Steps" htmlFor="sw-s"><NumberInput id="sw-s" value={steps} onChange={(v) => setSteps(Math.round(v ?? 11))} className="w-24" /></Field>
        </div>
        {r.status !== "completed" ? <p className="text-sm text-muted">No feasible candidates.</p> : (
          <>
            <p className="mb-2 text-sm">{changes === 0 ? "Recommendation is stable across the sweep." : `Recommendation changes ${changes} time(s) across the sweep.`}</p>
            <DataTable caption="Weight sweep" rows={sweep.map((s, i) => ({ id: String(i), ...s }))} dense pageSize={21} columns={[{ key: "weight", header: `${wVar} weight`, align: "right", value: (s) => Number(s.weight.toFixed(2)) }, { key: "winner", header: "Winner" }, { key: "score", header: "Score", align: "right", value: (s) => (s.score === null ? null : Number(s.score.toFixed(4))) }]} />
          </>
        )}
      </Card>
      <Card title="Parameter sensitivity" description={`One-at-a-time around ${d.selected ?? "BASELINE"}`}>
        <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Variable" htmlFor="ps-v" className="col-span-2"><Select id="ps-v" value={pVar} onChange={(e) => { setPVar(e.target.value as DecisionVariable); setPrange(null); setRunP(null); }}>{DECISION_VARIABLES.map((k) => <option key={k} value={k}>{VAR_META[k].label}</option>)}</Select></Field>
          <Field label="Min" htmlFor="ps-min"><NumberInput id="ps-min" value={pr.min} onChange={(v) => setPrange({ ...pr, min: v ?? 0 })} /></Field>
          <Field label="Max" htmlFor="ps-max"><NumberInput id="ps-max" value={pr.max} onChange={(v) => setPrange({ ...pr, max: v ?? 0 })} /></Field>
          <Field label="Steps" htmlFor="ps-st"><NumberInput id="ps-st" value={pr.steps} onChange={(v) => setPrange({ ...pr, steps: Math.max(2, Math.min(25, Math.round(v ?? 9))) })} /></Field>
        </div>
        <Button size="sm" disabled={pr.max < pr.min} onClick={() => setRunP(parameterSensitivity(input, around as never, pVar, pr))}><Play className="h-4 w-4" />Run</Button>
        {runP && (
          <div className="mt-4 h-60">
            <TimeSeriesChart data={runP.map((p) => ({ x: Number(p.value.toFixed(3)), score: p.feasibility === "feasible" ? p.score : null, spectrum: p.spectrum ?? null, energyCost: p.energyCost ?? null, resilience: p.resilience ?? null }))} xKey="x" series={[{ key: "score", name: "Weighted score (feasible only)", color: PALETTE.nav }, { key: "spectrum", name: "S", color: PALETTE.spectrum, dashed: true }, { key: "energyCost", name: "E", color: PALETTE.energy, dashed: true }, { key: "resilience", name: "R", color: PALETTE.resilience, dashed: true }]} />
          </div>
        )}
        {runP && <p className="mt-2 text-xs text-muted">{runP.filter((p) => p.feasibility !== "feasible").length} of {runP.length} points infeasible/unevaluable (score omitted).</p>}
      </Card>
    </div>
  );
}
