import { keepSection } from "@/components/layout/embedded";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Play, RotateCcw, Square, Archive } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard, Delta } from "@/components/shared/core";
import { TimeSeriesChart, SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Drawer, Field, KV, NumberInput, Progress, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { SIMULATION_VERSION, TEMPLATES, estimateWorkload, validateSimInput, type SimInput, type SimOutput, type Strategy, type VariantSummary } from "@/lib/simulation/engine";
import { LOCAL_STRATEGIES, strategyFromOptimization, toSimAsset } from "@/lib/simulation/snapshot";
import { evaluateSimulationAlerts, mergeAlerts } from "@/lib/alerts/engine";
import { assetsInScope, getScope } from "@/lib/scenarioScope";
import { DEMO } from "@/lib/demo/generator";
import type { SimulationResult } from "@/lib/schemas";
import { fmt, fmtDate, hashObject, newId, nowIso, provenance } from "@/lib/util";

export const SUMMARY_META: [keyof VariantSummary, string, string, "higher" | "lower"][] = [
  ["requestedTrafficGb", "Requested traffic", "Gb", "higher"], ["servedTrafficGb", "Served traffic", "Gb", "higher"], ["unservedTrafficGb", "Unserved traffic", "Gb", "lower"],
  ["spectralEfficiency", "Spectral efficiency", "bit/s/Hz", "higher"], ["totalEnergyKwh", "Total energy", "kWh", "lower"], ["gridEnergyKwh", "Grid energy", "kWh", "lower"],
  ["renewableUsedKwh", "Renewable energy used", "kWh", "higher"], ["renewableSharePercent", "Renewable share", "%", "higher"], ["costUsd", "Energy cost", "USD", "lower"],
  ["energyEfficiencyBitPerJ", "Energy efficiency", "bit/J", "higher"], ["unmetEnergyKwh", "Unmet energy (load shed)", "kWh", "lower"], ["availabilityPercent", "Modeled availability", "%", "higher"],
  ["outageSteps", "Outage asset-steps", "count", "lower"], ["minSocKwh", "Min battery SOC", "kWh", "higher"], ["conservationErrorKwh", "Conservation residual", "kWh", "lower"],
];
const MAX_SERIES_ROWS = 240;

function useSimWorker() {
  const ref = useRef<Worker | null>(null);
  const failRef = useRef<((msg: string) => void) | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => () => ref.current?.terminate(), []);
  const start = (input: SimInput, onDone: (o: SimOutput) => void, onFail: (msg: string) => void) => {
    ref.current?.terminate();
    const w = new Worker(new URL("../workers/simulation.worker.ts", import.meta.url), { type: "module" });
    ref.current = w;
    failRef.current = onFail;
    setRunning(true); setProgress({ done: 0, total: input.repetitions });
    w.onmessage = (e: MessageEvent) => {
      if (e.data.type === "progress") setProgress({ done: e.data.done, total: e.data.total });
      else { if (ref.current !== w) return; setRunning(false); w.terminate(); ref.current = null; if (e.data.type === "result") onDone(e.data.output); else onFail(e.data.message); }
    };
    w.postMessage({ type: "start", input });
  };
  // The engine runs synchronously inside the worker, so a "cancel" message would only be read after completion.
  // Terminating the worker stops it immediately; no partial result is ever reported as completed.
  const cancel = () => {
    const w = ref.current;
    if (!w) return;
    w.terminate(); ref.current = null; setRunning(false);
    failRef.current?.("cancelled");
  };
  return { start, cancel, running, progress };
}

export default function Simulation() {
  const [tab, setTab] = useTab<"setup" | "run-results" | "history">("setup");
  const [sp, setSp] = useSearchParams();
  const openRun = (id: string) => setSp(keepSection(sp, { tab: "run-results", id }));
  return (
    <PageContainer>
      <PageHeader moduleId="M15" title="Simulate" description="Seeded time-step simulation of baseline, stressed and optimized variants sharing identical exogenous draws. Outputs are simulated estimates; unserved demand and violations are always shown." />
      <Tabs label="Simulation views" value={tab} onChange={(t) => (t === "setup" ? setSp(keepSection(sp)) : setTab(t))} tabs={[{ id: "setup", label: "Execution setup" }, { id: "run-results", label: "Run results" }, { id: "history", label: "History" }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "setup" && <Setup onDone={openRun} />}
        {tab === "run-results" && <Results />}
        {tab === "history" && <History onOpen={openRun} />}
      </div>
    </PageContainer>
  );
}

function Setup({ onDone }: { onDone: (id: string) => void }) {
  const [sp] = useSearchParams();
  const ws = useActiveWorkspace()!;
  const scenarios = useWs("scenarios").filter((s) => !s.name.startsWith("[archived] "));
  const assets = useWs("assets");
  const opts = useWs("optimization");
  const constraintSets = useWs("constraints");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [scenarioId, setScenarioId] = useState(sp.get("scenario") ?? scenarios[scenarios.length - 1]?.id ?? "");
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? null;
  const scope = useMemo(() => (scenario ? getScope(scenario.id) : null), [scenario]);
  const [strategyKey, setStrategyKey] = useState<string>("auto");
  const [optScope, setOptScope] = useState<"target" | "portfolio">("target");
  const [threshold, setThreshold] = useState<number | null>(0.95);
  const templateId = scope?.templateId ?? scenario?.name.slice(0, 6);
  const [renewMult, setRenewMult] = useState<number | null>(null);
  const tmpl = TEMPLATES.find((t) => t.id === templateId);
  const renewable = renewMult ?? tmpl?.renewableCapacityMultiplier ?? 1;
  const { start, cancel, running, progress } = useSimWorker();

  const opt = opts.find((o) => o.id === scope?.optimizationId);
  const effectiveKey = strategyKey === "auto" ? (scenario?.optimize && opt ? "optimization" : "none") : strategyKey;
  const strategy: Strategy | null = effectiveKey === "none" ? null : effectiveKey === "optimization" ? (opt && scope?.candidateId ? strategyFromOptimization(opt, scope.candidateId, optScope) : null) : LOCAL_STRATEGIES.find((s) => s.id === effectiveKey) ?? null;
  const scoped = useMemo(() => (scope ? assetsInScope(assets, scope) : []), [assets, scope]);
  const cs = constraintSets.find((c) => c.id === scenario?.constraintSetId);
  const input: SimInput | null = scenario ? {
    scenarioId: scenario.id, modifiers: scenario.modifiers, renewableCapacityMultiplier: renewable, durationHours: scenario.durationHours, timeStepMinutes: scenario.timeStepMinutes,
    repetitions: scenario.repetitions, randomSeed: scenario.randomSeed, assets: scoped.map(toSimAsset), strategy, serviceThreshold: threshold ?? 0.95,
    minAvailabilityPercent: cs?.minAvailabilityPercent ?? null, startIso: new Date(Date.parse(DEMO.historyEnd) + 3600_000).toISOString(), battery: { chargeEfficiency: 0.95, dischargeEfficiency: 0.95, cRate: 0.5 },
  } : null;
  const errs = input ? validateSimInput(input) : ["Select a scenario"];
  if (effectiveKey === "optimization" && !strategy) errs.push("Optimization candidate not found — choose a strategy");
  if (threshold === null || threshold <= 0 || threshold > 1) errs.push("Service threshold must be within (0, 1]");
  const work = input ? estimateWorkload(input) : null;

  const run = () => {
    if (!input || errs.length || !scenario) return;
    const snapshot = structuredClone(input);
    const inputHash = hashObject(snapshot);
    const base = { workspaceId: ws.id, scenarioId: scenario.id, inputSnapshot: { ...snapshot, scenarioName: scenario.name, baselineHash: scenario.baselineHash, optimizationId: effectiveKey === "optimization" ? opt?.id ?? null : null, assetIds: scoped.map((a) => a.id) } as unknown as Record<string, unknown>, inputHash, engineVersion: SIMULATION_VERSION };
    const cls = Array.from(new Set(scoped.map((a) => a.provenance.classification)));
    start(snapshot, (out) => {
      const ts = nowIso();
      const stride = Math.max(1, Math.ceil(out.timeSeries.length / MAX_SERIES_ROWS));
      const rec: SimulationResult = {
        id: newId("sim"), ...base, createdAt: ts, updatedAt: ts, revision: 1, status: "completed",
        baseline: out.baseline as never, stressed: out.stressed as never, optimized: out.optimized as never,
        timeSeries: out.timeSeries.filter((_, i) => i % stride === 0), distribution: { ...out.distribution, workload: out.workload, seriesStride: stride, strategyLabel: strategy?.label ?? null } as never, violations: out.violations,
        provenance: provenance({ classification: "simulated", originClassifications: cls, sourceId: "local-simulation", sourceReference: `${SIMULATION_VERSION} · ${scenario.name}`, methodVersion: SIMULATION_VERSION, assumptions: [`Seed ${snapshot.randomSeed}, ${snapshot.repetitions} repetitions; baseline/stressed/optimized share exogenous draws`, "Battery charges from renewable surplus only", `Service threshold ${snapshot.serviceThreshold}`] }),
      };
      if (upsert("simulations", rec)) {
        log("simulation.completed", rec.id, out.violations.length ? "warning" : "ok", `${scenario.name}: ${out.violations.length} violation(s)`);
        const s = useData.getState();
        s.commit("alerts", mergeAlerts(s.data.alerts, evaluateSimulationAlerts(rec), ws.id).next);
        onDone(rec.id);
      }
    }, (msg) => {
      if (msg === "cancelled") {
        const ts = nowIso();
        upsert("simulations", { id: newId("sim"), ...base, createdAt: ts, updatedAt: ts, revision: 1, status: "cancelled", baseline: {}, stressed: {}, optimized: null, timeSeries: [], distribution: {}, violations: ["Run cancelled by user before completion"], provenance: provenance({ classification: "simulated", sourceId: "local-simulation", sourceReference: SIMULATION_VERSION, methodVersion: SIMULATION_VERSION }) });
        toast("info", "Simulation cancelled; recorded as cancelled (no results).");
        log("simulation.cancelled", null, "info", scenario.name);
      } else { toast("error", msg); log("simulation.failed", null, "error", msg); }
    });
  };

  if (!scenarios.length) return <EmptyState title="No scenarios" description="Create a scenario first." action={<Link to="/simulate?view=scenarios&tab=scenario-editor"><Button>Create scenario</Button></Link>} />;
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title="Configuration">
        <div className="space-y-3">
          <Field label="Scenario" htmlFor="sim-scn"><Select id="sim-scn" value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>{scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Strategy for optimized variant" htmlFor="sim-str"><Select id="sim-str" value={strategyKey} onChange={(e) => setStrategyKey(e.target.value)}>
            <option value="auto">From scenario ({scenario?.optimize && opt ? `optimization ${scope?.candidateId}` : "none"})</option>
            <option value="none">None (baseline vs stressed only)</option>
            {opt && <option value="optimization">Optimization candidate {scope?.candidateId}</option>}
            {LOCAL_STRATEGIES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </Select></Field>
          {effectiveKey === "optimization" && <Field label="Apply candidate to" htmlFor="sim-os"><Select id="sim-os" value={optScope} onChange={(e) => setOptScope(e.target.value as "target" | "portfolio")}><option value="target">Target asset(s) only</option><option value="portfolio">All scoped assets (ratio-scaled)</option></Select></Field>}
          <Field label="Renewable capacity multiplier (stressed)" htmlFor="sim-ren" hint={tmpl?.renewableCapacityMultiplier ? `Template ${tmpl.id} default ×${tmpl.renewableCapacityMultiplier}` : undefined}><NumberInput id="sim-ren" value={renewable} onChange={setRenewMult} min={0} step={0.1} /></Field>
          <Field label="Service threshold (served / requested)" htmlFor="sim-th"><NumberInput id="sim-th" value={threshold} onChange={setThreshold} step={0.01} /></Field>
          <div className="flex gap-2">
            <Button onClick={run} disabled={!!errs.length || running}><Play className="h-4 w-4" />Run simulation</Button>
            {running && <Button variant="outline" onClick={cancel}><Square className="h-4 w-4" />Cancel</Button>}
          </div>
          {running && progress && <Progress value={(100 * progress.done) / Math.max(1, progress.total)} label={`Repetition ${progress.done}/${progress.total}`} />}
          {errs.length > 0 && <Callout tone="critical">{errs.map((e) => <div key={e}>{e}</div>)}</Callout>}
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        {scenario && (
          <>
            <Card title="Scenario summary" actions={<Link to={`/simulate?view=scenarios&tab=scenario-editor&id=${scenario.id}`}><Button size="sm" variant="ghost">Edit scenario</Button></Link>}>
              <KV cols={3} items={[["Duration", `${scenario.durationHours} h`], ["Step", `${scenario.timeStepMinutes} min`], ["Seed", scenario.randomSeed], ["Repetitions", scenario.repetitions], ...Object.entries(scenario.modifiers).map(([k, v]) => [k, String(v)] as [string, string]), ["Min availability", cs?.minAvailabilityPercent ?? "—"]]} />
            </Card>
            <Card title="Baseline snapshot">
              <KV cols={3} items={[["Assets in scope", scoped.length], ["Region", scope?.regionId ?? "all"], ["Area", scope?.bbox ? scope.bbox.map((x) => x.toFixed(2)).join(", ") : "—"], ["Baseline hash", <span key="h" className="num text-xs">{scenario.baselineHash}</span>], ["Start", fmtDate(input?.startIso)], ["Engine", SIMULATION_VERSION]]} />
              {strategy && <p className="mt-2 text-xs text-muted">Strategy: {strategy.label} · bandwidth ×{fmt(strategy.bandwidthMultiplier, 2)} · duty {fmt(strategy.dutyCycle, 2)} · solar ×{fmt(strategy.solarMultiplier, 2)} · reserve {strategy.reserveFraction === null ? "unchanged" : fmt(strategy.reserveFraction, 2)}</p>}
            </Card>
            {work && <div className="grid gap-3 sm:grid-cols-3"><MetricCard label="Time steps" value={work.steps} digits={0} tone="nav" /><MetricCard label="Variants" value={work.variants} digits={0} tone="nav" /><MetricCard label="Asset-step evaluations" value={work.evaluations} digits={0} tone="nav" /></div>}
          </>
        )}
      </div>
    </div>
  );
}

function Results() {
  const [sp] = useSearchParams();
  const sims = useWs("simulations");
  const nav = useNavigate();
  const sim = sims.find((s) => s.id === sp.get("id")) ?? sims.filter((s) => s.status === "completed").slice(-1)[0] ?? null;
  const [view, setView] = useState<"served" | "power" | "soc">("served");
  const [repro, setRepro] = useState<"idle" | "running" | "match" | "mismatch">("idle");
  const { start, running } = useSimWorker();
  if (!sim) return <EmptyState title="No completed runs" description="Run a simulation from Execution setup." />;
  if (sim.status !== "completed") return <Callout tone="warning" title={`Run ${sim.status}`}>{sim.violations.join("; ")} — no results are shown for incomplete runs.</Callout>;
  const B = sim.baseline as unknown as VariantSummary, S = sim.stressed as unknown as VariantSummary, O = sim.optimized as unknown as VariantSummary | null;
  const rows = SUMMARY_META.map(([k, l, u, better]) => ({ id: k, metric: l, unit: u, better, baseline: B[k] as number | null, stressed: S[k] as number | null, optimized: O ? (O[k] as number | null) : null }));
  const dist = sim.distribution as Record<string, unknown>;
  const distRows = ["baseline", "stressed", "optimized"].flatMap((v) => Object.entries((dist[v] as Record<string, { mean: number | null; p10: number | null; p50: number | null; p90: number | null }>) ?? {}).map(([k, x]) => ({ id: `${v}-${k}`, variant: v, metric: k, ...x })));
  const keys = view === "served" ? [["requestedMbps", "Requested (stressed)", PALETTE.muted], ["baseline_servedMbps", "Baseline served", PALETTE.nav], ["stressed_servedMbps", "Stressed served", PALETTE.critical], ["optimized_servedMbps", "Optimized served", PALETTE.resilience]] : view === "power" ? [["baseline_powerKw", "Baseline supply kW", PALETTE.nav], ["stressed_gridKw", "Stressed grid kW", PALETTE.critical], ["optimized_gridKw", "Optimized grid kW", PALETTE.resilience]] : [["baseline_socKwh", "Baseline SOC", PALETTE.nav], ["stressed_socKwh", "Stressed SOC", PALETTE.critical], ["optimized_socKwh", "Optimized SOC", PALETTE.resilience]];
  const series = keys.filter(([k]) => sim.timeSeries[0] && k in sim.timeSeries[0]);
  const reproduce = () => {
    const inp = sim.inputSnapshot as unknown as SimInput;
    setRepro("running");
    start(inp, (out) => { const a = hashObject({ b: out.baseline, s: out.stressed, o: out.optimized }); const b = hashObject({ b: sim.baseline, s: sim.stressed, o: sim.optimized }); setRepro(a === b ? "match" : "mismatch"); }, () => setRepro("mismatch"));
  };
  const cls = ["simulated" as const, ...sim.provenance.originClassifications];
  return (
    <div className="space-y-5">
      <Card title={String((sim.inputSnapshot as { scenarioName?: string }).scenarioName ?? sim.scenarioId)} description={`${fmtDate(sim.createdAt)} · ${sim.engineVersion} · input hash ${sim.inputHash}`} actions={<>
        <Button size="sm" variant="outline" loading={running} onClick={reproduce}><RotateCcw className="h-4 w-4" />Reproduce</Button>
        <Button size="sm" variant="outline" onClick={() => nav(`/simulate?view=compare&baseline=${sim.id}`)}>Compare</Button>
        <ExportButton title="Simulation results" filename={`spectra6g-simulation-${sim.id.slice(-6)}`} classifications={cls} sources={[sim.provenance.sourceReference]} tables={[{ title: "KPIs", columns: [{ key: "metric", label: "Metric" }, { key: "unit", label: "Unit" }, { key: "baseline", label: "Baseline" }, { key: "stressed", label: "Stressed" }, { key: "optimized", label: "Optimized" }], rows }, { title: "Time series", columns: Object.keys(sim.timeSeries[0] ?? { timestamp: 1 }).map((k) => ({ key: k, label: k })), rows: sim.timeSeries as never }, { title: "Distribution", columns: [{ key: "variant", label: "Variant" }, { key: "metric", label: "Metric" }, { key: "mean", label: "Mean" }, { key: "p10", label: "p10" }, { key: "p50", label: "p50" }, { key: "p90", label: "p90" }], rows: distRows }]} jsonData={sim} assumptions={sim.provenance.assumptions} limitations={["Simulated estimates — not field measurements."]} />
      </>}>
        {repro === "match" && <Callout tone="success">Reproduced: identical outputs from the stored input snapshot and engine version.</Callout>}
        {repro === "mismatch" && <Callout tone="warning">Re-run outputs differ from the stored result (engine version or inputs changed).</Callout>}
        {sim.violations.length > 0 ? <Callout tone="warning" title="Unserved demand and constraint violations">{sim.violations.map((v) => <div key={v}>{v}</div>)}</Callout> : <Callout tone="success">No violations detected in stressed or optimized variants.</Callout>}
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Unserved traffic (stressed)" value={S.unservedTrafficGb} unit="Gb" tone="critical" classification={cls} />
        <MetricCard label="Unserved traffic (optimized)" value={O?.unservedTrafficGb ?? null} unit="Gb" tone="resilience" missingReason="no strategy" hint={O && <Delta value={O.unservedTrafficGb - S.unservedTrafficGb} betterWhen="lower" />} />
        <MetricCard label="Cost (stressed)" value={S.costUsd} unit="USD" digits={0} tone="energy" />
        <MetricCard label="Availability (stressed)" value={S.availabilityPercent} unit="%" digits={3} tone="resilience" />
      </div>
      <ChartFrame title="Time series (repetition 1)" description={`Aggregated across ${(sim.inputSnapshot as { assetIds?: string[] }).assetIds?.length ?? "?"} assets; stored every ${String(dist.seriesStride ?? 1)} step(s)`} classification={cls} height={300}
        actions={<Select aria-label="Series" value={view} onChange={(e) => setView(e.target.value as typeof view)} className="h-8 w-40"><option value="served">Traffic</option><option value="power">Power / grid</option><option value="soc">Battery SOC</option></Select>}
        table={{ columns: [{ key: "timestamp", header: "Timestamp" }, ...series.map(([k, l]) => ({ key: k, header: l, align: "right" as const }))], rows: sim.timeSeries as never }}>
        <TimeSeriesChart data={sim.timeSeries} series={series.map(([k, l, c]) => ({ key: k, name: l, color: c }))} />
      </ChartFrame>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Baseline · stressed · optimized">
          <DataTable caption="Variant KPIs" rows={rows} dense pageSize={20} columns={[
            { key: "metric", header: "Metric" }, { key: "unit", header: "Unit" },
            { key: "baseline", header: "Baseline", align: "right", value: (r) => (r.baseline === null ? null : Number(r.baseline.toFixed(3))) },
            { key: "stressed", header: "Stressed", align: "right", value: (r) => (r.stressed === null ? null : Number(r.stressed.toFixed(3))) },
            { key: "optimized", header: "Optimized", align: "right", render: (r) => (O ? <span className="num">{r.optimized === null ? "—" : fmt(r.optimized, 3)} <Delta value={r.optimized !== null && r.stressed !== null ? r.optimized - r.stressed : null} betterWhen={r.better} /></span> : "—") },
          ]} />
        </Card>
        <ChartFrame title="Distribution across repetitions (p10 / p50 / p90)" classification={cls} height={280} table={{ columns: [{ key: "variant", header: "Variant" }, { key: "metric", header: "Metric" }, { key: "p10", header: "p10", align: "right" }, { key: "p50", header: "p50", align: "right" }, { key: "p90", header: "p90", align: "right" }], rows: distRows as never }}>
          <SimpleBarChart data={distRows.filter((r) => r.metric === "unservedTrafficGb")} xKey="variant" bars={[{ key: "p10", name: "Unserved p10 (Gb)", color: PALETTE.muted }, { key: "p50", name: "p50", color: PALETTE.critical }, { key: "p90", name: "p90", color: PALETTE.rose }]} unit="Gb" />
        </ChartFrame>
      </div>
    </div>
  );
}

function History({ onOpen }: { onOpen: (id: string) => void }) {
  const sims = useWs("simulations").slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const remove = useData((s) => s.remove);
  const [status, setStatus] = useState("all");
  const [meta, setMeta] = useState<SimulationResult | null>(null);
  const rows = sims.filter((s) => status === "all" || s.status === status);
  return (
    <div className="space-y-4">
      <Field label="Status" htmlFor="sh-s"><Select id="sh-s" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40"><option value="all">All</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="failed">Failed</option></Select></Field>
      <DataTable caption="Simulation history" rows={rows} onRowClick={(s) => (s.status === "completed" ? onOpen(s.id) : setMeta(s))} empty="No runs yet." columns={[
        { key: "created", header: "Created", value: (s) => fmtDate(s.createdAt) }, { key: "scn", header: "Scenario", value: (s) => String((s.inputSnapshot as { scenarioName?: string }).scenarioName ?? s.scenarioId) },
        { key: "status", header: "Status", render: (s) => <Badge tone={s.status === "completed" ? "success" : "warning"}>{s.status}</Badge> }, { key: "v", header: "Violations", align: "right", value: (s) => s.violations.length },
        { key: "hash", header: "Input hash", render: (s) => <span className="num text-xs">{s.inputHash}</span> },
        { key: "a", header: "", render: (s) => <span className="flex gap-1" onClick={(e) => e.stopPropagation()}><Button size="sm" variant="ghost" onClick={() => setMeta(s)}>Metadata</Button><Button size="icon" variant="ghost" aria-label="Delete run" onClick={() => remove("simulations", [s.id])}><Archive className="h-4 w-4" /></Button></span> },
      ]} />
      <Drawer open={!!meta} onClose={() => setMeta(null)} title="Run metadata">
        {meta && <KV cols={1} items={[["ID", meta.id], ["Engine", meta.engineVersion], ["Input hash", meta.inputHash], ["Seed", String((meta.inputSnapshot as { randomSeed?: number }).randomSeed)], ["Repetitions", String((meta.inputSnapshot as { repetitions?: number }).repetitions)], ["Assets", String((meta.inputSnapshot as { assetIds?: string[] }).assetIds?.length ?? 0)], ["Strategy", String((meta.distribution as { strategyLabel?: string }).strategyLabel ?? "none")], ["Status", meta.status]]} />}
      </Drawer>
    </div>
  );
}
