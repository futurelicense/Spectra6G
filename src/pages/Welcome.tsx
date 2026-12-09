import { MODE_LABELS } from "@/lib/modes";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, FlaskConical, FolderPlus, Upload, Radio, Zap, ShieldCheck, BrainCircuit } from "lucide-react";
import { useData } from "@/store/data";
import { Button } from "@/components/ui";
import { DEMO } from "@/lib/demo/generator";

export default function Welcome() {
  const launch = useData((s) => s.launchDemo);
  const workspaces = useData((s) => s.data.workspaces);
  const setActive = useData((s) => s.setActiveWorkspace);
  const nav = useNavigate();
  return (
    <div className="min-h-full bg-nav text-white">
      <div className="mx-auto max-w-6xl px-6 py-10 sm:py-16">
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 32 32" className="h-10 w-10" aria-hidden><rect width="32" height="32" rx="8" fill="#173250" /><path d="M6 20c3-8 6-8 9 0s6 8 9 0" stroke="#60A5FA" strokeWidth="2.5" fill="none" strokeLinecap="round" /><path d="M6 14c3-6 6-6 9 0s6 6 9 0" stroke="#34D399" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".85" /></svg>
          <span className="text-sm font-semibold tracking-[0.2em] text-blue-200">SPECTRA-6G · V2.0</span>
        </div>
        <h1 className="mt-8 max-w-4xl text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">SPECTRA-6G Intelligence Platform</h1>
        <p className="mt-4 max-w-3xl text-base text-blue-100/80 sm:text-lg">An Adaptive Spectrum, Energy, and Resilience Optimization Framework for Next-Generation U.S. Communications Infrastructure.</p>
        <p className="mt-2 text-sm font-semibold tracking-[0.18em] text-emerald-300">PREDICT. OPTIMIZE. STRENGTHEN.</p>

        <div className="mt-10 grid gap-4 md:grid-cols-3">
          <button type="button" onClick={() => { if (launch()) nav("/dashboard"); }} className="group rounded-2xl border border-blue-400/30 bg-gradient-to-br from-blue-600/30 to-violet-600/20 p-5 text-left transition hover:border-blue-300/60">
            <FlaskConical className="h-6 w-6 text-blue-200" aria-hidden />
            <h2 className="mt-3 text-lg font-semibold">Launch demo</h2>
            <p className="mt-1 text-sm text-blue-100/75">{DEMO.assetCount} synthetic assets across {5} U.S. regions, {DEMO.historicalDays} days of hourly history, seed {DEMO.seed}. Every record is labeled <em>simulated</em>.</p>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-blue-200 group-hover:gap-2">Start exploring <ArrowRight className="h-4 w-4" /></span>
          </button>
          <Link to="/workspace/new" className="group rounded-2xl border border-white/15 bg-white/5 p-5 transition hover:border-white/30">
            <FolderPlus className="h-6 w-6 text-emerald-300" aria-hidden />
            <h2 className="mt-3 text-lg font-semibold">Create workspace</h2>
            <p className="mt-1 text-sm text-blue-100/75">Seven-step setup: objective, geography, asset scope, data mode, models and objective weights.</p>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-200 group-hover:gap-2">New workspace <ArrowRight className="h-4 w-4" /></span>
          </Link>
          <Link to="/workspace/import" className="group rounded-2xl border border-white/15 bg-white/5 p-5 transition hover:border-white/30">
            <Upload className="h-6 w-6 text-amber-300" aria-hidden />
            <h2 className="mt-3 text-lg font-semibold">Import workspace</h2>
            <p className="mt-1 text-sm text-blue-100/75">Restore a validated JSON backup with conflict preview and reference checks.</p>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-amber-200 group-hover:gap-2">Import backup <ArrowRight className="h-4 w-4" /></span>
          </Link>
        </div>

        {workspaces.length > 0 && (
          <div className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="text-sm font-semibold text-blue-100">Your workspaces</h2>
            <ul className="mt-3 divide-y divide-white/10">
              {workspaces.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div><p className="text-sm font-medium">{w.name}</p><p className="text-xs text-blue-100/60">{MODE_LABELS[w.mode]} · updated {new Date(w.updatedAt).toLocaleString()}</p></div>
                  <Button size="sm" variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10" onClick={() => { setActive(w.id); nav("/dashboard"); }}>Open</Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-12 grid gap-6 border-t border-white/10 pt-8 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { i: Radio, c: "text-blue-300", t: "Spectrum efficiency", d: "Utilization, SINR, coexistence and feasible allocations." },
            { i: Zap, c: "text-amber-300", t: "Energy efficiency", d: "Bits per joule, tariffs, renewable and battery dispatch." },
            { i: ShieldCheck, c: "text-emerald-300", t: "Network resilience", d: "Redundancy, backup autonomy and stress scenarios." },
            { i: BrainCircuit, c: "text-violet-300", t: "Reproducible prediction", d: "Chronos-2 via secure gateway; labeled local fallback." },
          ].map((f) => (
            <div key={f.t}><f.i className={`h-5 w-5 ${f.c}`} aria-hidden /><h3 className="mt-2 text-sm font-semibold">{f.t}</h3><p className="mt-1 text-xs text-blue-100/65">{f.d}</p></div>
          ))}
        </div>
        <p className="mt-10 text-xs text-blue-100/50">U.S. research and advisory simulation. No live radio control, spectrum licensing authority, regulatory certification or guaranteed predictive performance. Data is stored only in this browser's localStorage.</p>
      </div>
    </div>
  );
}
