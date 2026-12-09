import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard, DataProvenanceBadge } from "@/components/shared/core";
import { SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { ThresholdAssessment } from "@/components/shared/ThresholdAssessment";
import { Badge, Button, Callout, Card, Field, KV, NumberInput, Tabs } from "@/components/ui";
import { useActiveWorkspace, useFilteredAssets } from "@/store/data";
import { assetIndices, portfolioIndices, riskBand, type RiskBand } from "@/lib/compute/indices";
import { backupHours } from "@/lib/compute/formulas";
import { assetModel } from "@/lib/demo/generator";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import type { Asset } from "@/lib/schemas";
import { fmt } from "@/lib/util";

const IMPACT: Record<Asset["type"], "low" | "medium" | "high"> = { small_cell: "low", experimental_node: "low", renewable_system: "low", backup_power: "medium", macro_base_station: "medium", backhaul: "high", edge_node: "high", data_center: "high" };
const LIKELIHOOD = (f: number | null) => (f === null ? "unknown" : f < 0.02 ? "low" : f < 0.06 ? "medium" : "high");
const BAND_TONE: Record<RiskBand, "success" | "warning" | "critical" | "neutral" | "energy"> = { low: "success", moderate: "energy", elevated: "warning", high: "critical", unknown: "neutral" };

export default function Resilience() {
  const [tab, setTab] = useTab<"overview" | "continuity-assessment" | "risk-thresholds">("overview");
  return (
    <PageContainer>
      <PageHeader moduleId="M10" title="Infrastructure Resilience Center" description="Composite resilience (IRI), modeled continuity and risk. Failure probabilities in the demo are simulated assumptions and are not calibrated — they are never presented as predictions." />
      <Tabs label="Resilience views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "continuity-assessment", label: "Continuity assessment" }, { id: "risk-thresholds", label: "Risk thresholds" }]} />
      {tab === "overview" && <Overview />}
      {tab === "continuity-assessment" && <Continuity />}
      {tab === "risk-thresholds" && <RiskThresholds />}
    </PageContainer>
  );
}

function Overview() {
  const ws = useActiveWorkspace()!;
  const assets = useFilteredAssets();
  const idx = portfolioIndices(assets, ws.weights);
  const rows = useMemo(() => assets.map((a) => { const i = assetIndices(a, ws.weights); return { id: a.id, name: a.name, type: ASSET_TYPE_LABELS[a.type], iri: i.IRI.value, band: riskBand(i.IRI.value), missing: i.IRI.missing, f: a.resilience.failureProbability, impact: IMPACT[a.type], likelihood: LIKELIHOOD(a.resilience.failureProbability), redundancy: a.resilience.redundancyScore, recovery: a.resilience.recoveryHours, backup: a.resilience.backupHours, cls: a.provenance.classification }; }), [assets, ws.weights]);
  const dist = (["low", "moderate", "elevated", "high", "unknown"] as RiskBand[]).map((b) => ({ band: b, count: rows.filter((r) => r.band === b).length }));
  const L = ["high", "medium", "low", "unknown"] as const, I = ["low", "medium", "high"] as const;
  const [cell, setCell] = useState<{ l: string; i: string } | null>(null);
  const shown = cell ? rows.filter((r) => r.likelihood === cell.l && r.impact === cell.i) : rows.filter((r) => r.band === "high" || r.band === "elevated");
  if (!assets.length) return <EmptyState title="No assets in scope" />;
  return (
    <div className="space-y-5" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Mean IRI" value={idx.IRI.value} unit="/100" tone="resilience" classification={idx.classifications} hint={`${idx.IRI.missing.length ? "" : ""}eligible ${rows.filter((r) => r.iri !== null).length}/${rows.length}`} />
        <MetricCard label="High / elevated risk" value={rows.filter((r) => r.band === "high" || r.band === "elevated").length} digits={0} tone="critical" />
        <MetricCard label="Unknown (missing inputs)" value={rows.filter((r) => r.band === "unknown").length} digits={0} tone="nav" hint="excluded from IRI mean" />
        <MetricCard label="Assets with backup < 4 h" value={rows.filter((r) => r.backup !== null && r.backup < 4).length} digits={0} tone="energy" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Risk matrix" description="Likelihood = failure-probability band (simulated, uncalibrated); impact = asset-type criticality assumption. Select a cell to filter.">
          <table className="w-full border-separate border-spacing-1 text-center text-sm" aria-label="Risk matrix">
            <thead><tr><th className="text-xs text-muted">Likelihood ↓ / Impact →</th>{I.map((i) => <th key={i} scope="col" className="text-xs font-medium capitalize">{i}</th>)}</tr></thead>
            <tbody>
              {L.map((l) => (
                <tr key={l}>
                  <th scope="row" className="text-xs font-medium capitalize">{l}</th>
                  {I.map((i) => {
                    const n = rows.filter((r) => r.likelihood === l && r.impact === i).length;
                    const sev = l === "unknown" ? 0 : (l === "high" ? 3 : l === "medium" ? 2 : 1) * (i === "high" ? 3 : i === "medium" ? 2 : 1);
                    const bg = l === "unknown" ? "bg-subtle" : sev >= 6 ? "bg-red-100 dark:bg-red-950" : sev >= 3 ? "bg-amber-100 dark:bg-amber-950" : "bg-emerald-50 dark:bg-emerald-950";
                    const active = cell?.l === l && cell?.i === i;
                    return <td key={i}><button className={`num h-14 w-full rounded-md ${bg} ${active ? "ring-2 ring-spectrum" : ""}`} aria-pressed={active} aria-label={`${l} likelihood, ${i} impact: ${n} assets`} onClick={() => setCell(active ? null : { l, i })}>{n}</button></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <ChartFrame title="IRI risk band distribution" classification={idx.classifications} table={{ columns: [{ key: "band", header: "Band" }, { key: "count", header: "Assets", align: "right" }], rows: dist as never }}>
          <SimpleBarChart data={dist} xKey="band" bars={[{ key: "count", name: "Assets" }]} colorByIndex={[PALETTE.resilience, PALETTE.energy, "#F97316", PALETTE.critical, PALETTE.muted]} />
        </ChartFrame>
      </div>
      <Card title={cell ? `Assets: ${cell.l} likelihood × ${cell.i} impact` : "High and elevated risk assets"} actions={<ExportButton title="Resilience assessment" filename="spectra6g-resilience" classifications={idx.classifications} sources={["Asset registry", "IRI 1.0-proposed"]} tables={[{ title: "Assets", columns: [{ key: "name", label: "Asset" }, { key: "type", label: "Type" }, { key: "iri", label: "IRI" }, { key: "band", label: "Band" }, { key: "f", label: "Failure probability (simulated)" }, { key: "redundancy", label: "Redundancy" }, { key: "recovery", label: "Recovery", unit: "h" }, { key: "backup", label: "Backup", unit: "h" }], rows }]} limitations={["Failure probabilities in demo data are simulated and uncalibrated."]} />}>
        <DataTable caption="Risk assets" rows={shown} pageSize={12} columns={[
          { key: "name", header: "Asset" }, { key: "type", header: "Type" }, { key: "iri", header: "IRI", align: "right", value: (r) => (r.iri === null ? null : Number(r.iri.toFixed(1))) },
          { key: "band", header: "Band", render: (r) => <Badge tone={BAND_TONE[r.band]}>{r.band}</Badge> }, { key: "f", header: "F (sim.)", align: "right" },
          { key: "recovery", header: "Recovery", unit: "h", align: "right" }, { key: "backup", header: "Backup", unit: "h", align: "right" },
          { key: "missing", header: "Missing", value: (r) => r.missing.join(", ") || "—" }, { key: "cls", header: "Source", render: (r) => <DataProvenanceBadge classification={r.cls} /> },
        ]} />
      </Card>
    </div>
  );
}

function Continuity() {
  const assets = useFilteredAssets();
  const [target, setTarget] = useState<number | null>(4);
  const [eta, setEta] = useState<number | null>(0.95);
  const [loadOverride, setLoadOverride] = useState<number | null>(null);
  const rows = assets.filter((a) => a.energy.batteryCapacityKwh !== null || a.resilience.backupHours !== null).map((a) => {
    const m = assetModel(a);
    const load = loadOverride ?? m.criticalLoadKw;
    const computed = backupHours(a.energy.batteryCapacityKwh, a.energy.batteryReserveKwh, eta, load);
    return { id: a.id, name: a.name, type: ASSET_TYPE_LABELS[a.type], stored: a.energy.batteryCapacityKwh, reserve: a.energy.batteryReserveKwh, load, computed, recorded: a.resilience.backupHours, meets: computed === null || target === null ? null : computed >= target };
  });
  const evaluable = rows.filter((r) => r.computed !== null);
  return (
    <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-continuity-assessment" aria-labelledby="tab-continuity-assessment">
      <Card title="Assumptions">
        <div className="space-y-3">
          <Field label="Continuity target (hours)" htmlFor="ct-t"><NumberInput id="ct-t" value={target} onChange={setTarget} min={0} /></Field>
          <Field label="Discharge efficiency" htmlFor="ct-eta" error={eta === null || eta <= 0 || eta > 1 ? "0 < η ≤ 1" : null}><NumberInput id="ct-eta" value={eta} onChange={setEta} step={0.01} /></Field>
          <Field label="Critical load override (kW)" htmlFor="ct-load" hint="Empty = per-asset engineering assumption (idle + 50% of dynamic range)"><NumberInput id="ct-load" value={loadOverride} onChange={setLoadOverride} /></Field>
          <Callout tone="info">BACKUP = (stored − reserve) · η / critical load. Assumes full charge at outage start; no PV contribution.</Callout>
          <Link to="/simulate?view=scenarios&tab=scenario-editor&template=SC-004"><Button variant="outline" size="sm">Create grid-outage scenario (SC-004)</Button></Link>
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        <div className="grid gap-3 sm:grid-cols-3">
          <MetricCard label="Assets with storage" value={rows.length} digits={0} tone="nav" />
          <MetricCard label={`Meet ${target ?? "?"} h target`} value={target === null ? null : evaluable.filter((r) => r.meets).length} digits={0} tone="resilience" />
          <MetricCard label="Below target" value={target === null ? null : evaluable.filter((r) => r.meets === false).length} digits={0} tone="critical" />
        </div>
        <Card title="Continuity table" actions={<ExportButton title="Continuity assessment" filename="spectra6g-continuity" classifications={["estimated", "simulated"]} sources={["BACKUP formula 1.0"]} tables={[{ title: "Continuity", columns: [{ key: "name", label: "Asset" }, { key: "stored", label: "Stored", unit: "kWh" }, { key: "reserve", label: "Reserve", unit: "kWh" }, { key: "load", label: "Critical load", unit: "kW" }, { key: "computed", label: "Backup (computed)", unit: "h" }, { key: "recorded", label: "Backup (recorded)", unit: "h" }], rows }]} assumptions={[`η = ${eta}`, `target ${target} h`]} />}>
          {rows.length ? <DataTable caption="Continuity" rows={rows} pageSize={15} columns={[
            { key: "name", header: "Asset" }, { key: "stored", header: "Stored", unit: "kWh", align: "right" }, { key: "reserve", header: "Reserve", unit: "kWh", align: "right" },
            { key: "load", header: "Load", unit: "kW", align: "right", value: (r) => Number(r.load.toFixed(2)) }, { key: "computed", header: "Backup", unit: "h", align: "right", value: (r) => (r.computed === null ? null : Number(r.computed.toFixed(2))) },
            { key: "recorded", header: "Recorded", unit: "h", align: "right" }, { key: "meets", header: "Target", render: (r) => (r.meets === null ? <Badge>unknown</Badge> : r.meets ? <Badge tone="success">meets</Badge> : <Badge tone="critical">below</Badge>) },
          ]} /> : <p className="text-sm text-muted">No assets with storage data in scope.</p>}
        </Card>
        {evaluable.length > 0 && <KV cols={3} items={[["Median backup", fmt([...evaluable].sort((a, b) => a.computed! - b.computed!)[Math.floor(evaluable.length / 2)].computed, 1, "h")], ["Missing storage data", rows.length - evaluable.length], ["Load basis", loadOverride === null ? "per-asset assumption" : `${loadOverride} kW`]]} />}
      </div>
    </div>
  );
}

function RiskThresholds() {
  const assets = useFilteredAssets();
  return (
    <div className="space-y-4" role="tabpanel" id="panel-risk-thresholds" aria-labelledby="tab-risk-thresholds">
      <Callout tone="info">Failure and recovery models need labeled outage data, which this workspace does not have. These checks compare recorded (simulated in the demo) values with your thresholds. To forecast availability, use <Link className="underline" to="/forecast?tab=new-prediction&engine=SPE-08">Forecast → Service continuity</Link>.</Callout>
      <ThresholdAssessment id="failure" title="Failure probability check" rows={assets} metricLabel="Recorded failure probability" unit="0–1" defaultThreshold={0.05} op="gt" valueOf={(a) => a.resilience.failureProbability} />
      <ThresholdAssessment id="recovery" title="Recovery time check" rows={assets} metricLabel="Recovery time" unit="h" defaultThreshold={24} op="gt" valueOf={(a) => a.resilience.recoveryHours} />
    </div>
  );
}
