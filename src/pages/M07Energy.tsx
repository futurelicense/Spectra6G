import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab, AssetSelector } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard } from "@/components/shared/core";
import { TimeSeriesChart, SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { Button, Callout, Card, Field, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useFilteredAssets, useWs } from "@/store/data";
import { portfolioIndices, energyIntensityKwhPerGb } from "@/lib/compute/indices";
import { energyCost, energyKwh, energyEfficiency } from "@/lib/compute/formulas";
import { aggregateDaily, assetHistory } from "@/lib/demo/aggregate";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { fmt } from "@/lib/util";

export interface TouBlock { id: string; label: string; startHour: number; endHour: number; usdPerKwh: number }
const DEFAULT_TOU: TouBlock[] = [
  { id: "off", label: "Off-peak", startHour: 0, endHour: 14, usdPerKwh: 0.09 },
  { id: "peak", label: "Peak", startHour: 14, endHour: 20, usdPerKwh: 0.18 },
  { id: "eve", label: "Evening", startHour: 20, endHour: 24, usdPerKwh: 0.09 },
];
export function validateTou(blocks: TouBlock[]): string[] {
  const e: string[] = [];
  const cover = new Array(24).fill(0);
  for (const b of blocks) {
    if (!(b.startHour >= 0 && b.endHour <= 24 && b.endHour > b.startHour)) e.push(`${b.label}: hours must satisfy 0 ≤ start < end ≤ 24`);
    if (!(b.usdPerKwh >= 0)) e.push(`${b.label}: rate must be ≥ 0`);
    for (let h = Math.max(0, b.startHour); h < Math.min(24, b.endHour); h++) cover[h]++;
  }
  const gaps = cover.map((c, h) => (c === 0 ? h : -1)).filter((h) => h >= 0);
  const overlaps = cover.map((c, h) => (c > 1 ? h : -1)).filter((h) => h >= 0);
  if (gaps.length) e.push(`Hours not covered: ${gaps.join(", ")}`);
  if (overlaps.length) e.push(`Overlapping hours: ${overlaps.join(", ")}`);
  return e;
}
const rateAt = (blocks: TouBlock[], hour: number) => blocks.find((b) => hour >= b.startHour && hour < b.endHour)?.usdPerKwh ?? null;

export default function Energy() {
  const [tab, setTab] = useTab<"overview" | "energy-profile">("overview");
  return (
    <PageContainer>
      <PageHeader moduleId="M07" title="Energy Efficiency Center" description="Energy consumption, efficiency and cost. Energy integrates power over actual time intervals (E = Σ P·Δt); gaps are reported, never filled with zero." />
      <Tabs label="Energy views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "energy-profile", label: "Energy profile" }]} />
      {tab === "overview" && <Overview />}
      {tab === "energy-profile" && <Profile />}
    </PageContainer>
  );
}

function Overview() {
  const ws = useActiveWorkspace()!;
  const assets = useFilteredAssets();
  const idx = portfolioIndices(assets, ws.weights);
  const datasets = useWs("datasets");
  const agg = useMemo(() => aggregateDaily(assets, null, null, datasets), [assets, datasets]);
  const eDays = agg.days.filter((d) => d.energyKwh !== null);
  const totalKwh = eDays.length ? eDays.reduce((s, d) => s + (d.energyKwh as number), 0) : null;
  const both = agg.days.filter((d) => d.energyKwh !== null && d.trafficGb !== null);
  const bothGb = both.reduce((s, d) => s + (d.trafficGb as number), 0), bothKwh = both.reduce((s, d) => s + (d.energyKwh as number), 0);
  const tariffs = assets.map((a) => a.energy.tariffUsdPerKwh);
  const cost = energyCost(assets.map((a) => (a.energy.powerKw !== null ? a.energy.powerKw * 24 : null)), tariffs);
  const byType = Object.entries(assets.reduce<Record<string, { kw: number; n: number }>>((m, a) => { if (a.energy.powerKw === null) return m; const k = ASSET_TYPE_LABELS[a.type]; m[k] = m[k] ?? { kw: 0, n: 0 }; m[k].kw += a.energy.powerKw; m[k].n++; return m; }, {})).map(([type, v]) => ({ type, kw: v.kw, n: v.n }));
  const table = assets.filter((a) => a.energy.powerKw !== null).map((a) => ({ id: a.id, name: a.name, type: ASSET_TYPE_LABELS[a.type], powerKw: a.energy.powerKw, ee: energyEfficiency(a.network.throughputMbps ?? a.spectrum.throughputMbps, a.energy.powerKw), intensity: energyIntensityKwhPerGb(a.network.throughputMbps ?? a.spectrum.throughputMbps, a.energy.powerKw), renewable: a.energy.renewableSharePercent, tariff: a.energy.tariffUsdPerKwh, dailyCost: a.energy.powerKw !== null && a.energy.tariffUsdPerKwh !== null ? a.energy.powerKw * 24 * a.energy.tariffUsdPerKwh : null }));
  if (!assets.length) return <EmptyState title="No assets in scope" />;
  return (
    <div className="space-y-5" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard label="Total power (current)" value={idx.totalPowerKw} unit="kW" tone="energy" classification={idx.classifications} missingReason="no power data" />
        <MetricCard label="Energy (history window)" value={totalKwh === null ? null : totalKwh / 1000} unit="MWh" digits={2} tone="energy" classification={idx.classifications} missingReason="no time-series history" hint={`${agg.included} assets with history · ${agg.excluded} without`} />
        <MetricCard label="Aggregate energy efficiency" value={idx.aggregateEE} unit="bit/J" digits={0} tone="energy" classification={idx.classifications} hint="Σ throughput / Σ power" />
        <MetricCard label="Energy intensity" value={bothGb > 0 ? bothKwh / bothGb : null} unit="kWh/GB" digits={4} tone="energy" missingReason="no traffic history" />
        <MetricCard label="Est. daily cost (current power × 24 h)" value={cost} unit="USD" digits={0} tone="energy" missingReason="missing tariff" hint="Σ(E·tariff); assets without tariff excluded" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <ChartFrame title="Daily energy and efficiency" description="Integrated from hourly history (simulated fixture where applicable)" classification={idx.classifications}
          table={{ columns: [{ key: "day", header: "Day" }, { key: "energyKwh", header: "Energy", unit: "kWh", align: "right" }, { key: "ee", header: "EE", unit: "bit/J", align: "right" }], rows: agg.days as never }}>
          {eDays.length ? <TimeSeriesChart data={agg.days as never} xKey="day" series={[{ key: "energyKwh", name: "Energy (kWh/day)", color: PALETTE.energy }]} unit="kWh" area /> : <p className="p-6 text-sm text-muted">No history available for assets in scope.</p>}
        </ChartFrame>
        <ChartFrame title="Power by asset type" classification={idx.classifications} table={{ columns: [{ key: "type", header: "Type" }, { key: "kw", header: "Power", unit: "kW", align: "right" }, { key: "n", header: "Assets", align: "right" }], rows: byType as never }}>
          <SimpleBarChart data={byType} xKey="type" bars={[{ key: "kw", name: "Power (kW)", color: PALETTE.energy }]} layout="vertical" unit="kW" />
        </ChartFrame>
      </div>
      <Card title="Asset energy table" actions={<ExportButton title="Energy metrics" filename="spectra6g-energy" classifications={idx.classifications} sources={["Asset registry", "computation 1.0-proposed"]} tables={[{ title: "Assets", columns: [{ key: "name", label: "Asset" }, { key: "type", label: "Type" }, { key: "powerKw", label: "Power", unit: "kW" }, { key: "ee", label: "EE", unit: "bit/J" }, { key: "intensity", label: "Intensity", unit: "kWh/GB" }, { key: "renewable", label: "Renewable share", unit: "%" }, { key: "tariff", label: "Tariff", unit: "USD/kWh" }, { key: "dailyCost", label: "Daily cost", unit: "USD" }], rows: table }]} />}>
        <DataTable caption="Asset energy" rows={table} searchable pageSize={15} columns={[
          { key: "name", header: "Asset" }, { key: "type", header: "Type" }, { key: "powerKw", header: "Power", unit: "kW", align: "right" }, { key: "ee", header: "EE", unit: "bit/J", align: "right" },
          { key: "intensity", header: "Intensity", unit: "kWh/GB", align: "right", value: (r) => (r.intensity === null ? null : Number(r.intensity.toFixed(4))) }, { key: "renewable", header: "Renewable", unit: "%", align: "right" }, { key: "dailyCost", header: "Daily cost", unit: "USD", align: "right", value: (r) => (r.dailyCost === null ? null : Number(r.dailyCost.toFixed(2))) },
        ]} />
      </Card>
    </div>
  );
}

function Profile() {
  const assets = useWs("assets");
  const datasets = useWs("datasets");
  const [assetId, setAssetId] = useState<string | null>(null);
  const [mode, setMode] = useState<"flat" | "tou">("flat");
  const [flat, setFlat] = useState<number | null>(null);
  const [tou, setTou] = useState<TouBlock[]>(DEFAULT_TOU);
  const [days, setDays] = useState(7);
  const asset = assets.find((a) => a.id === assetId) ?? null;
  const hist = asset ? assetHistory(asset, datasets) : null;
  const flatRate = flat ?? asset?.energy.tariffUsdPerKwh ?? null;
  const touErrs = mode === "tou" ? validateTou(tou) : [];
  const window = hist ? hist.slice(-days * 24).filter((h) => h.powerKw !== null) : [];
  const series = window.map((h, i) => {
    const raw = i + 1 < window.length ? (Date.parse(window[i + 1].timestamp) - Date.parse(h.timestamp)) / 3.6e6 : 1;
    const dt = raw > 0 && raw <= 2 ? raw : null; // intervals > 2 h are gaps, never integrated
    const e = dt === null ? null : h.powerKw * dt;
    const rate = mode === "flat" ? flatRate : touErrs.length ? null : rateAt(tou, new Date(h.timestamp).getUTCHours());
    return { timestamp: h.timestamp, powerKw: h.powerKw, energyKwh: e, rate, cost: rate === null || e === null ? null : e * rate, deltaHours: dt };
  });
  const e = energyKwh(series.map((s) => ({ powerKw: s.powerKw, deltaHours: s.deltaHours })));
  const cost = energyCost(series.map((s) => s.energyKwh), series.map((s) => s.rate));
  const peak = series.reduce((m, s) => Math.max(m, s.powerKw), 0);
  const hourly = Array.from({ length: 24 }, (_, h) => { const xs = series.filter((s) => new Date(s.timestamp).getUTCHours() === h); return { hour: `${String(h).padStart(2, "0")}:00`, avgKw: xs.length ? xs.reduce((a, b) => a + b.powerKw, 0) / xs.length : null, rate: mode === "flat" ? flatRate : rateAt(tou, h) }; });
  return (
    <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-energy-profile" aria-labelledby="tab-energy-profile">
      <div className="space-y-4">
        <Card title="Profile">
          <div className="space-y-3">
            <AssetSelector value={assetId} onChange={setAssetId} filter={(a) => a.energy.powerKw !== null} id="ep-asset" />
            <Field label="Window" htmlFor="ep-days"><Select id="ep-days" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></Select></Field>
          </div>
        </Card>
        <Card title="Tariff editor" description="Tariffs are modeling assumptions (USD/kWh)">
          <div className="space-y-3">
            <Field label="Structure" htmlFor="ep-mode"><Select id="ep-mode" value={mode} onChange={(e) => setMode(e.target.value as "flat" | "tou")}><option value="flat">Flat rate</option><option value="tou">Time of use (UTC hours)</option></Select></Field>
            {mode === "flat" ? (
              <Field label="Rate (USD/kWh)" htmlFor="ep-flat" hint={asset?.energy.tariffUsdPerKwh !== null && asset ? `Asset tariff: ${asset.energy.tariffUsdPerKwh}` : "Asset has no tariff — enter one"}><NumberInput id="ep-flat" value={flatRate} onChange={setFlat} min={0} step={0.001} /></Field>
            ) : (
              <div className="space-y-2">
                {tou.map((b, i) => (
                  <div key={b.id} className="grid grid-cols-[1fr_4rem_4rem_5rem_auto] items-end gap-1.5">
                    <Field label="Block" htmlFor={`tou-l-${i}`}><input id={`tou-l-${i}`} className="h-9 w-full rounded-md border border-line bg-card px-2 text-sm" value={b.label} onChange={(e) => setTou(tou.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} /></Field>
                    <Field label="Start" htmlFor={`tou-s-${i}`}><NumberInput id={`tou-s-${i}`} value={b.startHour} onChange={(v) => setTou(tou.map((x, k) => (k === i ? { ...x, startHour: v ?? 0 } : x)))} /></Field>
                    <Field label="End" htmlFor={`tou-e-${i}`}><NumberInput id={`tou-e-${i}`} value={b.endHour} onChange={(v) => setTou(tou.map((x, k) => (k === i ? { ...x, endHour: v ?? 0 } : x)))} /></Field>
                    <Field label="USD/kWh" htmlFor={`tou-r-${i}`}><NumberInput id={`tou-r-${i}`} value={b.usdPerKwh} step={0.001} onChange={(v) => setTou(tou.map((x, k) => (k === i ? { ...x, usdPerKwh: v ?? NaN } : x)))} /></Field>
                    <Button size="icon" variant="ghost" aria-label={`Remove ${b.label}`} onClick={() => setTou(tou.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                ))}
                <Button size="sm" variant="outline" onClick={() => setTou([...tou, { id: `b${Date.now()}`, label: "Block", startHour: 0, endHour: 1, usdPerKwh: 0.1 }])}><Plus className="h-4 w-4" />Add block</Button>
                {touErrs.length > 0 && <Callout tone="critical" title="Tariff invalid">{touErrs.map((x) => <div key={x}>{x}</div>)}</Callout>}
              </div>
            )}
          </div>
        </Card>
      </div>
      <div className="space-y-5 xl:col-span-2">
        {!asset ? <EmptyState title="Select an asset" description="Choose an asset with power data to view its energy profile." /> : !hist ? <Callout tone="warning" title="No time-series history">This asset has only a current power value ({fmt(asset.energy.powerKw, 2, "kW")}). Daily energy at constant power would be {fmt(asset.energy.powerKw !== null ? asset.energy.powerKw * 24 : null, 1, "kWh")} — shown as an estimate, not a measurement.</Callout> : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <MetricCard label="Energy" value={e.value} unit="kWh" tone="energy" classification={[asset.provenance.classification]} hint={e.gaps ? `${e.gaps} gaps excluded` : "Σ P·Δt"} />
              <MetricCard label="Cost" value={cost} unit="USD" digits={2} tone="energy" missingReason={mode === "tou" && touErrs.length ? "tariff invalid" : "tariff missing"} />
              <MetricCard label="Peak power" value={peak} unit="kW" digits={2} tone="energy" />
              <MetricCard label="Average power" value={series.length ? series.reduce((s, x) => s + x.powerKw, 0) / series.length : null} unit="kW" digits={2} tone="energy" />
            </div>
            <ChartFrame title="Power profile" description={`${asset.name} — hourly power (kW)`} classification={[asset.provenance.classification]} height={260}
              table={{ columns: [{ key: "timestamp", header: "Timestamp (UTC)" }, { key: "powerKw", header: "Power", unit: "kW", align: "right" }, { key: "energyKwh", header: "Energy", unit: "kWh", align: "right" }, { key: "rate", header: "Rate", unit: "USD/kWh", align: "right" }, { key: "cost", header: "Cost", unit: "USD", align: "right" }], rows: series as never }}>
              <TimeSeriesChart data={series as never} series={[{ key: "powerKw", name: "Power (kW)", color: PALETTE.energy }]} unit="kW" area />
            </ChartFrame>
            <ChartFrame title="Average load by hour of day vs tariff" classification={[asset.provenance.classification]} height={240} table={{ columns: [{ key: "hour", header: "Hour (UTC)" }, { key: "avgKw", header: "Avg power", unit: "kW", align: "right" }, { key: "rate", header: "Rate", unit: "USD/kWh", align: "right" }], rows: hourly as never }}>
              <SimpleBarChart data={hourly} xKey="hour" bars={[{ key: "avgKw", name: "Average power (kW)", color: PALETTE.energy }]} unit="kW" />
            </ChartFrame>
            <Card title="Integration check"><KV cols={3} items={[["Samples", series.length], ["Δt (h)", series[0]?.deltaHours ?? "—"], ["Constant-power check", `${fmt(asset.energy.powerKw, 2)} kW × 24 h = ${fmt(asset.energy.powerKw !== null ? asset.energy.powerKw * 24 : null, 2)} kWh`]]} /></Card>
          </>
        )}
      </div>
    </div>
  );
}
