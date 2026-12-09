import { keepSection } from "@/components/layout/embedded";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Play, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab, AssetSelector } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard } from "@/components/shared/core";
import { SimpleBarChart, PALETTE, SERIES_COLORS } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Checkbox, Field, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { ENGINES, engineById } from "@/lib/prediction/engines";
import { historyFor, datasetForAsset } from "@/lib/prediction/service";
import { backtest, makeFolds, type BacktestConfig } from "@/lib/validation/backtest";
import { checkConstraints, evaluate, type OptimizationInput } from "@/lib/optimization/engine";
import type { ValidationResult } from "@/lib/schemas";
import { fmt, fmtDate, hashObject, newId, nowIso } from "@/lib/util";

const METHODS = ["naive-last", "local-seasonal-naive", "local-moving-average"] as const;
const FORECAST_ENGINES = ENGINES.filter((e) => e.task === "forecast" && e.historyField);

export default function Validation() {
  const [tab, setTab] = useTab<"overview" | "backtest-setup" | "results">("overview");
  const [sp, setSp] = useSearchParams();
  return (
    <PageContainer>
      <PageHeader moduleId="M17" title="Forecast → Backtests" description="Rolling-origin backtests with chronological folds — training data always precedes each test window. Without ground truth, results are not_evaluated; remote models are evaluated only when configured." />
      <Tabs label="Validation views" value={tab} onChange={(t) => (t === "overview" ? setSp(keepSection(sp)) : setTab(t))} tabs={[{ id: "overview", label: "Overview" }, { id: "backtest-setup", label: "Backtest setup" }, { id: "results", label: "Results" }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "overview" && <Overview />}
        {tab === "backtest-setup" && <Setup />}
        {tab === "results" && <Results />}
      </div>
    </PageContainer>
  );
}

function Overview() {
  const vals = useWs("validation").slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const remove = useData((s) => s.remove);
  const nav = useNavigate();
  const scoreRows = vals.filter((v) => v.status === "evaluated" && v.evaluationType === "forecast").flatMap((v) => ((v.metrics.scores as { method: string; MAE: number | null; RMSE: number | null; MASE: number | null; coverage: number | null }[]) ?? []).map((s) => ({ id: `${v.id}-${s.method}`, run: v.id, engine: String(v.configuration.engineId), asset: String(v.configuration.assetName ?? ""), ...s })));
  return (
    <div className="space-y-5">
      <div className="flex gap-2"><Button onClick={() => nav("/forecast?view=validation&tab=backtest-setup")}><Play className="h-4 w-4" />New evaluation</Button></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Evaluations" value={vals.length} digits={0} tone="nav" />
        <MetricCard label="Evaluated" value={vals.filter((v) => v.status === "evaluated").length} digits={0} tone="resilience" />
        <MetricCard label="Not evaluated (no truth)" value={vals.filter((v) => v.status === "not_evaluated").length} digits={0} tone="energy" />
      </div>
      <Callout tone="info">Remote Hugging Face models are not configured in this deployment and have no validation status. Local statistical fallbacks can be backtested against naive baselines below.</Callout>
      <Card title="Model score table" description="Lower is better for MAE, RMSE, MASE. MASE < 1 beats seasonal-naive in-sample scale.">
        <DataTable caption="Model scores" rows={scoreRows} dense empty="No evaluated backtests." onRowClick={(r) => nav(`/forecast?view=validation&tab=results&id=${r.run}`)} columns={[
          { key: "engine", header: "Engine" }, { key: "asset", header: "Asset" }, { key: "method", header: "Method" },
          { key: "MAE", header: "MAE", align: "right", value: (r) => (r.MAE === null ? null : Number(r.MAE.toFixed(3))) }, { key: "RMSE", header: "RMSE", align: "right", value: (r) => (r.RMSE === null ? null : Number(r.RMSE.toFixed(3))) },
          { key: "MASE", header: "MASE", align: "right", value: (r) => (r.MASE === null ? null : Number(r.MASE.toFixed(3))) }, { key: "coverage", header: "80% coverage", align: "right", value: (r) => (r.coverage === null ? null : Number((r.coverage * 100).toFixed(1))) },
        ]} />
      </Card>
      <Card title="Validation history">
        <DataTable caption="Validation history" rows={vals} dense empty="No evaluations." onRowClick={(v) => nav(`/forecast?view=validation&tab=results&id=${v.id}`)} columns={[
          { key: "createdAt", header: "Created", value: (v) => fmtDate(v.createdAt) }, { key: "type", header: "Type", value: (v) => v.evaluationType },
          { key: "status", header: "Status", render: (v) => <Badge tone={v.status === "evaluated" ? "success" : "warning"}>{v.status.replace("_", " ")}</Badge> },
          { key: "hash", header: "Dataset hash", render: (v) => <span className="num text-xs">{v.datasetHash}</span> },
          { key: "del", header: "", render: (v) => <Button size="icon" variant="ghost" aria-label="Delete evaluation" onClick={(e) => { e.stopPropagation(); remove("validation", [v.id]); }}><Trash2 className="h-4 w-4" /></Button> },
        ]} />
      </Card>
    </div>
  );
}

function Setup() {
  const ws = useActiveWorkspace()!;
  const assets = useWs("assets");
  const datasets = useWs("datasets");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const nav = useNavigate();
  const [engineId, setEngineId] = useState("SPE-03");
  const [assetId, setAssetId] = useState<string | null>(null);
  const [cfg, setCfg] = useState<BacktestConfig>({ trainWindow: 336, testHorizon: 24, stride: 48, maxFolds: 6, methods: [...METHODS], quantiles: [0.1, 0.5, 0.9] });
  const engine = engineById(engineId)!;
  const asset = assets.find((a) => a.id === assetId) ?? null;
  const dataset = asset ? datasetForAsset(asset, datasets) : null;
  const series = useMemo(() => (asset && dataset && engine.historyField ? historyFor(asset, dataset, engine.historyField) : null), [asset, dataset, engine]);
  const folds = series ? makeFolds(series.timestamps, cfg) : [];
  const missing = series ? series.values.filter((v) => v === null).length : 0;
  const errs = [cfg.trainWindow < 48 && "Train window must be ≥ 48 points", cfg.testHorizon < 1 && "Test horizon ≥ 1", cfg.stride < 1 && "Stride ≥ 1", !cfg.methods.length && "Select at least one method"].filter(Boolean) as string[];
  const run = () => {
    if (!asset || !series || errs.length) return;
    const ts = nowIso();
    const base = { id: newId("val"), workspaceId: ws.id, createdAt: ts, updatedAt: ts, revision: 1, modelRevision: "local-1.0", evaluationType: "forecast" as const, configuration: { ...cfg, engineId, target: engine.target, unit: engine.unit, assetId: asset.id, assetName: asset.name, datasetId: dataset?.id ?? null } };
    let rec: ValidationResult;
    if (missing > 0) {
      rec = { ...base, datasetHash: dataset?.contentHash ?? "none", status: "not_evaluated", folds: [], metrics: {}, limitations: [`${missing} missing ground-truth values; gaps are not imputed for evaluation`] };
    } else {
      const vals = series.values as number[];
      const out = backtest(series.timestamps, vals, cfg);
      rec = { ...base, datasetHash: hashObject({ t: series.timestamps, v: vals }), status: out.status, folds: out.folds as never, metrics: { scores: out.scores, perFold: out.perFold, unit: engine.unit } as never,
        limitations: [out.reason ?? "Chronological rolling-origin folds; train strictly precedes test", `Ground truth classification: ${asset.provenance.classification}${asset.provenance.classification === "simulated" ? " — scores describe fit to synthetic data, not real-world accuracy" : ""}`, "Remote models not evaluated (not configured)", "MAPE excludes zero actuals"].filter(Boolean) };
    }
    if (upsert("validation", rec)) { log("validation.backtest", rec.id, rec.status === "evaluated" ? "ok" : "warning", `${engineId} ${asset.name}`); nav(`/forecast?view=validation&tab=results&id=${rec.id}`); }
  };
  const setN = (k: keyof BacktestConfig) => (v: number | null) => setCfg({ ...cfg, [k]: Math.round(v ?? 0) });
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title="Target and data">
        <div className="space-y-3">
          <Field label="Target (engine)" htmlFor="bt-e"><Select id="bt-e" value={engineId} onChange={(e) => setEngineId(e.target.value)}>{FORECAST_ENGINES.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.target} ({e.unit})</option>)}</Select></Field>
          <AssetSelector value={assetId} onChange={setAssetId} id="bt-asset" label="Ground-truth asset" />
          {asset && !dataset && <Callout tone="warning">No time-series ground truth exists for this asset. Import measurements in Settings → Data, storage and backup.</Callout>}
          {series && <KV cols={1} items={[["Points", series.timestamps.length], ["Missing values", missing], ["Span", `${series.timestamps[0]?.slice(0, 10)} → ${series.timestamps[series.timestamps.length - 1]?.slice(0, 10)}`], ["Truth classification", asset?.provenance.classification ?? "—"]]} />}
          {missing > 0 && <Callout tone="warning">Series has missing ground truth; the run will be recorded as not_evaluated.</Callout>}
        </div>
      </Card>
      <Card title="Chronological split">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Train window (h)" htmlFor="bt-tw"><NumberInput id="bt-tw" value={cfg.trainWindow} onChange={setN("trainWindow")} /></Field>
          <Field label="Test horizon (h)" htmlFor="bt-th"><NumberInput id="bt-th" value={cfg.testHorizon} onChange={setN("testHorizon")} /></Field>
          <Field label="Stride (h)" htmlFor="bt-st"><NumberInput id="bt-st" value={cfg.stride} onChange={setN("stride")} /></Field>
          <Field label="Max folds" htmlFor="bt-mf"><NumberInput id="bt-mf" value={cfg.maxFolds} onChange={setN("maxFolds")} /></Field>
        </div>
        <fieldset className="mt-3"><legend className="mb-1 text-xs font-medium text-muted">Models and baselines</legend>
          {METHODS.map((m) => <Checkbox key={m} checked={cfg.methods.includes(m)} onChange={(v) => setCfg({ ...cfg, methods: v ? [...cfg.methods, m] : cfg.methods.filter((x) => x !== m) })} label={m === "naive-last" ? "Naive (last value) baseline" : m} />)}
          <p className="mt-1 text-xs text-muted">Remote models: unavailable (not configured).</p>
        </fieldset>
        {errs.length > 0 && <Callout tone="critical" className="mt-3">{errs.join(" · ")}</Callout>}
        <Button className="mt-3" disabled={!asset || !!errs.length} onClick={run}><Play className="h-4 w-4" />Run backtest</Button>
      </Card>
      <Card title={`Folds (${folds.length})`} description="Train always ends before test begins">
        {folds.length ? <ul className="space-y-1.5 text-xs">{folds.map((f) => <li key={f.fold} className="num"><span className="font-semibold">#{f.fold}</span> train {f.trainStart.slice(5, 16)} → {f.trainEnd.slice(5, 16)} · test {f.testStart.slice(5, 16)} → {f.testEnd.slice(5, 16)}</li>)}</ul> : <p className="text-sm text-muted">{series ? "Not enough history for one fold — will be not_evaluated." : "Select an asset."}</p>}
      </Card>
    </div>
  );
}

function Results() {
  const [sp, setSp] = useSearchParams();
  const vals = useWs("validation");
  const v = vals.find((x) => x.id === sp.get("id")) ?? vals.slice(-1)[0] ?? null;
  const [metric, setMetric] = useState<"MAE" | "RMSE">("MAE");
  if (!v) return <EmptyState title="No evaluations" description="Run a backtest first." />;
  const scores = (v.metrics.scores as { method: string; MAE: number | null; RMSE: number | null; MAPE: number | null; MAPEExcluded: number; MASE: number | null; pinball: Record<string, number | null>; coverage: number | null; folds: number }[]) ?? [];
  const perFold = (v.metrics.perFold as { method: string; fold: number; testStart: string; MAE: number | null; RMSE: number | null }[]) ?? [];
  const unit = String(v.metrics.unit ?? v.configuration.unit ?? "");
  const foldChart = Array.from(new Set(perFold.map((p) => p.fold))).map((f) => ({ fold: `#${f}`, ...Object.fromEntries(perFold.filter((p) => p.fold === f).map((p) => [p.method, p[metric]])) }));
  return (
    <div className="space-y-5">
      <Field label="Evaluation" htmlFor="vr-pick"><Select id="vr-pick" value={v.id} onChange={(e) => setSp(keepSection(sp, { tab: "results", id: e.target.value }))} className="max-w-xl">{vals.map((x) => <option key={x.id} value={x.id}>{fmtDate(x.createdAt)} · {String(x.configuration.engineId ?? x.evaluationType)} · {String(x.configuration.assetName ?? "")} · {x.status}</option>)}</Select></Field>
      {v.status !== "evaluated" ? <Callout tone="warning" title={v.status.replace("_", " ")}>{v.limitations.join(" ")}</Callout> : (
        <>
          <Card title="Scores" actions={<ExportButton title="Backtest results" filename="spectra6g-backtest" classifications={["estimated"]} sources={[`dataset ${v.datasetHash}`]} tables={[{ title: "Scores", columns: [{ key: "method", label: "Method" }, { key: "MAE", label: "MAE", unit }, { key: "RMSE", label: "RMSE", unit }, { key: "MAPE", label: "MAPE", unit: "%" }, { key: "MAPEExcluded", label: "MAPE excluded zeros" }, { key: "MASE", label: "MASE" }, { key: "coverage", label: "Interval coverage" }, { key: "folds", label: "Folds" }], rows: scores }, { title: "Per fold", columns: [{ key: "method", label: "Method" }, { key: "fold", label: "Fold" }, { key: "testStart", label: "Test start" }, { key: "MAE", label: "MAE", unit }, { key: "RMSE", label: "RMSE", unit }], rows: perFold }]} jsonData={v} assumptions={[JSON.stringify(v.configuration)]} limitations={v.limitations} />}>
            <DataTable caption="Backtest scores" rows={scores.map((s) => ({ ...s, id: s.method }))} dense columns={[
              { key: "method", header: "Method" }, { key: "MAE", header: "MAE", unit, align: "right", value: (s) => (s.MAE === null ? null : Number(s.MAE.toFixed(3))) },
              { key: "RMSE", header: "RMSE", unit, align: "right", value: (s) => (s.RMSE === null ? null : Number(s.RMSE.toFixed(3))) }, { key: "MAPE", header: "MAPE", unit: "%", align: "right", value: (s) => (s.MAPE === null ? null : Number(s.MAPE.toFixed(2))) },
              { key: "MASE", header: "MASE", align: "right", value: (s) => (s.MASE === null ? null : Number(s.MASE.toFixed(3))) },
              { key: "pin", header: "Pinball q0.5", align: "right", value: (s) => (s.pinball?.["0.5"] == null ? null : Number(s.pinball["0.5"]!.toFixed(3))) },
              { key: "coverage", header: "Coverage (nominal 80%)", align: "right", value: (s) => (s.coverage === null ? null : Number((s.coverage * 100).toFixed(1))) },
            ]} />
            <p className="mt-2 text-xs text-muted">Same target, unit ({unit}) and test windows for all methods. Coverage is for the q0.1–q0.9 interval; naive baseline has no interval.</p>
          </Card>
          <ChartFrame title={`${metric} by fold`} classification={["estimated"]} height={260} actions={<Select aria-label="Metric" value={metric} onChange={(e) => setMetric(e.target.value as "MAE" | "RMSE")} className="h-8 w-28"><option>MAE</option><option>RMSE</option></Select>} table={{ columns: [{ key: "fold", header: "Fold" }, ...METHODS.map((m) => ({ key: m, header: m, align: "right" as const }))], rows: foldChart as never }}>
            <SimpleBarChart data={foldChart} xKey="fold" bars={METHODS.filter((m) => scores.some((s) => s.method === m)).map((m, i) => ({ key: m, name: m, color: SERIES_COLORS[i] }))} unit={unit} />
          </ChartFrame>
          <Card title="Calibration and limitations">
            <KV cols={2} items={scores.filter((s) => s.coverage !== null).map((s) => [`${s.method} coverage`, `${fmt(s.coverage! * 100, 1)}% vs nominal 80% (${s.coverage! < 0.7 ? "under-covered" : s.coverage! > 0.9 ? "over-wide" : "near nominal"})`] as [string, string])} />
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">{v.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </Card>
        </>
      )}
    </div>
  );
}

export function Robustness() {
  const ws = useActiveWorkspace()!;
  const opts = useWs("optimization").filter((o) => o.inputSnapshot.kind !== "spectrum_allocation" && o.status === "completed");
  const upsert = useData((s) => s.upsert);
  const [optId, setOptId] = useState(opts[opts.length - 1]?.id ?? "");
  const [param, setParam] = useState<"demandMbps" | "sinrDb" | "tariffUsdPerKwh">("demandMbps");
  const [spread, setSpread] = useState<number | null>(20);
  const [res, setRes] = useState<{ compliance: { id: string; ok: boolean; violations: string[] }[]; perturb: { id: string; factor: number; feasibility: string; violations: string }[] } | null>(null);
  const opt = opts.find((o) => o.id === optId);
  const run = () => {
    if (!opt || spread === null) return;
    const input = opt.inputSnapshot as unknown as OptimizationInput;
    const compliance = opt.candidates.filter((c) => opt.paretoIds.includes(c.id)).map((c) => { const e = evaluate(c.variables as never, input.baseline); const k = checkConstraints(c.variables as never, e, input); return { id: c.id, ok: k.feasibility === "feasible", violations: k.violations }; });
    const sel = opt.candidates.find((c) => c.id === opt.selectedCandidateId);
    const perturb = sel ? [-1, -0.5, 0, 0.5, 1].map((s) => { const factor = 1 + (s * spread) / 100; const b = { ...input.baseline, [param]: param === "sinrDb" ? (input.baseline.sinrDb ?? 0) + s * spread / 10 : (input.baseline[param] as number) * factor }; const e = evaluate(sel.variables as never, b); const k = checkConstraints(sel.variables as never, e, { ...input, baseline: b }); return { id: String(s), factor: param === "sinrDb" ? s * spread / 10 : factor, feasibility: k.feasibility, violations: k.violations.join("; ") }; }) : [];
    setRes({ compliance, perturb });
    const ts = nowIso();
    upsert("validation", { id: newId("val"), workspaceId: ws.id, createdAt: ts, updatedAt: ts, revision: 1, datasetHash: opt.baselineHash, modelRevision: opt.algorithmVersion, evaluationType: "optimization", status: "evaluated", folds: [], metrics: { paretoCompliant: compliance.filter((c) => c.ok).length, paretoTotal: compliance.length, perturb } as never, limitations: ["Re-evaluation with stored inputs; perturbations are one-at-a-time"], configuration: { optimizationId: opt.id, param, spread } });
  };
  if (!opts.length) return <EmptyState title="No optimization runs" description="Run an optimization to evaluate feasibility and robustness." />;
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title="Robustness test">
        <div className="space-y-3">
          <Field label="Optimization run" htmlFor="rb-o"><Select id="rb-o" value={optId} onChange={(e) => { setOptId(e.target.value); setRes(null); }}>{opts.map((o) => <option key={o.id} value={o.id}>{fmtDate(o.createdAt)} · {String((o.inputSnapshot.baseline as { label?: string } | undefined)?.label ?? o.id)}</option>)}</Select></Field>
          <Field label="Perturbed parameter" htmlFor="rb-p"><Select id="rb-p" value={param} onChange={(e) => setParam(e.target.value as typeof param)}><option value="demandMbps">Demand (± %)</option><option value="sinrDb">SINR (± spread/10 dB)</option><option value="tariffUsdPerKwh">Tariff (± %)</option></Select></Field>
          <Field label="Spread" htmlFor="rb-s"><NumberInput id="rb-s" value={spread} onChange={setSpread} /></Field>
          <Button onClick={run} disabled={!opt || spread === null}><Play className="h-4 w-4" />Run</Button>
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        {!res ? <EmptyState title="No results" /> : (
          <>
            <Callout tone={res.compliance.every((c) => c.ok) ? "success" : "critical"} title="Constraint compliance">{res.compliance.filter((c) => c.ok).length} of {res.compliance.length} Pareto candidates pass all hard constraints on re-evaluation.</Callout>
            <Card title={`Selected candidate under ${param} perturbation`}>
              <DataTable caption="Perturbation results" rows={res.perturb} dense columns={[{ key: "factor", header: param === "sinrDb" ? "Δ SINR (dB)" : "Factor", align: "right", value: (r) => Number(r.factor.toFixed(3)) }, { key: "feasibility", header: "Feasibility", render: (r) => <Badge tone={r.feasibility === "feasible" ? "success" : "critical"}>{r.feasibility}</Badge> }, { key: "violations", header: "Violations" }]} />
            </Card>
            <ChartFrame title="Feasibility retention" height={200} classification={["simulated"]}>
              <SimpleBarChart data={res.perturb.map((r) => ({ f: fmt(r.factor, 2), feasible: r.feasibility === "feasible" ? 1 : 0 }))} xKey="f" bars={[{ key: "feasible", name: "Feasible (1) / not (0)", color: PALETTE.resilience }]} />
            </ChartFrame>
          </>
        )}
      </div>
    </div>
  );
}
