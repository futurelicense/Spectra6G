import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Download, FileJson, FileSpreadsheet, FileText, Lightbulb, Sheet } from "lucide-react";
import { Badge, Button, Callout, Dialog, Drawer, Field, Select, Slider, Checkbox } from "@/components/ui";
import { DataProvenanceBadge, EmptyState } from "./core";
import { gateway, GatewayRequestError } from "@/lib/gateway";
import { FORMULA_REGISTRY, NORMALIZATION_DEFAULTS, normalizeWeights, COMPUTATION_VERSION, type Weights } from "@/lib/compute/formulas";
import { exportCsv, exportJson, exportPdf, exportXlsx, type ExportMeta, type ExportTable, type PdfSection } from "@/lib/export/exporters";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import type { Alert, Asset, Classification } from "@/lib/schemas";
import { RECOMMENDED_ACTIONS } from "@/lib/alerts/engine";
import { cn, fmt } from "@/lib/util";
import { NAV_ITEMS } from "@/app/nav";
import { useEmbedded } from "@/components/layout/embedded";

/* ---------- tab state in URL (?tab=) ---------- */
export function useTab<T extends string>(fallback: T): [T, (t: T) => void] {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get("tab") as T) ?? fallback;
  return [tab, (t: T) => { const n = new URLSearchParams(sp); if (t === fallback) n.delete("tab"); else n.set("tab", t); setSp(n, { replace: true }); }];
}

/* ---------- Page header: breadcrumb, title, description, actions ---------- */
export function PageHeader({ moduleId, title, description, actions, children }: { moduleId?: string; title: string; description: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const item = NAV_ITEMS.find((n) => n.moduleId === moduleId);
  const [methodOpen, setMethodOpen] = useState(false);
  const embedded = useEmbedded();
  if (embedded) return actions || children ? <div className="space-y-3">{actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}{children}</div> : null;
  return (
    <div className="space-y-3">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted">
        <Link to="/dashboard" className="hover:text-fg">SPECTRA-6G</Link>
        {item && <><ChevronRight className="h-3 w-3" aria-hidden /><span>{item.group}</span></>}
        <ChevronRight className="h-3 w-3" aria-hidden /><span aria-current="page" className="text-fg">{title}</span>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
                        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          </div>
          <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <Button variant="ghost" size="sm" onClick={() => setMethodOpen(true)}><BookOpen className="h-4 w-4" />Methodology</Button>
        </div>
      </div>
      {children}
      <MethodologyDrawer open={methodOpen} onClose={() => setMethodOpen(false)} />
    </div>
  );
}

/* ---------- Methodology drawer ---------- */
export function MethodologyDrawer({ open, onClose, extra }: { open: boolean; onClose: () => void; extra?: ReactNode }) {
  return (
    <Drawer open={open} onClose={onClose} title={`Methodology · computation ${COMPUTATION_VERSION}`} width="max-w-2xl">
      <div className="space-y-4">
        <Callout tone="warning" title="Research assumptions require review">Normalization references, default weights and engineering coefficients are illustrative, editable research assumptions — not validated industry constants.</Callout>
        {extra}
        <div>
          <h3 className="mb-2 text-sm font-semibold">Formula registry</h3>
          <div className="space-y-2">
            {FORMULA_REGISTRY.map((f) => (
              <div key={f.id} className="rounded-lg border border-line p-2.5">
                <div className="flex items-center justify-between"><span className="num text-xs font-semibold">{f.id}</span><span className="text-[11px] text-muted">{f.unit}</span></div>
                <p className="num mt-1 text-[13px]">{f.expression}</p>
                <p className="mt-1 text-[11px] text-muted">Guards: {f.guards}</p>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Normalization defaults</h3>
          <pre className="overflow-x-auto rounded-lg bg-subtle p-3 text-[11px]">{JSON.stringify(NORMALIZATION_DEFAULTS, null, 2)}</pre>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-[13px] text-muted">
          <li>SI units internally; conversions at boundaries (dBm→W via 10^((dBm−30)/10)).</li>
          <li>Missing values and zero denominators yield null with a reason — never zero.</li>
          <li>Raw values stored unrounded; rounding for display only.</li>
          <li>Portfolio efficiencies use ratios of sums, not means of ratios.</li>
        </ul>
        <Link to="/help?view=methodology" className="text-sm font-medium text-spectrum hover:underline" onClick={onClose}>Open full methodology page →</Link>
      </div>
    </Drawer>
  );
}

/* ---------- Export dialog ---------- */
export function ExportDialog({ open, onClose, title, tables, sections, classifications, sources, jsonData, filename, assumptions, limitations }: {
  open: boolean; onClose: () => void; title: string; tables: ExportTable[]; sections?: PdfSection[]; classifications: Classification[]; sources: string[];
  jsonData?: unknown; filename: string; assumptions?: string[]; limitations?: string[];
}) {
  const ws = useActiveWorkspace();
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);
  const meta: ExportMeta = { title, workspace: ws?.name ?? "—", classifications: Array.from(new Set(classifications)), sources, assumptions, limitations: limitations ?? ["Research and advisory simulation; no live radio control or regulatory certification."], methodVersions: { computation: COMPUTATION_VERSION } };
  const rowCount = tables.reduce((a, t) => a + t.rows.length, 0);
  const run = async (fmtName: string, fn: () => Promise<void> | void) => {
    setBusy(fmtName);
    try {
      await fn();
      log("export", null, "ok", `${title} → ${fmtName} (${rowCount} rows)`);
      toast("success", `Exported ${fmtName.toUpperCase()}`);
    } catch (e) {
      toast("error", `Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const fname = `${filename}-${new Date().toISOString().slice(0, 10)}`;
  return (
    <Dialog open={open} onClose={onClose} title={`Export — ${title}`} description={<span className="inline-flex flex-wrap items-center gap-2">{rowCount.toLocaleString()} rows · <DataProvenanceBadge classification={meta.classifications as Classification[]} /></span>}>
      <p className="mb-3 text-sm text-muted">Every export includes data classifications, sources, units and method versions. Spreadsheet text is sanitized against formula injection.</p>
      {rowCount === 0 && <Callout tone="warning">Nothing to export with the current filters.</Callout>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={!rowCount} loading={busy === "csv"} onClick={() => run("csv", () => exportCsv(tables[0], meta, fname))}><Sheet className="h-4 w-4" />CSV</Button>
        <Button variant="outline" disabled={!rowCount} loading={busy === "xlsx"} onClick={() => run("xlsx", () => exportXlsx(tables, meta, fname))}><FileSpreadsheet className="h-4 w-4" />XLSX</Button>
        <Button variant="outline" disabled={!rowCount} loading={busy === "json"} onClick={() => run("json", () => exportJson(jsonData ?? Object.fromEntries(tables.map((t) => [t.title, t.rows])), meta, fname))}><FileJson className="h-4 w-4" />JSON</Button>
        <Button variant="outline" disabled={!rowCount} loading={busy === "pdf"} onClick={() => run("pdf", () => exportPdf(sections ?? tables.map((t) => ({ heading: t.title, table: t })), meta, fname))}><FileText className="h-4 w-4" />PDF</Button>
      </div>
    </Dialog>
  );
}

export function ExportButton(props: Omit<Parameters<typeof ExportDialog>[0], "open" | "onClose"> & { label?: string; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size={props.size ?? "sm"} onClick={() => setOpen(true)}><Download className="h-4 w-4" />{props.label ?? "Export"}</Button>
      {open && <ExportDialog {...props} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}

/* ---------- Optimization weights ---------- */
export function OptimizationWeights({ value, onChange }: { value: Weights; onChange: (w: Weights) => void }) {
  let normalized: Weights | null = null;
  let err: string | null = null;
  try { normalized = normalizeWeights(value); } catch (e) { err = (e as Error).message; }
  return (
    <div className="space-y-3">
      <Slider label="Spectrum weight (wₛ)" value={value.spectrum} onChange={(v) => onChange({ ...value, spectrum: v })} display={value.spectrum.toFixed(2)} />
      <Slider label="Energy weight (wₑ)" value={value.energy} onChange={(v) => onChange({ ...value, energy: v })} display={value.energy.toFixed(2)} />
      <Slider label="Resilience weight (wᵣ)" value={value.resilience} onChange={(v) => onChange({ ...value, resilience: v })} display={value.resilience.toFixed(2)} />
      {err ? <Callout tone="critical">{err}. Zero total weights are rejected.</Callout> : (
        <p className="text-xs text-muted">Normalized: <span className="num">{normalized!.spectrum.toFixed(3)} / {normalized!.energy.toFixed(3)} / {normalized!.resilience.toFixed(3)}</span> (sum = 1)</p>
      )}
    </div>
  );
}

/* ---------- API status ---------- */
export function useGatewayStatus() {
  return useQuery({
    queryKey: ["gateway-health"],
    queryFn: async () => {
      try {
        const h = await gateway.health();
        let models: Awaited<ReturnType<typeof gateway.modelsStatus>>["models"] = [];
        try { models = (await gateway.modelsStatus()).models; } catch { /* partial */ }
        return { state: "online" as const, health: h, models, error: null as string | null };
      } catch (e) {
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        return { state: offline ? ("offline" as const) : ("not_configured" as const), health: null, models: [], error: e instanceof GatewayRequestError ? e.message : String(e) };
      }
    },
    refetchInterval: 120_000,
    staleTime: 60_000,
  });
}

export function APIStatusIndicator({ compact }: { compact?: boolean }) {
  const q = useGatewayStatus();
  const state = q.isLoading ? "checking" : q.data?.state ?? "not_configured";
  const configured = q.data?.models.filter((m) => m.configured).length ?? 0;
  const tone = state === "online" ? (configured ? "bg-emerald-500" : "bg-amber-500") : state === "checking" ? "bg-slate-400" : "bg-slate-400";
  const label = state === "online" ? (configured ? `Gateway online · ${configured} model(s)` : "Gateway online · no models configured") : state === "offline" ? "Offline" : state === "checking" ? "Checking gateway…" : "Local mode · saved in browser";
  return (
    <Link to="/settings?tab=models" className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-white/85 hover:bg-white/10 sm:text-xs" title={q.data?.error ?? label}>
      <span className={cn("h-2 w-2 rounded-full", tone)} aria-hidden />
      <span className={compact ? "sr-only sm:not-sr-only" : ""}>{label}</span>
    </Link>
  );
}

/* ---------- Asset selector ---------- */
export function AssetSelector({ value, onChange, filter, label = "Asset", id = "asset-select", allowEmpty }: { value: string | null; onChange: (id: string | null) => void; filter?: (a: Asset) => boolean; label?: string; id?: string; allowEmpty?: boolean }) {
  const assets = useWs("assets");
  const regionId = useData((s) => s.filters.regionId);
  const list = useMemo(() => assets.filter((a) => a.status !== "archived" && (regionId === "all" || a.regionId === regionId) && (!filter || filter(a))).sort((a, b) => a.name.localeCompare(b.name)), [assets, regionId, filter]);
  return (
    <Field label={label} htmlFor={id}>
      <Select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        {(allowEmpty || !value) && <option value="">{list.length ? "Select an asset…" : "No eligible assets"}</option>}
        {list.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </Select>
    </Field>
  );
}

/* ---------- Recommendation panel (alerts) ---------- */
export function RecommendationPanel({ alerts, limit = 6, compact }: { alerts: Alert[]; limit?: number; compact?: boolean }) {
  const upsert = useData((s) => s.upsert);
  const active = alerts.filter((a) => a.status !== "resolved" && a.status !== "dismissed");
  const sev = { high: 0, moderate: 1, low: 2, info: 3 };
  const sorted = [...active].sort((a, b) => sev[a.severity] - sev[b.severity] || b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  if (!sorted.length) return <EmptyState title="No active alerts" description="Alerts appear only after an actual trigger evaluation (sync, prediction or simulation)." icon={<Lightbulb className="h-6 w-6" />} />;
  const set = (a: Alert, status: Alert["status"]) => upsert("alerts", { ...a, status, updatedAt: new Date().toISOString(), revision: a.revision + 1 });
  return (
    <ul className="space-y-2">
      {sorted.map((a) => (
        <li key={a.id} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">{a.title}</p>
              <p className="mt-0.5 text-xs text-muted"><span className="capitalize">{a.category}</span> · {a.metric} = <span className="num">{fmt(a.value, 3)}</span> ({a.operator} <span className="num">{fmt(a.threshold, 3)}</span>)</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge tone={a.severity === "high" ? "critical" : a.severity === "moderate" ? "warning" : "neutral"}>{a.severity}</Badge>
              <DataProvenanceBadge classification={a.provenance.classification} />
            </div>
          </div>
          {!compact && <p className="mt-1.5 text-xs"><span className="font-medium">Recommended action:</span> {RECOMMENDED_ACTIONS[a.category] ?? "Review the source records."} <span className="text-muted">Estimated impact: not computed.</span></p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="neutral">{a.status.replace(/_/g, " ")}</Badge>
            {a.status === "new" && <Button size="sm" variant="ghost" onClick={() => set(a, "reviewed")}>Mark reviewed</Button>}
            {a.status !== "mitigation_configured" && <Button size="sm" variant="ghost" onClick={() => set(a, "mitigation_configured")}>Mitigation configured</Button>}
            <Button size="sm" variant="ghost" onClick={() => set(a, "resolved")}>Resolve</Button>
            <Button size="sm" variant="ghost" onClick={() => set(a, "dismissed")}>Dismiss</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Workspace gate ---------- */
export function RequireWorkspace({ children }: { children: ReactNode }) {
  const ws = useActiveWorkspace();
  const launch = useData((s) => s.launchDemo);
  if (!ws) {
    return (
      <div className="p-6">
        <EmptyState title="No active workspace" description="Modules operate on a workspace. Create one, launch the deterministic demo, or import a backup."
          action={<><Button onClick={() => launch()}>Launch demo workspace</Button><Link to="/workspace/new"><Button variant="outline">Create workspace</Button></Link><Link to="/workspace/import"><Button variant="ghost">Import workspace</Button></Link></>} />
      </div>
    );
  }
  return <>{children}</>;
}

/** Simple consent checkbox for remote transfer of imported data. */
export function RemoteConsent({ checked, onChange, datasetClass }: { checked: boolean; onChange: (v: boolean) => void; datasetClass: Classification }) {
  return (
    <div className="rounded-lg border border-line bg-subtle p-3 text-xs">
      <p className="font-medium">Remote data transfer notice</p>
      <p className="mt-1 text-muted">If a remote model is configured, the selected time series (timestamps and values only) will be sent through the server-side gateway to a Hugging Face dedicated endpoint. Dataset classification: <strong>{datasetClass}</strong>.</p>
      <div className="mt-2"><Checkbox checked={checked} onChange={onChange} label="I consent to sending these records to remote inference" /></div>
    </div>
  );
}
