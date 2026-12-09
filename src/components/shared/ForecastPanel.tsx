import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Play, Square } from "lucide-react";
import { Button, Callout, Card, Checkbox, Field, KV, NumberInput, Select, Badge } from "@/components/ui";
import { AssetSelector, RemoteConsent } from "./widgets";
import { ChartFrame, DataProvenanceBadge } from "./core";
import { ForecastChart } from "./charts";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { engineById, compatibleModels, LOCAL_MODELS, DEFAULT_MODEL_ID, isLocalModel } from "@/lib/prediction/engines";
import { runPrediction, thresholdBreaches, predictionAssetId, datasetForAsset, type RunOutcome } from "@/lib/prediction/service";
import { evaluatePredictionAlerts, mergeAlerts } from "@/lib/alerts/engine";
import type { Asset, PredictionResult } from "@/lib/schemas";
import { fmt, fmtDate } from "@/lib/util";
import type { LocalMethod } from "@/lib/prediction/local";

/** Run a forecasting engine end-to-end (validate → remote/cached/fallback) and persist the result. */
export function useRunForecast() {
  const ws = useActiveWorkspace();
  const models = useData((s) => s.data.models);
  const predictions = useWs("predictions");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const ctrl = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const run = async (o: { engineId: string; modelId: string; asset: Asset; horizon: number; quantiles: number[]; allowFallback: boolean; fallbackMethod: LocalMethod; remoteConsent: boolean; threshold?: number | null; alertCategory?: string }): Promise<RunOutcome | null> => {
    const dataset = datasetForAsset(o.asset, useData.getState().data.datasets);
    if (!ws || !dataset) { toast("error", "No compatible dataset: this asset has no time-series history. Import measurements in Settings → Data, storage and backup."); return null; }
    ctrl.current = new AbortController();
    setRunning(true);
    try {
      const out = await runPrediction({ workspaceId: ws.id, engineId: o.engineId, modelId: o.modelId, dataset, asset: o.asset, horizon: o.horizon, quantiles: o.quantiles, allowFallback: o.allowFallback, fallbackMethod: o.fallbackMethod, remoteConsent: o.remoteConsent, registry: models, cached: predictions }, ctrl.current.signal);
      upsert("predictions", out.result);
      log("prediction.run", out.result.id, out.result.status === "completed" ? "ok" : "warning", `${o.engineId} ${out.result.modelId} → ${out.result.status} (${out.result.executionSource})`);
      if (o.threshold !== undefined && o.alertCategory) {
        const drafts = evaluatePredictionAlerts(out.result, o.threshold ?? null, o.alertCategory, o.asset.name);
        if (drafts.length) { const s = useData.getState(); s.commit("alerts", mergeAlerts(s.data.alerts, drafts, ws.id).next); }
      }
      toast(out.result.status === "completed" ? "success" : "warning", out.result.status === "completed" ? `Forecast completed (${out.result.executionSource.replace("_", " ")})` : `Prediction ${out.result.status}: ${out.result.error}`);
      return out;
    } catch (e) {
      if (ctrl.current?.signal.aborted) {
        toast("info", "Cancelled locally. If a remote request was already sent, it may still complete on the provider; no result was saved.");
        log("prediction.cancelled", null, "info", o.engineId);
      } else toast("error", e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setRunning(false);
    }
  };
  return { run, running, cancel: () => ctrl.current?.abort() };
}

export function ForecastPanel({ engineId, defaultThreshold, thresholdLabel, alertCategory, assetFilter, sendTo, extra, initialAssetId }: {
  engineId: string; initialAssetId?: string | null; defaultThreshold?: number | null; thresholdLabel?: string; alertCategory?: string; assetFilter?: (a: Asset) => boolean;
  sendTo?: { label: string; href: (p: PredictionResult) => string }; extra?: ReactNode;
}) {
  const engine = engineById(engineId)!;
  const models = useData((s) => s.data.models);
  const prefs = useData((s) => s.preferences);
  const assets = useWs("assets");
  const predictions = useWs("predictions");
  const compatible = compatibleModels(engine, models);
  const datasets = useData((s) => s.data.datasets);
  const hasField = (a: Asset) => { const d = datasetForAsset(a, datasets); return !!d && (d.storageMode !== "inline" || d.records.some((r) => r.assetId === a.id && r[engine.historyField!] != null)); };
  const [assetId, setAssetId] = useState<string | null>(() => initialAssetId ?? assets.filter((a) => a.status !== "archived" && (!assetFilter || assetFilter(a)) && hasField(a)).sort((a, b) => a.name.localeCompare(b.name))[0]?.id ?? null);
  const preferred = prefs.defaultModelId ?? DEFAULT_MODEL_ID;
  const [modelId, setModelId] = useState<string>(isLocalModel(preferred) || compatible.some((m) => m.id === preferred && m.enabled) ? preferred : DEFAULT_MODEL_ID);
  const [horizon, setHorizon] = useState<number | null>(24);
  const [allowFallback, setAllowFallback] = useState(true);
  const [method, setMethod] = useState<LocalMethod>("local-seasonal-naive");
  const [consent, setConsent] = useState(prefs.remoteConsentAcknowledged);
  const [threshold, setThreshold] = useState<number | null>(defaultThreshold ?? null);
  const [last, setLast] = useState<RunOutcome | null>(null);
  const { run, running, cancel } = useRunForecast();
  const asset = assets.find((a) => a.id === assetId) ?? null;
  const prior = useMemo(() => predictions.filter((p) => p.engineId === engineId && (!assetId || predictionAssetId(p) === assetId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [predictions, engineId, assetId]);
  const shown = last?.result ?? null;
  const histTail = (last?.history ?? []).slice(-24 * 7);
  const breaches = shown ? thresholdBreaches(shown.forecast, threshold) : [];
  const hErr = horizon === null || horizon < 1 || horizon > 168 ? "Horizon must be 1–168 hours" : null;
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title={`${engine.id} · ${engine.name}`} description={`Target ${engine.target} (${engine.unit}) · runs in your browser; results are saved locally`}>
        <div className="space-y-3">
          <AssetSelector value={assetId} onChange={setAssetId} filter={assetFilter} id={`fc-asset-${engineId}`} />
          <Field label="Model" htmlFor={`fc-model-${engineId}`} hint="Local models run in the browser. Remote models are listed but cannot run until the server gateway reports them configured.">
            <Select id={`fc-model-${engineId}`} value={modelId} onChange={(e) => setModelId(e.target.value)}>
              <optgroup label="Local statistical (browser)">{LOCAL_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>
              <optgroup label="Remote (Hugging Face via gateway)">{compatible.map((m) => <option key={m.id} value={m.id} disabled={!m.enabled}>{m.id} — {m.enabled ? "enabled" : m.status.replace(/_/g, " ")}</option>)}</optgroup>
            </Select>
          </Field>
          <Field label="Horizon (hours)" htmlFor={`fc-h-${engineId}`} error={hErr}><NumberInput id={`fc-h-${engineId}`} value={horizon} onChange={setHorizon} min={1} max={168} step={1} /></Field>
          {!modelId.startsWith("local-") && (
            <>
              <Checkbox checked={allowFallback} onChange={setAllowFallback} label="Allow explicit statistical fallback if remote is unavailable" />
              {allowFallback && <Field label="Fallback method" htmlFor={`fc-fb-${engineId}`}><Select id={`fc-fb-${engineId}`} value={method} onChange={(e) => setMethod(e.target.value as LocalMethod)}>{LOCAL_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
              {asset && asset.provenance.classification !== "simulated" && <RemoteConsent checked={consent} onChange={setConsent} datasetClass={asset.provenance.classification} />}
            </>
          )}
          <Field label={thresholdLabel ?? `Threshold (${engine.unit})`} htmlFor={`fc-th-${engineId}`}><NumberInput id={`fc-th-${engineId}`} value={threshold} onChange={setThreshold} /></Field>
          {extra}
          <div className="flex gap-2">
            <Button disabled={!asset || !!hErr} loading={running} onClick={async () => { const o = await run({ engineId, modelId, asset: asset!, horizon: horizon!, quantiles: [0.1, 0.5, 0.9], allowFallback, fallbackMethod: method, remoteConsent: consent, threshold, alertCategory }); if (o) setLast(o); }}><Play className="h-4 w-4" />Run forecast</Button>
            {running && <Button variant="outline" onClick={cancel}><Square className="h-4 w-4" />Cancel</Button>}
          </div>
          {!asset && <p className="text-xs text-muted">Select an asset with time-series history.</p>}
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        {shown ? (
          <>
            {last!.notes.map((n) => <Callout key={n} tone={n.includes("NOT") || n.includes("failed") ? "warning" : "info"}>{n}</Callout>)}
            {shown.status === "completed" ? (
              <ChartFrame title={`${engine.name} forecast — ${asset?.name ?? ""}`} description={`Historical (last 7 days) vs predicted ${shown.forecastHorizon} h · ${shown.executionSource.replace("_", " ")} · model ${shown.modelId}@${shown.modelRevision ?? "n/a"}`} classification={["predicted", ...shown.provenance.originClassifications]} height={300}
                table={{ columns: [{ key: "timestamp", header: "Timestamp (UTC)" }, { key: "value", header: "Forecast", unit: engine.unit, align: "right" }, { key: "q10", header: "q0.1", align: "right" }, { key: "q90", header: "q0.9", align: "right" }], rows: shown.forecast.map((p) => ({ timestamp: p.timestamp, value: p.value, q10: p.quantiles["0.1"] ?? null, q90: p.quantiles["0.9"] ?? null })) }}>
                <ForecastChart history={histTail} forecast={shown.forecast} unit={engine.unit} threshold={threshold} historyLabel={`Historical (${shown.provenance.originClassifications.join("/")})`} forecastLabel={`Forecast (${shown.executionSource.replace("_", " ")})`} />
              </ChartFrame>
            ) : <Callout tone="warning" title={`Prediction ${shown.status}`}>{shown.error}</Callout>}
            {shown.status === "completed" && (
              <Card title="Threshold assessment" description="Deterministic comparison of point forecast to threshold — not a calibrated probability.">
                <KV cols={3} items={[["Threshold", fmt(threshold, 2, engine.unit)], ["Breaching steps", `${breaches.length} / ${shown.forecast.length}`], ["First breach", breaches[0] ? `${breaches[0].slice(0, 16)}Z` : "none"], ["Dataset hash", <span key="h" className="num text-xs">{shown.datasetHash}</span>], ["Model revision", shown.modelRevision ?? "—"], ["Generated", fmtDate(shown.generatedAt)]]} />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link to={`/forecast?tab=prediction-detail&id=${shown.id}`}><Button size="sm" variant="outline">Open in Forecast page</Button></Link>
                  {sendTo && <Link to={sendTo.href(shown)}><Button size="sm">{sendTo.label}</Button></Link>}
                </div>
              </Card>
            )}
          </>
        ) : (
          <Card title="Previous runs" description="Saved forecasts for this engine">
            {prior.length ? (
              <ul className="divide-y divide-line text-sm">{prior.slice(0, 6).map((p) => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{fmtDate(p.createdAt)} · {p.modelId}</span><span className="flex items-center gap-2"><Badge tone={p.status === "completed" ? "success" : "warning"}>{p.status}</Badge><DataProvenanceBadge classification={p.provenance.classification} /><Link className="text-xs text-spectrum underline" to={`/forecast?tab=prediction-detail&id=${p.id}`}>open</Link></span></li>)}</ul>
            ) : <p className="text-sm text-muted">No forecasts yet. Select an asset and run.</p>}
          </Card>
        )}
      </div>
    </div>
  );
}

/** For classification/regression engines without a configured model: explicit unavailability + labeled threshold assessment. */