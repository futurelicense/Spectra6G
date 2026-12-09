import { ThresholdAssessment } from "@/components/shared/ThresholdAssessment";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2, Send, Play } from "lucide-react";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader, ExportButton, useTab } from "@/components/shared/widgets";
import { ChartFrame, DataTable, MetricCard, EmptyState } from "@/components/shared/core";
import { Heatmap, SimpleBarChart, PALETTE } from "@/components/shared/charts";
import { Badge, Button, Callout, Card, Field, Input, KV, NumberInput, Select, Tabs } from "@/components/ui";
import { useActiveWorkspace, useFilteredAssets } from "@/store/data";
import { coexistenceSinr, noiseFloorDbm, overlapFraction, pairExposure, validateSignal, type Signal } from "@/lib/compute/interference";
import { SPECTRUM_BANDS } from "@/lib/bands";
import { transferConstraints } from "@/lib/constraints";
import { fmt } from "@/lib/util";
import { bandOf } from "@/lib/bands";

const RADIO = new Set(["macro_base_station", "small_cell", "experimental_node"]);

export default function Interference() {
  const [tab, setTab] = useTab<"overview" | "coexistence-editor" | "sinr-check">("overview");
  return (
    <PageContainer>
      <PageHeader moduleId="M05" title="Domains → Interference" description="Evaluate modeled spectrum coexistence. dBm values are converted to watts before summation. Heuristic exposure scores are explicitly not calibrated probabilities." />
      <Tabs label="Interference views" value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "coexistence-editor", label: "Coexistence editor" }, { id: "sinr-check", label: "SINR check" }]} />
      {tab === "overview" && <Overview />}
      {tab === "coexistence-editor" && <CoexistenceEditor />}
      {tab === "sinr-check" && <SinrCheck />}
    </PageContainer>
  );
}

function Overview() {
  const assets = useFilteredAssets();
  // Start on the first band that has radio assets (Wi-Fi bands in Live · Wi-Fi mode, C-band in the demo).
  const firstBand = useMemo(() => SPECTRUM_BANDS.find((b) => assets.some((a) => RADIO.has(a.type) && bandOf(a.spectrum.frequencyMHz)?.id === b.id))?.id ?? SPECTRUM_BANDS[2].id, [assets]);
  const [picked, setBand] = useState<string | null>(null);
  const band = picked ?? firstBand;
  const [radius, setRadius] = useState<number | null>(25);
  const [limit, setLimit] = useState(12);
  const [ran, setRan] = useState<{ ids: string[]; matrix: (number | null)[][]; radius: number } | null>(null);
  const group = useMemo(() => assets.filter((a) => RADIO.has(a.type) && bandOf(a.spectrum.frequencyMHz)?.id === band), [assets, band]);
  const run = () => {
    if (radius === null || radius <= 0) return;
    // densest cluster: sort by number of neighbors within radius
    const scored = group.map((a) => ({ a, n: group.filter((b) => b !== a && (pairExposure(a, b, radius) ?? 0) > 0).length })).sort((x, y) => y.n - x.n || x.a.id.localeCompare(y.a.id));
    const sel = scored.slice(0, limit).map((x) => x.a);
    const matrix = sel.map((a) => sel.map((b) => (a === b ? null : pairExposure(a, b, radius))));
    setRan({ ids: sel.map((a) => a.id), matrix, radius });
  };
  const selAssets = ran ? ran.ids.map((id) => group.find((a) => a.id === id)!).filter(Boolean) : [];
  const pairs = ran ? ran.matrix.flatMap((r, i) => r.map((v, j) => ({ i, j, v }))).filter((p) => p.v !== null && p.i < p.j) : [];
  const high = pairs.filter((p) => (p.v ?? 0) >= 50).length;
  const unknown = ran ? ran.matrix.flat().filter((v, k) => v === null && Math.floor(k / ran.ids.length) !== k % ran.ids.length).length / 2 : 0;
  const sinrData = selAssets.map((a) => ({ name: a.name.split(" ").slice(0, 2).join(" ") + " " + a.id.slice(-3), sinr: a.spectrum.sinrDb }));
  return (
    <div className="space-y-5" role="tabpanel" id="panel-overview" aria-labelledby="tab-overview">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Band (asset group)" htmlFor="i-band"><Select id="i-band" value={band} onChange={(e) => { setBand(e.target.value); setRan(null); }} className="w-72">{SPECTRUM_BANDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</Select></Field>
        <Field label="Proximity radius (km)" htmlFor="i-rad" error={radius === null || radius <= 0 ? "> 0 required" : null}><NumberInput id="i-rad" value={radius} onChange={setRadius} className="w-32" /></Field>
        <Field label="Max assets" htmlFor="i-lim"><Select id="i-lim" value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="w-24">{[8, 12, 16, 20].map((n) => <option key={n}>{n}</option>)}</Select></Field>
        <Button onClick={run} disabled={!group.length}><Play className="h-4 w-4" />Run assessment</Button>
        {ran && <ExportButton title="Interference exposure matrix" filename="spectra6g-interference" classifications={["simulated", "estimated"]} sources={["Heuristic pairwise exposure 1.0 (not probability)"]} tables={[{ title: "Pairs", columns: [{ key: "a", label: "Victim" }, { key: "b", label: "Interferer" }, { key: "v", label: "Heuristic exposure", unit: "0–100" }], rows: pairs.map((p) => ({ a: selAssets[p.i].name, b: selAssets[p.j].name, v: p.v })) }]} limitations={["Heuristic exposure score — not a calibrated probability."]} />}
      </div>
      {!group.length ? <EmptyState title="No radio assets in this band" /> : !ran ? <Callout tone="info">{group.length} radio assets in band. Run the assessment to compute the pairwise matrix for the most densely co-located assets.</Callout> : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <MetricCard label="Pairs assessed" value={pairs.length} digits={0} tone="nav" />
            <MetricCard label="High heuristic exposure (≥ 50)" value={high} digits={0} tone="critical" hint="Heuristic score, not probability" />
            <MetricCard label="Unknown (missing inputs)" value={unknown} digits={0} tone="energy" />
          </div>
          <div className="grid gap-5 xl:grid-cols-2">
            <Card title="Interference matrix" description={`Heuristic exposure 0–100 = overlap × proximity (radius ${ran.radius} km) × power factor. '?' = missing frequency, bandwidth or power.`}>
              <Heatmap label="Pairwise interference exposure" rows={selAssets.map((a) => a.name)} cols={selAssets.map((a) => a.id.slice(-3))} values={ran.matrix} />
            </Card>
            <ChartFrame title="SINR by asset" description="Recorded SINR (dB); missing values omitted, never zero. Wi-Fi SINR is estimated from overlapping access points." classification={Array.from(new Set(selAssets.map((a) => a.fieldProvenance?.["spectrum.sinrDb"]?.classification ?? a.provenance.classification)))}
              table={{ columns: [{ key: "name", header: "Asset" }, { key: "sinr", header: "SINR", unit: "dB", align: "right" }], rows: sinrData as never }}>
              <SimpleBarChart data={sinrData.filter((d) => d.sinr !== null)} xKey="name" bars={[{ key: "sinr", name: "SINR (dB)", color: PALETTE.spectrum }]} layout="vertical" unit="dB" />
            </ChartFrame>
          </div>
          <Card title="Contributing variables">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li><strong className="text-fg">Spectral overlap</strong>: fraction of victim channel overlapped by interferer channel.</li>
              <li><strong className="text-fg">Proximity</strong>: linear decay from 1 at 0 km to 0 at the configured radius (great-circle distance).</li>
              <li><strong className="text-fg">Relative power</strong>: 0.5 + 0.5·min(1, 10^((P_b − P_a)/20)).</li>
              <li>No propagation, antenna pattern, terrain or clutter model — use the coexistence editor for explicit link budgets.</li>
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

interface Config { name: string; victim: Signal; interferers: Signal[]; noiseMode: "auto" | "manual"; noiseDbm: number | null; nfDb: number }
const defaultConfig = (): Config => ({ name: "Configuration A", victim: { label: "Victim", centerMHz: 3800, bandwidthMHz: 100, powerDbm: -70 }, interferers: [{ label: "Interferer 1", centerMHz: 3850, bandwidthMHz: 100, powerDbm: -95 }], noiseMode: "auto", noiseDbm: null, nfDb: 7 });

function evalConfig(c: Config) {
  const errs = [...validateSignal(c.victim).map((e) => `Victim: ${e}`), ...c.interferers.flatMap((s, i) => validateSignal(s).map((e) => `Interferer ${i + 1}: ${e}`))];
  const noise = c.noiseMode === "auto" ? (c.victim.bandwidthMHz > 0 ? noiseFloorDbm(c.victim.bandwidthMHz, c.nfDb) : null) : c.noiseDbm;
  if (noise === null) errs.push("Noise power required");
  if (errs.length) return { errs, sinr: null, noise, eff: [] as (number | null)[] };
  const r = coexistenceSinr(c.victim, c.interferers, noise);
  return { errs, sinr: r.sinrDb, noise, eff: r.effectiveInterferenceDbm };
}

function CoexistenceEditor() {
  const ws = useActiveWorkspace()!;
  const [cfg, setCfg] = useState<Config>(defaultConfig());
  const [saved, setSaved] = useState<Config[]>([]);
  const [minSinr, setMinSinr] = useState<number | null>(3);
  const res = evalConfig(cfg);
  const setSig = (i: number | "v", patch: Partial<Signal>) => setCfg(i === "v" ? { ...cfg, victim: { ...cfg.victim, ...patch } } : { ...cfg, interferers: cfg.interferers.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const all = [cfg.victim, ...cfg.interferers];
  const lo = Math.min(...all.map((s) => s.centerMHz - s.bandwidthMHz / 2)), hi = Math.max(...all.map((s) => s.centerMHz + s.bandwidthMHz / 2));
  const span = hi - lo || 1;
  const sigRow = (s: Signal, i: number | "v") => (
    <div key={String(i)} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Field label="Label" htmlFor={`sig-l-${i}`}><Input id={`sig-l-${i}`} value={s.label} onChange={(e) => setSig(i, { label: e.target.value })} /></Field>
      <Field label="Frequency (MHz)" htmlFor={`sig-f-${i}`}><NumberInput id={`sig-f-${i}`} value={s.centerMHz} onChange={(v) => setSig(i, { centerMHz: v ?? NaN })} /></Field>
      <Field label="Bandwidth (MHz)" htmlFor={`sig-b-${i}`}><NumberInput id={`sig-b-${i}`} value={s.bandwidthMHz} onChange={(v) => setSig(i, { bandwidthMHz: v ?? NaN })} /></Field>
      <Field label={i === "v" ? "Signal power (dBm)" : "Interference power (dBm)"} htmlFor={`sig-p-${i}`}><NumberInput id={`sig-p-${i}`} value={s.powerDbm} onChange={(v) => setSig(i, { powerDbm: v ?? NaN })} /></Field>
    </div>
  );
  return (
    <div className="grid gap-5 xl:grid-cols-3" role="tabpanel" id="panel-coexistence-editor" aria-labelledby="tab-coexistence-editor">
      <div className="space-y-4 xl:col-span-2">
        <Card title="Signal input" description="Received powers at the victim receiver. All summation in linear watts.">
          <div className="space-y-4">
            <Field label="Configuration name" htmlFor="cfg-name"><Input id="cfg-name" value={cfg.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} className="max-w-xs" /></Field>
            <div><p className="mb-1 text-xs font-semibold text-spectrum">Victim (wanted signal)</p>{sigRow(cfg.victim, "v")}</div>
            {cfg.interferers.map((s, i) => (
              <div key={i}><div className="mb-1 flex items-center justify-between"><p className="text-xs font-semibold text-critical">Interferer {i + 1}</p><Button size="sm" variant="ghost" onClick={() => setCfg({ ...cfg, interferers: cfg.interferers.filter((_, k) => k !== i) })} aria-label={`Remove interferer ${i + 1}`}><Trash2 className="h-3.5 w-3.5" /></Button></div>{sigRow(s, i)}</div>
            ))}
            <Button size="sm" variant="outline" onClick={() => setCfg({ ...cfg, interferers: [...cfg.interferers, { label: `Interferer ${cfg.interferers.length + 1}`, centerMHz: cfg.victim.centerMHz, bandwidthMHz: 20, powerDbm: -100 }] })}><Plus className="h-4 w-4" />Add interferer</Button>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Noise" htmlFor="n-mode"><Select id="n-mode" value={cfg.noiseMode} onChange={(e) => setCfg({ ...cfg, noiseMode: e.target.value as "auto" | "manual" })}><option value="auto">Thermal: −174 + 10log₁₀(BW) + NF</option><option value="manual">Manual (dBm)</option></Select></Field>
              {cfg.noiseMode === "auto" ? <Field label="Noise figure (dB)" htmlFor="n-nf"><NumberInput id="n-nf" value={cfg.nfDb} onChange={(v) => setCfg({ ...cfg, nfDb: v ?? 7 })} /></Field>
                : <Field label="Noise power (dBm)" htmlFor="n-dbm"><NumberInput id="n-dbm" value={cfg.noiseDbm} onChange={(v) => setCfg({ ...cfg, noiseDbm: v })} /></Field>}
            </div>
          </div>
        </Card>
        <Card title="Overlap diagram" description="Channels on a linear frequency axis">
          <svg viewBox="0 0 600 110" className="w-full" role="img" aria-label="Channel overlap diagram">
            <line x1="10" y1="90" x2="590" y2="90" stroke="currentColor" opacity=".3" />
            {all.map((s, k) => {
              const x = 10 + ((s.centerMHz - s.bandwidthMHz / 2 - lo) / span) * 580, w = (s.bandwidthMHz / span) * 580;
              const isV = k === 0;
              return <g key={k}><rect x={x} y={isV ? 20 : 40 + (k % 3) * 12} width={Math.max(2, w)} height={isV ? 70 : 50 - (k % 3) * 12} fill={isV ? PALETTE.spectrum : PALETTE.critical} opacity={isV ? 0.25 : 0.35} stroke={isV ? PALETTE.spectrum : PALETTE.critical} /><text x={x + 3} y={isV ? 16 : 36 + (k % 3) * 12} fontSize="10" fill="currentColor">{s.label}{!isV && ` (${(overlapFraction(cfg.victim, s) * 100).toFixed(0)}% overlap)`}</text></g>;
            })}
            <text x="10" y="105" fontSize="10" fill="currentColor">{fmt(lo, 1)} MHz</text><text x="590" y="105" fontSize="10" textAnchor="end" fill="currentColor">{fmt(hi, 1)} MHz</text>
          </svg>
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Result">
          {res.errs.length ? <Callout tone="critical" title="Cannot compute SINR">{res.errs.map((e) => <div key={e}>{e}</div>)}</Callout> : (
            <>
              <p className="num text-3xl font-semibold">{res.sinr === null ? "—" : `${res.sinr.toFixed(2)} dB`}</p>
              <p className="text-xs text-muted">SINR = 10·log₁₀(S / (Σ I·overlap + N)), linear watts</p>
              <div className="mt-3"><KV cols={1} items={[["Noise", fmt(res.noise, 2, "dBm")], ...res.eff.map((e, i) => [`Effective I${i + 1}`, e === null ? "no overlap" : `${e.toFixed(2)} dBm`] as [string, string])]} /></div>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!!res.errs.length} onClick={() => setSaved([...saved.filter((s) => s.name !== cfg.name), structuredClone(cfg)])}>Save for comparison</Button>
          </div>
        </Card>
        <Card title="Transfer hard limit" description="Minimum SINR for optimization feasibility">
          <Field label="Minimum SINR (dB)" htmlFor="tr-sinr"><NumberInput id="tr-sinr" value={minSinr} onChange={setMinSinr} /></Field>
          <Button size="sm" className="mt-3" disabled={minSinr === null} onClick={() => transferConstraints(ws.id, { minSinrDb: minSinr }, "Interference limit")}><Send className="h-4 w-4" />Send to optimization</Button>
          <Link to="/optimization?tab=constraints" className="mt-2 block text-xs text-spectrum underline">View constraints</Link>
        </Card>
        <Card title="Assumptions">
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted"><li>Powers are received powers at the victim; no path-loss model is applied.</li><li>Interference scales with the fraction of victim bandwidth overlapped (flat PSD).</li><li>Adjacent-channel leakage is not modeled.</li></ul>
        </Card>
      </div>
      {saved.length > 0 && (
        <Card title="Alternative configurations" className="xl:col-span-3" actions={<Button size="sm" variant="ghost" onClick={() => setSaved([])}>Clear</Button>}>
          <DataTable caption="Configuration comparison" dense rows={saved.map((s) => { const r = evalConfig(s); return { id: s.name, name: s.name, interferers: s.interferers.length, noise: r.noise, sinr: r.sinr, meets: minSinr === null || r.sinr === null ? null : r.sinr >= minSinr }; })}
            columns={[{ key: "name", header: "Configuration" }, { key: "interferers", header: "Interferers", align: "right" }, { key: "noise", header: "Noise", unit: "dBm", align: "right" }, { key: "sinr", header: "SINR", unit: "dB", align: "right" }, { key: "meets", header: `≥ ${minSinr ?? "?"} dB`, render: (r) => r.meets === null ? "—" : r.meets ? <Badge tone="success">meets</Badge> : <Badge tone="critical">below</Badge> }, { key: "load", header: "", render: (r) => <Button size="sm" variant="ghost" onClick={() => setCfg(structuredClone(saved.find((s) => s.name === r.id)!))}>Load</Button> }]} />
        </Card>
      )}
    </div>
  );
}

function SinrCheck() {
  const assets = useFilteredAssets().filter((a) => RADIO.has(a.type));
  return (
    <div className="space-y-4" role="tabpanel" id="panel-sinr-check" aria-labelledby="tab-sinr-check">
      <Callout tone="info">There is no trained interference model, so no interference probability is produced. This check flags radio assets whose recorded SINR is below your threshold.</Callout>
      <ThresholdAssessment id="sinr" title="Low-SINR check" rows={assets} metricLabel="SINR" unit="dB" defaultThreshold={3} op="lt" valueOf={(a) => a.spectrum.sinrDb} />
    </div>
  );
}
