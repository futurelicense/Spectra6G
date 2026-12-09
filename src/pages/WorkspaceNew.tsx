import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { Button, Callout, Card, Checkbox, Field, Input, KV, Textarea } from "@/components/ui";
import { OptimizationWeights } from "@/components/shared/widgets";
import { useData } from "@/store/data";
import { REGION_DEFS, DEMO } from "@/lib/demo/generator";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { DEFAULT_MODELS } from "@/lib/prediction/engines";
import { normalizeWeights } from "@/lib/compute/formulas";
import type { DataMode } from "@/lib/schemas";
import { MODE_HINTS, MODE_LABELS } from "@/lib/modes";
import { cn } from "@/lib/util";

const STEPS = ["Name and objective", "Geography", "Asset scope", "Data mode", "Model configuration", "Objective weights", "Review and create"];

export default function WorkspaceNew() {
  const create = useData((s) => s.createWorkspace);
  const prefs = useData((s) => s.preferences);
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [objective, setObjective] = useState("");
  const [regions, setRegions] = useState<string[]>(REGION_DEFS.map((r) => r.id));
  const [types, setTypes] = useState<string[]>(Object.keys(ASSET_TYPE_LABELS));
  const [mode, setMode] = useState<DataMode>("simulation");
  const [seedDemo, setSeedDemo] = useState(true);
  const [weights, setWeights] = useState(prefs.defaultWeights);
  const [touched, setTouched] = useState(false);

  const errors: Record<number, string | null> = {
    0: !name.trim() ? "Workspace name is required" : !objective.trim() ? "Research objective is required" : null,
    1: regions.length === 0 ? "Select at least one region" : null,
    2: types.length === 0 ? "Select at least one asset type" : null,
    5: (() => { try { normalizeWeights(weights); return null; } catch (e) { return (e as Error).message; } })(),
  };
  const next = () => { setTouched(true); if (!errors[step]) { setTouched(false); setStep((s) => Math.min(STEPS.length - 1, s + 1)); } };
  const submit = () => {
    for (const k of Object.keys(errors)) if (errors[Number(k)]) { setStep(Number(k)); setTouched(true); return; }
    const ws = create({ name: name.trim(), description: description.trim() + (types.length < 8 ? ` Asset scope: ${types.map((t) => ASSET_TYPE_LABELS[t]).join(", ")}.` : ""), researchObjective: objective.trim(), regionIds: regions, mode, weights: normalizeWeights(weights) }, { withDemo: mode === "simulation" && seedDemo });
    if (ws) {
      if (mode === "simulation" && seedDemo && types.length < 8) {
        const s = useData.getState();
        const drop = s.data.assets.filter((a) => a.workspaceId === ws.id && !types.includes(a.type)).map((a) => a.id);
        if (drop.length) s.remove("assets", drop);
      }
      nav(mode === "live" ? "/settings?tab=data" : "/dashboard");
    }
  };
  const toggle = (arr: string[], v: string, set: (x: string[]) => void) => set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <PageContainer className="max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold">Create workspace</h1>
        <p className="mt-1 text-sm text-muted">A workspace scopes assets, datasets, experiments and reports. Stored only in this browser.</p>
      </div>
      <ol className="flex flex-wrap gap-2" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" onClick={() => i <= step && setStep(i)} aria-current={i === step ? "step" : undefined} disabled={i > step}
              className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", i === step ? "border-spectrum bg-blue-50 text-spectrum dark:bg-blue-950" : i < step ? "border-emerald-300 text-emerald-700 dark:text-emerald-300" : "border-line text-muted")}>
              {i < step ? <Check className="h-3 w-3" /> : <span className="num">{i + 1}</span>}{s}
            </button>
          </li>
        ))}
      </ol>
      <Card title={`${step + 1}. ${STEPS[step]}`}>
        {step === 0 && (
          <div className="grid gap-4">
            <Field label="Workspace name *" htmlFor="ws-name" error={touched && !name.trim() ? "Required" : null}><Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-invalid={touched && !name.trim()} /></Field>
            <Field label="Research objective *" htmlFor="ws-obj" error={touched && !objective.trim() ? "Required" : null}><Textarea id="ws-obj" value={objective} onChange={(e) => setObjective(e.target.value)} maxLength={1000} placeholder="e.g. Quantify energy–resilience trade-offs for Texas macro sites under heat stress" /></Field>
            <Field label="Description" htmlFor="ws-desc"><Textarea id="ws-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></Field>
          </div>
        )}
        {step === 1 && (
          <div className="space-y-3">
            <p className="text-sm text-muted">Regions available in V2.0 demo coverage. Selecting a region does not imply nationwide data coverage.</p>
            <div className="grid gap-2 sm:grid-cols-2">{REGION_DEFS.map((r) => <Checkbox key={r.id} checked={regions.includes(r.id)} onChange={() => toggle(regions, r.id, setRegions)} label={`${r.name} (${r.state})`} />)}</div>
            {touched && errors[1] && <p role="alert" className="text-xs text-critical">{errors[1]}</p>}
          </div>
        )}
        {step === 2 && (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">{Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => <Checkbox key={k} checked={types.includes(k)} onChange={() => toggle(types, k, setTypes)} label={v} />)}</div>
            {touched && errors[2] && <p role="alert" className="text-xs text-critical">{errors[2]}</p>}
          </div>
        )}
        {step === 3 && (
          <div className="space-y-3">
            {(Object.keys(MODE_LABELS) as DataMode[]).map((v) => [v, MODE_LABELS[v], MODE_HINTS[v]] as const).map(([v, l, d]) => (
              <label key={v} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3", mode === v ? "border-spectrum bg-blue-50/50 dark:bg-blue-950/40" : "border-line")}>
                <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="mt-1 accent-spectrum" />
                <span><span className="block text-sm font-medium">{l}</span><span className="block text-xs text-muted">{d}</span></span>
              </label>
            ))}
            {mode === "simulation" && <Checkbox checked={seedDemo} onChange={setSeedDemo} label={`Generate deterministic demo assets for selected regions (seed ${DEMO.seed})`} />}
            {mode === "live" && <Callout tone="info">The workspace starts empty. After you create it, you'll be taken to the Wi-Fi import, with the collector script and instructions.</Callout>}
            {(mode === "uploaded" || mode === "hybrid") && <Callout tone="info">The workspace starts empty. Add assets in the Assets page or import datasets in Settings → Data, storage and backup.</Callout>}
          </div>
        )}
        {step === 4 && (
          <div className="space-y-3">
            <Callout tone="warning" title="Remote models are not configured">Forecasting models run through server-side Hugging Face dedicated endpoints configured by an administrator. Until then, predictions use explicitly labeled local statistical methods.</Callout>
            <ul className="divide-y divide-line rounded-lg border border-line text-sm">
              {DEFAULT_MODELS.map((m) => <li key={m.id} className="flex flex-wrap justify-between gap-2 px-3 py-2"><span><span className="num">{m.id}</span> <span className="text-muted">{m.repository ?? "custom (requires training)"}</span></span><span className="text-xs text-muted">{m.task.replace(/_/g, " ")} · {m.status.replace(/_/g, " ")}</span></li>)}
            </ul>
          </div>
        )}
        {step === 5 && (
          <div className="space-y-3">
            <p className="text-sm text-muted">Strategic weights for SPI and the optimization objective. Treated as editable research assumptions.</p>
            <OptimizationWeights value={weights} onChange={setWeights} />
          </div>
        )}
        {step === 6 && (
          <KV items={[
            ["Name", name || "—"], ["Objective", objective || "—"], ["Regions", regions.map((r) => REGION_DEFS.find((d) => d.id === r)?.state).join(", ")],
            ["Asset types", `${types.length} of 8`], ["Data mode", MODE_LABELS[mode]], ["Demo data", mode === "simulation" && seedDemo ? "yes (simulated)" : "no"],
            ["Weights", (() => { try { const w = normalizeWeights(weights); return `${w.spectrum.toFixed(2)} / ${w.energy.toFixed(2)} / ${w.resilience.toFixed(2)}`; } catch { return "invalid"; } })()],
          ]} />
        )}
      </Card>
      <div className="flex justify-between">
        <Button variant="outline" onClick={() => (step === 0 ? nav(-1) : setStep(step - 1))}>{step === 0 ? "Cancel" : "Back"}</Button>
        {step < STEPS.length - 1 ? <Button onClick={next}>Continue</Button> : <Button onClick={submit}>Create workspace</Button>}
      </div>
    </PageContainer>
  );
}
