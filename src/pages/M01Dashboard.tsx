import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Activity as ActivityIcon, BrainCircuit, FlaskConical, RefreshCw, Target, Radio, Zap, ShieldCheck, Gauge } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, RecommendationPanel, useTab, useGatewayStatus } from "@/components/shared/widgets";
import { ChartFrame, DataTable, MetricCard, EmptyState, ProvenanceDrawer, DataProvenanceBadge } from "@/components/shared/core";
import { SimpleBarChart, TimeSeriesChart, PALETTE } from "@/components/shared/charts";
import { Badge, Button, Card, Field, Input, KV, Select, Tabs, Callout } from "@/components/ui";
import { useActiveWorkspace, useData, useFilteredAssets, useWs } from "@/store/data";
import { portfolioIndices, assetIndices, riskBand, type IndexBreakdown } from "@/lib/compute/indices";
import { aggregateDaily } from "@/lib/demo/aggregate";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { fmt, fmtDate } from "@/lib/util";
import { DEMO } from "@/lib/demo/generator";
import type { Classification } from "@/lib/schemas";

type MetricKey = "SEI" | "EEI" | "IRI" | "SPI";

const cls0 = (c: Classification[]) => (c.length ? c : ["simulated"]) as Classification[];

export default function Dashboard() {
  const [tab, setTab] = useTab<"overview" | "metric-detail">("overview");
  const ws = useActiveWorkspace()!;
  const assets = useFilteredAssets();
  const allAssets = useWs("assets");
  const filters = useData((s) => s.filters);
  const setFilters = useData((s) => s.setFilters);
  const evaluateAlerts = useData((s) => s.evaluateAlerts);
  const toast = useData((s) => s.toast);
  const alerts = useWs("alerts");
  const predictions = useWs("predictions");
  const sims = useWs("simulations");
  const opts = useWs("optimization");
  const activity = useWs("activity");
  const datasets = useWs("datasets");
  const gw = useGatewayStatus();
  const [metric, setMetric] = useState<MetricKey>("SPI");
  const [provOpen, setProvOpen] = useState(false);

  const idx = useMemo(() => portfolioIndices(assets, ws.weights), [assets, ws.weights]);
  const from = filters.from ?? null, to = filters.to ?? null;
  const daily = useMemo(() => aggregateDaily(assets, from, to, datasets), [assets, from, to, datasets]);
  const dailyCls = (daily.classifications.length ? daily.classifications : cls0(idx.classifications)) as Classification[];
  const has = (k: keyof (typeof daily.days)[number]) => daily.days.some((d) => d[k] !== null);
  // Plot what the history actually carries: traffic/energy for full asset records; utilization/visibility for Wi-Fi proxy data.
  const trendSeries = [
    ...(has("trafficGb") ? [{ key: "trafficGb", name: "Traffic (GB/day)", color: PALETTE.spectrum }] : []),
    ...(has("energyKwh") ? [{ key: "energyKwh", name: "Energy (kWh/day)", color: PALETTE.energy }] : []),
    ...(!has("trafficGb") && has("peakUtil") ? [{ key: "peakUtil", name: "Peak channel utilization (%)", color: PALETTE.spectrum }] : []),
    ...(!has("trafficGb") && has("availabilityPercent") ? [{ key: "availabilityPercent", name: "Mean visibility / availability (%)", color: PALETTE.resilience }] : []),
  ];
  const cls = cls0(idx.classifications);

  const byType = useMemo(() => {
    const m = new Map<string, { type: string; simulated: number; observed: number; other: number }>();
    for (const a of assets) {
      const r = m.get(a.type) ?? { type: ASSET_TYPE_LABELS[a.type], simulated: 0, observed: 0, other: 0 };
      if (a.provenance.classification === "simulated") r.simulated++; else if (a.provenance.classification === "observed") r.observed++; else r.other++;
      m.set(a.type, r);
    }
    return [...m.values()];
  }, [assets]);
  const risk = useMemo(() => {
    const c = { low: 0, moderate: 0, elevated: 0, high: 0, unknown: 0 };
    for (const a of assets) c[riskBand(assetIndices(a, ws.weights).IRI.value)]++;
    return Object.entries(c).map(([band, count]) => ({ band, count }));
  }, [assets, ws.weights]);

  const recent = useMemo(() => [
    ...predictions.map((p) => ({ id: p.id, kind: "Prediction", label: `${p.engineId} · ${p.modelId}`, status: p.status, source: p.executionSource, at: p.createdAt, to: `/forecast?tab=prediction-detail&id=${p.id}` })),
    ...sims.map((s) => ({ id: s.id, kind: "Simulation", label: `Scenario ${s.scenarioId.slice(-8)}`, status: s.status, source: "local engine", at: s.createdAt, to: `/simulate?view=run&tab=run-results&id=${s.id}` })),
    ...opts.map((o) => ({ id: o.id, kind: "Optimization", label: `${o.candidates.length} candidates`, status: o.status, source: o.algorithmVersion, at: o.createdAt, to: `/optimization?tab=recommended-configuration&id=${o.id}` })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8), [predictions, sims, opts]);

  const refresh = () => {
    const n = evaluateAlerts();
    toast("info", `Indicators recomputed for ${assets.length} assets; ${n} new alert(s).`);
  };

  const kpiTable = { title: "Executive KPIs", columns: [{ key: "metric", label: "Metric" }, { key: "value", label: "Value" }, { key: "unit", label: "Unit" }, { key: "basis", label: "Basis" }], rows: [
    { metric: "Assets (filtered)", value: assets.length, unit: "count", basis: `${idx.eligible} eligible` },
    { metric: "SEI", value: idx.SEI.value, unit: "index", basis: idx.SEI.denominator },
    { metric: "EEI", value: idx.EEI.value, unit: "index", basis: idx.EEI.denominator },
    { metric: "IRI", value: idx.IRI.value, unit: "index", basis: idx.IRI.denominator },
    { metric: "SPI", value: idx.SPI.value, unit: "index", basis: idx.SPI.formula },
    { metric: "Aggregate spectral efficiency", value: idx.aggregateSE, unit: "bit/s/Hz", basis: "ratio of sums" },
    { metric: "Aggregate energy efficiency", value: idx.aggregateEE, unit: "bit/J", basis: "ratio of sums" },
    { metric: "Total power", value: idx.totalPowerKw, unit: "kW", basis: "sum" },
    ...Object.entries(idx.missingCounts).map(([k, v]) => ({ metric: `Missing: ${k}`, value: v, unit: "count", basis: "completeness" })),
  ] };

  return (
    <PageContainer>
      <PageHeader moduleId="M01" title="Executive Intelligence Dashboard" description="Consolidated spectrum, energy and resilience intelligence for the active workspace. Indicators recompute from eligible records whenever filters change."
        actions={<>
          <Button size="sm" variant="outline" onClick={refresh}><RefreshCw className="h-4 w-4" />Refresh</Button>
          <Link to="/forecast?tab=new-prediction"><Button size="sm" variant="outline"><BrainCircuit className="h-4 w-4" />Run prediction</Button></Link>
          <Link to="/simulate?view=scenarios&tab=scenario-editor"><Button size="sm" variant="outline"><FlaskConical className="h-4 w-4" />Create scenario</Button></Link>
          <Link to="/optimization?tab=objectives"><Button size="sm" variant="outline"><Target className="h-4 w-4" />Optimize</Button></Link>
          <ExportButton title="Executive dashboard (filtered)" filename="spectra6g-dashboard" classifications={cls} sources={[DEMO.name, "computation 1.0-proposed"]} tables={[kpiTable, { title: "Daily trend", columns: [{ key: "day", label: "Day" }, { key: "trafficGb", label: "Traffic", unit: "GB" }, { key: "energyKwh", label: "Energy", unit: "kWh" }, { key: "se", label: "Spectral efficiency", unit: "bit/s/Hz" }, { key: "ee", label: "Energy efficiency", unit: "bit/J" }], rows: daily.days as never }]} />
        </>}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Asset type" htmlFor="d-type"><Select id="d-type" value={filters.assetType} onChange={(e) => setFilters({ assetType: e.target.value })} className="w-48"><option value="all">All types</option>{Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="From (UTC)" htmlFor="d-from"><Input id="d-from" type="date" value={from ?? ""} onChange={(e) => setFilters({ from: e.target.value || null })} className="w-40" /></Field>
          <Field label="To (UTC)" htmlFor="d-to"><Input id="d-to" type="date" value={to ?? ""} onChange={(e) => setFilters({ to: e.target.value || null })} className="w-40" /></Field>
          <div className="flex flex-wrap items-center gap-2 pb-1 text-xs text-muted">
            <DataProvenanceBadge classification={cls} />
            <span>Gateway: {gw.data?.state === "online" ? "online" : gw.isLoading ? "checking" : "local mode (browser models, localStorage)"}</span>
            <span>· Datasets: {datasets.map((d) => `${d.name.slice(0, 40)} (${d.storageMode.replace(/_/g, " ")})`).join("; ") || "none"}</span>
          </div>
        </div>
      </PageHeader>
      <Tabs label="Dashboard views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "metric-detail", label: "Metric detail" }]} />

      {allAssets.length === 0 ? (
        <EmptyState title="No assets in this workspace" description="Add assets in the Assets page, import a dataset, or reset the demo fixture from Settings." action={<Link to="/assets"><Button>Open Assets page</Button></Link>} />
      ) : tab === "overview" ? (
        <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Spectrum Efficiency Index (SEI)" icon={<Radio className="h-3.5 w-3.5" />} value={idx.SEI.value} unit="/100" tone="spectrum" classification={cls} to="/domains?view=spectrum" onInspect={() => { setMetric("SEI"); setTab("metric-detail"); }} missingReason={idx.SEI.missing.join(", ")} hint={<>Aggregate SE <span className="num">{fmt(idx.aggregateSE, 2)}</span> bit/s/Hz</>} />
            <MetricCard label="Energy Efficiency Index (EEI)" icon={<Zap className="h-3.5 w-3.5" />} value={idx.EEI.value} unit="/100" tone="energy" classification={cls} to="/domains?view=energy" onInspect={() => { setMetric("EEI"); setTab("metric-detail"); }} missingReason={idx.EEI.missing.join(", ")} hint={<>Aggregate EE <span className="num">{fmt(idx.aggregateEE, 0)}</span> bit/J</>} />
            <MetricCard label="Infrastructure Resilience Index (IRI)" icon={<ShieldCheck className="h-3.5 w-3.5" />} value={idx.IRI.value} unit="/100" tone="resilience" classification={cls} to="/domains?view=resilience" onInspect={() => { setMetric("IRI"); setTab("metric-detail"); }} missingReason="no asset with complete inputs" hint={<>{idx.IRI.denominator}</>} />
            <MetricCard label="SPECTRA Performance Index (SPI)" icon={<Gauge className="h-3.5 w-3.5" />} value={idx.SPI.value} unit="/100" tone="prediction" classification={cls} onInspect={() => { setMetric("SPI"); setTab("metric-detail"); }} missingReason={idx.SPI.missing.join(", ")} hint={<>Weights {ws.weights.spectrum.toFixed(2)}/{ws.weights.energy.toFixed(2)}/{ws.weights.resilience.toFixed(2)}</>} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Assets in scope" value={assets.length} digits={0} tone="nav" to="/assets" hint={`${allAssets.length} in workspace`} />
            <MetricCard label="Total modeled power" value={idx.totalPowerKw} unit="kW" tone="energy" classification={cls} />
            <MetricCard label="Total throughput" value={idx.totalThroughputMbps} unit="Mbps" digits={0} tone="spectrum" classification={cls} />
            <MetricCard label="Active alerts" value={alerts.filter((a) => a.status === "new" || a.status === "reviewed").length} digits={0} tone="critical" hint="Evaluated in active session only" />
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <ChartFrame title="Performance trend (historical)" description={`Daily ratio-of-sums aggregates over ${daily.included} assets with hourly history${daily.excluded ? `; ${daily.excluded} excluded (no history)` : ""}. Days without data stay empty. Predictions are shown separately below.`} classification={dailyCls}
                table={{ columns: [{ key: "day", header: "Day" }, { key: "trafficGb", header: "Traffic", unit: "GB", align: "right" }, { key: "energyKwh", header: "Energy", unit: "kWh", align: "right" }, { key: "ee", header: "EE", unit: "bit/J", align: "right" }, { key: "peakUtil", header: "Peak util.", unit: "%", align: "right" }, { key: "availabilityPercent", header: "Availability", unit: "%", align: "right" }], rows: daily.days as never }}>
                {daily.days.length && trendSeries.length ? <TimeSeriesChart xKey="day" data={daily.days as never} series={trendSeries} /> : <EmptyState title="No historical records in range" />}
              </ChartFrame>
            </div>
            <ChartFrame title="Risk distribution (IRI bands)" description="Unknown = IRI unavailable (missing calibrated inputs), never treated as zero." classification={cls}
              table={{ columns: [{ key: "band", header: "Band" }, { key: "count", header: "Assets", align: "right" }], rows: risk as never }}>
              <SimpleBarChart data={risk} xKey="band" bars={[{ key: "count", name: "Assets" }]} colorByIndex={[PALETTE.resilience, PALETTE.energy, "#EA580C", PALETTE.critical, PALETTE.muted]} />
            </ChartFrame>
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <Card title="Assets by type and source" description="Counts by classification">
              <DataTable caption="Assets by type and source" rows={byType.map((r) => ({ ...r, id: r.type }))} columns={[{ key: "type", header: "Type" }, { key: "simulated", header: "Simulated", align: "right" }, { key: "observed", header: "Observed", align: "right" }, { key: "other", header: "Other", align: "right" }]} dense pageSize={10} />
            </Card>
            <Card title="Missing data" description="Unknowns stay null; affected indices are excluded, not zeroed.">
              <ul className="space-y-1.5 text-sm">{Object.entries(idx.missingCounts).map(([k, v]) => <li key={k} className="flex justify-between gap-2"><span className="text-muted">{k}</span><span className={`num ${v ? "text-orange-700 dark:text-orange-300" : ""}`}>{v}</span></li>)}</ul>
            </Card>
            <Card title="Alerts and recommendations" actions={<Button size="sm" variant="ghost" onClick={refresh}>Evaluate</Button>}>
              <RecommendationPanel alerts={alerts} limit={4} compact />
            </Card>
          </div>
          <Card title="Recent experiments" description="Predictions, optimizations and simulations in this workspace" actions={<ActivityIcon className="h-4 w-4 text-muted" />}>
            {recent.length ? (
              <DataTable caption="Recent experiments" rows={recent} columns={[
                { key: "kind", header: "Type" }, { key: "label", header: "Detail", render: (r) => <Link className="text-spectrum hover:underline" to={r.to}>{r.label}</Link> },
                { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "completed" ? "success" : r.status === "failed" ? "critical" : "warning"}>{r.status}</Badge> },
                { key: "source", header: "Execution source" }, { key: "at", header: "When", render: (r) => fmtDate(r.at) },
              ]} dense pageSize={8} />
            ) : <p className="text-sm text-muted">No experiments yet. <Link to="/forecast?tab=new-prediction" className="text-spectrum underline">Run a prediction</Link> or <Link to="/simulate?view=run" className="text-spectrum underline">a simulation</Link>.</p>}
            {activity.length > 0 && <p className="mt-3 text-xs text-muted">Last activity: {activity[activity.length - 1].event} · {fmtDate(activity[activity.length - 1].timestamp)}</p>}
          </Card>
        </div>
      ) : (
        <div role="tabpanel" id="panel-metric-detail" aria-labelledby="tab-metric-detail" className="space-y-5">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Metric" htmlFor="md-metric"><Select id="md-metric" value={metric} onChange={(e) => setMetric(e.target.value as MetricKey)} className="w-60">
              <option value="SEI">Spectrum Efficiency Index (SEI)</option><option value="EEI">Energy Efficiency Index (EEI)</option><option value="IRI">Infrastructure Resilience Index (IRI)</option><option value="SPI">SPECTRA Performance Index (SPI)</option>
            </Select></Field>
            <Button variant="outline" size="sm" onClick={() => setProvOpen(true)}>Inspect source</Button>
          </div>
          <MetricBreakdown name={metric} b={idx[metric]} eligible={idx.eligible} />
          <ChartFrame title={`${metric === "SEI" ? "Spectral efficiency" : metric === "EEI" ? "Energy efficiency" : "Availability"} history (daily)`} description="Physical quantity underlying the index; ratio of sums per day." classification={dailyCls}
            table={{ columns: [{ key: "day", header: "Day" }, { key: "se", header: "SE", unit: "bit/s/Hz", align: "right" }, { key: "ee", header: "EE", unit: "bit/J", align: "right" }, { key: "availabilityPercent", header: "Availability", unit: "%", align: "right" }], rows: daily.days as never }}>
            <TimeSeriesChart xKey="day" data={daily.days as never} series={metric === "SEI" ? [{ key: "se", name: "SE (bit/s/Hz)", color: PALETTE.spectrum }] : metric === "EEI" ? [{ key: "ee", name: "EE (bit/J)", color: PALETTE.energy }] : [{ key: "availabilityPercent", name: "Availability (%)", color: PALETTE.resilience }]} />
          </ChartFrame>
          <ProvenanceDrawer open={provOpen} onClose={() => setProvOpen(false)} provenance={assets[0]?.provenance ?? null} title={`${metric} source provenance`}>
            <p className="text-xs text-muted">Computed by computation library 1.0-proposed from {idx.eligible} eligible asset records. Representative asset provenance shown above.</p>
          </ProvenanceDrawer>
        </div>
      )}
      {ws.mode === "live" && <Callout tone="warning">Live · Wi-Fi mode: figures come from nearby Wi-Fi access points collected on your laptop. They stand in for 6G telemetry and are not 6G measurements. Other assets are hidden until you switch mode.</Callout>}
    </PageContainer>
  );
}

function MetricBreakdown({ name, b, eligible }: { name: string; b: IndexBreakdown; eligible: number }) {
  return (
    <Card title={`${name} calculation breakdown`} description={b.formula}>
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted">Value</p>
          <p className="num mt-1 text-3xl font-semibold">{b.value === null ? "—" : fmt(b.value, 2)}</p>
          {b.value === null && <p className="mt-1 text-xs text-orange-700 dark:text-orange-300">Unavailable — missing: {b.missing.join(", ") || "inputs"}</p>}
        </div>
        <div className="md:col-span-2">
          <KV items={[
            ...Object.entries(b.inputs).map(([k, v]) => [k, <span key={k} className="num">{v === null ? "null (missing)" : fmt(v as number, 4)}</span>] as [string, React.ReactNode]),
            ["Denominator / basis", b.denominator ?? "—"], ["Eligible records", eligible],
          ]} />
        </div>
      </div>
    </Card>
  );
}
