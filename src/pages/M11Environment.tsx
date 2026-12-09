import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { DataTable, EmptyState, MetricCard, DataProvenanceBadge } from "@/components/shared/core";
import { InfrastructureMap } from "@/components/shared/InfrastructureMap";
import { Badge, Button, Callout, Card, Dialog, Field, Input, KV, NumberInput, Select, Tabs, Textarea } from "@/components/ui";
import { useActiveWorkspace, useData, useFilteredAssets, useWs } from "@/store/data";
import { exposureScore, thermalLoadKw, validLatLon } from "@/lib/compute/geo";
import { assetModel } from "@/lib/demo/generator";
import type { EnvironmentRecord } from "@/lib/schemas";
import { fmt, fmtDate, newId, provenance } from "@/lib/util";

const SEV_TONE = { minor: "warning", moderate: "energy", severe: "critical", extreme: "critical", unknown: "neutral" } as const;

export default function Environment() {
  const [tab, setTab] = useTab<"overview" | "exposure-detail">("overview");
  const [hazardId, setHazardId] = useState<string | null>(null);
  return (
    <PageContainer>
      <PageHeader moduleId="M11" title="Environmental Intelligence Center" description="Hazard footprints and modeled asset exposure. Exposure means geographic intersection with a hazard footprint — it never asserts that an asset failed or will fail." />
      <Tabs label="Environment views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "exposure-detail", label: "Exposure detail" }]} />
      {tab === "overview" && <Overview onOpen={(id) => { setHazardId(id); setTab("exposure-detail"); }} />}
      {tab === "exposure-detail" && <Detail hazardId={hazardId} setHazardId={setHazardId} />}
    </PageContainer>
  );
}

function Overview({ onOpen }: { onOpen: (id: string) => void }) {
  const hazards = useWs("environment");
  const assets = useFilteredAssets();
  const dark = useData((s) => s.preferences.theme === "dark");
  const [kind, setKind] = useState<"all" | "observed" | "forecast">("all");
  const [addOpen, setAddOpen] = useState(false);
  const list = hazards.filter((h) => kind === "all" || (kind === "observed" ? !!h.observedAt : !!h.forecastFor));
  const exposedCount = (h: EnvironmentRecord) => assets.filter((a) => (exposureScore(a.latitude, a.longitude, h, 25).score ?? 0) > 0).length;
  return (
    <div className="space-y-5" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Record type" htmlFor="ev-kind"><Select id="ev-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="w-40"><option value="all">All</option><option value="observed">Observed</option><option value="forecast">Forecast</option></Select></Field>
        <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Add hazard record</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <MetricCard label="Hazard records" value={list.length} digits={0} tone="nav" classification={Array.from(new Set(list.map((h) => h.provenance.classification)))} />
        <MetricCard label="Severe / extreme" value={list.filter((h) => h.severity === "severe" || h.severity === "extreme").length} digits={0} tone="critical" />
        <MetricCard label="Forecast records" value={list.filter((h) => h.forecastFor).length} digits={0} tone="prediction" />
        <MetricCard label="Assets within any footprint" value={assets.filter((a) => list.some((h) => (exposureScore(a.latitude, a.longitude, h, 0).score ?? 0) > 0)).length} digits={0} tone="energy" />
      </div>
      <div className="h-[420px] overflow-hidden rounded-xl border border-line">
        <InfrastructureMap assets={assets} hazards={list} layers={{ assets: true, spectrum: false, energy: false, network: false, resilience: false, weather: true }} colorBy="type" dark={dark} />
      </div>
      {list.length === 0 ? <EmptyState title="No hazard records" description="Add a documented hazard record. Records are saved in this browser." /> : (
        <DataTable caption="Hazard records" rows={list} onRowClick={(h) => onOpen(h.id)} columns={[
          { key: "hazardType", header: "Hazard" }, { key: "severity", header: "Severity", render: (h) => <Badge tone={SEV_TONE[h.severity]}>{h.severity}</Badge> },
          { key: "when", header: "Observed / forecast", value: (h) => (h.observedAt ? `observed ${fmtDate(h.observedAt)}` : h.forecastFor ? `forecast ${fmtDate(h.forecastFor)}` : "—") },
          { key: "radiusKm", header: "Radius", unit: "km", align: "right" }, { key: "exposed", header: "Assets ≤ 25 km of footprint", align: "right", value: (h) => exposedCount(h) },
          { key: "cls", header: "Source", render: (h) => <DataProvenanceBadge classification={h.provenance.classification} /> },
        ]} />
      )}
      <AddHazard open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  );
}

function AddHazard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useActiveWorkspace()!;
  const regions = useWs("regions");
  const upsert = useData((s) => s.upsert);
  const [d, setD] = useState({ hazardType: "", severity: "moderate" as EnvironmentRecord["severity"], lat: null as number | null, lon: null as number | null, radius: null as number | null, kind: "observed", when: "", source: "", description: "", regionId: regions[0]?.id ?? "" });
  const errs = [!d.hazardType.trim() && "Hazard type required", !validLatLon(d.lat, d.lon) && "Valid latitude and longitude required", (d.radius === null || d.radius <= 0) && "Radius > 0 km required", !d.when && "Date required", !d.source.trim() && "Source reference required"].filter(Boolean) as string[];
  const save = () => {
    if (errs.length) return;
    const iso = new Date(d.when).toISOString();
    const rec: EnvironmentRecord = { id: newId("env"), workspaceId: ws.id, assetId: null, regionId: d.regionId || null, hazardType: d.hazardType.trim(), severity: d.severity, observedAt: d.kind === "observed" ? iso : null, forecastFor: d.kind === "forecast" ? iso : null, latitude: d.lat, longitude: d.lon, radiusKm: d.radius, description: d.description, provenance: provenance({ classification: d.kind === "observed" ? "observed" : "predicted", sourceId: "manual-hazard", sourceReference: d.source.trim(), assumptions: ["Circular footprint approximation"] }) };
    if (upsert("environment", rec)) onClose();
  };
  return (
    <Dialog open={open} onClose={onClose} title="Add hazard record" description="Document the official source; the footprint is approximated as a circle." footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={errs.length > 0} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hazard type *" htmlFor="ah-t"><Input id="ah-t" value={d.hazardType} onChange={(e) => setD({ ...d, hazardType: e.target.value })} /></Field>
        <Field label="Severity" htmlFor="ah-s"><Select id="ah-s" value={d.severity} onChange={(e) => setD({ ...d, severity: e.target.value as EnvironmentRecord["severity"] })}>{["minor", "moderate", "severe", "extreme", "unknown"].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Latitude *" htmlFor="ah-lat"><NumberInput id="ah-lat" value={d.lat} onChange={(v) => setD({ ...d, lat: v })} /></Field>
        <Field label="Longitude *" htmlFor="ah-lon"><NumberInput id="ah-lon" value={d.lon} onChange={(v) => setD({ ...d, lon: v })} /></Field>
        <Field label="Radius (km) *" htmlFor="ah-r"><NumberInput id="ah-r" value={d.radius} onChange={(v) => setD({ ...d, radius: v })} /></Field>
        <Field label="Region" htmlFor="ah-reg"><Select id="ah-reg" value={d.regionId} onChange={(e) => setD({ ...d, regionId: e.target.value })}>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Type" htmlFor="ah-k"><Select id="ah-k" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })}><option value="observed">Observed</option><option value="forecast">Forecast</option></Select></Field>
        <Field label="Date/time *" htmlFor="ah-w"><Input id="ah-w" type="datetime-local" value={d.when} onChange={(e) => setD({ ...d, when: e.target.value })} /></Field>
        <Field label="Source reference *" htmlFor="ah-src" className="sm:col-span-2"><Input id="ah-src" value={d.source} onChange={(e) => setD({ ...d, source: e.target.value })} placeholder="e.g. NWS alert ID, USGS event ID" /></Field>
        <Field label="Description" htmlFor="ah-d" className="sm:col-span-2"><Textarea id="ah-d" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
      </div>
      {errs.length > 0 && <p className="mt-2 text-xs text-critical">{errs.join(" · ")}</p>}
    </Dialog>
  );
}

function Detail({ hazardId, setHazardId }: { hazardId: string | null; setHazardId: (id: string) => void }) {
  const hazards = useWs("environment");
  const assets = useFilteredAssets();
  const nav = useNavigate();
  const [threshold, setThreshold] = useState<number | null>(25);
  const [tempDelta, setTempDelta] = useState<number | null>(8);
  const h = hazards.find((x) => x.id === hazardId) ?? null;
  const rows = useMemo(() => (!h || threshold === null ? [] : assets.map((a) => { const e = exposureScore(a.latitude, a.longitude, h, threshold); const m = assetModel(a); return { id: a.id, name: a.name, distance: e.distanceKm, score: e.score, thermalKw: /heat/i.test(h.hazardType) && tempDelta !== null ? thermalLoadKw(m.refTempC + tempDelta, m.refTempC, m.coolingKwPerC) : null }; }).filter((r) => r.score === null || r.score > 0).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))), [h, assets, threshold, tempDelta]);
  if (!hazards.length) return <EmptyState title="No hazard records" />;
  const template = h ? (/heat/i.test(h.hazardType) ? "SC-003" : /storm|hurricane|flood|winter/i.test(h.hazardType) ? "SC-004" : "SC-008") : "SC-008";
  return (
    <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-exposure-detail" aria-labelledby="tab-exposure-detail">
      <Card title="Hazard">
        <div className="space-y-3">
          <Field label="Record" htmlFor="ed-h"><Select id="ed-h" value={hazardId ?? ""} onChange={(e) => setHazardId(e.target.value)}><option value="">Choose…</option>{hazards.map((x) => <option key={x.id} value={x.id}>{x.hazardType} ({x.severity})</option>)}</Select></Field>
          {h && <KV cols={1} items={[["Severity", h.severity], ["Center", `${fmt(h.latitude, 3)}, ${fmt(h.longitude, 3)}`], ["Radius", fmt(h.radiusKm, 0, "km")], ["Time", h.observedAt ? `observed ${fmtDate(h.observedAt)}` : `forecast ${fmtDate(h.forecastFor)}`], ["Source", h.provenance.sourceReference || h.provenance.sourceId]]} />}
          <Field label="Distance threshold beyond footprint (km)" htmlFor="ed-th"><NumberInput id="ed-th" value={threshold} onChange={setThreshold} min={0} /></Field>
          {h && /heat/i.test(h.hazardType) && <Field label="Temperature anomaly (°C)" htmlFor="ed-t"><NumberInput id="ed-t" value={tempDelta} onChange={setTempDelta} /></Field>}
          {h && <Button onClick={() => nav(`/simulate?view=scenarios&tab=scenario-editor&template=${template}&hazard=${h.id}`)}>Create scenario ({template})</Button>}
          {h && <p className="text-xs text-muted">{h.description}</p>}
        </div>
      </Card>
      <div className="space-y-4 xl:col-span-2">
        {!h ? <EmptyState title="Select a hazard record" /> : (
          <>
            <Callout tone="info">Exposure score = 100 · severity weight · distance decay (1 inside footprint, linear to 0 at radius + threshold). Unknown severity or geometry → unknown, never zero. Exposure ≠ failure.</Callout>
            <div className="grid gap-3 sm:grid-cols-3">
              <MetricCard label="Exposed assets" value={rows.filter((r) => (r.score ?? 0) > 0).length} digits={0} tone="energy" classification={[h.provenance.classification]} />
              <MetricCard label="Inside footprint" value={rows.filter((r) => r.distance !== null && h.radiusKm !== null && r.distance <= h.radiusKm).length} digits={0} tone="critical" />
              <MetricCard label="Added cooling load" value={rows.some((r) => r.thermalKw !== null) ? rows.reduce((s, r) => s + (r.thermalKw ?? 0), 0) : null} unit="kW" tone="energy" missingReason="not a heat hazard" />
            </div>
            <Card title="Exposed assets" actions={<ExportButton title={`Exposure — ${h.hazardType}`} filename="spectra6g-exposure" classifications={[h.provenance.classification, "estimated"]} sources={[h.provenance.sourceReference || h.provenance.sourceId]} tables={[{ title: "Exposure", columns: [{ key: "name", label: "Asset" }, { key: "distance", label: "Distance", unit: "km" }, { key: "score", label: "Exposure score", unit: "0–100" }, { key: "thermalKw", label: "Added cooling", unit: "kW" }], rows }]} limitations={["Exposure does not assert failure."]} />}>
              <DataTable caption="Exposed assets" rows={rows} pageSize={15} columns={[{ key: "name", header: "Asset" }, { key: "distance", header: "Distance to center", unit: "km", align: "right", value: (r) => (r.distance === null ? null : Number(r.distance.toFixed(1))) }, { key: "score", header: "Exposure", align: "right", value: (r) => (r.score === null ? null : Number(r.score.toFixed(1))) }, { key: "thermalKw", header: "Cooling Δ", unit: "kW", align: "right", value: (r) => (r.thermalKw === null ? null : Number(r.thermalKw.toFixed(3))) }]} empty="No assets within the footprint plus threshold." />
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
