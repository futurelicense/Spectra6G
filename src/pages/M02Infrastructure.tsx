import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Upload, FlaskConical } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { DataTable, DataProvenanceBadge, ProvenancePanel, EmptyState, MetricCard } from "@/components/shared/core";
import { InfrastructureMap, type MapLayer } from "@/components/shared/InfrastructureMap";
import { Badge, Button, Callout, Card, Checkbox, Dialog, Drawer, Field, KV, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { assetIndices, portfolioIndices } from "@/lib/compute/indices";
import { ASSET_TYPE_LABELS } from "@/app/nav";
import { validLatLon, inUS } from "@/lib/compute/geo";
import type { Asset, Classification } from "@/lib/schemas";
import { fmt, newId, nowIso, provenance } from "@/lib/util";

const MAX_GEOJSON_FEATURES = 2000;
const MAX_GEOJSON_BYTES = 5 * 1024 * 1024;

export default function Infrastructure() {
  const [tab, setTab] = useTab<"map" | "regional-detail">("map");
  const ws = useActiveWorkspace()!;
  const all = useWs("assets");
  const hazards = useWs("environment");
  const regions = useWs("regions");
  const filters = useData((s) => s.filters);
  const setFilters = useData((s) => s.setFilters);
  const prefs = useData((s) => s.preferences);
  const nav = useNavigate();
  const [layers, setLayers] = useState<Record<MapLayer, boolean>>({ assets: true, spectrum: false, energy: false, network: false, resilience: false, weather: true });
  const [colorBy, setColorBy] = useState<"type" | "risk" | "spectrum" | "energy">("type");
  const [srcClass, setSrcClass] = useState<"all" | Classification>("all");
  const [riskFilter, setRiskFilter] = useState<"all" | "high" | "unknown">("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [area, setArea] = useState<[number, number, number, number] | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const riskOf = useMemo(() => { const m = new Map(all.map((a) => [a.id, assetIndices(a, ws.weights).IRI.value])); return (a: Asset) => m.get(a.id) ?? null; }, [all, ws.weights]);
  const visible = useMemo(() => all.filter((a) => a.status !== "archived"
    && (filters.regionId === "all" || a.regionId === filters.regionId)
    && (filters.assetType === "all" || a.type === filters.assetType)
    && (srcClass === "all" || a.provenance.classification === srcClass)
    && (riskFilter === "all" || (riskFilter === "unknown" ? riskOf(a) === null : (riskOf(a) ?? 100) < 50))
    && (layers.energy && !layers.spectrum && !layers.network && !layers.resilience ? a.energy.powerKw !== null : true)
    && (layers.network && !layers.spectrum && !layers.energy && !layers.resilience ? a.network.throughputMbps !== null : true)
    && (layers.resilience && !layers.spectrum && !layers.energy && !layers.network ? a.resilience.redundancyScore !== null : true)
  ), [all, filters, srcClass, riskFilter, riskOf, layers]);
  const inArea = useMemo(() => (area ? visible.filter((a) => a.longitude >= area[0] && a.latitude >= area[1] && a.longitude <= area[2] && a.latitude <= area[3]) : visible), [visible, area]);
  const sel = all.find((a) => a.id === selected) ?? null;
  const focus = filters.regionId !== "all" ? regions.find((r) => r.id === filters.regionId)?.bounds ?? null : null;
  const dark = prefs.theme === "dark";
  const synthetic = visible.filter((a) => a.provenance.classification === "simulated").length;

  const exportTable = { title: "Asset records", columns: [{ key: "id", label: "ID" }, { key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "regionId", label: "Region" }, { key: "latitude", label: "Latitude", unit: "deg" }, { key: "longitude", label: "Longitude", unit: "deg" }, { key: "classification", label: "Classification" }], rows: inArea.map((a) => ({ ...a, classification: a.provenance.classification })) };

  return (
    <PageContainer>
      <PageHeader moduleId="M02" title="National Infrastructure Explorer" description="Map available and experimental assets. Only assets present in this workspace are shown — no nationwide coverage is implied. Hollow rings mark synthetic (simulated) locations."
        actions={<>
          <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import GeoJSON</Button>
          <Button size="sm" variant="outline" disabled={!area && filters.regionId === "all"} onClick={() => nav(`/simulate?view=scenarios&tab=scenario-editor&region=${filters.regionId}${area ? `&bbox=${area.map((x) => x.toFixed(3)).join(",")}` : ""}`)}><FlaskConical className="h-4 w-4" />Create scenario</Button>
          <ExportButton title="Selected asset records" filename="spectra6g-assets-selection" classifications={Array.from(new Set(inArea.map((a) => a.provenance.classification)))} sources={Array.from(new Set(inArea.map((a) => a.provenance.sourceReference))).slice(0, 5)} tables={[exportTable]} jsonData={inArea} />
        </>} />
      <Tabs label="Explorer views" value={tab} onChange={setTab} tabs={[{ id: "map", label: "Map" }, { id: "regional-detail", label: "Regional detail" }]} />
      {all.length === 0 ? <EmptyState title="No assets to map" description="Create or import assets first." /> : tab === "map" ? (
        <div className="grid gap-5 xl:grid-cols-4" role="tabpanel" aria-labelledby="tab-map" id="panel-map">
          <Card title="Layers and filters" className="xl:col-span-1">
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-medium text-muted">Layers</legend>
              {(["assets", "spectrum", "energy", "network", "resilience", "weather"] as MapLayer[]).map((l) => (
                <Checkbox key={l} checked={layers[l]} onChange={(v) => setLayers({ ...layers, [l]: v })} label={l === "weather" ? "Weather / hazard overlays" : l === "assets" ? "Assets" : `${l[0].toUpperCase()}${l.slice(1)} (assets with ${l} data)`} />
              ))}
            </fieldset>
            <div className="mt-4 space-y-3">
              <Field label="Color by" htmlFor="m-color"><Select id="m-color" value={colorBy} onChange={(e) => setColorBy(e.target.value as never)}><option value="type">Asset type</option><option value="risk">Resilience risk (IRI)</option><option value="spectrum">Spectrum utilization</option><option value="energy">Power draw</option></Select></Field>
              <Field label="Asset type" htmlFor="m-type"><Select id="m-type" value={filters.assetType} onChange={(e) => setFilters({ assetType: e.target.value })}><option value="all">All types</option>{Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Field label="Source classification" htmlFor="m-cls"><Select id="m-cls" value={srcClass} onChange={(e) => setSrcClass(e.target.value as never)}><option value="all">All</option><option value="observed">Observed</option><option value="estimated">Estimated</option><option value="simulated">Simulated</option></Select></Field>
              <Field label="Risk" htmlFor="m-risk"><Select id="m-risk" value={riskFilter} onChange={(e) => setRiskFilter(e.target.value as never)}><option value="all">All</option><option value="high">High risk (IRI &lt; 50)</option><option value="unknown">Unknown IRI</option></Select></Field>
            </div>
            <div className="mt-4 space-y-1 text-xs text-muted">
              <p><span className="num text-fg">{visible.length}</span> rendered · <span className="num">{synthetic}</span> synthetic</p>
              {area && <p>Area selected: <span className="num text-fg">{inArea.length}</span> assets <button className="ml-1 text-spectrum underline" onClick={() => setArea(null)}>clear</button></p>}
            </div>
            <div className="mt-4 space-y-1.5 text-[11px]">
              <p className="font-medium text-muted">Legend</p>
              <p className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded-full bg-spectrum ring-2 ring-white" /> Observed / imported location</p>
              <p className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded-full border-[2.5px] border-spectrum bg-white" /> Synthetic location (simulated)</p>
              <p className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded-full bg-nav" /> Cluster (click to expand)</p>
              <p className="flex items-center gap-2"><span className="inline-block h-3 w-5 rounded-sm border border-red-500 bg-red-500/15" /> Hazard footprint (dashed = forecast)</p>
            </div>
          </Card>
          <div className="space-y-5 xl:col-span-3">
            <div className="h-[520px] overflow-hidden rounded-xl border border-line bg-card">
              <InfrastructureMap assets={visible} hazards={hazards} layers={layers} colorBy={colorBy} riskOf={riskOf} onSelect={setSelected} onAreaSelect={setArea} focusBounds={focus} dark={dark} />
            </div>
            <Card title="Table alternative" description="Same records as the map, keyboard accessible.">
              <DataTable caption="Mapped assets" searchable rows={inArea} onRowClick={(a) => setSelected(a.id)} pageSize={10} columns={[
                { key: "name", header: "Name" }, { key: "type", header: "Type", render: (a) => ASSET_TYPE_LABELS[a.type] },
                { key: "regionId", header: "Region", render: (a) => regions.find((r) => r.id === a.regionId)?.name ?? a.regionId },
                { key: "lat", header: "Lat / Lon", render: (a) => <span className="num text-xs">{a.latitude.toFixed(3)}, {a.longitude.toFixed(3)}</span> },
                { key: "iri", header: "IRI", align: "right", value: (a) => riskOf(a) },
                { key: "cls", header: "Source", render: (a) => <DataProvenanceBadge classification={a.provenance.classification} /> },
              ]} />
            </Card>
          </div>
        </div>
      ) : (
        <RegionalDetail onCreateScenario={(rid) => nav(`/simulate?view=scenarios&tab=scenario-editor&region=${rid}`)} />
      )}
      <Drawer open={!!sel} onClose={() => setSelected(null)} title={sel?.name ?? "Asset"}>
        {sel && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2"><Badge>{ASSET_TYPE_LABELS[sel.type]}</Badge><Badge>{sel.technology}</Badge><DataProvenanceBadge classification={sel.provenance.classification} />{sel.provenance.classification === "simulated" && <Badge tone="energy">synthetic location</Badge>}</div>
            <KV items={[["Region", sel.regionId], ["Status", sel.status], ["Latitude", sel.latitude], ["Longitude", sel.longitude], ["Bandwidth", fmt(sel.spectrum.bandwidthMHz, 0, "MHz")], ["Utilization", fmt(sel.spectrum.utilizationPercent, 1, "%")], ["Power", fmt(sel.energy.powerKw, 2, "kW")], ["Throughput", fmt(sel.network.throughputMbps, 1, "Mbps")], ["IRI", fmt(riskOf(sel), 1)], ["Backup", fmt(sel.resilience.backupHours, 1, "h")]]} />
            <Button size="sm" variant="outline" onClick={() => nav(`/assets?tab=asset-detail&id=${sel.id}`)}>Open in registry</Button>
            <div className="border-t border-line pt-3"><h3 className="mb-2 text-sm font-semibold">Provenance</h3><ProvenancePanel p={sel.provenance} /></div>
          </div>
        )}
      </Drawer>
      <GeoJsonImport open={importOpen} onClose={() => setImportOpen(false)} workspaceId={ws.id} regions={regions.map((r) => ({ id: r.id, name: r.name, bounds: r.bounds }))} />
    </PageContainer>
  );
}

function RegionalDetail({ onCreateScenario }: { onCreateScenario: (regionId: string) => void }) {
  const ws = useActiveWorkspace()!;
  const regions = useWs("regions");
  const assets = useWs("assets");
  const hazards = useWs("environment");
  const [rid, setRid] = useState(regions[0]?.id ?? "");
  const [provFor, setProvFor] = useState<string | null>(null);
  const ra = assets.filter((a) => a.regionId === rid && a.status !== "archived");
  const idx = portfolioIndices(ra, ws.weights);
  const hz = hazards.filter((h) => h.regionId === rid);
  const region = regions.find((r) => r.id === rid);
  return (
    <div className="space-y-5" role="tabpanel" id="panel-regional-detail" aria-labelledby="tab-regional-detail">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Region" htmlFor="rd-region"><Select id="rd-region" value={rid} onChange={(e) => setRid(e.target.value)} className="w-56">{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Button size="sm" variant="outline" disabled={!rid} onClick={() => onCreateScenario(rid)}><FlaskConical className="h-4 w-4" />Create scenario for region</Button>
        <Button size="sm" variant="ghost" onClick={() => setProvFor(rid)}>Inspect provenance</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard label="Assets" value={ra.length} digits={0} tone="nav" />
        <MetricCard label="SEI" value={idx.SEI.value} tone="spectrum" classification={idx.classifications} />
        <MetricCard label="EEI" value={idx.EEI.value} tone="energy" classification={idx.classifications} />
        <MetricCard label="IRI" value={idx.IRI.value} tone="resilience" classification={idx.classifications} />
        <MetricCard label="Total power" value={idx.totalPowerKw} unit="kW" tone="energy" />
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Assets" className="xl:col-span-2">
          <DataTable caption={`Assets in ${region?.name}`} rows={ra} searchable pageSize={10} columns={[
            { key: "name", header: "Name" }, { key: "type", header: "Type", render: (a) => ASSET_TYPE_LABELS[a.type] },
            { key: "pw", header: "Power", unit: "kW", align: "right", value: (a) => a.energy.powerKw },
            { key: "util", header: "Util.", unit: "%", align: "right", value: (a) => a.spectrum.utilizationPercent },
            { key: "iri", header: "IRI", align: "right", value: (a) => assetIndices(a, ws.weights).IRI.value },
          ]} />
        </Card>
        <Card title="Hazard overlays" description="Exposure ≠ failure">
          {hz.length ? <ul className="space-y-2 text-sm">{hz.map((h) => <li key={h.id} className="rounded-md border border-line p-2"><p className="font-medium">{h.hazardType}</p><p className="text-xs text-muted">{h.severity} · radius {h.radiusKm} km · {h.observedAt ? `observed ${h.observedAt.slice(0, 16)}Z` : `forecast for ${h.forecastFor?.slice(0, 16)}Z`}</p><DataProvenanceBadge classification={h.provenance.classification} /></li>)}</ul> : <p className="text-sm text-muted">No hazard records for this region.</p>}
        </Card>
      </div>
      <Drawer open={!!provFor} onClose={() => setProvFor(null)} title={`Provenance — ${region?.name}`}>
        <p className="mb-3 text-sm text-muted">Region boundary: bounding box {region?.bounds.map((b) => b.toFixed(2)).join(", ")} (approximate state extent; U.S. Census simplified boundaries on map).</p>
        {ra[0] ? <ProvenancePanel p={ra[0].provenance} /> : <p>No assets.</p>}
      </Drawer>
    </div>
  );
}

function GeoJsonImport({ open, onClose, workspaceId, regions }: { open: boolean; onClose: () => void; workspaceId: string; regions: { id: string; name: string; bounds: [number, number, number, number] }[] }) {
  const upsert = useData((s) => s.upsert);
  const log = useData((s) => s.log);
  const toast = useData((s) => s.toast);
  const [result, setResult] = useState<{ ok: Asset[]; rejected: { idx: number; reason: string }[]; warnings: string[] } | null>(null);
  const [cls, setCls] = useState<Classification>("estimated");
  const onFile = async (f?: File) => {
    if (!f) return;
    if (f.size > MAX_GEOJSON_BYTES) { setResult({ ok: [], rejected: [{ idx: -1, reason: "File exceeds 5 MB" }], warnings: [] }); return; }
    let gj: { type?: string; features?: { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }[] };
    try { gj = JSON.parse(await f.text()); } catch { setResult({ ok: [], rejected: [{ idx: -1, reason: "Invalid JSON" }], warnings: [] }); return; }
    if (gj.type !== "FeatureCollection" || !Array.isArray(gj.features)) { setResult({ ok: [], rejected: [{ idx: -1, reason: "Expected a GeoJSON FeatureCollection" }], warnings: [] }); return; }
    if (gj.features.length > MAX_GEOJSON_FEATURES) { setResult({ ok: [], rejected: [{ idx: -1, reason: `Too many features (${gj.features.length} > ${MAX_GEOJSON_FEATURES})` }], warnings: [] }); return; }
    const ok: Asset[] = []; const rejected: { idx: number; reason: string }[] = []; const warnings: string[] = [];
    const ts = nowIso();
    gj.features.forEach((feat, i) => {
      if (feat.geometry?.type !== "Point" || !Array.isArray(feat.geometry.coordinates)) { rejected.push({ idx: i, reason: "Only Point geometries are supported" }); return; }
      const [lon, lat] = feat.geometry.coordinates as number[];
      if (!validLatLon(lat, lon)) { rejected.push({ idx: i, reason: `Invalid coordinates (${lat}, ${lon})` }); return; }
      if (!inUS(lat, lon)) warnings.push(`Feature ${i} lies outside U.S. bounds`);
      const p = feat.properties ?? {};
      const type = Object.keys(ASSET_TYPE_LABELS).includes(String(p.type)) ? (p.type as Asset["type"]) : "macro_base_station";
      const region = regions.find((r) => lon >= r.bounds[0] && lon <= r.bounds[2] && lat >= r.bounds[1] && lat <= r.bounds[3]);
      const num = (k: string) => (typeof p[k] === "number" && Number.isFinite(p[k]) ? (p[k] as number) : null);
      ok.push({
        id: newId("ast"), workspaceId, createdAt: ts, updatedAt: ts, revision: 1, name: String(p.name ?? `Imported asset ${i + 1}`).slice(0, 120), type,
        technology: String(p.technology ?? "unspecified").slice(0, 80) || "unspecified", regionId: region?.id ?? "unassigned", latitude: lat, longitude: lon, status: "unknown",
        spectrum: { frequencyMHz: num("frequencyMHz"), bandwidthMHz: num("bandwidthMHz"), utilizationPercent: num("utilizationPercent"), sinrDb: num("sinrDb"), txPowerDbm: num("txPowerDbm"), throughputMbps: num("throughputMbps") },
        energy: { powerKw: num("powerKw"), energyKwh: null, renewableSharePercent: null, batteryCapacityKwh: null, batteryReserveKwh: null, tariffUsdPerKwh: null },
        network: { throughputMbps: num("throughputMbps"), capacityMbps: null, latencyMs: null, packetLossPercent: null, availabilityPercent: null },
        resilience: { redundancyScore: null, failureProbability: null, recoveryHours: null, backupHours: null, availabilityPercent: null },
        provenance: provenance({ classification: cls, sourceId: "geojson-import", sourceReference: `${f.name} feature ${i}`, observedAt: null }), fieldProvenance: {},
      });
    });
    setResult({ ok, rejected, warnings: warnings.slice(0, 20) });
  };
  const commit = () => {
    if (!result?.ok.length) return;
    if (upsert("assets", result.ok)) { log("assets.imported", null, "ok", `${result.ok.length} from GeoJSON`); toast("success", `Imported ${result.ok.length} assets`); setResult(null); onClose(); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Import bounded GeoJSON" description={`Point FeatureCollection, ≤ ${MAX_GEOJSON_FEATURES} features, ≤ 5 MB. Missing properties stay null.`} size="lg"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!result?.ok.length} onClick={commit}>Import {result?.ok.length ?? 0} assets</Button></>}>
      <div className="space-y-3">
        <Field label="Classification of these records" htmlFor="gj-cls" hint="Choose 'observed' only for measured, verifiable locations."><Select id="gj-cls" value={cls} onChange={(e) => setCls(e.target.value as Classification)}><option value="estimated">Estimated</option><option value="observed">Observed</option><option value="simulated">Simulated</option></Select></Field>
        <input type="file" accept=".geojson,.json,application/geo+json,application/json" aria-label="GeoJSON file" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
        {result && (
          <>
            <Callout tone={result.rejected.length ? "warning" : "success"}>{result.ok.length} valid · {result.rejected.length} rejected</Callout>
            {result.rejected.length > 0 && <ul className="max-h-40 list-disc overflow-auto pl-5 text-xs">{result.rejected.slice(0, 50).map((r) => <li key={r.idx}>{r.idx >= 0 ? `Feature ${r.idx}: ` : ""}{r.reason}</li>)}</ul>}
            {result.warnings.map((w) => <p key={w} className="text-xs text-orange-700">{w}</p>)}
          </>
        )}
      </div>
    </Dialog>
  );
}
