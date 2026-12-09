import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Upload } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { DataTable, DataProvenanceBadge, ProvenanceDrawer, EmptyState } from "@/components/shared/core";
import { Badge, Button, Callout, Card, Dialog, Field, Input, Select, Tabs, KV } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { AuthorizationSchema, type Authorization, type Classification } from "@/lib/schemas";
import { newId, nowIso, provenance, fmt } from "@/lib/util";

export function RegulatoryImport({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useActiveWorkspace();
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [parsed, setParsed] = useState<{ ok: Authorization[]; bad: string[] } | null>(null);
  const [cls, setCls] = useState<Classification>("observed");
  const [srcLabel, setSrcLabel] = useState("FCC ULS export (manual download)");
  const onFile = async (f?: File) => {
    if (!f || !ws) return;
    if (f.size > 5 * 1024 * 1024) { setParsed({ ok: [], bad: ["File exceeds 5 MB"] }); return; }
    const text = await f.text();
    let rows: Record<string, unknown>[] = [];
    if (f.name.endsWith(".json")) { try { const j = JSON.parse(text); rows = Array.isArray(j) ? j : []; } catch { setParsed({ ok: [], bad: ["Invalid JSON"] }); return; } }
    else rows = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true }).data;
    const ts = nowIso();
    const ok: Authorization[] = []; const bad: string[] = [];
    rows.slice(0, 5000).forEach((r, i) => {
      const n = (k: string) => (r[k] === undefined || r[k] === "" || r[k] === null ? null : Number(r[k]));
      const rec = {
        id: newId("auth"), workspaceId: ws.id, createdAt: ts, updatedAt: ts, revision: 1,
        sourceRecordId: String(r.sourceRecordId ?? r.callSign ?? r.id ?? `row-${i + 1}`),
        frequencyMinMHz: n("frequencyMinMHz") ?? n("lowerMHz"), frequencyMaxMHz: n("frequencyMaxMHz") ?? n("upperMHz"),
        geography: { state: r.state ?? null, regionId: r.regionId ?? null, area: r.area ?? null },
        maxPowerDbm: n("maxPowerDbm"), effectiveAt: r.effectiveAt ? new Date(String(r.effectiveAt)).toISOString() : null, expiresAt: r.expiresAt ? new Date(String(r.expiresAt)).toISOString() : null,
        provenance: provenance({ classification: cls, sourceId: "authorization-import", sourceReference: `${srcLabel} — ${f.name} row ${i + 1}` }),
      };
      const v = AuthorizationSchema.safeParse(rec);
      if (!v.success) bad.push(`Row ${i + 1}: ${v.error.issues[0].path.join(".")} ${v.error.issues[0].message}`);
      else if (rec.frequencyMaxMHz! <= rec.frequencyMinMHz!) bad.push(`Row ${i + 1}: max frequency must exceed min`);
      else ok.push(v.data);
    });
    setParsed({ ok, bad });
  };
  return (
    <Dialog open={open} onClose={onClose} size="lg" title="Import authorization records" description="CSV/JSON columns: sourceRecordId, frequencyMinMHz, frequencyMaxMHz, maxPowerDbm, state, regionId, effectiveAt, expiresAt."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!parsed?.ok.length} onClick={() => { if (parsed && upsert("regulatory", parsed.ok)) { log("regulatory.imported", null, "ok", `${parsed.ok.length} records`); toast("success", `Imported ${parsed.ok.length} records`); setParsed(null); onClose(); } }}>Import {parsed?.ok.length ?? 0}</Button></>}>
      <div className="space-y-3">
        <Field label="Source label (version / retrieval date)" htmlFor="ri-src"><Input id="ri-src" value={srcLabel} onChange={(e) => setSrcLabel(e.target.value)} /></Field>
        <Field label="Classification" htmlFor="ri-cls"><Select id="ri-cls" value={cls} onChange={(e) => setCls(e.target.value as Classification)}><option value="observed">Observed (official record)</option><option value="estimated">Estimated</option><option value="simulated">Simulated</option></Select></Field>
        <input type="file" accept=".csv,.json" aria-label="Authorization file" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
        {parsed && <Callout tone={parsed.bad.length ? "warning" : "success"}>{parsed.ok.length} valid · {parsed.bad.length} rejected{parsed.bad.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs">{parsed.bad.slice(0, 10).map((b) => <li key={b}>{b}</li>)}</ul>}</Callout>}
      </div>
    </Dialog>
  );
}

export default function Regulatory() {
  const [tab, setTab] = useTab<"records" | "assessment">("records");
  return (
    <PageContainer>
      <PageHeader moduleId="M18" title="Assets → Authorizations" description="Source-backed modeled authorization constraints. This is a research model — not legal compliance certification and never spectrum control. Unknown authorization is never treated as compliance." />
      <Tabs label="Regulatory views" value={tab} onChange={setTab} tabs={[{ id: "records", label: "Authorization records" }, { id: "assessment", label: "Assessment" }]} />
      {tab === "records" && <Records />}
      {tab === "assessment" && <Assessment />}
    </PageContainer>
  );
}

function Records() {
  const auths = useWs("regulatory");
  const regions = useWs("regions");
  const [region, setRegion] = useState("all");
  const [srcFilter, setSrcFilter] = useState("all");
  const [open, setOpen] = useState<Authorization | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const rows = auths.filter((a) => (region === "all" || a.geography.regionId === region) && (srcFilter === "all" || a.provenance.classification === srcFilter));
  const fMin = Math.min(...rows.map((r) => r.frequencyMinMHz), 0), fMax = Math.max(...rows.map((r) => r.frequencyMaxMHz), 1);
  const logScale = (f: number) => (Math.log10(Math.max(f, 1)) - Math.log10(Math.max(fMin, 100))) / (Math.log10(fMax) - Math.log10(Math.max(fMin, 100)));
  return (
    <div className="space-y-4" role="tabpanel" id="panel-records" aria-labelledby="tab-records">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Region" htmlFor="rg-r"><Select id="rg-r" value={region} onChange={(e) => setRegion(e.target.value)} className="w-44"><option value="all">All</option>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Source class" htmlFor="rg-s"><Select id="rg-s" value={srcFilter} onChange={(e) => setSrcFilter(e.target.value)} className="w-40"><option value="all">All</option><option value="observed">Observed</option><option value="estimated">Estimated (manual)</option><option value="simulated">Simulated</option></Select></Field>
        <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import</Button>
      </div>
      {rows.length === 0 ? <EmptyState title="No authorization records" description="Import records or add documented experimental constraints." /> : (
        <>
          <Card title="Frequency range visualization" description="Log-scaled frequency axis; red = expired; color never the only cue (status in table).">
            <ul className="space-y-1" aria-label="Frequency ranges">
              {rows.slice(0, 40).map((r) => {
                const expired = !!r.expiresAt && Date.parse(r.expiresAt) < Date.now();
                const l = logScale(r.frequencyMinMHz) * 100, w = Math.max(0.8, (logScale(r.frequencyMaxMHz) - logScale(r.frequencyMinMHz)) * 100);
                return (
                  <li key={r.id} className="flex items-center gap-2 text-[11px]">
                    <span className="w-40 truncate text-muted" title={r.sourceRecordId}>{r.sourceRecordId}</span>
                    <span className="relative h-3 flex-1 rounded bg-subtle"><span className={`absolute inset-y-0 rounded ${expired ? "bg-critical/70" : r.provenance.classification === "simulated" ? "bg-energy/70" : "bg-spectrum/70"}`} style={{ left: `${l}%`, width: `${w}%` }} /></span>
                    <span className="num w-28 text-right">{r.frequencyMinMHz}–{r.frequencyMaxMHz}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
          <DataTable caption="Authorization source table" rows={rows} onRowClick={setOpen} searchable columns={[
            { key: "sourceRecordId", header: "Source record" }, { key: "freq", header: "MHz", render: (r) => <span className="num">{r.frequencyMinMHz}–{r.frequencyMaxMHz}</span> },
            { key: "maxPowerDbm", header: "Max power", unit: "dBm", align: "right" },
            { key: "geo", header: "Geography", value: (r) => String(r.geography.state ?? r.geography.regionId ?? "—") },
            { key: "dates", header: "Effective → expires", render: (r) => <span className="text-xs">{r.effectiveAt?.slice(0, 10) ?? "?"} → {r.expiresAt?.slice(0, 10) ?? "open"} {r.expiresAt && Date.parse(r.expiresAt) < Date.now() && <Badge tone="critical">expired</Badge>}</span> },
            { key: "ver", header: "Source version", value: (r) => r.provenance.sourceReference.slice(0, 60) },
            { key: "cls", header: "Class", render: (r) => <DataProvenanceBadge classification={r.provenance.classification} /> },
          ]} />
        </>
      )}
      <ProvenanceDrawer open={!!open} onClose={() => setOpen(null)} provenance={open?.provenance ?? null} title={`Reference — ${open?.sourceRecordId ?? ""}`}>
        {open && <><KV items={[["Geography", JSON.stringify(open.geography)], ["Revision", open.revision]]} /><p className="mt-2 text-xs text-muted">NTIA references and FCC records must be verified against the official source before use in any non-research context.</p></>}
      </ProvenanceDrawer>
      <RegulatoryImport open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}

function Assessment() {
  const opts = useWs("optimization");
  const auths = useWs("regulatory");
  const constraintSets = useWs("constraints");
  const [optId, setOptId] = useState(opts[opts.length - 1]?.id ?? "");
  const opt = opts.find((o) => o.id === optId);
  const [candId, setCandId] = useState<string>("");
  const cand = opt?.candidates.find((c) => c.id === (candId || opt?.selectedCandidateId));
  const [csId, setCsId] = useState<string>("");
  const cs = constraintSets.find((c) => c.id === csId);
  const [authIds, setAuthIds] = useState<string[]>([]);
  const base = opt?.inputSnapshot.baseline as { frequencyMHz?: number | null; regionId?: string } | undefined;
  const chosen = auths.filter((a) => (cs ? cs.authorizationIds : authIds).includes(a.id));
  const result = useMemo(() => {
    if (!cand || !base) return null;
    const f = base.frequencyMHz ?? null;
    const bw = cand.variables.bandwidthMHz, tx = cand.variables.txPowerDbm;
    const asOf = Date.now();
    const checks: { rule: string; status: "pass" | "fail" | "missing_evidence"; detail: string }[] = [];
    if (!chosen.length) checks.push({ rule: "Authorization evidence", status: "missing_evidence", detail: "No authorization record selected — unknown authorization is not compliance." });
    for (const a of chosen) {
      const expired = !!a.expiresAt && Date.parse(a.expiresAt) < asOf;
      const notYet = !!a.effectiveAt && Date.parse(a.effectiveAt) > asOf;
      checks.push({ rule: `${a.sourceRecordId}: validity period`, status: expired || notYet ? "fail" : "pass", detail: expired ? `Expired ${a.expiresAt!.slice(0, 10)}` : notYet ? "Not yet effective" : "Within validity period" });
      if (f === null) checks.push({ rule: `${a.sourceRecordId}: frequency`, status: "missing_evidence", detail: "Baseline center frequency unknown" });
      else checks.push({ rule: `${a.sourceRecordId}: frequency range`, status: f - bw / 2 >= a.frequencyMinMHz && f + bw / 2 <= a.frequencyMaxMHz ? "pass" : "fail", detail: `Channel ${fmt(f - bw / 2, 1)}–${fmt(f + bw / 2, 1)} MHz vs ${a.frequencyMinMHz}–${a.frequencyMaxMHz}` });
      checks.push({ rule: `${a.sourceRecordId}: power`, status: a.maxPowerDbm === null ? "missing_evidence" : tx <= a.maxPowerDbm ? "pass" : "fail", detail: a.maxPowerDbm === null ? "No power limit on record" : `${tx} dBm vs ${a.maxPowerDbm} dBm` });
      const gr = a.geography.regionId as string | undefined;
      checks.push({ rule: `${a.sourceRecordId}: geography`, status: !gr ? "missing_evidence" : gr === base.regionId ? "pass" : "fail", detail: `Record ${gr ?? "unspecified"} vs asset ${base.regionId}` });
      if (a.provenance.sourceId === "manual-experimental" || a.provenance.classification === "simulated") checks.push({ rule: `${a.sourceRecordId}: record type`, status: "missing_evidence", detail: "Experimental permission assumption, not a real license" });
    }
    const anyFail = checks.some((c) => c.status === "fail"), anyMissing = checks.some((c) => c.status === "missing_evidence");
    return { checks, verdict: anyFail ? "Not consistent with selected modeled constraints" : anyMissing ? "Indeterminate — missing or experimental evidence" : "Consistent with selected modeled constraints (not a legal determination)" };
  }, [cand, base, chosen]);
  if (!opts.length) return <EmptyState title="No candidates to assess" description="Run an optimization in Optimize first." />;
  return (
    <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-assessment" aria-labelledby="tab-assessment">
      <Card title="Inputs">
        <div className="space-y-3">
          <Field label="Optimization run" htmlFor="as-opt"><Select id="as-opt" value={optId} onChange={(e) => { setOptId(e.target.value); setCandId(""); }}>{opts.map((o) => <option key={o.id} value={o.id}>{o.createdAt.slice(0, 16)} · {o.status}</option>)}</Select></Field>
          <Field label="Candidate" htmlFor="as-c"><Select id="as-c" value={candId || opt?.selectedCandidateId || ""} onChange={(e) => setCandId(e.target.value)}>{(opt?.candidates ?? []).filter((c) => c.feasibility !== "infeasible" || c.id === "BASELINE").slice(0, 200).map((c) => <option key={c.id} value={c.id}>{c.id} ({c.feasibility})</option>)}</Select></Field>
          <Field label="Constraint set" htmlFor="as-cs"><Select id="as-cs" value={csId} onChange={(e) => setCsId(e.target.value)}><option value="">Manual selection below</option>{constraintSets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          {!cs && (
            <fieldset><legend className="mb-1 text-xs font-medium text-muted">Authorization records</legend>
              <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-line p-2">{auths.map((a) => <label key={a.id} className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-spectrum" checked={authIds.includes(a.id)} onChange={(e) => setAuthIds(e.target.checked ? [...authIds, a.id] : authIds.filter((x) => x !== a.id))} />{a.sourceRecordId}</label>)}</div>
            </fieldset>
          )}
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        {result && cand ? (
          <>
            <Callout tone={result.verdict.startsWith("Consistent") ? "success" : result.verdict.startsWith("Not") ? "critical" : "warning"} title="Modeled assessment">{result.verdict}</Callout>
            <Card title="Compliance checklist (modeled)" actions={<ExportButton title="Modeled regulatory assessment" filename="spectra6g-regulatory-assessment" classifications={["estimated"]} sources={chosen.map((a) => a.provenance.sourceReference)} tables={[{ title: "Checklist", columns: [{ key: "rule", label: "Rule" }, { key: "status", label: "Status" }, { key: "detail", label: "Detail" }], rows: result.checks }]} limitations={["Modeled assessment only — no legal compliance certification.", "Unknown or experimental authorization is not compliance."]} />}>
              <DataTable caption="Checklist" rows={result.checks.map((c, i) => ({ ...c, id: String(i) }))} dense columns={[{ key: "rule", header: "Rule" }, { key: "status", header: "Status", render: (c) => <Badge tone={c.status === "pass" ? "success" : c.status === "fail" ? "critical" : "warning"}>{c.status.replace("_", " ")}</Badge> }, { key: "detail", header: "Detail" }]} pageSize={30} />
            </Card>
            <Card title="Missing evidence">
              {result.checks.filter((c) => c.status === "missing_evidence").length ? <ul className="list-disc space-y-1 pl-5 text-sm">{result.checks.filter((c) => c.status === "missing_evidence").map((c) => <li key={c.rule}>{c.rule}: {c.detail}</li>)}</ul> : <p className="text-sm text-muted">No missing evidence for the selected rules.</p>}
            </Card>
          </>
        ) : <EmptyState title="Select a candidate" />}
      </div>
    </div>
  );
}
