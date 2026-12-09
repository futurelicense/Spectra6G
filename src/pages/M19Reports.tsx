import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, Download, FileText, Save, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, useTab } from "@/components/shared/widgets";
import { DataTable, EmptyState } from "@/components/shared/core";
import { Badge, Button, Callout, Card, Checkbox, Field, Input, Tabs, Textarea } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { REPORT_SECTIONS, REPORT_TEMPLATES, buildReport } from "@/lib/reports";
import { exportCsv, exportJson, exportPdf, exportXlsx, type ExportMeta } from "@/lib/export/exporters";
import { ReportSchema, type Report } from "@/lib/schemas";
import { fmtDate, newId, nowIso } from "@/lib/util";

type Draft = Pick<Report, "title" | "template" | "sections" | "recordIds" | "formats" | "limitations"> & { id: string | null };

export default function Reports() {
  const [tab, setTab] = useTab<"library" | "report-builder" | "report-preview">("library");
  const [sp, setSp] = useSearchParams();
  const ws = useActiveWorkspace()!;
  const reports = useWs("reports");
  const existing = reports.find((r) => r.id === sp.get("id"));
  const [draft, setDraft] = useState<Draft>(() => existing ? { ...existing } : { id: null, title: `${ws.name} — Executive report`, template: "executive", sections: [...REPORT_TEMPLATES[0].sections], recordIds: [], formats: ["pdf", "json"], limitations: [] });
  const open = (r: Report | null, template?: string) => {
    if (r) setDraft({ ...r });
    else { const t = REPORT_TEMPLATES.find((x) => x.id === template) ?? REPORT_TEMPLATES[0]; setDraft({ id: null, title: `${ws.name} — ${t.name} report`, template: t.id, sections: [...t.sections], recordIds: [], formats: ["pdf", "json"], limitations: [] }); }
    setSp(new URLSearchParams({ tab: "report-builder", ...(r ? { id: r.id } : {}) }));
  };
  return (
    <PageContainer>
      <PageHeader moduleId="M19" title="Reports" description="Assemble reports with sources, classifications, versions, assumptions, limitations and a reproducibility appendix. Reports never claim institutional adoption or demonstrated real-world benefit." />
      <Tabs label="Report views" value={tab} onChange={(t) => (t === "library" ? setSp(new URLSearchParams()) : setTab(t))} tabs={[{ id: "library", label: "Report library" }, { id: "report-builder", label: "Report builder" }, { id: "report-preview", label: "Report preview" }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "library" && <Library onOpen={open} />}
        {tab === "report-builder" && <Builder draft={draft} setDraft={setDraft} onPreview={() => setTab("report-preview")} />}
        {tab === "report-preview" && <Preview draft={draft} setDraft={setDraft} />}
      </div>
    </PageContainer>
  );
}

function Library({ onOpen }: { onOpen: (r: Report | null, template?: string) => void }) {
  const reports = useWs("reports");
  const upsert = useData((s) => s.upsert);
  const remove = useData((s) => s.remove);
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {REPORT_TEMPLATES.map((t) => (
          <button key={t.id} onClick={() => onOpen(null, t.id)} className="rounded-xl border border-line bg-card p-3 text-left hover:border-spectrum focus-visible:outline-2 focus-visible:outline-spectrum">
            <FileText className="mb-1 h-4 w-4 text-spectrum" aria-hidden /><p className="text-sm font-semibold">{t.name}</p><p className="text-xs text-muted">{t.sections.length} sections</p>
          </button>
        ))}
      </div>
      <Card title="Saved configurations">
        <DataTable caption="Saved report configurations" rows={reports} onRowClick={(r) => onOpen(r)} empty="No saved reports." columns={[
          { key: "title", header: "Title" }, { key: "template", header: "Template" }, { key: "records", header: "Records", align: "right", value: (r) => r.recordIds.length },
          { key: "formats", header: "Formats", value: (r) => r.formats.join(", ") }, { key: "updated", header: "Updated", value: (r) => fmtDate(r.updatedAt) },
          { key: "a", header: "", render: (r) => <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
            <Button size="icon" variant="ghost" aria-label={`Duplicate ${r.title}`} onClick={() => { const ts = nowIso(); upsert("reports", { ...r, id: newId("rpt"), title: `${r.title} (copy)`, createdAt: ts, updatedAt: ts, revision: 1 }); }}><Copy className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" aria-label={`Delete ${r.title}`} onClick={() => remove("reports", [r.id])}><Trash2 className="h-4 w-4" /></Button>
          </span> },
        ]} />
      </Card>
    </div>
  );
}

function useRecordOptions() {
  const preds = useWs("predictions"), opts = useWs("optimization"), sims = useWs("simulations"), vals = useWs("validation");
  return useMemo(() => [
    ...preds.map((p) => ({ id: p.id, kind: "Prediction", label: `${p.engineId} ${p.modelId} (${p.status})`, at: p.createdAt })),
    ...opts.map((o) => ({ id: o.id, kind: "Optimization", label: `${String((o.inputSnapshot.baseline as { label?: string } | undefined)?.label ?? "")} (${o.status})`, at: o.createdAt })),
    ...sims.map((s) => ({ id: s.id, kind: "Simulation", label: `${String((s.inputSnapshot as { scenarioName?: string }).scenarioName ?? s.scenarioId)} (${s.status})`, at: s.createdAt })),
    ...vals.map((v) => ({ id: v.id, kind: "Validation", label: `${v.evaluationType} ${String(v.configuration.engineId ?? "")} (${v.status})`, at: v.createdAt })),
  ].sort((a, b) => b.at.localeCompare(a.at)), [preds, opts, sims, vals]);
}

function Builder({ draft, setDraft, onPreview }: { draft: Draft; setDraft: (d: Draft) => void; onPreview: () => void }) {
  const options = useRecordOptions();
  const sel = new Set(draft.recordIds);
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card title="Report">
        <div className="space-y-3">
          <Field label="Title" htmlFor="rb-title"><Input id="rb-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
          <Field label="Template" htmlFor="rb-t"><select id="rb-t" className="h-9 w-full rounded-md border border-line bg-card px-2 text-sm" value={draft.template} onChange={(e) => { const t = REPORT_TEMPLATES.find((x) => x.id === e.target.value)!; setDraft({ ...draft, template: t.id, sections: [...t.sections] }); }}>{REPORT_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <fieldset><legend className="mb-1 text-xs font-medium text-muted">Sections</legend>{REPORT_SECTIONS.map((s) => <Checkbox key={s} checked={draft.sections.includes(s)} onChange={(v) => setDraft({ ...draft, sections: v ? REPORT_SECTIONS.filter((x) => x === s || draft.sections.includes(x)) : draft.sections.filter((x) => x !== s) })} label={s} />)}</fieldset>
          <fieldset><legend className="mb-1 text-xs font-medium text-muted">Formats</legend>{(["pdf", "csv", "xlsx", "json"] as const).map((f) => <Checkbox key={f} checked={draft.formats.includes(f)} onChange={(v) => setDraft({ ...draft, formats: v ? [...draft.formats, f] : draft.formats.filter((x) => x !== f) })} label={f.toUpperCase()} />)}</fieldset>
          <Field label="Additional limitations (one per line)" htmlFor="rb-lim"><Textarea id="rb-lim" value={draft.limitations.join("\n")} onChange={(e) => setDraft({ ...draft, limitations: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} /></Field>
          <Button onClick={onPreview} disabled={!draft.title.trim() || !draft.sections.length || !draft.formats.length}>Generate preview</Button>
        </div>
      </Card>
      <Card title={`Records (${sel.size} selected)`} className="xl:col-span-2" actions={<><Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, recordIds: options.map((o) => o.id) })}>Select all</Button><Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, recordIds: [] })}>Clear</Button></>}>
        {options.length ? <DataTable caption="Report records" rows={options} selectable selected={sel} onSelect={(s) => setDraft({ ...draft, recordIds: [...s] })} pageSize={15} columns={[{ key: "kind", header: "Kind", render: (o) => <Badge tone={o.kind === "Prediction" ? "prediction" : o.kind === "Optimization" ? "spectrum" : o.kind === "Simulation" ? "energy" : "resilience"}>{o.kind}</Badge> }, { key: "label", header: "Record" }, { key: "at", header: "Created", value: (o) => fmtDate(o.at) }]} />
          : <EmptyState title="No research records yet" description="Run predictions, optimizations, simulations or validations to include them. Portfolio indices are always included." />}
      </Card>
    </div>
  );
}

function Preview({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const ws = useActiveWorkspace()!;
  const d = { workspace: ws, assets: useWs("assets"), predictions: useWs("predictions"), optimization: useWs("optimization"), simulations: useWs("simulations"), scenarios: useWs("scenarios"), validation: useWs("validation") };
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const built = useMemo(() => buildReport(draft, d), [draft, d.assets, d.predictions, d.optimization, d.simulations, d.validation]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const meta: ExportMeta = { title: draft.title, workspace: ws.name, classifications: built.classifications, sources: built.sources, limitations: built.limitations, generatedAt: nowIso() };
  const file = draft.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60) || "report";
  const dl = async (f: "pdf" | "csv" | "xlsx" | "json") => {
    setBusy(true);
    try {
      if (f === "pdf") await exportPdf(built.sections, meta, file);
      else if (f === "xlsx") await exportXlsx(built.tables, meta, file);
      else if (f === "json") exportJson(built.json, meta, file);
      else built.tables.forEach((t, i) => exportCsv(t, meta, `${file}-${i + 1}-${t.title.toLowerCase().replace(/\W+/g, "-")}`));
      log("report.exported", draft.id, "ok", `${f}: ${draft.title}`);
    } catch (e) { toast("error", `Export failed: ${e instanceof Error ? e.message : String(e)}`); } finally { setBusy(false); }
  };
  const save = () => {
    const ts = nowIso();
    const prev = d.workspace && draft.id ? useData.getState().data.reports.find((r) => r.id === draft.id) : undefined;
    const rec: Report = { id: draft.id ?? newId("rpt"), workspaceId: ws.id, createdAt: prev?.createdAt ?? ts, updatedAt: ts, revision: (prev?.revision ?? 0) + 1, title: draft.title.trim(), template: draft.template, sections: draft.sections, recordIds: draft.recordIds, formats: draft.formats, limitations: draft.limitations.length ? draft.limitations : ["See generated limitations"] };
    const v = ReportSchema.safeParse(rec);
    if (!v.success) { toast("error", v.error.issues[0].message); return; }
    if (upsert("reports", v.data)) { setDraft({ ...draft, id: rec.id }); log("report.saved", rec.id, "ok", rec.title); toast("success", "Report configuration saved"); }
  };
  return (
    <div className="grid gap-5 xl:grid-cols-4">
      <div className="space-y-3 xl:order-2">
        <Card title="Download">
          <div className="flex flex-col gap-2">
            {(["pdf", "csv", "xlsx", "json"] as const).map((f) => <Button key={f} variant={draft.formats.includes(f) ? "primary" : "outline"} loading={busy} disabled={!draft.formats.includes(f)} onClick={() => dl(f)}><Download className="h-4 w-4" />Download {f.toUpperCase()}</Button>)}
            <Button variant="outline" onClick={save}><Save className="h-4 w-4" />Save configuration</Button>
          </div>
          <p className="mt-2 text-xs text-muted">CSV/XLSX cells are sanitized against formula injection. All formats carry provenance metadata.</p>
        </Card>
        {built.missing.length > 0 && <Callout tone="warning" title="Missing evidence">{built.missing.slice(0, 8).map((m) => <div key={m}>{m}</div>)}</Callout>}
      </div>
      <article className="space-y-5 rounded-xl border border-line bg-card p-6 xl:col-span-3" aria-label="Report preview">
        <header className="border-b border-line pb-3">
          <p className="text-xs uppercase tracking-wide text-muted">SPECTRA-6G Intelligence Platform · research & advisory simulation</p>
          <h2 className="text-xl font-semibold">{draft.title}</h2>
          <p className="text-xs text-muted">Workspace {ws.name} · classifications {built.classifications.join(", ")} · generated {fmtDate(nowIso())}</p>
          {built.classifications.includes("simulated") && <Callout tone="simulated" className="mt-2">Contains simulated data. Results do not demonstrate real-world improvement.</Callout>}
        </header>
        {built.sections.map((s) => (
          <section key={s.heading}>
            <h3 className="mb-1 text-sm font-semibold">{s.heading}</h3>
            {s.paragraphs?.map((p) => <p key={p} className="mb-1 text-sm text-muted">{p}</p>)}
            {s.table && s.table.rows.length > 0 && (
              <div className="mt-2 overflow-x-auto"><table className="w-full text-xs"><caption className="sr-only">{s.table.title}</caption>
                <thead><tr>{s.table.columns.map((c) => <th key={c.key} className="border-b border-line px-2 py-1 text-left font-medium">{c.label}{c.unit ? ` (${c.unit})` : ""}</th>)}</tr></thead>
                <tbody>{s.table.rows.slice(0, 30).map((r, i) => <tr key={i}>{s.table!.columns.map((c) => <td key={c.key} className="num border-b border-line/50 px-2 py-1">{r[c.key] === null || r[c.key] === undefined ? "—" : String(r[c.key])}</td>)}</tr>)}</tbody>
              </table>{s.table.rows.length > 30 && <p className="mt-1 text-xs text-muted">{s.table.rows.length - 30} more rows in exports.</p>}</div>
            )}
          </section>
        ))}
        <section><h3 className="mb-1 text-sm font-semibold">Provenance appendix</h3><p className="text-xs text-muted">Sources: {built.sources.join("; ")}</p></section>
      </article>
    </div>
  );
}
