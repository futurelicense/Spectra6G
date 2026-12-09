import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Bell, ChevronsLeft, ChevronsRight, Menu, Settings, X, CheckCircle2, AlertTriangle, Info, XCircle, HardDrive, Wifi } from "lucide-react";
import { NAV_GROUPS, NAV_ITEMS } from "@/app/nav";
import { useActiveWorkspace, useData, useWs } from "@/store/data";
import { APIStatusIndicator, RecommendationPanel } from "@/components/shared/widgets";
import { ErrorBoundary } from "@/components/shared/core";
import { Drawer } from "@/components/ui";
import { cn } from "@/lib/util";
import { useEmbedded } from "./embedded";
import type { DataMode } from "@/lib/schemas";
import { MODE_LABELS } from "@/lib/modes";
import { WifiLiveRunner, useWifiLive } from "@/components/shared/WifiLive";


function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link to="/dashboard" className="flex items-center gap-2.5 px-1" aria-label="SPECTRA-6G home">
      <svg viewBox="0 0 32 32" className="h-8 w-8 flex-none" aria-hidden><rect width="32" height="32" rx="8" fill="#173250" /><path d="M6 20c3-8 6-8 9 0s6 8 9 0" stroke="#60A5FA" strokeWidth="2.5" fill="none" strokeLinecap="round" /><path d="M6 14c3-6 6-6 9 0s6 6 9 0" stroke="#34D399" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".85" /></svg>
      {!collapsed && (
        <span className="leading-tight">
          <span className="block text-sm font-semibold tracking-wide text-white">SPECTRA-6G</span>
          <span className="block text-[10px] uppercase tracking-[0.14em] text-blue-200/70">Predict · Optimize · Strengthen</span>
        </span>
      )}
    </Link>
  );
}

function SideNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Modules" className="flex-1 overflow-y-auto px-2 pb-4">
      {NAV_GROUPS.map((g) => (
        <div key={g} className="mt-4">
          {!collapsed && <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-blue-200/50">{g}</p>}
          <ul className="space-y-0.5">
            {NAV_ITEMS.filter((n) => n.group === g).map((n) => (
              <li key={n.route}>
                <NavLink to={n.route} onClick={onNavigate} title={collapsed ? n.label : n.hint}
                  className={({ isActive }) => cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors", isActive ? "bg-white/12 text-white" : "text-blue-100/75 hover:bg-white/6 hover:text-white", collapsed && "justify-center")}>
                  <n.icon className="h-4 w-4 flex-none" aria-hidden />
                  {!collapsed && <span className="truncate">{n.label}</span>}
                  {collapsed && <span className="sr-only">{n.label}</span>}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Header({ onMenu }: { onMenu: () => void }) {
  const ws = useActiveWorkspace();
  const workspaces = useData((s) => s.data.workspaces);
  const setActive = useData((s) => s.setActiveWorkspace);
  const filters = useData((s) => s.filters);
  const setFilters = useData((s) => s.setFilters);
  const regions = useWs("regions");
  const upsert = useData((s) => s.upsert);
  const alerts = useWs("alerts");
  const [alertsOpen, setAlertsOpen] = useState(false);
  const nav = useNavigate();
  const activeAlerts = alerts.filter((a) => a.status === "new").length;
  const sel = "h-8 rounded-md border border-white/15 bg-white/8 px-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-400 [&>option]:text-slate-900";
  return (
    <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-white/10 bg-nav px-3 py-2 text-white">
      <button type="button" className="rounded-md p-1.5 hover:bg-white/10 lg:hidden" onClick={onMenu} aria-label="Open navigation"><Menu className="h-5 w-5" /></button>
      <div className="flex flex-1 flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="hdr-ws">Workspace</label>
        <select id="hdr-ws" className={cn(sel, "max-w-56")} value={ws?.id ?? ""} onChange={(e) => { if (e.target.value === "__new") nav("/workspace/new"); else setActive(e.target.value || null); }}>
          {!ws && <option value="">No workspace</option>}
          {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          <option value="__new">+ New workspace…</option>
        </select>
        <label className="sr-only" htmlFor="hdr-region">Region</label>
        <select id="hdr-region" className={sel} value={filters.regionId} onChange={(e) => setFilters({ regionId: e.target.value })} disabled={!ws}>
          <option value="all">All regions</option>
          {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <label className="sr-only" htmlFor="hdr-mode">Data mode</label>
        <select id="hdr-mode" className={sel} value={ws?.mode ?? "simulation"} disabled={!ws} title="Data mode"
          onChange={(e) => ws && upsert("workspaces", { ...ws, mode: e.target.value as DataMode, updatedAt: new Date().toISOString(), revision: ws.revision + 1 })}>
          {(Object.keys(MODE_LABELS) as DataMode[]).map((m) => <option key={m} value={m}>Mode: {MODE_LABELS[m]}</option>)}
        </select>
        {ws?.mode === "live" && <Link to="/settings?tab=data" className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/30" title="Wi-Fi access points stand in for 6G telemetry"><Wifi className="h-3 w-3" aria-hidden /><WifiBadgeText /></Link>}
      </div>
      <div className="flex items-center gap-1">
        <APIStatusIndicator compact />
        <button type="button" onClick={() => setAlertsOpen(true)} className="relative rounded-md p-1.5 hover:bg-white/10" aria-label={`Alerts (${activeAlerts} new)`}>
          <Bell className="h-4.5 w-4.5" />
          {activeAlerts > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-critical px-1 text-center text-[10px] font-semibold leading-4">{activeAlerts > 99 ? "99+" : activeAlerts}</span>}
        </button>
        <Link to="/settings" className="rounded-md p-1.5 hover:bg-white/10" aria-label="Settings"><Settings className="h-4.5 w-4.5" /></Link>
      </div>
      <Drawer open={alertsOpen} onClose={() => setAlertsOpen(false)} title="Alerts and recommendations">
        <p className="mb-3 text-xs text-muted">Evaluated during this active session only — there is no background monitoring when the app is closed.</p>
        <RecommendationPanel alerts={alerts} limit={30} />
      </Drawer>
    </header>
  );
}

function Toasts() {
  const toasts = useData((s) => s.toasts);
  const dismiss = useData((s) => s.dismissToast);
  const icon = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,380px)] flex-col gap-2" aria-live="polite" role="status">
      {toasts.map((t) => {
        const I = icon[t.kind];
        return (
          <div key={t.id} className={cn("pointer-events-auto flex items-start gap-2 rounded-lg border bg-card p-3 text-sm shadow-lg", t.kind === "error" ? "border-red-300" : t.kind === "success" ? "border-emerald-300" : "border-line")}>
            <I className={cn("mt-0.5 h-4 w-4 flex-none", t.kind === "error" ? "text-critical" : t.kind === "success" ? "text-resilience" : t.kind === "warning" ? "text-energy" : "text-spectrum")} aria-hidden />
            <p className="flex-1">{t.message}</p>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss notification" className="text-muted hover:text-fg"><X className="h-4 w-4" /></button>
          </div>
        );
      })}
    </div>
  );
}

function StorageBanner() {
  const full = useData((s) => s.storageFull);
  const err = useData((s) => s.lastStorageError);
  const invalid = useData((s) => s.invalidCounts);
  const nInvalid = Object.values(invalid).reduce((a, b) => a + (b ?? 0), 0);
  if (!full && !nInvalid) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
      <HardDrive className="h-4 w-4" aria-hidden />
      {full && <span><strong>Browser storage full.</strong> {err} </span>}
      {nInvalid > 0 && <span>{nInvalid} stored record(s) failed schema validation and were skipped.</span>}
      <Link to="/settings?tab=data" className="font-semibold underline">Manage storage</Link>
    </div>
  );
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const prefs = useData((s) => s.preferences);
  const loc = useLocation();
  useEffect(() => setMobileOpen(false), [loc.pathname]);
  const dark = useMemo(() => prefs.theme === "dark" || (prefs.theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches), [prefs.theme]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", !!dark);
    document.documentElement.classList.toggle("reduce-motion", prefs.reducedMotion);
  }, [dark, prefs.reducedMotion]);
  const current = NAV_ITEMS.find((n) => loc.pathname === n.route);
  useEffect(() => { document.title = current ? `${current.label} · SPECTRA-6G` : "SPECTRA-6G Intelligence Platform"; }, [current]);
  return (
    <div className="flex h-full">
      <a href="#main" className="skip-link rounded bg-spectrum px-3 py-2 text-sm text-white">Skip to content</a>
      <aside className={cn("hidden flex-none flex-col bg-nav lg:flex", collapsed ? "w-16" : "w-[260px]")} aria-label="Primary">
        <div className="flex h-14 items-center justify-between px-3"><Logo collapsed={collapsed} /></div>
        <SideNav collapsed={collapsed} />
        <button type="button" onClick={() => setCollapsed((c) => !c)} className="m-2 flex items-center justify-center gap-2 rounded-md py-2 text-xs text-blue-100/70 hover:bg-white/8 hover:text-white" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
        </button>
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="flex w-[280px] flex-col bg-nav">
            <div className="flex h-14 items-center justify-between px-3"><Logo /><button type="button" onClick={() => setMobileOpen(false)} className="rounded p-1.5 text-white hover:bg-white/10" aria-label="Close navigation"><X className="h-5 w-5" /></button></div>
            <SideNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </div>
          <div className="flex-1 bg-slate-950/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onMenu={() => setMobileOpen(true)} />
        <StorageBanner />
        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto">
          <ErrorBoundary key={loc.pathname} label={current?.label}>
            <Outlet />
            <WifiLiveRunner />
          </ErrorBoundary>
          <footer className="border-t border-line px-6 py-4 text-[11px] text-muted">
            SPECTRA-6G Intelligence Platform v2.0.0 · U.S. research and advisory simulation · No live radio control, spectrum licensing authority or regulatory certification ·{" "}
            <Link to="/help" className="underline">Documentation</Link> · <Link to="/help?view=methodology" className="underline">Methodology</Link> · <Link to="/help?view=feedback" className="underline">Feedback</Link>
          </footer>
        </main>
      </div>
      <Toasts />
    </div>
  );
}

export function PageContainer({ children, className }: { children: React.ReactNode; className?: string }) {
  const embedded = useEmbedded();
  if (embedded) return <div className={cn("space-y-5", className)}>{children}</div>;
  return <div className={cn("mx-auto w-full max-w-[1500px] space-y-5 px-4 py-5 sm:px-6", className)}><NoWifiDataBanner />{children}</div>;
}

/** Live mode shows only Wi-Fi proxy assets; say so when there are none yet instead of showing empty pages. */
function NoWifiDataBanner() {
  const ws = useActiveWorkspace();
  const assets = useWs("assets");
  const loc = useLocation();
  const connected = useData((s) => (s.preferences.wifiLive as { enabled?: boolean; workspaceId?: string } | undefined)?.enabled === true && (s.preferences.wifiLive as { workspaceId?: string }).workspaceId === ws?.id);
  if (ws?.mode !== "live" || assets.length > 0) return null;
  const onImport = loc.pathname === "/settings" && new URLSearchParams(loc.search).get("tab") === "data";
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
      <Wifi className="h-4 w-4" aria-hidden />
      <span>{connected ? "Connected to this computer's Wi-Fi — waiting for the first scan (about 10 seconds)." : <>Live · Wi-Fi mode has no data yet. {onImport ? "Connect to this computer's Wi-Fi below." : "Connect to this computer's Wi-Fi in Settings."}</>}</span>
      {!onImport && !connected && <Link to="/settings?tab=data" className="font-medium underline">Connect Wi-Fi</Link>}
    </div>
  );
}

function WifiBadgeText() {
  const ws = useActiveWorkspace();
  const live = useData((s) => s.preferences.wifiLive as { enabled?: boolean; workspaceId?: string; lastSyncedAt?: string | null } | undefined);
  const { status, error } = useWifiLive();
  if (!live?.enabled || live.workspaceId !== ws?.id) return <>Wi-Fi proxy — not 6G</>;
  if (error && !status?.collecting) return <>Wi-Fi proxy · bridge offline</>;
  const mins = live.lastSyncedAt ? Math.max(0, Math.round((Date.now() - Date.parse(live.lastSyncedAt)) / 60000)) : null;
  return <>Wi-Fi live{mins !== null ? ` · ${mins < 1 ? "just now" : `${mins} min ago`}` : " · first scan…"} — not 6G</>;
}
