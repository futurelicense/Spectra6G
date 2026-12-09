import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Papa from "papaparse";
import { Download, RefreshCw, RotateCcw, Trash2, Upload } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab, useGatewayStatus, OptimizationWeights } from "@/components/shared/widgets";
import { DataTable, EmptyState, MetricCard, DataProvenanceBadge } from "@/components/shared/core";
import { Badge, Button, Callout, Card, Dialog, Field, Input, KV, NumberInput, Progress, Select, Tabs } from "@/components/ui";
import { DEFAULT_PREFERENCES, useActiveWorkspace, useData, useWs } from "@/store/data";
import { estimateStorage, evictCache, BUDGET_BYTES, SCHEMA_VERSION, readValue, type AppMeta } from "@/lib/storage/storage";
import { buildBackup, WORKSPACE_COLLECTIONS } from "@/lib/storage/backup";
import { DEFAULT_MODELS, DEFAULT_MODEL_ID, ENGINES, LOCAL_MODELS } from "@/lib/prediction/engines";
import { DEFAULT_THRESHOLDS } from "@/lib/alerts/engine";
import { NORMALIZATION_DEFAULTS, normalizeWeights, COMPUTATION_VERSION } from "@/lib/compute/formulas";
import { OPTIMIZATION_VERSION } from "@/lib/optimization/engine";
import { SIMULATION_VERSION } from "@/lib/simulation/engine";
import type { Dataset, Preferences } from "@/lib/schemas";
import { downloadBlob, fmt, fmtDate, hashObject, newId, nowIso, provenance } from "@/lib/util";
import { RestorePanel } from "./WorkspaceImport";
import { WifiImport } from "@/components/shared/WifiImport";
import { MODE_LABELS } from "@/lib/modes";

type Tab = "general" | "models" | "data" | "activity" | "predictive-models" | "data-management" | "storage" | "optimization-and-methodology" | "backup-and-restore" | "activity-and-about";
type Group = "general" | "data" | "models" | "activity";
/** Older tab ids (from links) map onto the four sections. */
const GROUP_OF: Record<Tab, Group> = { general: "general", "optimization-and-methodology": "general", models: "models", "predictive-models": "models", data: "data", "data-management": "data", storage: "data", "backup-and-restore": "data", activity: "activity", "activity-and-about": "activity" };
const APP_VERSION = "2.0.0";

export default function Settings() {
  const [tab, setTab] = useTab<Tab>("general");
  const group = GROUP_OF[tab] ?? "general";
  return (
    <PageContainer>
      <PageHeader moduleId="M20" title="Settings" description="Preferences, defaults, local data, models, backup and activity. Secrets live only on the server gateway and never in the browser." />
      <Tabs label="Settings" value={group} onChange={(g) => setTab(g)} tabs={[
        { id: "general", label: "General and defaults" }, { id: "data", label: "Data, storage and backup" }, { id: "models", label: "Models" }, { id: "activity", label: "Activity and about" },
      ]} />
      <div role="tabpanel" id={`panel-${group}`} aria-labelledby={`tab-${group}`} className="space-y-8">
        {group === "general" && <><General /><Methodology /></>}
        {group === "data" && <><Storage /><WifiImport /><DataManagement /><Backup /></>}
        {group === "models" && <Models />}
        {group === "activity" && <Activity />}
      </div>
    </PageContainer>
  );
}

function General() {
  const prefs = useData((s) => s.preferences);
  const setPreferences = useData((s) => s.setPreferences);
  const ws = useActiveWorkspace();
  const regions = useWs("regions");
  const upsert = useData((s) => s.upsert);
  const deleteWorkspace = useData((s) => s.deleteWorkspace);
  const resetDemo = useData((s) => s.resetDemo);
  const toast = useData((s) => s.toast);
  const [d, setD] = useState<Preferences>(prefs);
  const [wsName, setWsName] = useState(ws?.name ?? "");
  const [confirm, setConfirm] = useState<"delete" | "reset" | null>(null);
  const [typed, setTyped] = useState("");
  const isDemo = !!ws && useData.getState().data.datasets.some((x) => x.workspaceId === ws.id && x.storageMode === "seeded_fixture");
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Preferences">
        <div className="space-y-3">
          <Field label="Theme" htmlFor="g-theme"><Select id="g-theme" value={d.theme} onChange={(e) => setD({ ...d, theme: e.target.value as Preferences["theme"] })}><option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option></Select></Field>
          <Field label="Units" htmlFor="g-units"><Select id="g-units" value={d.units} onChange={(e) => setD({ ...d, units: e.target.value as Preferences["units"] })}><option value="si">SI</option><option value="si_with_imperial_temperature">SI with °F display</option></Select></Field>
          <Field label="Default region" htmlFor="g-reg"><Select id="g-reg" value={d.defaultRegionId ?? ""} onChange={(e) => setD({ ...d, defaultRegionId: e.target.value || null })}><option value="">All regions</option>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-spectrum" checked={d.reducedMotion} onChange={(e) => setD({ ...d, reducedMotion: e.target.checked })} />Reduce motion</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-spectrum" checked={d.remoteConsentAcknowledged} onChange={(e) => setD({ ...d, remoteConsentAcknowledged: e.target.checked })} />Remember remote-inference data-transfer acknowledgement (still shown per request)</label>
          <div className="flex gap-2"><Button onClick={() => { setPreferences(d); toast("success", "Preferences saved"); }}>Save</Button><Button variant="ghost" onClick={() => setD({ ...DEFAULT_PREFERENCES, scenarioScopes: (prefs as { scenarioScopes?: unknown }).scenarioScopes } as Preferences)}>Restore defaults</Button></div>
        </div>
      </Card>
      <Card title="Workspace">
        {!ws ? <EmptyState title="No active workspace" action={<Link to="/workspace/new"><Button>Create workspace</Button></Link>} /> : (
          <div className="space-y-3">
            <Field label="Name" htmlFor="g-wsn"><Input id="g-wsn" value={wsName} onChange={(e) => setWsName(e.target.value)} /></Field>
            <Button size="sm" variant="outline" disabled={!wsName.trim()} onClick={() => upsert("workspaces", { ...ws, name: wsName.trim(), updatedAt: nowIso(), revision: ws.revision + 1 })}>Rename</Button>
            <KV cols={1} items={[["Objective", ws.researchObjective], ["Mode", MODE_LABELS[ws.mode]], ["Regions", ws.regionIds.join(", ")], ["Created", fmtDate(ws.createdAt)]]} />
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              {isDemo && <Button size="sm" variant="outline" onClick={() => { setConfirm("reset"); setTyped(""); }}><RotateCcw className="h-4 w-4" />Reset demo data</Button>}
              <Button size="sm" variant="danger" onClick={() => { setConfirm("delete"); setTyped(""); }}><Trash2 className="h-4 w-4" />Delete workspace</Button>
            </div>
          </div>
        )}
      </Card>
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} size="sm" title={confirm === "delete" ? "Delete workspace?" : "Reset demo data?"}
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" disabled={confirm === "delete" && typed !== ws?.name} onClick={() => { if (!ws) return; if (confirm === "delete") deleteWorkspace(ws.id); else resetDemo(ws.id); setConfirm(null); }}>{confirm === "delete" ? "Delete permanently" : "Reset fixture"}</Button></>}>
        {confirm === "delete" ? <><p className="text-sm">All records of this workspace are removed from this browser. Export a backup first.</p><Field label={`Type the workspace name (${ws?.name})`} htmlFor="g-del" className="mt-3"><Input id="g-del" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field></>
          : <p className="text-sm">Regenerates the demo fixture (assets, dataset, authorizations, hazards) from seed {2048}. Predictions, optimizations, simulations, reports and validations are preserved.</p>}
      </Dialog>
    </div>
  );
}

function Models() {
  const models = useData((s) => s.data.models);
  const gw = useGatewayStatus();
  const prefs = useData((s) => s.preferences);
  const setPreferences = useData((s) => s.setPreferences);
  const list = models.length ? models : DEFAULT_MODELS;
  return (
    <div className="space-y-4">
      {gw.data?.state === "online"
        ? <Callout tone="info">Gateway online. Remote models are enabled only when the gateway reports a configured endpoint; refresh their status in <Link className="underline" to="/forecast?tab=model-registry">Forecast → Model registry</Link>.</Callout>
        : <Callout tone="success">Local mode: forecasts run in your browser with the statistical models below, and every result is saved to this browser's localStorage. Remote models are optional and need the server gateway.</Callout>}
      <DataTable caption="Local models" rows={LOCAL_MODELS.map((m) => ({ ...m, id: m.id }))} columns={[
        { key: "name", header: "Model" }, { key: "where", header: "Runs in", value: () => "browser" }, { key: "status", header: "Status", render: () => <Badge tone="success">ready</Badge> },
        { key: "revision", header: "Revision" }, { key: "compat", header: "Compatible engines", value: () => ENGINES.map((e) => e.id).join(", ") },
      ]} />
      <DataTable caption="Remote models (optional)" rows={list} columns={[
        { key: "id", header: "Model" }, { key: "repository", header: "Repository", value: (m) => m.repository ?? "—" }, { key: "task", header: "Task", value: (m) => m.task.replace(/_/g, " ") },
        { key: "status", header: "Status", render: (m) => <Badge tone={m.enabled ? "success" : "warning"}>{m.status.replace(/_/g, " ")}</Badge> }, { key: "revision", header: "Revision", value: (m) => m.revision ?? "—" },
        { key: "compat", header: "Compatible engines", value: (m) => ENGINES.filter((e) => (m.task === "time_series_forecasting" ? e.task === "forecast" : e.defaultModel === m.id)).map((e) => e.id).join(", ") },
      ]} />
      <Card title="Default forecasting model">
        <Select aria-label="Default model" value={LOCAL_MODELS.some((m) => m.id === prefs.defaultModelId) || list.some((m) => m.id === prefs.defaultModelId && m.enabled) ? prefs.defaultModelId : DEFAULT_MODEL_ID} onChange={(e) => setPreferences({ defaultModelId: e.target.value })} className="max-w-sm">
          {LOCAL_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name} (browser)</option>)}
          {list.filter((m) => m.task === "time_series_forecasting").map((m) => <option key={m.id} value={m.id} disabled={!m.enabled}>{m.id}{m.enabled ? " (remote)" : " (not configured)"}</option>)}
        </Select>
        <p className="mt-2 text-xs text-muted">Preselected on the Forecast page. A remote default that is not configured is skipped in favor of the local model.</p>
      </Card>
    </div>
  );
}

const TS_FIELDS = ["trafficMbps", "utilizationPercent", "powerKw", "generationKw", "temperatureC", "availabilityPercent", "sinrDb", "latencyMs"] as const;

function DataManagement() {
  const ws = useActiveWorkspace()!;
  const datasets = useWs("datasets");
  const assets = useWs("assets");
  const upsert = useData((s) => s.upsert);
  const remove = useData((s) => s.remove);
  const log = useData((s) => s.log);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [cols, setCols] = useState<string[]>([]);
  const [map, setMap] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [del, setDel] = useState<Dataset | null>(null);
  const onFile = async (f?: File) => {
    setErr(null); if (!f) return;
    if (f.size > 1.5 * 1024 * 1024) { setErr("File exceeds 1.5 MB (local storage budget is 3 MB). Aggregate or split the file."); return; }
    if (!/\.csv$/i.test(f.name)) { setErr("Only CSV time-series files are accepted here."); return; }
    const res = Papa.parse<Record<string, string>>(await f.text(), { header: true, skipEmptyLines: true, dynamicTyping: false });
    if (!res.data.length) { setErr(res.errors[0]?.message ?? "No rows"); return; }
    const c = Object.keys(res.data[0]);
    setRows(res.data.slice(0, 20000)); setCols(c); setName(f.name.replace(/\.csv$/i, ""));
    const auto: Record<string, string> = {};
    for (const k of ["timestamp", "assetId", ...TS_FIELDS]) { const hit = c.find((x) => x.toLowerCase() === k.toLowerCase()); if (hit) auto[k] = hit; }
    setMap(auto);
  };
  const report = useMemo(() => {
    if (!rows.length || !map.timestamp || !map.assetId) return null;
    const ids = new Set(assets.map((a) => a.id));
    const recs: Record<string, unknown>[] = [];
    let badTs = 0, unknownAsset = 0, dup = 0, nonNumeric = 0;
    const seen = new Set<string>();
    for (const r of rows) {
      const t = Date.parse(r[map.timestamp]);
      if (!Number.isFinite(t)) { badTs++; continue; }
      const aid = String(r[map.assetId] ?? "").trim();
      if (!ids.has(aid)) { unknownAsset++; continue; }
      const key = `${aid}|${t}`; if (seen.has(key)) { dup++; continue; } seen.add(key);
      const rec: Record<string, unknown> = { timestamp: new Date(t).toISOString(), assetId: aid };
      for (const f of TS_FIELDS) { const col = map[f]; if (!col) { rec[f] = null; continue; } const raw = (r[col] ?? "").trim(); const v = raw === "" ? null : Number(raw); if (v !== null && !Number.isFinite(v)) nonNumeric++; rec[f] = v !== null && Number.isFinite(v) ? v : null; }
      recs.push(rec);
    }
    recs.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    const missing = Object.fromEntries(TS_FIELDS.map((f) => [f, recs.filter((x) => x[f] === null).length]));
    return { recs, badTs, unknownAsset, dup, nonNumeric, missing, bytes: JSON.stringify(recs).length * 2 };
  }, [rows, map, assets]);
  const est = estimateStorage();
  const tooBig = report ? est.totalBytes + report.bytes > BUDGET_BYTES : false;
  const importDs = () => {
    if (!report || !report.recs.length || tooBig) return;
    const ts = nowIso();
    const ds: Dataset = { id: newId("ds"), workspaceId: ws.id, createdAt: ts, updatedAt: ts, revision: 1, name: name || "Imported time series", kind: "timeseries", fields: [{ name: "timestamp", type: "datetime", unit: "UTC" }, { name: "assetId", type: "string" }, ...TS_FIELDS.filter((f) => map[f]).map((f) => ({ name: f, type: "number" }))], rowCount: report.recs.length, contentHash: hashObject(report.recs), storageMode: "inline", records: report.recs, fixtureSeed: null, provenance: provenance({ classification: "observed", sourceId: "file-import", sourceReference: `${name}.csv`, assumptions: ["Classified observed by importer; verify measurement provenance"] }) };
    if (upsert("datasets", ds)) { log("dataset.imported", ds.id, "ok", `${ds.rowCount} rows`); setRows([]); setCols([]); }
  };
  return (
    <div className="space-y-5">
      <Card title="Dataset registry">
        <DataTable caption="Datasets" rows={datasets} empty="No datasets." columns={[
          { key: "name", header: "Name" }, { key: "kind", header: "Kind" }, { key: "storageMode", header: "Storage", value: (d) => d.storageMode.replace(/_/g, " ") }, { key: "rowCount", header: "Rows", align: "right" },
          { key: "contentHash", header: "Hash", render: (d) => <span className="num text-xs">{d.contentHash}</span> }, { key: "cls", header: "Class", render: (d) => <DataProvenanceBadge classification={d.provenance.classification} /> },
          { key: "a", header: "", render: (d) => <span className="flex gap-1">
            {d.storageMode === "inline" && <Button size="icon" variant="ghost" aria-label={`Export ${d.name}`} onClick={() => downloadBlob(Papa.unparse(d.records.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v])))), `${d.name}.csv`, "text/csv")}><Download className="h-4 w-4" /></Button>}
            {d.storageMode !== "seeded_fixture" && <Button size="icon" variant="ghost" aria-label={`Delete ${d.name}`} onClick={() => setDel(d)}><Trash2 className="h-4 w-4" /></Button>}
          </span> },
        ]} />
      </Card>
      <Card title="Import time-series measurements (CSV)" description="Columns: timestamp (ISO 8601), assetId (existing asset ID) and any of the metric fields. Values are parsed as data only; no HTML or formulas are executed.">
        <input type="file" accept=".csv,text/csv" aria-label="Time-series CSV" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
        {err && <Callout tone="critical" className="mt-3">{err}</Callout>}
        {cols.length > 0 && (
          <div className="mt-4 space-y-4">
            <Field label="Dataset name" htmlFor="dm-name"><Input id="dm-name" value={name} onChange={(e) => setName(e.target.value)} className="max-w-sm" /></Field>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {["timestamp", "assetId", ...TS_FIELDS].map((k) => <Field key={k} label={`${k}${k === "timestamp" || k === "assetId" ? " *" : ""}`} htmlFor={`dm-${k}`}><Select id={`dm-${k}`} value={map[k] ?? ""} onChange={(e) => setMap({ ...map, [k]: e.target.value })}><option value="">— not mapped —</option>{cols.map((c) => <option key={c} value={c}>{c}</option>)}</Select></Field>)}
            </div>
            {report ? (
              <>
                <h3 className="text-sm font-semibold">Quality report</h3>
                <KV cols={3} items={[["Rows read", rows.length], ["Valid rows", report.recs.length], ["Invalid timestamps", report.badTs], ["Unknown asset IDs", report.unknownAsset], ["Duplicate (asset, time)", report.dup], ["Non-numeric values → null", report.nonNumeric], ...Object.entries(report.missing).filter(([f]) => map[f]).map(([f, n]) => [`Missing ${f}`, n] as [string, number]), ["Estimated size", `${fmt(report.bytes / 1024, 0)} KB`]]} />
                {tooBig && <Callout tone="critical">Import would exceed the 3 MB local storage budget. Aggregate (e.g. hourly) or reduce the date range.</Callout>}
                <Button disabled={!report.recs.length || tooBig} onClick={importDs}><Upload className="h-4 w-4" />Import {report.recs.length} rows</Button>
              </>
            ) : <p className="text-sm text-muted">Map timestamp and assetId to validate.</p>}
          </div>
        )}
      </Card>
      <Dialog open={!!del} onClose={() => setDel(null)} size="sm" title={`Delete dataset ${del?.name}?`} footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button><Button variant="danger" onClick={() => { remove("datasets", [del!.id]); setDel(null); }}>Delete</Button></>}><p className="text-sm">Predictions referencing it keep their stored dataset hash but cannot regenerate history.</p></Dialog>
    </div>
  );
}

function Storage() {
  const toast = useData((s) => s.toast);
  const reload = useData((s) => s.reload);
  const [n, setN] = useState(0);
  const est = useMemo(() => estimateStorage(), [n]); // eslint-disable-line react-hooks/exhaustive-deps
  const cacheEntries = est.byCollection.find((c) => c.name === "apiCache");
  const evict = (expiredOnly: boolean) => { const r = evictCache({ expiredOnly }); toast("success", `Evicted ${r} cache entr${r === 1 ? "y" : "ies"}`); reload(); setN(n + 1); };
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Used (estimate)" value={est.totalBytes / 1024} unit="KB" digits={0} tone={est.warning ? "critical" : "nav"} hint={`budget ${fmt(BUDGET_BYTES / 1024 / 1024, 1)} MB · warning at 80%`} />
        <MetricCard label="Budget used" value={est.fraction * 100} unit="%" digits={1} tone={est.warning ? "critical" : "resilience"} />
        <MetricCard label="Regenerable cache" value={(cacheEntries?.bytes ?? 0) / 1024} unit="KB" digits={1} tone="energy" hint={`${cacheEntries?.records ?? 0} entries`} />
      </div>
      <Progress value={Math.min(100, est.fraction * 100)} label="Local storage budget" />
      {est.warning && <Callout tone="critical">Storage above 80% of budget. Evict cache first, then export a backup and remove old research records.</Callout>}
      <Card title="Cleanup" description="Cache is evicted before any research record. Research records are never removed automatically.">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => evict(true)}>Evict expired cache</Button>
          <Button size="sm" variant="outline" onClick={() => evict(false)}>Evict all cache</Button>
          <Link to="/settings?tab=data"><Button size="sm" variant="outline">Backup / restore</Button></Link>
          <Button size="sm" variant="ghost" onClick={() => setN(n + 1)}><RefreshCw className="h-4 w-4" />Recalculate</Button>
        </div>
      </Card>
      <Card title="Collection breakdown">
        <DataTable caption="Storage by collection" rows={est.byCollection.map((c) => ({ ...c, id: c.name }))} dense pageSize={30} columns={[{ key: "name", header: "Collection" }, { key: "records", header: "Records", align: "right" }, { key: "kb", header: "Size", unit: "KB", align: "right", value: (c) => Number((c.bytes / 1024).toFixed(1)) }, { key: "retention", header: "Retention" }]} />
        <p className="mt-2 text-xs text-muted">Extension collection <span className="num">constraints</span> stores ConstraintSet records (see README).</p>
      </Card>
    </div>
  );
}

function Methodology() {
  const prefs = useData((s) => s.preferences);
  const setPreferences = useData((s) => s.setPreferences);
  const ws = useActiveWorkspace();
  const upsert = useData((s) => s.upsert);
  const toast = useData((s) => s.toast);
  const evaluateAlerts = useData((s) => s.evaluateAlerts);
  const [w, setW] = useState(prefs.defaultWeights);
  const [th, setTh] = useState<Record<string, number>>({ ...DEFAULT_THRESHOLDS, ...(prefs.alertThresholds ?? {}) });
  const norm = { ...NORMALIZATION_DEFAULTS, ...((prefs.normalization as typeof NORMALIZATION_DEFAULTS | undefined) ?? {}) };
  const [n, setN] = useState(norm);
  let wErr: string | null = null;
  try { normalizeWeights(w); } catch (e) { wErr = e instanceof Error ? e.message : String(e); }
  const thErr = Object.entries(th).filter(([, v]) => !Number.isFinite(v)).map(([k]) => k);
  const normErr = (["spectrumEfficiency", "sinr", "energyEfficiency", "energyIntensity"] as const).filter((k) => !((n[k] as { upper: number; lower: number }).upper > (n[k] as { upper: number; lower: number }).lower));
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Default strategic weights">
        <OptimizationWeights value={w} onChange={setW} />
        {wErr && <Callout tone="critical" className="mt-2">{wErr}</Callout>}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" disabled={!!wErr} onClick={() => { setPreferences({ defaultWeights: normalizeWeights(w) }); toast("success", "Default weights saved"); }}>Save as default</Button>
          {ws && <Button size="sm" variant="outline" disabled={!!wErr} onClick={() => upsert("workspaces", { ...ws, weights: normalizeWeights(w), updatedAt: nowIso(), revision: ws.revision + 1 })}>Apply to current workspace</Button>}
        </div>
      </Card>
      <Card title="Normalization rules" description="Lower/upper bounds used by NORM in SEI and EEI">
        <div className="grid grid-cols-2 gap-3">
          {(["spectrumEfficiency", "sinr", "energyEfficiency", "energyIntensity"] as const).map((k) => (
            <div key={k} className="col-span-2 grid grid-cols-2 gap-2">
              <Field label={`${k} lower`} htmlFor={`n-${k}-l`}><NumberInput id={`n-${k}-l`} value={(n[k] as { lower: number }).lower} onChange={(v) => setN({ ...n, [k]: { ...(n[k] as object), lower: v ?? 0 } })} /></Field>
              <Field label={`${k} upper`} htmlFor={`n-${k}-u`}><NumberInput id={`n-${k}-u`} value={(n[k] as { upper: number }).upper} onChange={(v) => setN({ ...n, [k]: { ...(n[k] as object), upper: v ?? 0 } })} /></Field>
            </div>
          ))}
        </div>
        {normErr.length > 0 && <Callout tone="critical" className="mt-2">Upper must exceed lower: {normErr.join(", ")}</Callout>}
        <div className="mt-3 flex gap-2"><Button size="sm" disabled={normErr.length > 0} onClick={() => { setPreferences({ normalization: n }); toast("info", "Saved. Index computation uses documented defaults in this version; saved bounds are recorded for reports."); }}>Save</Button><Button size="sm" variant="ghost" onClick={() => setN(NORMALIZATION_DEFAULTS)}>Defaults</Button></div>
      </Card>
      <Card title="Alert threshold editor" className="lg:col-span-2">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Object.keys(DEFAULT_THRESHOLDS).map((k) => <Field key={k} label={k} htmlFor={`th-${k}`}><NumberInput id={`th-${k}`} value={th[k]} onChange={(v) => setTh({ ...th, [k]: v ?? NaN })} /></Field>)}
        </div>
        {thErr.length > 0 && <Callout tone="critical" className="mt-2">Invalid: {thErr.join(", ")}</Callout>}
        <div className="mt-3 flex gap-2"><Button size="sm" disabled={thErr.length > 0} onClick={() => { setPreferences({ alertThresholds: th }); const added = evaluateAlerts(); toast("success", `Thresholds saved; ${added} new alert(s)`); }}>Save and re-evaluate</Button><Button size="sm" variant="ghost" onClick={() => setTh({ ...DEFAULT_THRESHOLDS })}>Defaults</Button></div>
      </Card>
      <Card title="Data limitations" className="lg:col-span-2">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Demo fixture data are synthetic; locations, coefficients and failure probabilities do not represent real sites or calibrated risk.</li>
          <li>Engineering coefficients (PA efficiency, sectors, capex per day) are research assumptions requiring review.</li>
          <li>No provider adapter is verified in this deployment; licenses, hazards and prices must be imported with documented sources.</li>
        </ul>
        <Link to="/help?view=methodology" className="mt-2 inline-block text-sm text-spectrum underline">Full methodology</Link>
      </Card>
    </div>
  );
}

function Backup() {
  const ws = useActiveWorkspace();
  const data = useData((s) => s.data);
  const log = useData((s) => s.log);
  const exportBackup = () => {
    if (!ws) return;
    const b = buildBackup(ws, Object.fromEntries(WORKSPACE_COLLECTIONS.map((c) => [c, data[c as keyof typeof data] as unknown as Record<string, unknown>[]])) as never);
    const text = JSON.stringify(b, null, 2);
    downloadBlob(text, `spectra6g-backup-${ws.name.toLowerCase().replace(/\W+/g, "-")}-${nowIso().slice(0, 10)}.json`, "application/json");
    log("backup.exported", ws.id, "ok", `${fmt(text.length / 1024, 0)} KB`);
  };
  const counts = ws ? WORKSPACE_COLLECTIONS.map((c) => ({ id: c, c, n: (data[c as keyof typeof data] as { workspaceId?: string }[]).filter((r) => r.workspaceId === ws.id).length })) : [];
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card title="Export workspace" description="Portable JSON with every workspace collection, dataset hashes and fixture seeds. Secrets are never included.">
        {ws ? <>
          <DataTable caption="Backup contents" rows={counts} dense pageSize={30} columns={[{ key: "c", header: "Collection" }, { key: "n", header: "Records", align: "right" }]} />
          <Button className="mt-3" onClick={exportBackup}><Download className="h-4 w-4" />Export backup</Button>
        </> : <EmptyState title="No active workspace" />}
      </Card>
      <Card title="Import backup" description="Validated against schemas; conflicts can be renamed (new IDs, references remapped) or merged.">
        <RestorePanel />
      </Card>
    </div>
  );
}

function Activity() {
  const activity = useWs("activity");
  const commit = useData((s) => s.commit);
  const ws = useActiveWorkspace();
  const [status, setStatus] = useState("all");
  const [confirm, setConfirm] = useState(false);
  const meta = readValue<AppMeta | null>("app", null);
  const rows = activity.filter((a) => status === "all" || a.status === status).slice().sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title="Local activity" className="xl:col-span-2" actions={<>
        <Select aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 w-32"><option value="all">All</option><option value="ok">OK</option><option value="info">Info</option><option value="warning">Warning</option><option value="error">Error</option></Select>
        <ExportButton title="Activity log" filename="spectra6g-activity" classifications={["observed"]} sources={["Local activity log"]} tables={[{ title: "Activity", columns: [{ key: "timestamp", label: "Timestamp" }, { key: "event", label: "Event" }, { key: "status", label: "Status" }, { key: "entityId", label: "Entity" }, { key: "details", label: "Details" }], rows }]} />
        <Button size="sm" variant="danger" onClick={() => setConfirm(true)}><Trash2 className="h-4 w-4" />Clear logs</Button>
      </>}>
        <DataTable caption="Activity" rows={rows} dense searchable pageSize={20} empty="No activity." columns={[{ key: "timestamp", header: "When", value: (a) => fmtDate(a.timestamp) }, { key: "event", header: "Event" }, { key: "status", header: "Status", render: (a) => <Badge tone={a.status === "ok" ? "success" : a.status === "error" ? "critical" : a.status === "warning" ? "warning" : "neutral"}>{a.status}</Badge> }, { key: "details", header: "Details" }]} />
      </Card>
      <Card title="About">
        <KV cols={1} items={[["Application", `SPECTRA-6G Intelligence Platform ${APP_VERSION}`], ["Storage schema", `v${SCHEMA_VERSION}`], ["Last migration", meta?.lastMigration ?? "none"], ["Installed", fmtDate(meta?.installedAt ?? null)], ["Computation", COMPUTATION_VERSION], ["Optimization", OPTIMIZATION_VERSION], ["Simulation", SIMULATION_VERSION]]} />
        <p className="mt-3 text-xs text-muted">Research and advisory simulation platform. Not an operational network control system; no commands are sent to equipment.</p>
        <div className="mt-3 flex flex-col gap-1 text-sm"><Link className="text-spectrum underline" to="/help">Documentation</Link><Link className="text-spectrum underline" to="/help?view=methodology">Methodology</Link><Link className="text-spectrum underline" to="/help?view=feedback">Feedback</Link></div>
      </Card>
      <Dialog open={confirm} onClose={() => setConfirm(false)} size="sm" title="Clear activity logs?" footer={<><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button><Button variant="danger" onClick={() => { commit("activity", useData.getState().data.activity.filter((a) => a.workspaceId !== ws?.id)); setConfirm(false); }}>Clear</Button></>}><p className="text-sm">Removes this workspace's local activity log. Research records are unaffected.</p></Dialog>
    </div>
  );
}
