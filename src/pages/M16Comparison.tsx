import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState } from "@/components/shared/core";
import { SimpleBarChart, PALETTE, SERIES_COLORS } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Checkbox, Field, Select, Tabs } from "@/components/ui";
import { useWs } from "@/store/data";
import { compareRecords, scopeWarnings, type CompRecord, type DeltaRow } from "@/lib/comparison";
import { SUMMARY_META } from "./M15Simulation";
import { fmt, fmtDate } from "@/lib/util";

const BETTER = Object.fromEntries(SUMMARY_META.map(([k, , , b]) => [k, b])) as Record<string, "higher" | "lower">;
const LABELS = Object.fromEntries(SUMMARY_META.map(([k, l]) => [k, l])) as Record<string, string>;
const UNITS = Object.fromEntries(SUMMARY_META.map(([k, , u]) => [k, u])) as Record<string, string>;
const OPT_META: [string, string, string, "higher" | "lower"][] = [["servedMbps", "Served throughput", "Mbps", "higher"], ["unmetMbps", "Unmet demand", "Mbps", "lower"], ["powerKw", "Power", "kW", "lower"], ["dailyCostUsd", "Daily cost", "USD", "lower"], ["availabilityPercent", "Availability", "%", "higher"], ["spectralEfficiency", "Spectral efficiency", "bit/s/Hz", "higher"], ["backupHours", "Backup", "h", "higher"], ["renewableSharePercent", "Renewable share", "%", "higher"]];
for (const [k, l, , b] of OPT_META) { BETTER[`opt:${k}`] = b; LABELS[`opt:${k}`] = `${l} (optimization model)`; }

function useRecords(): CompRecord[] {
  const sims = useWs("simulations").filter((s) => s.status === "completed");
  const opts = useWs("optimization").filter((o) => o.inputSnapshot.kind !== "spectrum_allocation");
  return useMemo(() => {
    const out: CompRecord[] = [];
    for (const s of sims) {
      const inp = s.inputSnapshot as { scenarioName?: string; assetIds?: string[]; durationHours?: number; timeStepMinutes?: number };
      for (const v of ["baseline", "stressed", "optimized"] as const) {
        const vals = s[v] as Record<string, number | null> | null;
        if (!vals || !Object.keys(vals).length) continue;
        out.push({ key: `sim:${s.id}:${v}`, label: `${inp.scenarioName ?? s.scenarioId} — ${v} (${fmtDate(s.createdAt)})`, source: "simulation", scope: { assetIds: inp.assetIds ?? [], durationHours: inp.durationHours ?? null, timeStepMinutes: inp.timeStepMinutes ?? null, engine: s.engineVersion }, values: Object.fromEntries(SUMMARY_META.map(([k]) => [k, (vals[k] as number | null) ?? null])), units: UNITS, assumptions: s.provenance.assumptions });
      }
    }
    for (const o of opts) {
      const b = o.inputSnapshot.baseline as { label?: string; assetIds?: string[] } | undefined;
      for (const id of ["BASELINE", o.selectedCandidateId].filter(Boolean) as string[]) {
        const c = o.candidates.find((x) => x.id === id);
        if (!c) continue;
        out.push({ key: `opt:${o.id}:${id}`, label: `Optimization ${b?.label ?? ""} — ${id} (${fmtDate(o.createdAt)})`, source: "optimization", scope: { assetIds: b?.assetIds ?? [], durationHours: 24, timeStepMinutes: null, engine: o.algorithmVersion }, values: Object.fromEntries(OPT_META.map(([k]) => [`opt:${k}`, c.metrics[k] ?? null])), units: Object.fromEntries(OPT_META.map(([k, , u]) => [`opt:${k}`, u])), assumptions: o.provenance.assumptions });
      }
    }
    return out;
  }, [sims, opts]);
}

export default function Comparison() {
  const [tab, setTab] = useTab<"comparison" | "trade-off-detail">("comparison");
  const [sp] = useSearchParams();
  const records = useRecords();
  const initBase = sp.get("baseline");
  const [baseKey, setBaseKey] = useState<string>(() => (initBase ? records.find((r) => r.key.startsWith(`sim:${initBase}:baseline`))?.key : null) ?? records[0]?.key ?? "");
  const [cmpKeys, setCmpKeys] = useState<string[]>(() => (initBase ? records.filter((r) => r.key.startsWith(`sim:${initBase}:`) && !r.key.endsWith(":baseline")).map((r) => r.key) : records[1] ? [records[1].key] : []));
  const [ack, setAck] = useState(false);
  const base = records.find((r) => r.key === baseKey) ?? null;
  const cmps = records.filter((r) => cmpKeys.includes(r.key) && r.key !== baseKey).slice(0, 4);
  const warnings = base ? Array.from(new Set(cmps.flatMap((c) => scopeWarnings(base, c)))) : [];
  const blocked = cmps.some((c) => base && c.source !== base.source);
  const tables = base ? cmps.map((c) => ({ rec: c, rows: compareRecords(base, c, BETTER, LABELS) })) : [];
  return (
    <PageContainer>
      <PageHeader moduleId="M16" title="Simulate → Compare" description="Signed absolute and relative differences between aligned records. Zero baselines give no percentage change; unlike units are never compared; adverse trade-offs are shown alongside benefits." />
      <Tabs label="Comparison views" value={tab} onChange={setTab} tabs={[{ id: "comparison", label: "Comparison" }, { id: "trade-off-detail", label: "Trade-off detail" }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="space-y-5">
        {records.length < 2 ? <EmptyState title="Not enough records" description="Run at least one simulation (baseline vs stressed) or an optimization to compare." /> : (
          <>
            <Card title="Records">
              <div className="grid gap-4 lg:grid-cols-2">
                <Field label="Baseline record" htmlFor="cmp-base"><Select id="cmp-base" value={baseKey} onChange={(e) => { setBaseKey(e.target.value); setAck(false); }}>{records.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</Select></Field>
                <fieldset><legend className="mb-1 text-xs font-medium text-muted">Comparison records (up to 4)</legend>
                  <div className="max-h-40 space-y-1 overflow-auto rounded-md border border-line p-2">{records.filter((r) => r.key !== baseKey).map((r) => <label key={r.key} className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-spectrum" checked={cmpKeys.includes(r.key)} disabled={!cmpKeys.includes(r.key) && cmpKeys.length >= 4} onChange={(e) => { setCmpKeys(e.target.checked ? [...cmpKeys, r.key] : cmpKeys.filter((x) => x !== r.key)); setAck(false); }} />{r.label}</label>)}</div>
                </fieldset>
              </div>
            </Card>
            {warnings.length > 0 && <Callout tone={blocked ? "critical" : "warning"} title={blocked ? "Incompatible comparison" : "Alignment warnings"}>{warnings.map((w) => <div key={w}>{w}</div>)}{!blocked && <div className="mt-2"><Checkbox checked={ack} onChange={setAck} label="I understand the scope differences; show the comparison anyway" /></div>}</Callout>}
            {!base || !cmps.length ? <EmptyState title="Select comparison records" /> : blocked ? null : warnings.length > 0 && !ack ? null : tab === "comparison" ? <Overview base={base} tables={tables} /> : <Detail base={base} tables={tables} />}
          </>
        )}
      </div>
    </PageContainer>
  );
}

function Overview({ base, tables }: { base: CompRecord; tables: { rec: CompRecord; rows: DeltaRow[] }[] }) {
  const metrics = Object.keys(base.values);
  const [metric, setMetric] = useState(metrics[0]);
  const chart = [{ name: "Baseline", value: base.values[metric] }, ...tables.map((t, i) => ({ name: `#${i + 1}`, value: t.rec.values[metric] ?? null }))];
  const aligned = metrics.map((k) => ({ id: k, metric: LABELS[k] ?? k, unit: base.units[k], baseline: base.values[k], ...Object.fromEntries(tables.map((t, i) => [`c${i}`, t.rec.values[k] ?? null])) }));
  return (
    <>
      <Card title="Aligned KPI table" actions={<ExportButton title="Comparative analytics" filename="spectra6g-comparison" classifications={["simulated"]} sources={[base.label, ...tables.map((t) => t.rec.label)]} tables={tables.map((t, i) => ({ title: `Comparison ${i + 1}`, columns: [{ key: "metric", label: "Metric" }, { key: "unit", label: "Unit" }, { key: "baseline", label: "Baseline" }, { key: "comparison", label: "Comparison" }, { key: "abs", label: "Absolute Δ" }, { key: "pct", label: "Relative Δ", unit: "%" }, { key: "direction", label: "Direction" }, { key: "incompatible", label: "Note" }], rows: t.rows }))} assumptions={[base.label, ...tables.map((t, i) => `#${i + 1}: ${t.rec.label}`)]} />}>
        <ul className="mb-3 space-y-0.5 text-xs text-muted"><li>Baseline: {base.label}</li>{tables.map((t, i) => <li key={t.rec.key}>#{i + 1}: {t.rec.label}</li>)}</ul>
        <DataTable caption="Aligned KPIs" rows={aligned} dense pageSize={20} columns={[
          { key: "metric", header: "Metric" }, { key: "unit", header: "Unit" }, { key: "baseline", header: "Baseline", align: "right", value: (r) => (r.baseline === null ? null : Number((r.baseline as number).toFixed(3))) },
          ...tables.map((t, i) => ({ key: `c${i}`, header: `#${i + 1}`, align: "right" as const, render: (r: typeof aligned[number]) => { const d = t.rows.find((x) => x.metric === r.metric)!; return <span className="num">{fmt((r as Record<string, unknown>)[`c${i}`] as number | null, 3)} {d.abs !== null && <span className={d.direction === "beneficial" ? "text-emerald-700 dark:text-emerald-400" : d.direction === "adverse" ? "text-critical" : "text-muted"}>({d.pct === null ? "n/a %" : `${d.pct > 0 ? "+" : ""}${d.pct.toFixed(1)}%`})</span>}</span>; } })),
        ]} />
      </Card>
      <ChartFrame title="Metric comparison" height={260} classification={["simulated"]} actions={<Select aria-label="Metric" value={metric} onChange={(e) => setMetric(e.target.value)} className="h-8 w-56">{metrics.map((k) => <option key={k} value={k}>{LABELS[k] ?? k}</option>)}</Select>} table={{ columns: [{ key: "name", header: "Record" }, { key: "value", header: LABELS[metric] ?? metric, unit: base.units[metric], align: "right" }], rows: chart as never }}>
        <SimpleBarChart data={chart} xKey="name" bars={[{ key: "value", name: `${LABELS[metric] ?? metric} (${base.units[metric]})` }]} colorByIndex={[PALETTE.nav, ...SERIES_COLORS]} unit={base.units[metric]} />
      </ChartFrame>
    </>
  );
}

function Detail({ base, tables }: { base: CompRecord; tables: { rec: CompRecord; rows: DeltaRow[] }[] }) {
  const [i, setI] = useState(0);
  const t = tables[Math.min(i, tables.length - 1)];
  const ben = t.rows.filter((r) => r.direction === "beneficial"), adv = t.rows.filter((r) => r.direction === "adverse");
  const diffAssump = [...t.rec.assumptions.filter((a) => !base.assumptions.includes(a)).map((a) => `+ ${a}`), ...base.assumptions.filter((a) => !t.rec.assumptions.includes(a)).map((a) => `− ${a}`)];
  return (
    <>
      <Field label="Comparison record" htmlFor="td-r"><Select id="td-r" value={i} onChange={(e) => setI(Number(e.target.value))} className="max-w-xl">{tables.map((x, k) => <option key={x.rec.key} value={k}>#{k + 1} {x.rec.label}</option>)}</Select></Field>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={`Beneficial (${ben.length})`}><ul className="space-y-1 text-sm">{ben.map((r) => <li key={r.metric}>{r.metric}: <span className="num">{fmt(r.abs, 3)} {r.unit}</span> {r.pct !== null && <span className="text-muted">({r.pct.toFixed(1)}%)</span>}</li>)}{!ben.length && <li className="text-muted">None</li>}</ul></Card>
        <Card title={`Adverse trade-offs (${adv.length})`}><ul className="space-y-1 text-sm">{adv.map((r) => <li key={r.metric} className="text-critical">{r.metric}: <span className="num">{fmt(r.abs, 3)} {r.unit}</span> {r.pct !== null && `(${r.pct.toFixed(1)}%)`}</li>)}{!adv.length && <li className="text-muted">None</li>}</ul></Card>
      </div>
      <Card title="Absolute and relative deltas" actions={<ExportButton title="Trade-off detail" filename="spectra6g-tradeoffs" classifications={["simulated"]} sources={[base.label, t.rec.label]} tables={[{ title: "Deltas", columns: [{ key: "metric", label: "Metric" }, { key: "unit", label: "Unit" }, { key: "baseline", label: "Baseline" }, { key: "comparison", label: "Comparison" }, { key: "abs", label: "Absolute Δ" }, { key: "pct", label: "Relative Δ", unit: "%" }, { key: "direction", label: "Direction" }], rows: t.rows }]} assumptions={diffAssump} />}>
        <DataTable caption="Delta table" rows={t.rows.map((r) => ({ ...r, id: r.metric }))} dense pageSize={20} columns={[
          { key: "metric", header: "Metric" }, { key: "unit", header: "Unit" }, { key: "baseline", header: "Baseline", align: "right", value: (r) => (r.baseline === null ? null : Number(r.baseline.toFixed(3))) },
          { key: "comparison", header: "Comparison", align: "right", value: (r) => (r.comparison === null ? null : Number(r.comparison.toFixed(3))) }, { key: "abs", header: "Δ", align: "right", value: (r) => (r.abs === null ? null : Number(r.abs.toFixed(3))) },
          { key: "pct", header: "Δ %", align: "right", value: (r) => (r.pct === null ? null : Number(r.pct.toFixed(2))) },
          { key: "direction", header: "Direction", render: (r) => r.incompatible ? <Badge tone="warning">{r.incompatible}</Badge> : <Badge tone={r.direction === "beneficial" ? "success" : r.direction === "adverse" ? "critical" : "neutral"}>{r.direction}</Badge> },
        ]} />
        <p className="mt-2 text-xs text-muted">Δ % is null when the baseline is zero or missing. Direction uses each metric's documented better-when (e.g. lower cost is beneficial).</p>
      </Card>
      <Card title="Assumption differences">{diffAssump.length ? <ul className="space-y-1 text-xs">{diffAssump.map((a) => <li key={a} className="num">{a}</li>)}</ul> : <p className="text-sm text-muted">Same documented assumptions.</p>}</Card>
      <Button variant="ghost" size="sm" onClick={() => window.print()}>Print</Button>
    </>
  );
}
