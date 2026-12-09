import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Upload } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { ChartFrame, DataTable, MetricCard, ProvenanceDrawer, DataProvenanceBadge, EmptyState } from "@/components/shared/core";
import { SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Field, NumberInput, Select, Tabs, Input } from "@/components/ui";
import { useActiveWorkspace, useFilteredAssets, useWs } from "@/store/data";
import { portfolioIndices, assetIndices } from "@/lib/compute/indices";
import { ratioOfSums, spectralEfficiency } from "@/lib/compute/formulas";
import { SPECTRUM_BANDS, bandOf } from "@/lib/bands";
import type { Authorization } from "@/lib/schemas";
import { fmt, fmtDate } from "@/lib/util";
import { RegulatoryImport } from "./M18Regulatory";

const RADIO = new Set(["macro_base_station", "small_cell", "experimental_node"]);
export { bandOf };
/** Sum of known values; null (not 0) when none are known. */
const sumOrNull = (xs: (number | null)[]) => (xs.some((x) => x !== null) ? xs.reduce<number>((t, x) => t + (x ?? 0), 0) : null);

export default function Spectrum() {
  const [tab, setTab] = useTab<"overview" | "allocation-records">("overview");
  const ws = useActiveWorkspace()!;
  const assets = useFilteredAssets();
  const radio = assets.filter((a) => RADIO.has(a.type));
  const auths = useWs("regulatory");
  const [band, setBand] = useState("all");
  const [congestion, setCongestion] = useState<number | null>(85);
  const nav = useNavigate();
  const inBand = band === "all" ? radio : radio.filter((a) => bandOf(a.spectrum.frequencyMHz)?.id === band);
  const idx = portfolioIndices(inBand, ws.weights);
  const zeroBw = inBand.filter((a) => a.spectrum.bandwidthMHz === null || a.spectrum.bandwidthMHz === 0).length;

  const perBand = useMemo(() => SPECTRUM_BANDS.map((b) => {
    const list = radio.filter((a) => bandOf(a.spectrum.frequencyMHz)?.id === b.id);
    const thr = list.map((a) => a.spectrum.throughputMbps), bw = list.map((a) => a.spectrum.bandwidthMHz);
    const cap = list.map((a) => a.network.capacityMbps);
    const util = ratioOfSums(list.map((a) => (a.spectrum.utilizationPercent !== null && a.spectrum.bandwidthMHz !== null ? a.spectrum.utilizationPercent * a.spectrum.bandwidthMHz : null)), list.map((a) => (a.spectrum.utilizationPercent !== null ? a.spectrum.bandwidthMHz : null)));
    return {
      id: b.id, band: b.label.split(" (")[0], label: b.label, assets: list.length,
      se: ratioOfSums(thr, bw), utilization: util,
      throughputMbps: sumOrNull(thr),
      capacityMbps: sumOrNull(cap),
      congested: list.filter((a) => congestion !== null && (a.spectrum.utilizationPercent ?? 0) > congestion).length,
      authorized: auths.some((x) => x.frequencyMinMHz <= b.minMHz && x.frequencyMaxMHz >= b.maxMHz),
    };
  }).filter((b) => b.assets > 0), [radio, auths, congestion]);


  return (
    <PageContainer>
      <PageHeader moduleId="M04" title="Spectrum Intelligence Center" description="Authorized resources versus modeled or measured spectrum use. License records never imply measured occupancy; utilization shown here comes from asset measurements or simulation."
        actions={<>
          <Button size="sm" variant="outline" onClick={() => nav("/forecast?tab=new-prediction&engine=SPE-01")}>Forecast demand</Button>
          <ExportButton title="Spectrum metrics" filename="spectra6g-spectrum" classifications={idx.classifications} sources={["Asset registry", "computation 1.0-proposed"]} tables={[
            { title: "Per band", columns: [{ key: "label", label: "Band" }, { key: "assets", label: "Assets" }, { key: "se", label: "Spectral efficiency", unit: "bit/s/Hz" }, { key: "utilization", label: "BW-weighted utilization", unit: "%" }, { key: "throughputMbps", label: "Throughput", unit: "Mbps" }, { key: "capacityMbps", label: "Capacity", unit: "Mbps" }, { key: "congested", label: "Congested assets" }], rows: perBand },
            { title: "Per asset", columns: [{ key: "name", label: "Asset" }, { key: "frequencyMHz", label: "Frequency", unit: "MHz" }, { key: "bandwidthMHz", label: "Bandwidth", unit: "MHz" }, { key: "utilizationPercent", label: "Utilization", unit: "%" }, { key: "se", label: "SE", unit: "bit/s/Hz" }, { key: "sei", label: "SEI" }, { key: "classification", label: "Classification" }], rows: inBand.map((a) => ({ name: a.name, ...a.spectrum, se: spectralEfficiency(a.spectrum.throughputMbps, a.spectrum.bandwidthMHz), sei: assetIndices(a, ws.weights).SEI.value, classification: a.provenance.classification })) },
          ]} />
        </>} />
      <Tabs label="Spectrum views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "allocation-records", label: "Allocation records" }]} />
      {tab === "overview" && (radio.length === 0 ? <EmptyState title="No radio assets" description="Spectrum analysis needs macro, small-cell or experimental nodes with spectrum fields." /> : (
        <div className="space-y-5" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Band" htmlFor="s-band"><Select id="s-band" value={band} onChange={(e) => setBand(e.target.value)} className="w-72"><option value="all">All bands</option>{SPECTRUM_BANDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</Select></Field>
            <Field label="Congestion threshold (%)" htmlFor="s-cong"><NumberInput id="s-cong" value={congestion} onChange={setCongestion} min={0} max={100} className="w-32" /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Aggregate spectral efficiency" value={idx.aggregateSE} unit="bit/s/Hz" digits={2} classification={idx.classifications} hint="Σ throughput / Σ bandwidth" />
            <MetricCard label="SEI" value={idx.SEI.value} unit="/100" classification={idx.classifications} missingReason={idx.SEI.missing.join(", ")} />
            <MetricCard label="Radio assets" value={inBand.length} digits={0} tone="nav" hint={zeroBw ? `${zeroBw} with missing/zero bandwidth → SE unavailable` : undefined} />
            <MetricCard label="Above congestion threshold" value={congestion === null ? null : inBand.filter((a) => (a.spectrum.utilizationPercent ?? 0) > congestion).length} digits={0} tone="critical" missingReason="set a threshold" />
          </div>
          <div className="grid gap-5 xl:grid-cols-2">
            <ChartFrame title="Utilization by band (modeled / measured)" description="Bandwidth-weighted mean utilization — separate from authorization records." classification={idx.classifications}
              table={{ columns: [{ key: "label", header: "Band" }, { key: "utilization", header: "Utilization", unit: "%", align: "right" }, { key: "congested", header: "Congested", align: "right" }], rows: perBand as never }}>
              <SimpleBarChart data={perBand} xKey="band" bars={[{ key: "utilization", name: "Utilization (%)", color: PALETTE.spectrum }]} unit="%" />
            </ChartFrame>
            <ChartFrame title="Capacity comparison" description="Served throughput vs stated capacity per band" classification={idx.classifications}
              table={{ columns: [{ key: "label", header: "Band" }, { key: "throughputMbps", header: "Throughput", unit: "Mbps", align: "right" }, { key: "capacityMbps", header: "Capacity", unit: "Mbps", align: "right" }], rows: perBand as never }}>
              <SimpleBarChart data={perBand} xKey="band" bars={[{ key: "throughputMbps", name: "Throughput (Mbps)", color: PALETTE.spectrum }, { key: "capacityMbps", name: "Capacity (Mbps)", color: PALETTE.muted }]} unit="Mbps" />
            </ChartFrame>
          </div>
          <Card title="Frequency bands" description="Modeled authorization coverage refers to workspace authorization records (experimental assumptions in demo).">
            <DataTable caption="Frequency bands" rows={perBand} dense columns={[
              { key: "label", header: "Band" }, { key: "assets", header: "Assets", align: "right" }, { key: "se", header: "SE", unit: "bit/s/Hz", align: "right" },
              { key: "utilization", header: "Util.", unit: "%", align: "right" }, { key: "congested", header: "Congested", align: "right" },
              { key: "authorized", header: "Authorization record", render: (r) => r.authorized ? <Badge tone="success">on file (modeled)</Badge> : <Badge tone="warning">missing</Badge> },
            ]} />
          </Card>
          <Callout tone="info" title="Assumptions">Utilization desirability target band 50–80% (piecewise linear). SINR normalized over −10…30 dB. Interference contributions are modeled in the Domains → Interference; no measured occupancy is inferred from licenses.</Callout>
        </div>
      ))}
      {tab === "allocation-records" && <AllocationRecords auths={auths} />}
    </PageContainer>
  );
}

function AllocationRecords({ auths }: { auths: Authorization[] }) {
  const [q, setQ] = useState("");
  const [fmin, setFmin] = useState<number | null>(null);
  const [fmax, setFmax] = useState<number | null>(null);
  const [open, setOpen] = useState<Authorization | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const rows = auths.filter((a) => (!q || `${a.sourceRecordId} ${JSON.stringify(a.geography)}`.toLowerCase().includes(q.toLowerCase())) && (fmin === null || a.frequencyMaxMHz >= fmin) && (fmax === null || a.frequencyMinMHz <= fmax));
  const now = Date.now();
  return (
    <div className="space-y-4" role="tabpanel" id="panel-allocation-records" aria-labelledby="tab-allocation-records">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" htmlFor="ar-q"><Input id="ar-q" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" /></Field>
        <Field label="Min frequency (MHz)" htmlFor="ar-min"><NumberInput id="ar-min" value={fmin} onChange={setFmin} className="w-36" /></Field>
        <Field label="Max frequency (MHz)" htmlFor="ar-max"><NumberInput id="ar-max" value={fmax} onChange={setFmax} className="w-36" /></Field>
        <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />Import</Button>
        <ExportButton title="Authorization records" filename="spectra6g-authorizations" classifications={Array.from(new Set(rows.map((r) => r.provenance.classification)))} sources={Array.from(new Set(rows.map((r) => r.provenance.sourceId)))} tables={[{ title: "Authorizations", columns: [{ key: "sourceRecordId", label: "Source record" }, { key: "frequencyMinMHz", label: "Min", unit: "MHz" }, { key: "frequencyMaxMHz", label: "Max", unit: "MHz" }, { key: "maxPowerDbm", label: "Max power", unit: "dBm" }, { key: "effectiveAt", label: "Effective" }, { key: "expiresAt", label: "Expires" }, { key: "geo", label: "Geography" }], rows: rows.map((r) => ({ ...r, geo: JSON.stringify(r.geography) })) }]} />
      </div>
      <Callout tone="warning">Authorization records describe permission assumptions, not measured occupancy. Demo records are experimental modeling assumptions — not FCC licenses.</Callout>
      <DataTable caption="Authorization records" rows={rows} onRowClick={setOpen} columns={[
        { key: "sourceRecordId", header: "Source record" }, { key: "range", header: "Range (MHz)", render: (r) => <span className="num">{r.frequencyMinMHz}–{r.frequencyMaxMHz}</span> },
        { key: "maxPowerDbm", header: "Max power", unit: "dBm", align: "right" }, { key: "geo", header: "Geography", value: (r) => String(r.geography.state ?? r.geography.regionId ?? "—") },
        { key: "expiresAt", header: "Validity", render: (r) => r.expiresAt && Date.parse(r.expiresAt) < now ? <Badge tone="critical">expired {r.expiresAt.slice(0, 10)}</Badge> : <span className="text-xs">{r.effectiveAt?.slice(0, 10) ?? "?"} → {r.expiresAt?.slice(0, 10) ?? "open"}</span> },
        { key: "cls", header: "Source", render: (r) => <DataProvenanceBadge classification={r.provenance.classification} /> },
      ]} empty="No authorization records. Import records or add constraints in the Assets → Authorizations." />
      <ProvenanceDrawer open={!!open} onClose={() => setOpen(null)} provenance={open?.provenance ?? null} title={open?.sourceRecordId ?? "Source"}>
        {open && <p className="text-xs text-muted">Effective {fmtDate(open.effectiveAt)} · expires {fmtDate(open.expiresAt)} · max power {fmt(open.maxPowerDbm, 1, "dBm")}</p>}
      </ProvenanceDrawer>
      <RegulatoryImport open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
