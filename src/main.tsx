import { StrictMode, Suspense, lazy, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./styles/index.css";
import { AppShell } from "@/components/layout/AppShell";
import { RequireWorkspace } from "@/components/shared/widgets";
import { useData } from "@/store/data";
import { Loader2 } from "lucide-react";

const p = (f: () => Promise<{ default: React.ComponentType }>) => lazy(f);
const hub = (name: keyof typeof import("@/pages/hubs")) => lazy(() => import("@/pages/hubs").then((m) => ({ default: m[name] })));
const pages = {
  welcome: p(() => import("@/pages/Welcome")),
  wsNew: p(() => import("@/pages/WorkspaceNew")),
  wsImport: p(() => import("@/pages/WorkspaceImport")),
  notFound: p(() => import("@/pages/NotFound")),
  overview: hub("OverviewHub"),
  assets: hub("AssetsHub"),
  domains: hub("DomainsHub"),
  forecast: hub("ForecastHub"),
  optimize: p(() => import("@/pages/M13Optimization")),
  simulate: hub("SimulateHub"),
  reports: p(() => import("@/pages/M19Reports")),
  settings: p(() => import("@/pages/M20Settings")),
  help: hub("HelpHub"),
};

/** Old module routes → combined pages. Query strings (?tab=, ?id=, …) are kept so existing links still land on the right view. */
const REDIRECTS: Record<string, { to: string; view?: string }> = {
  "/infrastructure": { to: "/dashboard", view: "explorer" },
  "/regulatory": { to: "/assets", view: "authorizations" },
  "/spectrum": { to: "/domains", view: "spectrum" },
  "/interference": { to: "/domains", view: "interference" },
  "/network": { to: "/domains", view: "network" },
  "/energy": { to: "/domains", view: "energy" },
  "/energy/renewable": { to: "/domains", view: "renewable" },
  "/resilience": { to: "/domains", view: "resilience" },
  "/environment": { to: "/domains", view: "environment" },
  "/prediction": { to: "/forecast" },
  "/validation": { to: "/forecast", view: "validation" },
  "/spectrum/adaptive": { to: "/optimization" },
  "/scenarios": { to: "/simulate", view: "scenarios" },
  "/simulation": { to: "/simulate", view: "run" },
  "/comparison": { to: "/simulate", view: "compare" },
  "/documentation": { to: "/help" },
  "/methodology": { to: "/help", view: "methodology" },
  "/feedback": { to: "/help", view: "feedback" },
};
function OldRoute({ path }: { path: string }) {
  const loc = useLocation();
  const r = REDIRECTS[path];
  const q = new URLSearchParams(loc.search);
  if (r.view && !q.get("view")) q.set("view", r.view);
  const qs = q.toString();
  return <Navigate to={`${r.to}${qs ? `?${qs}` : ""}`} replace />;
}

const Fallback = () => (
  <div className="flex h-64 items-center justify-center text-sm text-muted" role="status"><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />Loading module…</div>
);
const S = ({ C, ws = true }: { C: React.ComponentType; ws?: boolean }) => (
  <Suspense fallback={<Fallback />}>{ws ? <RequireWorkspace><C /></RequireWorkspace> : <C />}</Suspense>
);

function RootRedirect() {
  const active = useData((s) => s.activeWorkspaceId);
  return <Navigate to={active ? "/dashboard" : "/welcome"} replace />;
}

const router = createBrowserRouter([
  { path: "/welcome", element: <S C={pages.welcome} ws={false} /> },
  {
    element: <AppShell />,
    children: [
      { path: "/", element: <RootRedirect /> },
      { path: "/workspace/new", element: <S C={pages.wsNew} ws={false} /> },
      { path: "/workspace/import", element: <S C={pages.wsImport} ws={false} /> },
      { path: "/dashboard", element: <S C={pages.overview} /> },
      { path: "/assets", element: <S C={pages.assets} /> },
      { path: "/domains", element: <S C={pages.domains} /> },
      { path: "/forecast", element: <S C={pages.forecast} /> },
      { path: "/optimization", element: <S C={pages.optimize} /> },
      { path: "/simulate", element: <S C={pages.simulate} /> },
      { path: "/reports", element: <S C={pages.reports} /> },
      { path: "/settings", element: <S C={pages.settings} ws={false} /> },
      { path: "/help", element: <S C={pages.help} ws={false} /> },
      ...Object.keys(REDIRECTS).map((path) => ({ path, element: <OldRoute path={path} /> })),
      { path: "*", element: <S C={pages.notFound} ws={false} /> },
    ],
  },
]);

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function Root() {
  const init = useData((s) => s.init);
  const ready = useData((s) => s.initialized);
  useEffect(() => init(), [init]);
  if (!ready) return <Fallback />;
  return <RouterProvider router={router} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
