import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Play, Save, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab, AssetSelector, useGatewayStatus } from "@/components/shared/widgets";
import { ChartFrame, DataTable, EmptyState, MetricCard } from "@/components/shared/core";
import { TimeSeriesChart, SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Field, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useWs } from "@/store/data";
import { assetHistory } from "@/lib/demo/aggregate";
import { regionDef } from "@/lib/demo/generator";
import { dispatch, localPvModel, validateBattery, type BatteryConfig, type DispatchResult } from "@/lib/simulation/battery";
import { backupHours } from "@/lib/compute/formulas";
import type { Asset } from "@/lib/schemas";
import { fmt } from "@/lib/util";

interface PvConfig { systemKw: number | null; lossesPercent: number | null; tiltDeg: number | null; azimuthDeg: number | null; capacityFactor: number | null }
interface SavedConfig { id: string; name: string; assetId: string; pv: PvConfig; battery: BatteryConfig; result: DispatchResult["totals"] & { renewableSharePercent: number | null; minSocKwh: number; backupHours: number | null; costUsd: number | null } }

export default function Renewable() {
  const [tab, setTab] = useTab<"renewable-workspace" | "battery-simulation" | "configuration-comparison">("renewable-workspace");
  const assets = useWs("assets");
  const datasets = useWs("datasets");
  const gw = useGatewayStatus();
  const [assetId, setAssetId] = useState<string | null>(null);
  const asset = assets.find((a) => a.id === assetId) ?? null;
  const rd = asset ? regionDef(asset.regionId) : null;
  const [pv, setPv] = useState<PvConfig>({ systemKw: 10, lossesPercent: 14, tiltDeg: 25, azimuthDeg: 180, capacityFactor: null });
  const [bat, setBat] = useState<BatteryConfig>({ capacityKwh: 40, reserveKwh: 8, chargeEfficiency: 0.95, dischargeEfficiency: 0.95, maxChargeKw: 10, maxDischargeKw: 10, initialSocKwh: 20 });
  const [days, setDays] = useState(7);
  const [saved, setSaved] = useState<SavedConfig[]>([]);
  const [name, setName] = useState("Configuration A");
  const cf = pv.capacityFactor ?? rd?.solarCf ?? null;
  const hist = asset ? assetHistory(asset, datasets) : null;
  const win = hist ? hist.slice(-days * 24).filter((h) => h.powerKw !== null) : [];
  const ts = win.map((h) => h.timestamp);
  const pvErr = [pv.systemKw === null || pv.systemKw < 0 ? "System size ≥ 0 kW" : null, pv.lossesPercent === null || pv.lossesPercent < 0 || pv.lossesPercent >= 100 ? "Losses 0–99%" : null, pv.tiltDeg === null || pv.tiltDeg < 0 || pv.tiltDeg > 90 ? "Tilt 0–90°" : null, pv.azimuthDeg === null || pv.azimuthDeg < 0 || pv.azimuthDeg >= 360 ? "Azimuth 0–359°" : null, cf === null ? "Capacity factor unknown — enter one" : null].filter(Boolean) as string[];
  const gen = useMemo(() => (pvErr.length || !ts.length ? [] : localPvModel(ts, pv.systemKw!, cf!, pv.lossesPercent!, pv.tiltDeg!, pv.azimuthDeg!)), [ts.join(), pv, cf, pvErr.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const batErr = validateBattery(bat);
  const result = useMemo(() => (batErr.length || !gen.length ? null : dispatch(ts, win.map((h) => h.powerKw), gen, bat)), [gen, bat, batErr.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const tariff = asset?.energy.tariffUsdPerKwh ?? rd?.tariff ?? null;
  const critical = win.length ? win.reduce((s, h) => s + h.powerKw, 0) / win.length : asset?.energy.powerKw ?? null;
  const bkp = backupHours(bat.initialSocKwh, bat.reserveKwh, bat.dischargeEfficiency, critical);
  const baselineGridCost = tariff !== null && win.length ? win.reduce((s, h) => s + h.powerKw, 0) * tariff : null;
  const costUsd = result && tariff !== null ? result.totals.gridKwh * tariff : null;

  const series = result ? result.steps.map((s) => ({ timestamp: s.timestamp, demand: s.demandKw, generation: s.generationKw, grid: s.gridKwh, soc: s.socKwh })) : [];
  const save = () => {
    if (!result || !asset) return;
    setSaved([...saved.filter((s) => s.name !== name), { id: `${Date.now()}`, name, assetId: asset.id, pv: { ...pv, capacityFactor: cf }, battery: { ...bat }, result: { ...result.totals, renewableSharePercent: result.renewableSharePercent, minSocKwh: result.minSocKwh, backupHours: bkp, costUsd } }]);
    setName(`Configuration ${String.fromCharCode(65 + saved.length + 1)}`);
  };

  const left = (
    <div className="space-y-4">
      <Card title="Site">
        <div className="space-y-3">
          <AssetSelector value={assetId} onChange={setAssetId} filter={(a: Asset) => a.energy.powerKw !== null} id="rn-asset" />
          <Field label="Window" htmlFor="rn-days"><Select id="rn-days" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={1}>24 hours</option><option value={3}>3 days</option><option value={7}>7 days</option><option value={30}>30 days</option></Select></Field>
          <p className="text-xs text-muted">PVWatts: <Badge tone={gw.data?.state === "online" ? "warning" : "neutral"}>{gw.data?.state === "online" ? "gateway online · adapter not verified" : "local mode"}</Badge> — the documented local PV model runs in the browser and is labeled estimated.</p>
        </div>
      </Card>
      <Card title="PV system">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Size (kWp)" htmlFor="pv-kw"><NumberInput id="pv-kw" value={pv.systemKw} onChange={(v) => setPv({ ...pv, systemKw: v })} min={0} /></Field>
          <Field label="Losses (%)" htmlFor="pv-loss"><NumberInput id="pv-loss" value={pv.lossesPercent} onChange={(v) => setPv({ ...pv, lossesPercent: v })} /></Field>
          <Field label="Tilt (°)" htmlFor="pv-tilt"><NumberInput id="pv-tilt" value={pv.tiltDeg} onChange={(v) => setPv({ ...pv, tiltDeg: v })} /></Field>
          <Field label="Azimuth (°)" htmlFor="pv-az"><NumberInput id="pv-az" value={pv.azimuthDeg} onChange={(v) => setPv({ ...pv, azimuthDeg: v })} /></Field>
          <Field label="Capacity factor" htmlFor="pv-cf" className="col-span-2" hint={rd ? `Region assumption ${rd.solarCf} (simulated)` : "No region assumption — enter a value"}><NumberInput id="pv-cf" value={pv.capacityFactor ?? cf} onChange={(v) => setPv({ ...pv, capacityFactor: v })} step={0.01} /></Field>
        </div>
        {pvErr.length > 0 && <Callout tone="critical" className="mt-3">{pvErr.join(" · ")}</Callout>}
      </Card>
    </div>
  );

  return (
    <PageContainer>
      <PageHeader moduleId="M08" title="Renewable Energy Optimizer" description="Model PV generation and battery dispatch. Batteries charge from renewable surplus only and never discharge below reserve; energy is conserved and the residual is reported." />
      <Tabs label="Renewable views" value={tab} onChange={setTab} tabs={[{ id: "renewable-workspace", label: "Renewable workspace" }, { id: "battery-simulation", label: "Battery simulation" }, { id: "configuration-comparison", label: "Configuration comparison" }]} />
      {tab === "renewable-workspace" && (
        <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-renewable-workspace" aria-labelledby="tab-renewable-workspace">
          {left}
          <div className="space-y-5 xl:col-span-2">
            {!asset ? <EmptyState title="Select a site asset" /> : !hist ? <Callout tone="warning">This asset has no time-series history; dispatch requires an hourly demand series.</Callout> : !gen.length ? <Callout tone="warning">Fix PV configuration to compute generation.</Callout> : (
              <>
                <div className="grid gap-3 sm:grid-cols-4">
                  <MetricCard label="PV generation" value={gen.reduce((a, b) => a + b, 0)} unit="kWh" tone="energy" classification={["estimated"]} />
                  <MetricCard label="Demand" value={win.reduce((s, h) => s + h.powerKw, 0)} unit="kWh" tone="energy" classification={[asset.provenance.classification]} />
                  <MetricCard label="Renewable share (with battery)" value={result?.renewableSharePercent ?? null} unit="%" tone="resilience" classification={["estimated"]} missingReason="battery invalid" />
                  <MetricCard label="Grid cost avoided" value={baselineGridCost !== null && costUsd !== null ? baselineGridCost - costUsd : null} unit="USD" digits={2} tone="energy" missingReason="tariff unknown" />
                </div>
                <ChartFrame title="Demand vs PV generation" description="Local PV model (estimated) against asset demand history" classification={["estimated", asset.provenance.classification]} height={280}
                  table={{ columns: [{ key: "timestamp", header: "Timestamp" }, { key: "demand", header: "Demand", unit: "kW", align: "right" }, { key: "generation", header: "PV", unit: "kW", align: "right" }], rows: series as never }}>
                  <TimeSeriesChart data={series as never} series={[{ key: "demand", name: "Demand (kW)", color: PALETTE.nav }, { key: "generation", name: "PV generation (kW, estimated)", color: PALETTE.energy }]} unit="kW" />
                </ChartFrame>
                <Callout tone="info" title="Local PV model">P(t) = kWp · max(0, sin(π(h−6)/12)) · CF/0.2 · 0.8 · (1 − losses) · orientation, with local solar hour approximated as UTC−6. No irradiance data or weather is used.</Callout>
              </>
            )}
          </div>
        </div>
      )}
      {tab === "battery-simulation" && (
        <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-battery-simulation" aria-labelledby="tab-battery-simulation">
          <div className="space-y-4">
            {left}
            <Card title="Battery">
              <div className="grid grid-cols-2 gap-3">
                {([["capacityKwh", "Capacity (kWh)"], ["reserveKwh", "Reserve (kWh)"], ["initialSocKwh", "Initial SOC (kWh)"], ["maxChargeKw", "Max charge (kW)"], ["maxDischargeKw", "Max discharge (kW)"], ["chargeEfficiency", "Charge η"], ["dischargeEfficiency", "Discharge η"]] as const).map(([k, l]) => (
                  <Field key={k} label={l} htmlFor={`bat-${k}`}><NumberInput id={`bat-${k}`} value={bat[k]} onChange={(v) => setBat({ ...bat, [k]: v ?? NaN })} step={k.includes("Efficiency") ? 0.01 : 1} /></Field>
                ))}
              </div>
              {batErr.length > 0 && <Callout tone="critical" className="mt-3">{batErr.join(" · ")}</Callout>}
            </Card>
          </div>
          <div className="space-y-5 xl:col-span-2">
            {!result ? <EmptyState title="Configure site, PV and battery" description="Dispatch runs automatically when inputs are valid." /> : (
              <>
                <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
                  <MetricCard label="Grid energy" value={result.totals.gridKwh} unit="kWh" tone="energy" classification={["estimated"]} />
                  <MetricCard label="Curtailed" value={result.totals.curtailedKwh} unit="kWh" tone="energy" />
                  <MetricCard label="Unserved" value={result.totals.unservedKwh} unit="kWh" tone="critical" />
                  <MetricCard label="Min SOC" value={result.minSocKwh} unit="kWh" tone="resilience" hint={`reserve ${bat.reserveKwh} kWh`} />
                  <MetricCard label="Backup at start" value={bkp} unit="h" tone="resilience" hint="(SOC − reserve)·η / avg load" />
                  <MetricCard label="Conservation residual" value={result.totals.conservationError} unit="kWh" digits={6} tone="nav" />
                </div>
                <ChartFrame title="State of charge" classification={["estimated"]} height={240} table={{ columns: [{ key: "timestamp", header: "Timestamp" }, { key: "soc", header: "SOC", unit: "kWh", align: "right" }, { key: "grid", header: "Grid", unit: "kWh", align: "right" }], rows: series as never }}>
                  <TimeSeriesChart data={series as never} series={[{ key: "soc", name: "SOC (kWh)", color: PALETTE.resilience }]} unit="kWh" area threshold={bat.reserveKwh} />
                </ChartFrame>
                <ChartFrame title="Energy balance" classification={["estimated"]} height={220} table={{ columns: [{ key: "k", header: "Flow" }, { key: "v", header: "Energy", unit: "kWh", align: "right" }], rows: [{ k: "Demand", v: result.totals.demandKwh }, { k: "Renewable consumed", v: result.totals.renewableConsumedKwh }, { k: "Grid", v: result.totals.gridKwh }, { k: "Curtailed", v: result.totals.curtailedKwh }, { k: "Losses", v: result.totals.losses }, { k: "Unserved", v: result.totals.unservedKwh }] }}>
                  <SimpleBarChart data={[{ k: "Demand", v: result.totals.demandKwh }, { k: "Renewable", v: result.totals.renewableConsumedKwh }, { k: "Grid", v: result.totals.gridKwh }, { k: "Curtailed", v: result.totals.curtailedKwh }, { k: "Losses", v: result.totals.losses }]} xKey="k" bars={[{ key: "v", name: "kWh", color: PALETTE.energy }]} unit="kWh" />
                </ChartFrame>
                <Card title="Save configuration" actions={<Link to="/simulate?view=scenarios&tab=scenario-editor&template=SC-005" className="text-xs text-spectrum underline">Create renewable scenario (SC-005)</Link>}>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Name" htmlFor="cfg-n"><input id="cfg-n" className="h-9 rounded-md border border-line bg-card px-2 text-sm" value={name} onChange={(e) => setName(e.target.value)} /></Field>
                    <Button onClick={save}><Save className="h-4 w-4" />Save for comparison</Button>
                  </div>
                </Card>
              </>
            )}
          </div>
        </div>
      )}
      {tab === "configuration-comparison" && (
        <div className="space-y-4" role="tabpanel" id="panel-configuration-comparison" aria-labelledby="tab-configuration-comparison">
          {saved.length === 0 ? <EmptyState title="No saved configurations" description="Run a battery simulation and save it." action={<Button onClick={() => setTab("battery-simulation")}><Play className="h-4 w-4" />Battery simulation</Button>} /> : (
            <Card title="Configurations (session)" description="Saved in this session; export to keep." actions={<ExportButton title="Renewable configuration comparison" filename="spectra6g-renewable-configs" classifications={["estimated"]} sources={["Local PV model", "battery dispatch 1.0"]} tables={[{ title: "Configurations", columns: [{ key: "name", label: "Name" }, { key: "pvKw", label: "PV", unit: "kWp" }, { key: "batKwh", label: "Battery", unit: "kWh" }, { key: "share", label: "Renewable share", unit: "%" }, { key: "grid", label: "Grid", unit: "kWh" }, { key: "cost", label: "Grid cost", unit: "USD" }, { key: "unserved", label: "Unserved", unit: "kWh" }, { key: "backup", label: "Backup", unit: "h" }], rows: saved.map((s) => ({ name: s.name, pvKw: s.pv.systemKw, batKwh: s.battery.capacityKwh, share: s.result.renewableSharePercent, grid: s.result.gridKwh, cost: s.result.costUsd, unserved: s.result.unservedKwh, backup: s.result.backupHours })) }]} />}>
              <DataTable caption="Configuration comparison" rows={saved} columns={[
                { key: "name", header: "Name" }, { key: "pv", header: "PV", unit: "kWp", align: "right", value: (s) => s.pv.systemKw }, { key: "bat", header: "Battery", unit: "kWh", align: "right", value: (s) => s.battery.capacityKwh },
                { key: "share", header: "Renewable", unit: "%", align: "right", value: (s) => s.result.renewableSharePercent === null ? null : Number(s.result.renewableSharePercent.toFixed(1)) },
                { key: "grid", header: "Grid", unit: "kWh", align: "right", value: (s) => Number(s.result.gridKwh.toFixed(1)) }, { key: "cost", header: "Cost", unit: "USD", align: "right", value: (s) => s.result.costUsd === null ? null : Number(s.result.costUsd.toFixed(2)) },
                { key: "uns", header: "Unserved", unit: "kWh", align: "right", value: (s) => Number(s.result.unservedKwh.toFixed(2)) }, { key: "bk", header: "Backup", unit: "h", align: "right", value: (s) => s.result.backupHours === null ? null : Number(s.result.backupHours.toFixed(1)) },
                { key: "del", header: "", render: (s) => <Button size="icon" variant="ghost" aria-label={`Remove ${s.name}`} onClick={() => setSaved(saved.filter((x) => x.id !== s.id))}><Trash2 className="h-4 w-4" /></Button> },
              ]} />
              <div className="mt-4"><KV cols={3} items={[["Best renewable share", saved.slice().sort((a, b) => (b.result.renewableSharePercent ?? -1) - (a.result.renewableSharePercent ?? -1))[0].name], ["Lowest grid energy", saved.slice().sort((a, b) => a.result.gridKwh - b.result.gridKwh)[0].name], ["Lowest unserved", saved.slice().sort((a, b) => a.result.unservedKwh - b.result.unservedKwh)[0].name]]} /></div>
              <p className="mt-2 text-xs text-muted">Costs use {tariff !== null ? `${fmt(tariff, 3)} USD/kWh` : "no tariff (cost unavailable)"}.</p>
            </Card>
          )}
        </div>
      )}
    </PageContainer>
  );
}
