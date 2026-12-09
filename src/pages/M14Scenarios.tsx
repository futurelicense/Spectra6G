import { keepSection } from "@/components/layout/embedded";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Archive, Copy, Play, Plus, Save } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { DataTable, EmptyState, MetricCard } from "@/components/shared/core";
import { Badge, Button, Callout, Card, Checkbox, Field, Input, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { TEMPLATES, SIM_DEFAULTS, SIM_LIMITS, estimateWorkload } from "@/lib/simulation/engine";
import { ScenarioSchema, type Modifiers, type Scenario } from "@/lib/schemas";
import { assetsInScope, getScope, parseBbox, setScope, EMPTY_SCOPE, type ScenarioScope } from "@/lib/scenarioScope";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { fmt, fmtDate, hashObject, newId, nowIso } from "@/lib/util";

export const MOD_META: { key: keyof Modifiers; label: string; unit: string; min: number; max: number; step: number }[] = [
  { key: "trafficMultiplier", label: "Traffic multiplier", unit: "×", min: 0, max: 5, step: 0.05 },
  { key: "bandwidthMultiplier", label: "Available bandwidth multiplier", unit: "×", min: 0, max: 3, step: 0.05 },
  { key: "gridPowerMultiplier", label: "Grid supply multiplier", unit: "×", min: 0, max: 2, step: 0.05 },
  { key: "temperatureDeltaC", label: "Temperature change", unit: "°C", min: -20, max: 20, step: 0.5 },
  { key: "simulatedOutageRate", label: "Simulated outage rate (per asset-day)", unit: "0–1", min: 0, max: 1, step: 0.01 },
];

export default function Scenarios() {
  const [tab, setTab] = useTab<"library" | "scenario-editor">("library");
  const [sp, setSp] = useSearchParams();
  const openEditor = (id: string | null, template?: string) => { const n = keepSection(sp, { tab: "scenario-editor" }); if (id) n.set("id", id); if (template) n.set("template", template); setSp(n); };
  return (
    <PageContainer>
      <PageHeader moduleId="M14" title="Simulate → Scenarios" description="Configure what-if experiments from an immutable baseline snapshot. Templates and modifiers never mutate the baseline dataset or assets." />
      <Tabs label="Scenario views" value={tab} onChange={(t) => (t === "library" ? setSp(keepSection(sp)) : setTab(t))} tabs={[{ id: "library", label: "Scenario library" }, { id: "scenario-editor", label: "Scenario editor" }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "library" ? <Library onOpen={openEditor} /> : <Editor key={sp.toString()} />}
      </div>
    </PageContainer>
  );
}

function Library({ onOpen }: { onOpen: (id: string | null, template?: string) => void }) {
  const scenarios = useWs("scenarios");
  const sims = useWs("simulations");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const archived = (s: Scenario) => s.name.startsWith("[archived] ");
  const rows = scenarios.filter((s) => (showArchived || !archived(s)) && (!q || s.name.toLowerCase().includes(q.toLowerCase())));
  const duplicate = (s: Scenario) => { const ts = nowIso(); const c: Scenario = { ...structuredClone(s), id: newId("scn"), name: `${s.name.replace("[archived] ", "")} (copy)`, createdAt: ts, updatedAt: ts, revision: 1 }; if (upsert("scenarios", c)) { setScope(c.id, getScope(s.id)); log("scenario.duplicated", c.id, "ok", `from ${s.id}`); } };
  const archive = (s: Scenario) => upsert("scenarios", { ...s, name: archived(s) ? s.name.replace("[archived] ", "") : `[archived] ${s.name}`, updatedAt: nowIso(), revision: s.revision + 1 });
  return (
    <div className="space-y-5">
      <div>
        <h2 className="mb-2 text-sm font-semibold">Templates</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {TEMPLATES.map((t) => (
            <button key={t.id} onClick={() => onOpen(null, t.id)} className="rounded-xl border border-line bg-card p-3 text-left hover:border-spectrum focus-visible:outline-2 focus-visible:outline-spectrum">
              <p className="num text-xs text-muted">{t.id}</p>
              <p className="text-sm font-semibold">{t.name}</p>
              <p className="mt-1 text-xs text-muted">{Object.entries(t.modifiers).filter(([k, v]) => (k === "temperatureDeltaC" || k === "simulatedOutageRate" ? v !== 0 : v !== 1)).map(([k, v]) => `${MOD_META.find((m) => m.key === k)?.label.split(" ")[0]} ${v}`).join(" · ") || (t.renewableCapacityMultiplier ? `Renewables ×${t.renewableCapacityMultiplier}` : "No modifiers")}</p>
            </button>
          ))}
        </div>
      </div>
      <Card title="Saved scenarios" actions={<>
        <Input aria-label="Search scenarios" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-48" />
        <Checkbox checked={showArchived} onChange={setShowArchived} label="Archived" />
        <Button size="sm" onClick={() => onOpen(null, "SC-010")}><Plus className="h-4 w-4" />Create</Button>
        <ExportButton title="Scenarios" filename="spectra6g-scenarios" classifications={["simulated"]} sources={["Scenario builder"]} tables={[{ title: "Scenarios", columns: [{ key: "name", label: "Name" }, { key: "durationHours", label: "Duration", unit: "h" }, { key: "timeStepMinutes", label: "Step", unit: "min" }, { key: "repetitions", label: "Repetitions" }, { key: "randomSeed", label: "Seed" }, { key: "mods", label: "Modifiers" }, { key: "baselineHash", label: "Baseline hash" }], rows: rows.map((s) => ({ ...s, mods: JSON.stringify(s.modifiers) })) }]} jsonData={rows.map((s) => ({ scenario: s, scope: getScope(s.id) }))} />
      </>}>
        <DataTable caption="Saved scenarios" rows={rows} onRowClick={(s) => onOpen(s.id)} empty="No scenarios. Start from a template." columns={[
          { key: "name", header: "Name", render: (s) => <span className="font-medium">{s.name}</span> }, { key: "dur", header: "Duration", unit: "h", align: "right", value: (s) => s.durationHours },
          { key: "reps", header: "Reps", align: "right", value: (s) => s.repetitions }, { key: "seed", header: "Seed", align: "right", value: (s) => s.randomSeed },
          { key: "runs", header: "Runs", align: "right", value: (s) => sims.filter((x) => x.scenarioId === s.id).length }, { key: "updated", header: "Updated", value: (s) => fmtDate(s.updatedAt) },
          { key: "a", header: "", render: (s) => <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
            <Button size="sm" variant="ghost" onClick={() => nav(`/simulate?view=run&scenario=${s.id}`)}><Play className="h-3.5 w-3.5" />Run</Button>
            <Button size="icon" variant="ghost" aria-label={`Duplicate ${s.name}`} onClick={() => duplicate(s)}><Copy className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" aria-label={`${archived(s) ? "Unarchive" : "Archive"} ${s.name}`} onClick={() => archive(s)}><Archive className="h-4 w-4" /></Button>
          </span> },
        ]} />
      </Card>
    </div>
  );
}

function Editor() {
  const [sp, setSp] = useSearchParams();
  const ws = useActiveWorkspace()!;
  const scenarios = useWs("scenarios");
  const datasets = useWs("datasets");
  const assets = useWs("assets");
  const regions = useWs("regions");
  const opts = useWs("optimization");
  const hazards = useWs("environment");
  const constraintSets = useWs("constraints");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const nav = useNavigate();
  const existing = scenarios.find((s) => s.id === sp.get("id")) ?? null;
  const template = TEMPLATES.find((t) => t.id === (sp.get("template") ?? "SC-010"))!;
  const optId = sp.get("optimization");
  const hazard = hazards.find((h) => h.id === sp.get("hazard"));

  const initScope: ScenarioScope = existing ? getScope(existing.id) : { ...EMPTY_SCOPE, regionId: sp.get("region") ?? hazard?.regionId ?? null, bbox: parseBbox(sp.get("bbox")), optimizationId: optId, candidateId: sp.get("candidate"), templateId: template.id, hazardId: hazard?.id ?? null };
  const [scope, setScopeState] = useState<ScenarioScope>(initScope);
  const [d, setD] = useState<Scenario>(() => existing ?? {
    id: newId("scn"), workspaceId: ws.id, createdAt: nowIso(), updatedAt: nowIso(), revision: 1,
    name: `${template.id} · ${template.name}${hazard ? ` — ${hazard.hazardType}` : ""}`,
    baselineDatasetId: datasets[0]?.id ?? "none", baselineHash: "pending", durationHours: SIM_DEFAULTS.durationHours, timeStepMinutes: SIM_DEFAULTS.timeStepMinutes,
    randomSeed: SIM_DEFAULTS.randomSeed, repetitions: SIM_DEFAULTS.repetitions, modifiers: { ...template.modifiers }, weights: ws.weights,
    constraintSetId: constraintSets.find((c) => c.name === "Working constraints")?.id ?? null, optimize: !!optId,
  });
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (optId && !existing) setD((x) => ({ ...x, optimize: true })); }, [optId, existing]);

  const scoped = useMemo(() => assetsInScope(assets, scope), [assets, scope]);
  const dataset = datasets.find((x) => x.id === d.baselineDatasetId);
  const baselineHash = useMemo(() => hashObject({ dataset: dataset?.contentHash ?? null, assets: scoped.map((a) => `${a.id}@${a.revision}`) }), [dataset, scoped]);
  const strategy = d.optimize ? 3 : 2;
  const steps = Math.ceil((d.durationHours * 60) / d.timeStepMinutes);
  const work = estimateWorkload({ durationHours: d.durationHours, timeStepMinutes: d.timeStepMinutes, repetitions: d.repetitions, assets: scoped as never, strategy: d.optimize ? ({} as never) : null });
  const errors: string[] = [];
  if (!d.name.trim()) errors.push("Name is required");
  if (!(d.durationHours > 0) || d.durationHours > 720) errors.push("Duration must be within (0, 720] hours");
  if (!(d.timeStepMinutes >= 5 && d.timeStepMinutes <= 1440)) errors.push("Time step must be 5–1440 minutes");
  if (!Number.isInteger(d.repetitions) || d.repetitions < 1 || d.repetitions > SIM_LIMITS.maxRepetitions) errors.push(`Repetitions must be an integer 1–${SIM_LIMITS.maxRepetitions}`);
  if (!Number.isInteger(d.randomSeed)) errors.push("Seed must be an integer");
  for (const m of MOD_META) { const v = d.modifiers[m.key]; if (!Number.isFinite(v) || v < m.min || v > m.max) errors.push(`${m.label} must be within ${m.min}–${m.max}`); }
  if (steps > SIM_LIMITS.maxTimeSteps) errors.push(`${steps} time steps exceeds ${SIM_LIMITS.maxTimeSteps}`);
  if (work.evaluations > SIM_LIMITS.maxAssetStepEvaluations) errors.push(`${work.evaluations.toLocaleString()} evaluations exceeds ${SIM_LIMITS.maxAssetStepEvaluations.toLocaleString()} — narrow scope or coarsen the step`);
  if (!dataset) errors.push("Baseline dataset required");
  if (!scoped.length) errors.push("No assets in scope");
  if (d.optimize && !scope.optimizationId) errors.push("Select an optimization candidate (or disable the optimized variant)");

  const save = (thenRun: boolean) => {
    setTouched(true);
    const rec: Scenario = { ...d, name: d.name.trim(), baselineHash, updatedAt: nowIso(), revision: existing ? existing.revision + 1 : 1 };
    const v = ScenarioSchema.safeParse(rec);
    if (errors.length) return;
    if (!v.success) { toast("error", `Scenario invalid: ${v.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`); return; }
    if (upsert("scenarios", v.data)) {
      toast("success", `Scenario "${rec.name}" saved`);
      setScope(rec.id, scope);
      log(existing ? "scenario.updated" : "scenario.created", rec.id, "ok", rec.name);
      if (thenRun) nav(`/simulate?view=run&scenario=${rec.id}`); else setSp(keepSection(sp, { tab: "scenario-editor", id: rec.id }));
    }
  };
  const opt = opts.find((o) => o.id === scope.optimizationId);
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <Card title={existing ? `Edit scenario (rev ${existing.revision})` : "New scenario"} description={`Template ${scope.templateId ?? "custom"}${template.note ? ` — ${template.note}` : ""}`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name *" htmlFor="se-name"><Input id="se-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
            <Field label="Baseline dataset" htmlFor="se-ds"><Select id="se-ds" value={d.baselineDatasetId} onChange={(e) => setD({ ...d, baselineDatasetId: e.target.value })}>{datasets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}{!datasets.length && <option value="none">No dataset</option>}</Select></Field>
          </div>
        </Card>
        <Card title="Baseline scope" description="Assets are snapshotted at run time; the baseline itself is never modified.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Region" htmlFor="se-reg"><Select id="se-reg" value={scope.regionId ?? "all"} onChange={(e) => setScopeState({ ...scope, regionId: e.target.value === "all" ? null : e.target.value })}><option value="all">All regions</option>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
            <Field label="Asset types" htmlFor="se-types"><Select id="se-types" value={scope.assetTypes?.[0] ?? "all"} onChange={(e) => setScopeState({ ...scope, assetTypes: e.target.value === "all" ? null : [e.target.value] })}><option value="all">All types</option>{Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          </div>
          {scope.bbox && <div className="mt-2 flex items-center gap-2 text-xs"><Badge tone="spectrum">Map area</Badge><span className="num">{scope.bbox.map((x) => x.toFixed(2)).join(", ")}</span><Button size="sm" variant="ghost" onClick={() => setScopeState({ ...scope, bbox: null })}>Clear area</Button></div>}
          {hazard && <p className="mt-2 text-xs text-muted">Derived from hazard record: {hazard.hazardType} ({hazard.severity}).</p>}
          <p className="mt-2 text-sm"><span className="num font-semibold">{scoped.length}</span> assets in scope · baseline hash <span className="num text-xs">{baselineHash}</span></p>
        </Card>
        <Card title="Modifiers">
          <div className="grid gap-3 sm:grid-cols-2">
            {MOD_META.map((m) => <Field key={m.key} label={`${m.label} (${m.unit})`} htmlFor={`mod-${m.key}`} hint={`${m.min}–${m.max}`}><NumberInput id={`mod-${m.key}`} value={d.modifiers[m.key]} step={m.step} onChange={(v) => setD({ ...d, modifiers: { ...d.modifiers, [m.key]: v ?? NaN } })} /></Field>)}
          </div>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setD({ ...d, modifiers: { ...template.modifiers } })}>Reset to template</Button>
          {template.renewableCapacityMultiplier && <p className="mt-1 text-xs text-muted">Template applies renewable capacity ×{template.renewableCapacityMultiplier} in the stressed variant (set in Simulation setup).</p>}
        </Card>
        <Card title="Execution settings">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Duration (h)" htmlFor="se-dur"><NumberInput id="se-dur" value={d.durationHours} onChange={(v) => setD({ ...d, durationHours: v ?? NaN })} /></Field>
            <Field label="Time step (min)" htmlFor="se-step"><Select id="se-step" value={d.timeStepMinutes} onChange={(e) => setD({ ...d, timeStepMinutes: Number(e.target.value) })}>{[15, 30, 60, 120, 360].map((x) => <option key={x} value={x}>{x}</option>)}</Select></Field>
            <Field label="Seed" htmlFor="se-seed"><NumberInput id="se-seed" value={d.randomSeed} onChange={(v) => setD({ ...d, randomSeed: v ?? NaN })} /></Field>
            <Field label="Repetitions" htmlFor="se-reps"><NumberInput id="se-reps" value={d.repetitions} onChange={(v) => setD({ ...d, repetitions: v ?? NaN })} /></Field>
          </div>
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Objectives and constraints">
          <KV cols={1} items={[["Weights", `S ${fmt(d.weights.spectrum, 2)} · E ${fmt(d.weights.energy, 2)} · R ${fmt(d.weights.resilience, 2)}`]]} />
          <Field label="Constraint set" htmlFor="se-cs" className="mt-3"><Select id="se-cs" value={d.constraintSetId ?? ""} onChange={(e) => setD({ ...d, constraintSetId: e.target.value || null })}><option value="">None</option>{constraintSets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <div className="mt-3"><Checkbox checked={d.optimize} onChange={(v) => setD({ ...d, optimize: v })} label="Include optimized variant" /></div>
          {d.optimize && (
            <div className="mt-3 space-y-2">
              <Field label="Optimization run" htmlFor="se-opt"><Select id="se-opt" value={scope.optimizationId ?? ""} onChange={(e) => { const o = opts.find((x) => x.id === e.target.value); setScopeState({ ...scope, optimizationId: e.target.value || null, candidateId: o?.selectedCandidateId ?? null }); }}><option value="">Choose…</option>{opts.filter((o) => o.status === "completed").map((o) => <option key={o.id} value={o.id}>{fmtDate(o.createdAt)} · {String((o.inputSnapshot.baseline as { label?: string } | undefined)?.label ?? o.id)}</option>)}</Select></Field>
              {opt && <Field label="Candidate" htmlFor="se-cand"><Select id="se-cand" value={scope.candidateId ?? ""} onChange={(e) => setScopeState({ ...scope, candidateId: e.target.value })}>{opt.candidates.filter((c) => c.feasibility === "feasible").map((c) => <option key={c.id} value={c.id}>{c.id}{c.id === opt.selectedCandidateId ? " (selected)" : ""}</option>)}</Select></Field>}
              <p className="text-xs text-muted">Local strategies (no optimization) can also be chosen in Simulation setup.</p>
            </div>
          )}
        </Card>
        <Card title="Workload estimate">
          <div className="grid grid-cols-2 gap-2">
            <MetricCard label="Time steps" value={steps} digits={0} tone="nav" />
            <MetricCard label="Evaluations" value={work.evaluations} digits={0} tone="nav" hint={`${strategy} variants × ${d.repetitions} reps × ${scoped.length} assets`} />
          </div>
          <p className="mt-2 text-xs text-muted">Limits: {SIM_LIMITS.maxTimeSteps} steps, {SIM_LIMITS.maxRepetitions} repetitions, {SIM_LIMITS.maxAssetStepEvaluations.toLocaleString()} evaluations.</p>
        </Card>
        {(touched || errors.length > 0) && errors.length > 0 && <Callout tone="critical" title="Validation">{errors.map((e) => <div key={e}>{e}</div>)}</Callout>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save(false)} disabled={errors.length > 0}><Save className="h-4 w-4" />Save</Button>
          <Button variant="outline" onClick={() => save(true)} disabled={errors.length > 0}><Play className="h-4 w-4" />Save and run</Button>
        </div>
        {scenarios.length === 0 && !existing && <EmptyState title="First scenario" description="Saved scenarios reopen after refresh from local storage." />}
      </div>
    </div>
  );
}
