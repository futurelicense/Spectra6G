import { Link } from "react-router-dom";
import { useMemo, useState } from "react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab, AssetSelector } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard, DataProvenanceBadge } from "@/components/shared/core";
import { TimeSeriesChart, SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { ThresholdAssessment } from "@/components/shared/ThresholdAssessment";
import { Callout, Card, Field, Select, Tabs } from "@/components/ui";
import { useFilteredAssets, useWs } from "@/store/data";
import { aggregateDaily, assetHistory } from "@/lib/demo/aggregate";
import { ratioOfSums } from "@/lib/compute/formulas";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { mean, quantile } from "@/lib/util";

const METRICS = [
  { key: "trafficMbps", label: "Traffic", unit: "Mbps" },
  { key: "utilizationPercent", label: "Utilization", unit: "%" },
  { key: "latencyMs", label: "Latency", unit: "ms" },
  { key: "availabilityPercent", label: "Availability", unit: "%" },
  { key: "sinrDb", label: "SINR", unit: "dB" },
] as const;

export default function Network() {
  const [tab, setTab] = useTab<"overview" | "measurement-explorer" | "congestion">("overview");
  return (
    <PageContainer>
      <PageHeader moduleId="M09" title="Network Performance Center" description="Throughput, latency, availability and congestion. Measured and simulated sources are always labeled; aggregates use ratios of sums." />
      <Tabs label="Network views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "measurement-explorer", label: "Measurement explorer" }, { id: "congestion", label: "Congestion" }]} />
      {tab === "overview" && <Overview />}
      {tab === "measurement-explorer" && <Explorer />}
      {tab === "congestion" && <Congestion />}
    </PageContainer>
  );
}

function Overview() {
  const assets = useFilteredAssets();
  const cls = Array.from(new Set(assets.map((a) => a.provenance.classification)));
  const thr = assets.map((a) => a.network.throughputMbps), cap = assets.map((a) => a.network.capacityMbps);
  const util = ratioOfSums(thr, cap.map((c, i) => (thr[i] === null ? null : c)));
  const lat = assets.map((a) => a.network.latencyMs).filter((x): x is number => x !== null).sort((a, b) => a - b);
  const av = assets.map((a) => a.network.availabilityPercent).filter((x): x is number => x !== null);
  const datasets = useWs("datasets");
  const agg = useMemo(() => aggregateDaily(assets, null, null, datasets), [assets, datasets]);
  const hasTraffic = agg.days.some((d) => d.trafficGb !== null);
  const hasAvail = agg.days.some((d) => d.availabilityPercent !== null);
  const byType = Object.entries(assets.reduce<Record<string, { t: number; c: number }>>((m, a) => { const k = ASSET_TYPE_LABELS[a.type]; m[k] = m[k] ?? { t: 0, c: 0 }; m[k].t += a.network.throughputMbps ?? 0; m[k].c += a.network.capacityMbps ?? 0; return m; }, {})).map(([type, v]) => ({ type, throughputGbps: v.t / 1000, capacityGbps: v.c / 1000 }));
  const congested = assets.filter((a) => a.network.throughputMbps !== null && a.network.capacityMbps ? a.network.throughputMbps / a.network.capacityMbps > 0.85 : false);
  if (!assets.length) return <EmptyState title="No assets in scope" />;
  return (
    <div className="space-y-5" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard label="Total throughput" value={thr.some((x) => x !== null) ? thr.reduce<number>((s, x) => s + (x ?? 0), 0) / 1000 : null} unit="Gbps" tone="spectrum" classification={cls} missingReason="no throughput data" />
        <MetricCard label="Aggregate utilization" value={util === null ? null : util * 100} unit="%" classification={cls} hint="Σ throughput / Σ capacity" missingReason="capacity unknown" />
        <MetricCard label="Median latency" value={lat.length ? quantile(lat, 0.5) : null} unit="ms" classification={cls} hint={lat.length ? `p90 ${quantile(lat, 0.9)?.toFixed(1)} ms` : undefined} missingReason="no latency data" />
        <MetricCard label="Mean availability" value={av.length ? mean(av) : null} unit="%" digits={3} tone="resilience" classification={cls} hint={`${assets.length - av.length} assets missing`} />
        <MetricCard label="Congested (> 85% capacity)" value={congested.length} digits={0} tone="critical" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <ChartFrame title={hasTraffic ? "Daily traffic" : "Daily availability"} description={hasTraffic ? "Integrated traffic volume (Gb/day) from hourly history" : "Mean hourly availability per day (Wi-Fi: share of scans in which the access point was visible). No traffic history recorded."} classification={agg.classifications.length ? agg.classifications : cls} table={{ columns: [{ key: "day", header: "Day" }, { key: "trafficGb", header: "Traffic", unit: "Gb", align: "right" }, { key: "availabilityPercent", header: "Availability", unit: "%", align: "right" }], rows: agg.days as never }}>
          {hasTraffic ? <TimeSeriesChart data={agg.days as never} xKey="day" series={[{ key: "trafficGb", name: "Traffic (Gb/day)", color: PALETTE.spectrum }]} unit="Gb" area /> : hasAvail ? <TimeSeriesChart data={agg.days as never} xKey="day" series={[{ key: "availabilityPercent", name: "Availability (%)", color: PALETTE.resilience }]} unit="%" /> : <p className="p-6 text-sm text-muted">No history.</p>}
        </ChartFrame>
        <ChartFrame title="Throughput vs capacity by asset type" classification={cls} table={{ columns: [{ key: "type", header: "Type" }, { key: "throughputGbps", header: "Throughput", unit: "Gbps", align: "right" }, { key: "capacityGbps", header: "Capacity", unit: "Gbps", align: "right" }], rows: byType as never }}>
          <SimpleBarChart data={byType} xKey="type" bars={[{ key: "throughputGbps", name: "Throughput (Gbps)", color: PALETTE.spectrum }, { key: "capacityGbps", name: "Capacity (Gbps)", color: PALETTE.muted }]} layout="vertical" unit="Gbps" />
        </ChartFrame>
      </div>
      <Card title="Network asset table" actions={<ExportButton title="Network metrics" filename="spectra6g-network" classifications={cls} sources={["Asset registry"]} tables={[{ title: "Assets", columns: [{ key: "name", label: "Asset" }, { key: "throughputMbps", label: "Throughput", unit: "Mbps" }, { key: "capacityMbps", label: "Capacity", unit: "Mbps" }, { key: "latencyMs", label: "Latency", unit: "ms" }, { key: "packetLossPercent", label: "Packet loss", unit: "%" }, { key: "availabilityPercent", label: "Availability", unit: "%" }], rows: assets.map((a) => ({ name: a.name, ...a.network })) }]} />}>
        <DataTable caption="Network assets" rows={assets} searchable pageSize={15} columns={[
          { key: "name", header: "Asset" }, { key: "thr", header: "Throughput", unit: "Mbps", align: "right", value: (a) => a.network.throughputMbps }, { key: "cap", header: "Capacity", unit: "Mbps", align: "right", value: (a) => a.network.capacityMbps },
          { key: "lat", header: "Latency", unit: "ms", align: "right", value: (a) => a.network.latencyMs }, { key: "pl", header: "Loss", unit: "%", align: "right", value: (a) => a.network.packetLossPercent }, { key: "av", header: "Avail.", unit: "%", align: "right", value: (a) => a.network.availabilityPercent },
          { key: "cls", header: "Source", render: (a) => <DataProvenanceBadge classification={a.provenance.classification} /> },
        ]} />
      </Card>
    </div>
  );
}

function Explorer() {
  const assets = useWs("assets");
  const datasets = useWs("datasets");
  const [assetId, setAssetId] = useState<string | null>(null);
  const [metric, setMetric] = useState<(typeof METRICS)[number]["key"]>("trafficMbps");
  const [days, setDays] = useState(7);
  const asset = assets.find((a) => a.id === assetId) ?? null;
  const hist = asset ? assetHistory(asset, datasets) : null;
  const m = METRICS.find((x) => x.key === metric)!;
  const win = (hist ?? []).slice(-days * 24).map((h) => ({ timestamp: h.timestamp, value: h[metric] }));
  const vals = win.map((w) => w.value).filter((v): v is number => v !== null);
  const sorted = [...vals].sort((a, b) => a - b);
  const missing = win.length - vals.length;
  return (
    <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-measurement-explorer" aria-labelledby="tab-measurement-explorer">
      <Card title="Query">
        <div className="space-y-3">
          <AssetSelector value={assetId} onChange={setAssetId} id="me-asset" />
          <Field label="Metric" htmlFor="me-metric"><Select id="me-metric" value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>{METRICS.map((x) => <option key={x.key} value={x.key}>{x.label} ({x.unit})</option>)}</Select></Field>
          <Field label="Window" htmlFor="me-days"><Select id="me-days" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={1}>24 hours</option><option value={7}>7 days</option><option value={30}>30 days</option></Select></Field>
          <Callout tone="info">OpenCelliD / Ookla / NTIA measurement adapters are not verified in this deployment. Explorer shows workspace time series only.</Callout>
        </div>
      </Card>
      <div className="space-y-5 xl:col-span-2">
        {!asset ? <EmptyState title="Select an asset" /> : !hist ? <Callout tone="warning">No time-series measurements for this asset. Import a measurement dataset in Settings → Data, storage and backup.</Callout> : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <MetricCard label="Mean" value={vals.length ? mean(vals) : null} unit={m.unit} classification={[asset.provenance.classification]} />
              <MetricCard label="p10" value={quantile(sorted, 0.1)} unit={m.unit} />
              <MetricCard label="p90" value={quantile(sorted, 0.9)} unit={m.unit} />
              <MetricCard label="Missing samples" value={missing} digits={0} tone="nav" hint="never interpolated" />
            </div>
            <ChartFrame title={`${m.label} — ${asset.name}`} classification={[asset.provenance.classification]} height={300} table={{ columns: [{ key: "timestamp", header: "Timestamp (UTC)" }, { key: "value", header: m.label, unit: m.unit, align: "right" }], rows: win as never }}>
              <TimeSeriesChart data={win as never} series={[{ key: "value", name: `${m.label} (${m.unit})`, color: PALETTE.spectrum }]} unit={m.unit} />
            </ChartFrame>
          </>
        )}
      </div>
    </div>
  );
}

function Congestion() {
  const assets = useFilteredAssets();
  return (
    <div className="space-y-4" role="tabpanel" id="panel-congestion" aria-labelledby="tab-congestion">
      <ThresholdAssessment id="congestion" title="Capacity utilization check" rows={assets.filter((a) => a.network.capacityMbps !== null || a.network.throughputMbps !== null)} metricLabel="Capacity utilization" unit="%" defaultThreshold={85} op="gt" valueOf={(a) => (a.network.throughputMbps !== null && a.network.capacityMbps ? (a.network.throughputMbps / a.network.capacityMbps) * 100 : null)} />
      <p className="text-sm text-muted">To forecast traffic, use <Link className="text-spectrum underline" to="/forecast?tab=new-prediction&engine=SPE-03">Forecast → Network traffic</Link>.</p>
    </div>
  );
}
