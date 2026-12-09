import { keepSection } from "@/components/layout/embedded";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Papa from "papaparse";
import { Archive, Copy, Pencil, Plus, Trash2, Upload, BrainCircuit, Tag } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { DataTable, DataProvenanceBadge, EmptyState, ProvenancePanel } from "@/components/shared/core";
import { Badge, Button, Callout, Card, Dialog, Field, Input, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { ASSET_FIELDS, blankAsset, coerce, getPath, setPath, snapshotsFor, validateAssetFields } from "@/lib/assets";
import { assetIndices } from "@/lib/compute/indices";
import { inUS } from "@/lib/compute/geo";
import type { Asset, Classification } from "@/lib/schemas";
import { fmt, fmtDate, newId, nowIso, provenance } from "@/lib/util";
import { predictionAssetId } from "@/lib/prediction/service";

export default function Assets() {
  const [tab] = useTab<"registry" | "asset-detail" | "asset-editor">("registry");
  const [sp, setSp] = useSearchParams();
  const id = sp.get("id");
  const open = (t: "asset-detail" | "asset-editor", aid: string | null) => { const n = keepSection(sp); n.set("tab", t); if (aid) n.set("id", aid); setSp(n); };
  return (
    <PageContainer>
      <PageHeader moduleId="M03" title="Infrastructure Assets page" description="Manage infrastructure assets and their technical records with field-level provenance. Records persist in this browser; archived assets keep immutable snapshots." />
      <Tabs label="Registry views" value={tab} onChange={(t) => (t === "registry" ? setSp(keepSection(sp)) : open(t, id))} tabs={[{ id: "registry", label: "Registry" }, { id: "asset-detail", label: "Asset detail" }, { id: "asset-editor", label: "Asset editor" }]} />
      {tab === "registry" && <Registry onOpen={(aid) => open("asset-detail", aid)} onEdit={(aid) => open("asset-editor", aid)} />}
      {tab === "asset-detail" && <AssetDetail id={id} onEdit={(aid) => open("asset-editor", aid)} onSelect={(aid) => open("asset-detail", aid)} />}
      {tab === "asset-editor" && <AssetEditor id={id} onDone={(aid) => open("asset-detail", aid)} />}
    </PageContainer>
  );
}

function Registry({ onOpen, onEdit }: { onOpen: (id: string) => void; onEdit: (id: string | null) => void }) {
  const ws = useActiveWorkspace()!;
  const assets = useWs("assets");
  const regions = useWs("regions");
  const upsert = useData((s) => s.upsert);
  const remove = useData((s) => s.remove);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [q, setQ] = useState("");
  const [region, setRegion] = useState("all");
  const [type, setType] = useState("all");
  const [src, setSrc] = useState("all");
  const [showArchived, setShowArchived] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [classifyTo, setClassifyTo] = useState<Classification>("estimated");

  const rows = useMemo(() => assets.filter((a) => (showArchived || a.status !== "archived") && (region === "all" || a.regionId === region) && (type === "all" || a.type === type) && (src === "all" || a.provenance.classification === src) && (!q || `${a.name} ${a.id} ${a.technology}`.toLowerCase().includes(q.toLowerCase()))), [assets, q, region, type, src, showArchived]);
  const selected = assets.filter((a) => sel.has(a.id));

  const archive = (list: Asset[]) => {
    const ts = nowIso();
    const snaps = list.map(snapshotsFor);
    const s = useData.getState();
    for (const k of ["spectrum", "energy", "network", "resilience"] as const) s.upsert(k, snaps.map((x) => x[k]));
    upsert("assets", list.map((a) => ({ ...a, status: "archived" as const, updatedAt: ts, revision: a.revision + 1 })));
    log("assets.archived", null, "ok", `${list.length} asset(s); snapshots preserved`);
    toast("success", `Archived ${list.length} asset(s). Historical results remain readable.`);
    setSel(new Set());
  };
  const reclassify = () => {
    const ts = nowIso();
    upsert("assets", selected.map((a) => ({ ...a, updatedAt: ts, revision: a.revision + 1, provenance: { ...a.provenance, classification: classifyTo, originClassifications: Array.from(new Set([...a.provenance.originClassifications, a.provenance.classification])), assumptions: [...a.provenance.assumptions, `Reclassified ${a.provenance.classification} → ${classifyTo} on ${ts.slice(0, 10)}`] } })));
    log("assets.reclassified", null, "ok", `${selected.length} → ${classifyTo}`);
    setSel(new Set());
  };
  const doDelete = () => {
    if (remove("assets", [...sel])) { log("assets.deleted", null, "warning", `${sel.size} asset(s) permanently deleted`); toast("success", `Deleted ${sel.size} asset(s)`); }
    setSel(new Set()); setConfirmDelete(false); setDeleteText("");
  };
  const exportRows = (selected.length ? selected : rows).map((a) => ({ id: a.id, name: a.name, type: a.type, technology: a.technology, regionId: a.regionId, latitude: a.latitude, longitude: a.longitude, status: a.status, classification: a.provenance.classification, ...Object.fromEntries(ASSET_FIELDS.filter((f) => f.section !== "identity").map((f) => [f.path, getPath(a, f.path)])) }));

  return (
    <div className="space-y-4" role="tabpanel" id="panel-registry" aria-labelledby="tab-registry">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" htmlFor="r-q"><Input id="r-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, ID, technology" className="w-60" /></Field>
        <Field label="Region" htmlFor="r-region"><Select id="r-region" value={region} onChange={(e) => setRegion(e.target.value)} className="w-40"><option value="all">All</option>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Type" htmlFor="r-type"><Select id="r-type" value={type} onChange={(e) => setType(e.target.value)} className="w-44"><option value="all">All</option>{Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Source" htmlFor="r-src"><Select id="r-src" value={src} onChange={(e) => setSrc(e.target.value)} className="w-36"><option value="all">All</option><option value="observed">Observed</option><option value="estimated">Estimated</option><option value="simulated">Simulated</option><option value="predicted">Predicted</option></Select></Field>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="accent-spectrum" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label>
        <div className="ml-auto flex flex-wrap gap-2 pb-0.5">
          <Button size="sm" onClick={() => onEdit(null)}><Plus className="h-4 w-4" />Add asset</Button>
          <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import</Button>
          <ExportButton title={selected.length ? "Selected assets" : "Asset registry (filtered)"} filename="spectra6g-assets" classifications={Array.from(new Set((selected.length ? selected : rows).map((a) => a.provenance.classification)))} sources={["SPECTRA-6G asset registry"]} tables={[{ title: "Assets", columns: Object.keys(exportRows[0] ?? { id: 1 }).map((k) => ({ key: k, label: k, unit: ASSET_FIELDS.find((f) => f.path === k)?.unit })), rows: exportRows }]} jsonData={selected.length ? selected : rows} />
        </div>
      </div>
      {sel.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm dark:border-blue-900 dark:bg-blue-950/50" role="region" aria-label="Bulk actions">
          <span className="font-medium">{sel.size} selected</span>
          <Select aria-label="Classify as" value={classifyTo} onChange={(e) => setClassifyTo(e.target.value as Classification)} className="h-8 w-36"><option value="observed">Observed</option><option value="estimated">Estimated</option><option value="simulated">Simulated</option></Select>
          <Button size="sm" variant="outline" onClick={reclassify}><Tag className="h-4 w-4" />Classify</Button>
          <Button size="sm" variant="outline" onClick={() => archive(selected.filter((a) => a.status !== "archived"))}><Archive className="h-4 w-4" />Archive</Button>
          <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
        </div>
      )}
      {assets.length === 0 ? (
        <EmptyState title="Registry is empty" description="Add an asset, import CSV/JSON/GeoJSON, or launch the demo workspace." action={<><Button onClick={() => onEdit(null)}>Add asset</Button><Button variant="outline" onClick={() => setImportOpen(true)}>Import</Button></>} />
      ) : (
        <DataTable caption="Asset registry" rows={rows} selectable selected={sel} onSelect={setSel} onRowClick={(a) => onOpen(a.id)} pageSize={20} columns={[
          { key: "name", header: "Name", render: (a) => <span className="font-medium">{a.name}</span> },
          { key: "type", header: "Type", value: (a) => ASSET_TYPE_LABELS[a.type] },
          { key: "regionId", header: "Region", value: (a) => regions.find((r) => r.id === a.regionId)?.name ?? a.regionId },
          { key: "status", header: "Status", render: (a) => <Badge tone={a.status === "active" ? "success" : a.status === "archived" ? "neutral" : "warning"}>{a.status}</Badge> },
          { key: "bw", header: "BW", unit: "MHz", align: "right", value: (a) => a.spectrum.bandwidthMHz },
          { key: "pw", header: "Power", unit: "kW", align: "right", value: (a) => a.energy.powerKw },
          { key: "thr", header: "Throughput", unit: "Mbps", align: "right", value: (a) => a.network.throughputMbps },
          { key: "iri", header: "IRI", align: "right", value: (a) => assetIndices(a, ws.weights).IRI.value },
          { key: "cls", header: "Source", render: (a) => <DataProvenanceBadge classification={a.provenance.classification} /> },
        ]} />
      )}
      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Permanently delete ${sel.size} asset(s)?`} size="sm"
        footer={<><Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" disabled={deleteText !== "DELETE"} onClick={doDelete}>Delete permanently</Button></>}>
        <p className="text-sm">Deletion cannot be undone. Prefer <strong>Archive</strong> to keep historical results readable. Predictions and simulations referencing these assets will keep their stored outputs.</p>
        <Field label='Type "DELETE" to confirm' htmlFor="del-confirm" className="mt-3"><Input id="del-confirm" value={deleteText} onChange={(e) => setDeleteText(e.target.value)} /></Field>
      </Dialog>
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} workspaceId={ws.id} defaultRegion={regions[0]?.id ?? "unassigned"} />
    </div>
  );
}

function AssetDetail({ id, onEdit, onSelect }: { id: string | null; onEdit: (id: string) => void; onSelect: (id: string) => void }) {
  const ws = useActiveWorkspace()!;
  const assets = useWs("assets");
  const predictions = useWs("predictions");
  const sims = useWs("simulations");
  const snaps = [...useWs("spectrum"), ...useWs("energy"), ...useWs("network"), ...useWs("resilience")];
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const nav = useNavigate();
  const [sub, setSub] = useState<"overview" | "spectrum" | "energy" | "network" | "resilience" | "predictions" | "simulations" | "metadata">("overview");
  const a = assets.find((x) => x.id === id) ?? null;
  if (!a) return (
    <div className="space-y-3" role="tabpanel" id="panel-asset-detail" aria-labelledby="tab-asset-detail">
      <EmptyState title="Select an asset" description="Choose an asset from the registry." />
      <Field label="Asset" htmlFor="ad-pick"><Select id="ad-pick" value="" onChange={(e) => onSelect(e.target.value)} className="max-w-md"><option value="">Choose…</option>{assets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
    </div>
  );
  const idx = assetIndices(a, ws.weights);
  const duplicate = () => {
    const ts = nowIso();
    const copy: Asset = { ...structuredClone(a), id: newId("ast"), name: `${a.name} (copy)`, createdAt: ts, updatedAt: ts, revision: 1, status: a.status === "archived" ? "active" : a.status, provenance: { ...a.provenance, assumptions: [...a.provenance.assumptions, `Duplicated from ${a.id}`] } };
    if (upsert("assets", copy)) { log("asset.duplicated", copy.id, "ok", `from ${a.id}`); onSelect(copy.id); }
  };
  const archive = () => {
    const s = snapshotsFor(a);
    const st = useData.getState();
    for (const k of ["spectrum", "energy", "network", "resilience"] as const) st.upsert(k, s[k]);
    upsert("assets", { ...a, status: "archived", updatedAt: nowIso(), revision: a.revision + 1 });
    log("asset.archived", a.id, "ok", "snapshots preserved");
  };
  const assetPreds = predictions.filter((p) => predictionAssetId(p) === a.id);
  const section = (k: "spectrum" | "energy" | "network" | "resilience") => (
    <KV items={ASSET_FIELDS.filter((f) => f.section === k).map((f) => [`${f.label}${f.unit ? ` (${f.unit})` : ""}`, <span key={f.path} className="num">{getPath(a, f.path) === null ? <span className="text-muted">null — not recorded</span> : String(getPath(a, f.path))}</span>])} />
  );
  return (
    <div className="space-y-4" role="tabpanel" id="panel-asset-detail" aria-labelledby="tab-asset-detail">
      <Card title={a.name} description={`${ASSET_TYPE_LABELS[a.type]} · ${a.technology} · ${a.regionId} · revision ${a.revision}`}
        actions={<>
          <DataProvenanceBadge classification={a.provenance.classification} />
          <Button size="sm" variant="outline" onClick={() => onEdit(a.id)}><Pencil className="h-4 w-4" />Edit</Button>
          <Button size="sm" variant="outline" onClick={duplicate}><Copy className="h-4 w-4" />Duplicate</Button>
          <Button size="sm" variant="outline" disabled={a.status === "archived"} onClick={archive}><Archive className="h-4 w-4" />Archive</Button>
          <Button size="sm" onClick={() => nav(`/forecast?tab=new-prediction&asset=${a.id}`)}><BrainCircuit className="h-4 w-4" />Run prediction</Button>
        </>}>
        {a.status === "archived" && <Callout tone="info" className="mb-3">Archived asset — read-only historical record. Snapshots: {snaps.filter((s) => s.assetId === a.id).length}.</Callout>}
        <div role="tablist" aria-label="Asset sections" className="mb-3 flex flex-wrap gap-1">
          {(["overview", "spectrum", "energy", "network", "resilience", "predictions", "simulations", "metadata"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={sub === k} onClick={() => setSub(k)} className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${sub === k ? "bg-nav text-white" : "bg-subtle text-muted hover:text-fg"}`}>{k}</button>
          ))}
        </div>
        {sub === "overview" && (
          <div className="grid gap-4 md:grid-cols-2">
            <KV items={[["SE", fmt(idx.se, 3, "bit/s/Hz")], ["EE", fmt(idx.ee, 0, "bit/J")], ["SEI", fmt(idx.SEI.value, 1)], ["EEI", fmt(idx.EEI.value, 1)], ["IRI", idx.IRI.value === null ? `— (missing ${idx.IRI.missing.join(", ")})` : fmt(idx.IRI.value, 1)], ["SPI", fmt(idx.SPI.value, 1)]]} />
            <KV items={[["Latitude", a.latitude], ["Longitude", a.longitude], ["Status", a.status], ["Created", fmtDate(a.createdAt)], ["Updated", fmtDate(a.updatedAt)], ["Region", a.regionId]]} />
          </div>
        )}
        {(sub === "spectrum" || sub === "energy" || sub === "network" || sub === "resilience") && section(sub)}
        {sub === "predictions" && <DataTable caption="Predictions" dense rows={assetPreds} columns={[{ key: "engineId", header: "Engine" }, { key: "modelId", header: "Model" }, { key: "status", header: "Status" }, { key: "executionSource", header: "Source" }, { key: "createdAt", header: "When", render: (p) => <Link className="text-spectrum underline" to={`/forecast?tab=prediction-detail&id=${p.id}`}>{fmtDate(p.createdAt)}</Link> }]} empty="No predictions reference this asset." />}
        {sub === "simulations" && <DataTable caption="Simulations" dense rows={sims.filter((s) => ((s.inputSnapshot.assetIds as string[] | undefined) ?? []).includes(a.id))} columns={[{ key: "scenarioId", header: "Scenario" }, { key: "status", header: "Status" }, { key: "createdAt", header: "When", render: (s) => <Link className="text-spectrum underline" to={`/simulate?view=run&tab=run-results&id=${s.id}`}>{fmtDate(s.createdAt)}</Link> }]} empty="No simulations included this asset." />}
        {sub === "metadata" && (
          <div className="space-y-4">
            <ProvenancePanel p={a.provenance} />
            {Object.keys(a.fieldProvenance).length > 0 && <div><h3 className="mb-2 text-sm font-semibold">Field-level provenance</h3>{Object.entries(a.fieldProvenance).map(([k, p]) => <div key={k} className="mb-2 rounded-md border border-line p-2"><p className="num text-xs font-semibold">{k}</p><p className="text-xs text-muted">{p.classification} · {p.assumptions.join("; ")}</p></div>)}</div>}
          </div>
        )}
      </Card>
    </div>
  );
}

function AssetEditor({ id, onDone }: { id: string | null; onDone: (id: string) => void }) {
  const ws = useActiveWorkspace()!;
  const assets = useWs("assets");
  const regions = useWs("regions");
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const existing = assets.find((a) => a.id === id) ?? null;
  const initial = useMemo(() => existing ?? blankAsset(ws.id, regions[0]?.id ?? "unassigned"), [existing, ws.id, regions]);
  const [draft, setDraft] = useState<Asset>(initial);
  const [touched, setTouched] = useState(false);
  const errors = validateAssetFields(draft);
  const region = regions.find((r) => draft.longitude >= r.bounds[0] && draft.longitude <= r.bounds[2] && draft.latitude >= r.bounds[1] && draft.latitude <= r.bounds[3]);
  const save = () => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    const ts = nowIso();
    const changed = existing ? ASSET_FIELDS.filter((f) => getPath(existing, f.path) !== getPath(draft, f.path)).map((f) => f.path) : [];
    const fieldProvenance = { ...draft.fieldProvenance };
    for (const p of changed) fieldProvenance[p] = provenance({ classification: "estimated", sourceId: "manual-edit", sourceReference: `Edited in Assets page ${ts.slice(0, 10)}`, assumptions: [`Previous value: ${String(getPath(existing, p))}`] });
    const rec: Asset = { ...draft, updatedAt: ts, revision: existing ? existing.revision + 1 : 1, fieldProvenance };
    if (upsert("assets", rec)) { log(existing ? "asset.updated" : "asset.created", rec.id, "ok", changed.length ? `fields: ${changed.join(", ")}` : rec.name); onDone(rec.id); }
  };
  if (existing?.status === "archived") return <Callout tone="info">Archived assets are read-only. Duplicate it to create an editable copy.</Callout>;
  const sections = ["identity", "spectrum", "energy", "network", "resilience"] as const;
  return (
    <div className="space-y-4" role="tabpanel" id="panel-asset-editor" aria-labelledby="tab-asset-editor">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
        {sections.map((s) => (
          <Card key={s} title={s === "identity" ? "Identity and location" : `${s[0].toUpperCase()}${s.slice(1)}`} description={s === "identity" ? undefined : "Leave empty when unknown — unknowns stay null, never zero."}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ASSET_FIELDS.filter((f) => f.section === s).map((f) => {
                const v = getPath(draft, f.path);
                const err = touched ? errors[f.path] : undefined;
                const fid = `f-${f.path}`;
                return (
                  <Field key={f.path} label={`${f.label}${f.unit ? ` (${f.unit})` : ""}${f.required ? " *" : ""}`} htmlFor={fid} error={err}>
                    {f.kind === "number" ? <NumberInput id={fid} value={v as number | null} onChange={(x) => setDraft(setPath(draft, f.path, x))} />
                      : f.kind === "enum" ? <Select id={fid} value={String(v ?? "")} onChange={(e) => setDraft(setPath(draft, f.path, e.target.value))}>{f.options!.map((o) => <option key={o} value={o}>{f.path === "type" ? ASSET_TYPE_LABELS[o] : o}</option>)}</Select>
                      : f.path === "regionId" ? <Select id={fid} value={String(v ?? "")} onChange={(e) => setDraft(setPath(draft, f.path, e.target.value))}>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="unassigned">Unassigned</option></Select>
                      : <Input id={fid} value={String(v ?? "")} onChange={(e) => setDraft(setPath(draft, f.path, e.target.value))} aria-invalid={!!err} />}
                  </Field>
                );
              })}
            </div>
            {s === "identity" && (
              <div className="mt-3 rounded-lg bg-subtle p-3 text-xs" aria-live="polite">
                <p className="font-medium">Coordinate preview</p>
                <p className="num mt-1">{draft.latitude.toFixed(5)}°, {draft.longitude.toFixed(5)}° → {region ? `inside ${region.name} bounds` : "outside workspace regions"}{!inUS(draft.latitude, draft.longitude) && " · outside U.S. bounds"}</p>
                {region && region.id !== draft.regionId && <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={() => setDraft({ ...draft, regionId: region.id })}>Associate with {region.name}</Button>}
              </div>
            )}
          </Card>
        ))}
        {touched && Object.keys(errors).length > 0 && <Callout tone="critical" title="Fix validation errors">{Object.entries(errors).slice(0, 6).map(([k, v]) => <div key={k}><span className="num">{k}</span>: {v}</div>)}</Callout>}
        <div className="flex gap-2">
          <Button type="submit">Save</Button>
          <Button type="button" variant="outline" onClick={() => setDraft(initial)}>Reset</Button>
          <Button type="button" variant="ghost" onClick={() => history.back()}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}

function ImportDialog({ open, onClose, workspaceId, defaultRegion }: { open: boolean; onClose: () => void; workspaceId: string; defaultRegion: string }) {
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [cols, setCols] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [fileName, setFileName] = useState("");
  const [cls, setCls] = useState<Classification>("estimated");
  const [err, setErr] = useState<string | null>(null);
  const onFile = async (f?: File) => {
    if (!f) return;
    setErr(null); setFileName(f.name);
    if (f.size > 5 * 1024 * 1024) { setErr("File exceeds 5 MB"); return; }
    const text = await f.text();
    let data: Record<string, unknown>[] = [];
    if (f.name.toLowerCase().endsWith(".json")) {
      try { const j = JSON.parse(text); data = Array.isArray(j) ? j : Array.isArray(j?.assets) ? j.assets : []; } catch { setErr("Invalid JSON"); return; }
      data = data.filter((r) => r && typeof r === "object").map((r) => flatten(r as Record<string, unknown>));
    } else {
      const res = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true, dynamicTyping: false });
      if (res.errors.length && !res.data.length) { setErr(res.errors[0].message); return; }
      data = res.data;
    }
    if (data.length > 5000) { setErr("More than 5,000 rows — split the file."); return; }
    const c = Array.from(new Set(data.flatMap((r) => Object.keys(r))));
    setRows(data); setCols(c);
    const auto: Record<string, string> = {};
    for (const fd of ASSET_FIELDS) {
      const leaf = fd.path.split(".").pop()!.toLowerCase();
      const hit = c.find((x) => x.toLowerCase() === fd.path.toLowerCase()) ?? c.find((x) => x.toLowerCase() === leaf) ?? (fd.path === "latitude" ? c.find((x) => /^lat/i.test(x)) : fd.path === "longitude" ? c.find((x) => /^(lon|lng)/i.test(x)) : undefined);
      if (hit) auto[fd.path] = hit;
    }
    setMapping(auto);
  };
  const built = useMemo(() => rows.map((r, i) => {
    let a = blankAsset(workspaceId, defaultRegion, cls);
    a = { ...a, provenance: provenance({ classification: cls, sourceId: "file-import", sourceReference: `${fileName} row ${i + 1}` }) };
    for (const f of ASSET_FIELDS) {
      const col = mapping[f.path];
      if (!col) continue;
      a = setPath(a, f.path, coerce(f, r[col]));
    }
    if (!mapping.status) a.status = "unknown";
    if (!mapping.technology) a.technology = "unspecified";
    return { a, errors: validateAssetFields(a) };
  }), [rows, mapping, workspaceId, defaultRegion, cls, fileName]);
  const valid = built.filter((b) => !Object.keys(b.errors).length);
  const commit = () => {
    if (upsert("assets", valid.map((b) => b.a))) {
      log("assets.imported", null, "ok", `${valid.length} of ${built.length} rows from ${fileName}`);
      toast("success", `Imported ${valid.length} assets (${built.length - valid.length} rejected)`);
      setRows([]); onClose();
    }
  };
  return (
    <Dialog open={open} onClose={onClose} size="xl" title="Import assets (CSV or JSON)" description="Map columns to fields, review validation, then import. Units: MHz, dBm, kW, kWh, Mbps, ms, %."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!valid.length} onClick={commit}>Import {valid.length} valid row(s)</Button></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <input type="file" accept=".csv,.json,text/csv,application/json" aria-label="Asset file" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
          <Field label="Classification" htmlFor="imp-cls"><Select id="imp-cls" value={cls} onChange={(e) => setCls(e.target.value as Classification)} className="w-40"><option value="estimated">Estimated</option><option value="observed">Observed</option><option value="simulated">Simulated</option></Select></Field>
        </div>
        {err && <Callout tone="critical">{err}</Callout>}
        {cols.length > 0 && (
          <>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Field mapping</h3>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {ASSET_FIELDS.map((f) => (
                  <Field key={f.path} label={`${f.label}${f.unit ? ` (${f.unit})` : ""}${f.required ? " *" : ""}`} htmlFor={`map-${f.path}`}>
                    <Select id={`map-${f.path}`} value={mapping[f.path] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.path]: e.target.value })}><option value="">— not mapped (null) —</option>{cols.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
                  </Field>
                ))}
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Preview ({valid.length} valid / {built.length} rows)</h3>
              <DataTable caption="Import preview" dense pageSize={8} rowKey={(_, i) => String(i)} rows={built.map((b, i) => ({ id: String(i), row: i + 1, name: b.a.name, lat: b.a.latitude, lon: b.a.longitude, type: b.a.type, status: Object.keys(b.errors).length ? Object.entries(b.errors).slice(0, 2).map(([k, v]) => `${k}: ${v}`).join("; ") : "valid" }))}
                columns={[{ key: "row", header: "#" }, { key: "name", header: "Name" }, { key: "type", header: "Type" }, { key: "lat", header: "Lat" }, { key: "lon", header: "Lon" }, { key: "status", header: "Validation", render: (r) => <span className={r.status === "valid" ? "text-emerald-700 dark:text-emerald-400" : "text-critical"}>{r.status}</span> }]} />
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

function flatten(o: Record<string, unknown>, prefix = ""): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(out, flatten(v as Record<string, unknown>, key));
    else out[key] = v;
  }
  return out;
}
