import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { RefreshCw, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, DataProvenanceBadge, ProvenancePanel } from "@/components/shared/core";
import { ForecastChart } from "@/components/shared/charts";
import { ForecastPanel } from "@/components/shared/ForecastPanel";
import { Badge, Button, Callout, Card, Dialog, Field, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useAllWsAssets, useData, useWs } from "@/store/data";
import { ENGINES, engineById, DEFAULT_MODELS, LOCAL_MODELS } from "@/lib/prediction/engines";
import { historyFor, predictionAssetId, thresholdBreaches } from "@/lib/prediction/service";
import { gateway, GatewayRequestError } from "@/lib/gateway";
import type { PredictionResult } from "@/lib/schemas";
import { fmtDate } from "@/lib/util";

type Tab = "new-prediction" | "prediction-detail" | "model-registry" | "history";

export default function Prediction() {
  const [tab, setTab] = useTab<Tab>("new-prediction");
  return (
    <PageContainer>
      <PageHeader moduleId="M12" title="Predictive Intelligence Lab" description="Five forecasting engines. Hugging Face models run only through the server gateway after explicit consent; otherwise explicit local statistical fallbacks are labeled as such, or the result is unavailable." />
      <Tabs label="Prediction lab views" value={tab} onChange={setTab} tabs={[
        { id: "new-prediction", label: "New forecast" }, { id: "history", label: "History" }, { id: "prediction-detail", label: "Forecast detail" }, { id: "model-registry", label: "Models" },
      ]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "new-prediction" && <NewPrediction />}
        {tab === "prediction-detail" && <Detail />}
        {tab === "model-registry" && <Registry />}
        {tab === "history" && <History />}
      </div>
    </PageContainer>
  );
}

function NewPrediction() {
  const [sp, setSp] = useSearchParams();
  const engineId = engineById(sp.get("engine") ?? "")?.id ?? "SPE-01";
  const asset = sp.get("asset");
  const engine = engineById(engineId)!;
  const setEngine = (id: string) => { const n = new URLSearchParams(sp); n.set("engine", id); setSp(n, { replace: true }); };
  return (
    <div className="space-y-4">
      <Field label="Engine" htmlFor="np-engine"><Select id="np-engine" value={engineId} onChange={(e) => setEngine(e.target.value)} className="max-w-md">{ENGINES.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.target}, {e.unit})</option>)}</Select></Field>
      <p className="text-xs text-muted">Availability: {engine.availability.replace(/_/g, " ")} · fallback: {engine.fallback}</p>
      <ForecastPanel key={`${engineId}-${asset}`} engineId={engineId} initialAssetId={asset} assetFilter={engine.historyField === "utilizationPercent" ? hasUtilization : undefined} alertCategory={engineId === "SPE-05" ? "energy cost spikes" : engineId === "SPE-08" ? "service degradation" : engineId === "SPE-01" ? "spectrum congestion" : "congestion"} />
    </div>
  );
}

function useHistoryFor(p: PredictionResult | null) {
  const assets = useWs("assets");
  const datasets = useWs("datasets");
  return useMemo(() => {
    if (!p) return [];
    const a = assets.find((x) => x.id === predictionAssetId(p));
    const d = datasets.find((x) => x.id === p.datasetId);
    const field = engineById(p.engineId)?.historyField;
    if (!a || !d || !field) return [];
    const h = historyFor(a, d, field);
    return h.timestamps.map((t, i) => ({ timestamp: t, value: h.values[i] as number })).filter((x) => typeof x.value === "number").slice(-24 * 7);
  }, [p, assets, datasets]);
}

function Detail() {
  const [sp, setSp] = useSearchParams();
  const preds = useWs("predictions");
  const assets = useAllWsAssets();
  const remove = useData((s) => s.remove);
  const id = sp.get("id");
  const p = preds.find((x) => x.id === id) ?? null;
  const history = useHistoryFor(p);
  const [threshold, setThreshold] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const pick = (v: string) => { const n = new URLSearchParams(sp); n.set("id", v); setSp(n); };
  if (!p) return (
    <div className="space-y-3">
      <EmptyState title="Select a prediction" description={id ? "This prediction no longer exists." : "Choose a saved prediction."} />
      <Field label="Prediction" htmlFor="pd-pick"><Select id="pd-pick" value="" onChange={(e) => pick(e.target.value)} className="max-w-lg"><option value="">Choose…</option>{preds.slice().reverse().map((x) => <option key={x.id} value={x.id}>{fmtDate(x.createdAt)} · {x.engineId} · {x.modelId} · {x.status}</option>)}</Select></Field>
    </div>
  );
  const asset = assets.find((a) => a.id === predictionAssetId(p));
  const engine = engineById(p.engineId);
  const breaches = thresholdBreaches(p.forecast, threshold);
  return (
    <div className="space-y-5">
      <Card title={`${p.engineId} · ${engine?.name ?? ""}`} description={`${asset?.name ?? predictionAssetId(p) ?? "unknown asset"} · ${fmtDate(p.createdAt)}`} actions={<>
        <Badge tone={p.status === "completed" ? "success" : "warning"}>{p.status}</Badge>
        <Badge tone={p.executionSource === "huggingface" ? "prediction" : "neutral"}>{p.executionSource.replace("_", " ")}</Badge>
        <ExportButton title={`Prediction ${p.engineId}`} filename={`spectra6g-prediction-${p.id.slice(-6)}`} classifications={["predicted", ...p.provenance.originClassifications]} sources={[p.provenance.sourceReference || p.provenance.sourceId]} tables={[{ title: "Forecast", columns: [{ key: "timestamp", label: "Timestamp (UTC)" }, { key: "value", label: "Forecast", unit: p.unit }, { key: "q10", label: "q0.1", unit: p.unit }, { key: "q90", label: "q0.9", unit: p.unit }], rows: p.forecast.map((f) => ({ timestamp: f.timestamp, value: f.value, q10: f.quantiles["0.1"] ?? null, q90: f.quantiles["0.9"] ?? null })) }]} jsonData={p} assumptions={p.provenance.assumptions} />
        <Button size="sm" variant="danger" onClick={() => setConfirm(true)}><Trash2 className="h-4 w-4" />Delete</Button>
      </>}>
        <KV cols={3} items={[["Model", `${p.modelId}@${p.modelRevision ?? "n/a"}`], ["Horizon", `${p.forecastHorizon} h`], ["Unit", p.unit], ["Dataset hash", <span key="h" className="num text-xs">{p.datasetHash}</span>], ["Request ID", <span key="r" className="num text-xs">{p.requestId}</span>], ["Original source", p.originalExecutionSource ?? "—"]]} />
        {p.error && <Callout tone="warning" className="mt-3">{p.error}</Callout>}
      </Card>
      {p.status === "completed" && (
        <>
          <ChartFrame title="Historical vs forecast" description="History regenerated from the dataset; forecast as stored" classification={["predicted", ...p.provenance.originClassifications]} height={300}
            table={{ columns: [{ key: "timestamp", header: "Timestamp" }, { key: "value", header: "Forecast", unit: p.unit, align: "right" }], rows: p.forecast as never }}>
            <ForecastChart history={history} forecast={p.forecast} unit={p.unit} threshold={threshold} forecastLabel={`Forecast (${p.executionSource.replace("_", " ")})`} historyLabel={`Historical (${p.provenance.originClassifications.join("/")})`} />
          </ChartFrame>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Threshold check">
              <Field label={`Threshold (${p.unit})`} htmlFor="pd-th"><NumberInput id="pd-th" value={threshold} onChange={setThreshold} /></Field>
              <p className="mt-2 text-sm">{threshold === null ? "Enter a threshold." : `${breaches.length} of ${p.forecast.length} forecast steps exceed the threshold${breaches[0] ? `, first at ${breaches[0].slice(0, 16)}Z` : ""}.`}</p>
              <p className="mt-1 text-xs text-muted">Deterministic comparison of the point forecast — not a probability.</p>
            </Card>
            <Card title="Provenance"><ProvenancePanel p={p.provenance} /></Card>
          </div>
        </>
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)} title="Delete prediction?" size="sm" footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button><Button variant="danger" onClick={() => { remove("predictions", [p.id]); setConfirm(false); setSp(new URLSearchParams({ tab: "history" })); }}>Delete</Button></>}>
        <p className="text-sm">Reports referencing this prediction will show it as missing.</p>
      </Dialog>
    </div>
  );
}

function Registry() {
  const models = useData((s) => s.data.models);
  const upsert = useData((s) => s.upsert);
  const toast = useData((s) => s.toast);
  const log = useData((s) => s.log);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      const r = await gateway.modelsStatus();
      const next = (models.length ? models : DEFAULT_MODELS).map((m) => { const s = r.models.find((x) => x.id === m.id); return s ? { ...m, enabled: s.enabled && s.configured, status: s.status, revision: s.revision } : { ...m, enabled: false, status: "not_reported_by_gateway" }; });
      upsert("models", next);
      log("models.status_refreshed", null, "ok", `${next.filter((m) => m.enabled).length} enabled`);
      toast("success", "Model status refreshed from gateway");
    } catch (e) {
      const msg = e instanceof GatewayRequestError ? `${e.detail.code}: ${e.message}` : String(e);
      upsert("models", (models.length ? models : DEFAULT_MODELS).map((m) => ({ ...m, enabled: false, status: m.status === "requires_training_and_deployment" ? m.status : "not_configured" })));
      toast("warning", `Gateway unavailable (${msg}). All remote models remain disabled.`);
    } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Callout tone="info">Models are enabled only when the server gateway reports a configured endpoint (HF_* environment variables). They cannot be enabled from the browser, and API tokens never reach the client.</Callout>
      <div className="flex gap-2"><Button size="sm" variant="outline" loading={busy} onClick={refresh}><RefreshCw className="h-4 w-4" />Refresh status from gateway</Button></div>
      <DataTable caption="Model registry" rows={[...models, ...LOCAL_MODELS.map((l) => ({ id: l.id, repository: "local (browser)", task: "time_series_forecasting" as const, enabled: true, status: "available", revision: l.revision }))]} columns={[
        { key: "id", header: "Model" }, { key: "repository", header: "Repository", value: (m) => m.repository ?? "— (custom, not trained)" }, { key: "task", header: "Task", value: (m) => m.task.replace(/_/g, " ") },
        { key: "deployment", header: "Deployment", value: (m) => (m as { deployment?: string }).deployment?.replace(/_/g, " ") ?? (m.id.startsWith("local-") ? "browser" : "—") },
        { key: "status", header: "Status", render: (m) => <Badge tone={m.enabled ? "success" : "warning"}>{m.status.replace(/_/g, " ")}</Badge> }, { key: "revision", header: "Revision", value: (m) => m.revision ?? "—" },
        { key: "engines", header: "Engines", value: (m) => ENGINES.filter((e) => (m.task === "time_series_forecasting" ? e.task === "forecast" : e.defaultModel === m.id)).map((e) => e.id).join(", ") },
      ]} />
    </div>
  );
}

function History() {
  const preds = useWs("predictions");
  const assets = useAllWsAssets();
  const remove = useData((s) => s.remove);
  const nav = useNavigate();
  const [engine, setEngine] = useState("all");
  const [status, setStatus] = useState("all");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const rows = preds.filter((p) => (engine === "all" || p.engineId === engine) && (status === "all" || p.status === status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Engine" htmlFor="ph-e"><Select id="ph-e" value={engine} onChange={(e) => setEngine(e.target.value)} className="w-48"><option value="all">All</option>{ENGINES.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</Select></Field>
        <Field label="Status" htmlFor="ph-s"><Select id="ph-s" value={status} onChange={(e) => setStatus(e.target.value)} className="w-40"><option value="all">All</option><option value="completed">Completed</option><option value="unavailable">Unavailable</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></Select></Field>
        {sel.size > 0 && <Button size="sm" variant="danger" onClick={() => { remove("predictions", [...sel]); setSel(new Set()); }}><Trash2 className="h-4 w-4" />Delete {sel.size}</Button>}
        <ExportButton title="Prediction history" filename="spectra6g-prediction-history" classifications={["predicted"]} sources={["Prediction lab"]} tables={[{ title: "Predictions", columns: [{ key: "createdAt", label: "Created" }, { key: "engineId", label: "Engine" }, { key: "modelId", label: "Model" }, { key: "status", label: "Status" }, { key: "executionSource", label: "Source" }, { key: "forecastHorizon", label: "Horizon", unit: "h" }, { key: "datasetHash", label: "Dataset hash" }], rows }]} />
      </div>
      <DataTable caption="Prediction history" rows={rows} selectable selected={sel} onSelect={setSel} onRowClick={(p) => nav(`/forecast?tab=prediction-detail&id=${p.id}`)} empty="No predictions yet." columns={[
        { key: "createdAt", header: "Created", value: (p) => fmtDate(p.createdAt) }, { key: "engineId", header: "Engine" }, { key: "asset", header: "Asset", value: (p) => assets.find((a) => a.id === predictionAssetId(p))?.name ?? "—" },
        { key: "modelId", header: "Model" }, { key: "status", header: "Status", render: (p) => <Badge tone={p.status === "completed" ? "success" : "warning"}>{p.status}</Badge> },
        { key: "executionSource", header: "Source", value: (p) => p.executionSource.replace("_", " ") }, { key: "cls", header: "Class", render: (p) => <DataProvenanceBadge classification={p.provenance.classification} /> },
      ]} />
    </div>
  );
}

/** Only radio assets record spectrum utilization; offering others would always fail validation. */
const hasUtilization = (a: { spectrum: { utilizationPercent: number | null } }) => a.spectrum.utilizationPercent !== null;
