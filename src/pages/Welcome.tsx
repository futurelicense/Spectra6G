import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, FlaskConical, FolderPlus, Upload, Wifi, Database, Gauge, BrainCircuit, Target, PlayCircle, FileText, ShieldCheck, Lock, Tags, CircleSlash, HardDrive } from "lucide-react";
import { MODE_LABELS } from "@/lib/modes";
import { useData } from "@/store/data";
import { Button } from "@/components/ui";
import { DEMO, REGION_DEFS, generateAssets } from "@/lib/demo/generator";
import { assetIndices, portfolioIndices, riskBand, type RiskBand } from "@/lib/compute/indices";
import { NAV_ITEMS, ASSET_TYPE_LABELS } from "@/app/nav";

const TYPE_COLOR: Record<string, string> = {
  macro_base_station: "#60A5FA", small_cell: "#38BDF8", experimental_node: "#A78BFA", edge_node: "#22D3EE",
  data_center: "#F472B6", backhaul: "#94A3B8", renewable_system: "#34D399", backup_power: "#FBBF24",
};
const BAND_COLOR: Record<RiskBand, string> = { low: "#34D399", moderate: "#FBBF24", elevated: "#FB923C", high: "#F87171", unknown: "#64748B" };
const BANDS: RiskBand[] = ["low", "moderate", "elevated", "high", "unknown"];

/** Contiguous-U.S. box used to place the demo assets on the preview map (equirectangular). */
const US = { w: -125, e: -66, s: 24, n: 50 };
const px = (lon: number) => ((lon - US.w) / (US.e - US.w)) * 100;
const py = (lat: number) => ((US.n - lat) / (US.n - US.s)) * 60;

/**
 * The landing-page preview is computed from the same seeded demo generator and index library the app uses.
 * Nothing in it is a hand-typed figure: change the generator or the formulas and the preview follows.
 */
function useDemoPreview() {
  return useMemo(() => {
    const assets = generateAssets("preview", REGION_DEFS.map((r) => r.id));
    const idx = portfolioIndices(assets);
    const risk = Object.fromEntries(BANDS.map((b) => [b, 0])) as Record<RiskBand, number>;
    for (const a of assets) risk[riskBand(assetIndices(a).IRI.value)]++;
    const counts: Record<string, number> = {};
    for (const a of assets) counts[a.type] = (counts[a.type] ?? 0) + 1;
    const byType = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const dots = assets.filter((a) => a.latitude !== null && a.longitude !== null)
      .map((a) => ({ id: a.id, x: px(a.longitude as number), y: py(a.latitude as number), c: TYPE_COLOR[a.type] ?? "#94A3B8" }));
    return { total: assets.length, idx, risk, byType, dots };
  }, []);
}

const fmt = (v: number | null, d = 0) => (v === null ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));

function IndexDial({ label, value, color, title }: { label: string; value: number | null; color: string; title: string }) {
  const r = 22, c = 2 * Math.PI * r, p = value === null ? 0 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <div className="flex flex-col items-center" title={title}>
      <svg viewBox="0 0 56 56" className="h-16 w-16" role="img" aria-label={`${label} ${value === null ? "unavailable" : `${value.toFixed(0)} of 100`}`}>
        <circle cx="28" cy="28" r={r} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="5" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 28 28)" />
        <text x="28" y="32" textAnchor="middle" fill="#fff" fontSize="13" fontWeight="600">{value === null ? "—" : value.toFixed(0)}</text>
      </svg>
      <span className="mt-1 text-[11px] font-semibold tracking-wider text-blue-100/80">{label}</span>
    </div>
  );
}

function PreviewPanel() {
  const { total, idx, risk, byType, dots } = useDemoPreview();
  const shown = BANDS.filter((b) => risk[b] > 0);
  return (
    <figure className="rounded-2xl border border-white/15 bg-[#0B1B2E]/80 p-4 shadow-2xl shadow-blue-950/50 backdrop-blur" aria-label="Preview of the demo workspace">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2" aria-hidden><span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" /><span className="h-2.5 w-2.5 rounded-full bg-amber-300/80" /><span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" /></div>
        <span className="text-xs text-blue-100/70">Overview · demo workspace</span>
        <span className="rounded-full border border-amber-300/40 bg-amber-300/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200">simulated</span>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-1">
        <IndexDial label="SPI" value={idx.SPI.value} color="#A78BFA" title="SPECTRA Performance Index: weighted blend of the three indices" />
        <IndexDial label="SEI" value={idx.SEI.value} color="#60A5FA" title="Spectrum Efficiency Index" />
        <IndexDial label="EEI" value={idx.EEI.value} color="#FBBF24" title="Energy Efficiency Index" />
        <IndexDial label="IRI" value={idx.IRI.value} color="#34D399" title="Infrastructure Resilience Index" />
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          { k: "Assets", v: fmt(total) },
          { k: "Throughput", v: idx.totalThroughputMbps === null ? "—" : `${fmt(idx.totalThroughputMbps / 1e6, 2)} Tbps` },
          { k: "Power", v: idx.totalPowerKw === null ? "—" : `${fmt(idx.totalPowerKw / 1000, 2)} MW` },
        ].map((m) => (
          <div key={m.k} className="flex flex-col-reverse rounded-lg bg-white/5 px-2 py-2"><dt className="text-[10px] uppercase tracking-wider text-blue-100/60">{m.k}</dt><dd className="text-sm font-semibold text-white">{m.v}</dd></div>
        ))}
      </dl>

      <svg viewBox="0 0 100 60" className="mt-4 h-auto w-full rounded-lg bg-[#0E2238]" role="img" aria-label={`Map of ${dots.length} demo asset locations across ${REGION_DEFS.length} U.S. states`}>
        {[20, 40, 60, 80].map((x) => <line key={x} x1={x} x2={x} y1="0" y2="60" stroke="rgba(255,255,255,.05)" strokeWidth=".2" />)}
        {[15, 30, 45].map((y) => <line key={y} y1={y} y2={y} x1="0" x2="100" stroke="rgba(255,255,255,.05)" strokeWidth=".2" />)}
        {dots.map((d) => <circle key={d.id} cx={d.x} cy={d.y} r=".75" fill={d.c} opacity=".85" />)}
        {REGION_DEFS.map((r) => (
          <text key={r.id} x={px((r.bounds[0] + r.bounds[2]) / 2)} y={py(r.bounds[3]) - 1.2} textAnchor="middle" fill="rgba(219,234,254,.6)" fontSize="2.6" fontWeight="600">{r.state}</text>
        ))}
      </svg>

      <div className="mt-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-100/60">Resilience risk bands (IRI)</p>
        <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full" role="img" aria-label={shown.map((b) => `${b} ${risk[b]}`).join(", ")}>
          {shown.map((b) => <span key={b} style={{ width: `${(risk[b] / total) * 100}%`, background: BAND_COLOR[b] }} />)}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-blue-100/70">
          {shown.map((b) => <span key={b} className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: BAND_COLOR[b] }} />{b} {risk[b]}</span>)}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-white/10 pt-3 text-[10px] text-blue-100/70">
        {byType.map(([t, n]) => <span key={t} className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: TYPE_COLOR[t] }} />{ASSET_TYPE_LABELS[t] ?? t} {n}</span>)}
      </div>
      <figcaption className="mt-3 text-[10px] leading-relaxed text-blue-100/50">Computed in your browser just now from the seeded demo generator (seed {DEMO.seed}) and the platform's own index formulas. Every figure here is simulated. "Unknown" counts assets with missing inputs; they are not scored as zero.</figcaption>
    </figure>
  );
}

const STEPS = [
  { i: Database, t: "Bring data", d: "Seeded demo, CSV imports or the Wi-Fi this computer is on. Every value carries its source." },
  { i: Gauge, t: "Measure", d: "Spectrum, energy and resilience indices as ratios of sums. Missing inputs stay missing." },
  { i: BrainCircuit, t: "Forecast", d: "Local seasonal models run in the browser. Remote models run only with your consent." },
  { i: Target, t: "Optimize", d: "Search configurations under spectrum, power and availability constraints." },
  { i: PlayCircle, t: "Simulate", d: "Baseline, stressed and optimized scenarios, compared side by side." },
  { i: FileText, t: "Report", d: "Exports that keep each figure's classification and source." },
];

const MODES = [
  { t: MODE_LABELS.simulation, badge: "simulated", tone: "border-amber-300/40 bg-amber-300/10 text-amber-200", i: FlaskConical,
    d: `${DEMO.assetCount} synthetic assets in ${REGION_DEFS.length} states, with ${DEMO.historicalDays} days of hourly history. Reproducible from seed ${DEMO.seed}.` },
  { t: MODE_LABELS.live, badge: "observed · estimated", tone: "border-emerald-300/40 bg-emerald-300/10 text-emerald-200", i: Wifi,
    d: "Reads the Wi-Fi this computer is already connected to: channel use, signal quality, visibility and gateway latency. A stand-in for 6G telemetry, labeled \"not 6G\" everywhere." },
  { t: "Your own data", badge: "as declared", tone: "border-blue-300/40 bg-blue-300/10 text-blue-200", i: Upload,
    d: "Import asset registries and time series from CSV, or restore a workspace backup. Classifications come from your files." },
];

const PRINCIPLES = [
  { i: CircleSlash, t: "No invented numbers", d: "A missing value stays empty, with a reason. It is never filled with zero or a guess." },
  { i: Tags, t: "Source on every figure", d: "Observed, estimated, predicted or simulated, shown on cards, charts and exports." },
  { i: HardDrive, t: "Local-first", d: "Workspaces live in this browser's storage. No account or server needed." },
  { i: Lock, t: "Consent before remote inference", d: "Data leaves the browser only when you enable a remote model. Its keys stay on the server." },
];

export default function Welcome() {
  const launch = useData((s) => s.launchDemo);
  const workspaces = useData((s) => s.data.workspaces);
  const setActive = useData((s) => s.setActiveWorkspace);
  const nav = useNavigate();
  const pages = NAV_ITEMS.filter((n) => n.route !== "/help");
  const start = () => { if (launch()) nav("/dashboard"); };

  return (
    <div className="min-h-full bg-nav text-white">
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(37,99,235,.35),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(16,185,129,.18),transparent_50%)]" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl gap-10 px-6 py-10 sm:py-14 lg:grid-cols-[1.1fr_1fr] lg:items-center">
          <div>
            <div className="flex items-center gap-3">
              <svg viewBox="0 0 32 32" className="h-10 w-10" aria-hidden><rect width="32" height="32" rx="8" fill="#173250" /><path d="M6 20c3-8 6-8 9 0s6 8 9 0" stroke="#60A5FA" strokeWidth="2.5" fill="none" strokeLinecap="round" /><path d="M6 14c3-6 6-6 9 0s6 6 9 0" stroke="#34D399" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".85" /></svg>
              <span className="text-sm font-semibold tracking-[0.2em] text-blue-200">SPECTRA-6G · V2.0</span>
            </div>
            <h1 className="mt-8 text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">Spectrum, energy and resilience in one research workspace</h1>
            <p className="mt-4 max-w-xl text-base text-blue-100/80 sm:text-lg">An adaptive optimization framework for next-generation U.S. communications infrastructure. Measure your assets, forecast demand, search for better configurations and stress-test them, with the source of every number in view.</p>
            <p className="mt-3 text-sm font-semibold tracking-[0.18em] text-emerald-300">PREDICT. OPTIMIZE. STRENGTHEN.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button type="button" onClick={start} className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-900/40 transition hover:bg-blue-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300">
                <FlaskConical className="h-4 w-4" aria-hidden />Launch demo<ArrowRight className="h-4 w-4" aria-hidden />
              </button>
              <Link to="/workspace/new" className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-5 py-3 text-sm font-semibold transition hover:bg-white/10"><FolderPlus className="h-4 w-4 text-emerald-300" aria-hidden />Create workspace</Link>
              <Link to="/workspace/import" className="inline-flex items-center gap-2 rounded-xl px-3 py-3 text-sm font-medium text-blue-100/80 transition hover:text-white"><Upload className="h-4 w-4" aria-hidden />Import backup</Link>
            </div>
            <p className="mt-4 text-xs text-blue-100/60">No sign-up. Opens straight away in this browser. The demo is entirely synthetic and labeled that way.</p>
          </div>
          <PreviewPanel />
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-6 pb-14">
        {workspaces.length > 0 && (
          <section className="rounded-2xl border border-white/10 bg-white/5 p-5" aria-labelledby="ws-h">
            <h2 id="ws-h" className="text-sm font-semibold text-blue-100">Continue where you left off</h2>
            <ul className="mt-3 divide-y divide-white/10">
              {workspaces.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div><p className="text-sm font-medium">{w.name}</p><p className="text-xs text-blue-100/60">{MODE_LABELS[w.mode]} · updated {new Date(w.updatedAt).toLocaleString()}</p></div>
                  <Button size="sm" variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10" onClick={() => { setActive(w.id); nav("/dashboard"); }}>Open</Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-14" aria-labelledby="flow-h">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">How it works</p>
          <h2 id="flow-h" className="mt-2 text-2xl font-semibold tracking-tight">One research loop, from data to decision</h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {STEPS.map((s, i) => (
              <li key={s.t} className="rounded-xl border border-white/10 bg-white/[.04] p-4">
                <span className="text-[10px] font-semibold text-blue-200/60">0{i + 1}</span>
                <s.i className="mt-1 h-5 w-5 text-blue-300" aria-hidden />
                <h3 className="mt-2 text-sm font-semibold">{s.t}</h3>
                <p className="mt-1 text-xs leading-relaxed text-blue-100/65">{s.d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-14" aria-labelledby="pages-h">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">Inside the platform</p>
          <h2 id="pages-h" className="mt-2 text-2xl font-semibold tracking-tight">{pages.length} pages, each with one job</h2>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {pages.map((p) => (
              <div key={p.route} className="rounded-xl border border-white/10 bg-white/[.04] p-4">
                <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-500/15"><p.icon className="h-4 w-4 text-blue-200" aria-hidden /></span><h3 className="text-sm font-semibold">{p.label}</h3><span className="ml-auto text-[10px] uppercase tracking-wider text-blue-100/40">{p.group}</span></div>
                <p className="mt-2 text-xs leading-relaxed text-blue-100/65">{p.hint}.</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-14" aria-labelledby="modes-h">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-300">Data</p>
          <h2 id="modes-h" className="mt-2 text-2xl font-semibold tracking-tight">Three ways to fill a workspace</h2>
          <div className="mt-6 grid gap-3 md:grid-cols-3">
            {MODES.map((m) => (
              <div key={m.t} className="rounded-xl border border-white/10 bg-white/[.04] p-5">
                <div className="flex items-start justify-between gap-2"><m.i className="h-5 w-5 text-blue-200" aria-hidden /><span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${m.tone}`}>{m.badge}</span></div>
                <h3 className="mt-3 text-sm font-semibold">{m.t}</h3>
                <p className="mt-1 text-xs leading-relaxed text-blue-100/65">{m.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-14 rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.06] to-transparent p-6" aria-labelledby="trust-h">
          <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-emerald-300" aria-hidden /><h2 id="trust-h" className="text-lg font-semibold">Built to be checked</h2></div>
          <div className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {PRINCIPLES.map((p) => (
              <div key={p.t}><p.i className="h-5 w-5 text-emerald-300" aria-hidden /><h3 className="mt-2 text-sm font-semibold">{p.t}</h3><p className="mt-1 text-xs leading-relaxed text-blue-100/65">{p.d}</p></div>
            ))}
          </div>
        </section>

        <p className="mt-10 text-xs text-blue-100/50">U.S. research and advisory simulation. No live radio control, spectrum licensing authority, regulatory certification or guaranteed predictive performance. Data is stored only in this browser's localStorage.</p>
      </div>
    </div>
  );
}
