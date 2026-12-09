import { create } from "zustand";
import { useMemo } from "react";
import type {
  Activity, Alert, ApiCacheEntry, Asset, Authorization, ConstraintSet, Dataset, EnvironmentRecord, MetricSnapshot, ModelEntry,
  OptimizationResult, PredictionResult, Preferences, Region, Report, Scenario, SimulationResult, ValidationResult, Workspace,
} from "@/lib/schemas";
import {
  readRecords, writeRecords, readValue, writeValue, runMigrations, onExternalChange, StorageFullError, ValidationError, ACTIVITY_LIMIT,
  type RecordCollection, type AppMeta,
} from "@/lib/storage/storage";
import { DEFAULT_MODEL_ID, reconcileModels } from "@/lib/prediction/engines";
import { assetsForMode } from "@/lib/modes";
import { DEFAULT_WEIGHTS } from "@/lib/compute/formulas";
import { newId, nowIso } from "@/lib/util";
import { buildRegions, demoAuthorizations, demoDataset, demoEnvironment, generateAssets, DEMO, REGION_DEFS } from "@/lib/demo/generator";
import { evaluateAssetAlerts, mergeAlerts, DEFAULT_THRESHOLDS } from "@/lib/alerts/engine";

export interface CollectionTypes {
  workspaces: Workspace; assets: Asset; regions: Region; datasets: Dataset; apiCache: ApiCacheEntry;
  spectrum: MetricSnapshot; energy: MetricSnapshot; network: MetricSnapshot; resilience: MetricSnapshot;
  environment: EnvironmentRecord; models: ModelEntry; predictions: PredictionResult; scenarios: Scenario;
  simulations: SimulationResult; optimization: OptimizationResult; validation: ValidationResult; regulatory: Authorization;
  reports: Report; alerts: Alert; activity: Activity; constraints: ConstraintSet;
}
export type Coll = keyof CollectionTypes;

const ALL: Coll[] = ["workspaces", "assets", "regions", "datasets", "apiCache", "spectrum", "energy", "network", "resilience", "environment", "models", "predictions", "scenarios", "simulations", "optimization", "validation", "regulatory", "reports", "alerts", "activity", "constraints"];

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "light", units: "si", defaultRegionId: null, defaultWeights: DEFAULT_WEIGHTS, persona: null,
  cacheTtlOverrides: {}, reducedMotion: false, remoteConsentAcknowledged: false, defaultModelId: DEFAULT_MODEL_ID,
};

export interface Filters { regionId: string; assetType: string; from: string | null; to: string | null }

export interface Toast { id: string; kind: "success" | "error" | "info" | "warning"; message: string }

interface State {
  initialized: boolean;
  meta: AppMeta | null;
  preferences: Preferences;
  activeWorkspaceId: string | null;
  data: { [K in Coll]: CollectionTypes[K][] };
  invalidCounts: Partial<Record<Coll, number>>;
  storageFull: boolean;
  lastStorageError: string | null;
  filters: Filters;
  toasts: Toast[];
  externalRevision: number;
  init: () => void;
  reload: (c?: Coll) => void;
  /** Persist a full collection; returns false (state unchanged) on validation/quota failure. */
  commit: <K extends Coll>(c: K, records: CollectionTypes[K][]) => boolean;
  upsert: <K extends Coll>(c: K, rec: CollectionTypes[K] | CollectionTypes[K][]) => boolean;
  remove: <K extends Coll>(c: K, ids: string[]) => boolean;
  setPreferences: (p: Partial<Preferences>) => void;
  setActiveWorkspace: (id: string | null) => void;
  createWorkspace: (w: Omit<Workspace, "id" | "createdAt" | "updatedAt" | "revision">, opts?: { withDemo?: boolean }) => Workspace | null;
  deleteWorkspace: (id: string) => boolean;
  launchDemo: () => Workspace | null;
  resetDemo: (workspaceId: string) => boolean;
  log: (event: string, entityId: string | null, status?: Activity["status"], details?: string) => void;
  setFilters: (f: Partial<Filters>) => void;
  toast: (kind: Toast["kind"], message: string) => void;
  dismissToast: (id: string) => void;
  evaluateAlerts: () => number;
}

const emptyData = () => Object.fromEntries(ALL.map((c) => [c, []])) as unknown as State["data"];

export const useData = create<State>((set, get) => ({
  initialized: false,
  meta: null,
  preferences: DEFAULT_PREFERENCES,
  activeWorkspaceId: null,
  data: emptyData(),
  invalidCounts: {},
  storageFull: false,
  lastStorageError: null,
  filters: { regionId: "all", assetType: "all", from: null, to: null },
  toasts: [],
  externalRevision: 0,

  init: () => {
    if (get().initialized) return;
    const meta = runMigrations();
    const data = emptyData();
    const invalid: Partial<Record<Coll, number>> = {};
    for (const c of ALL) {
      const { records, invalid: n } = readRecords(c as RecordCollection);
      (data as Record<string, unknown[]>)[c] = records;
      if (n) invalid[c] = n;
    }
    const models = reconcileModels(data.models);
    if (JSON.stringify(models) !== JSON.stringify(data.models)) {
      data.models = models;
      try { writeRecords("models", models); } catch { /* ignore */ }
    }
    const prefs = { ...DEFAULT_PREFERENCES, ...readValue<Partial<Preferences>>("preferences", {}) };
    let active = readValue<string | null>("activeWorkspace", null);
    if (active && !data.workspaces.some((w) => w.id === active)) active = null;
    set({ initialized: true, meta, data, invalidCounts: invalid, preferences: prefs, activeWorkspaceId: active, filters: { regionId: prefs.defaultRegionId ?? "all", assetType: "all", from: null, to: null } });
    onExternalChange((c) => {
      if (c === "preferences") set({ preferences: { ...DEFAULT_PREFERENCES, ...readValue<Partial<Preferences>>("preferences", {}) } });
      else if (c === "activeWorkspace") set({ activeWorkspaceId: readValue<string | null>("activeWorkspace", null) });
      else if ((ALL as string[]).includes(c)) get().reload(c as Coll);
      set((s) => ({ externalRevision: s.externalRevision + 1 }));
    });
  },

  reload: (c) => {
    const cols = c ? [c] : ALL;
    set((s) => {
      const data = { ...s.data } as Record<string, unknown[]>;
      for (const k of cols) data[k] = readRecords(k as RecordCollection).records;
      return { data: data as State["data"] };
    });
  },

  commit: (c, records) => {
    try {
      const recs = (c === "activity" ? (records as unknown as Activity[]).slice(-ACTIVITY_LIMIT * 4) : records) as CollectionTypes[typeof c][];
      writeRecords(c as RecordCollection, recs);
      set((s) => ({ data: { ...s.data, [c]: recs }, storageFull: false, lastStorageError: null }));
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof StorageFullError) set({ storageFull: true, lastStorageError: msg });
      else set({ lastStorageError: msg });
      get().toast("error", e instanceof ValidationError ? `Not saved — ${msg}` : msg);
      return false;
    }
  },

  upsert: (c, rec) => {
    const list = Array.isArray(rec) ? rec : [rec];
    const cur = get().data[c] as { id: string }[];
    const byId = new Map(cur.map((r) => [r.id, r]));
    for (const r of list as unknown as { id: string }[]) byId.set(r.id, r);
    const ids = new Set(cur.map((r) => r.id));
    const next = [...cur.map((r) => byId.get(r.id)!), ...(list as unknown as { id: string }[]).filter((r) => !ids.has(r.id))];
    return get().commit(c, next as never);
  },

  remove: (c, ids) => {
    const set_ = new Set(ids);
    return get().commit(c, (get().data[c] as { id: string }[]).filter((r) => !set_.has(r.id)) as never);
  },

  setPreferences: (p) => {
    const next = { ...get().preferences, ...p };
    try {
      writeValue("preferences", next);
      set({ preferences: next });
    } catch (e) {
      get().toast("error", e instanceof Error ? e.message : String(e));
    }
  },

  setActiveWorkspace: (id) => {
    writeValue("activeWorkspace", id);
    set({ activeWorkspaceId: id, filters: { regionId: "all", assetType: "all", from: null, to: null } });
  },

  createWorkspace: (w, opts) => {
    const ts = nowIso();
    const ws: Workspace = { ...w, id: newId("ws"), createdAt: ts, updatedAt: ts, revision: 1 };
    if (!get().upsert("workspaces", ws)) return null;
    const regionIds = ws.regionIds.length ? ws.regionIds : REGION_DEFS.map((r) => r.id);
    const regions = buildRegions(ws.id).filter((r) => regionIds.includes(r.id));
    get().upsert("regions", regions);
    if (opts?.withDemo) seedDemo(ws.id, regionIds);
    get().setActiveWorkspace(ws.id);
    get().log("workspace.created", ws.id, "ok", `${ws.name} (${ws.mode})`);
    return ws;
  },

  deleteWorkspace: (id) => {
    const s = get();
    for (const c of ALL) {
      if (c === "workspaces" || c === "models") continue;
      const list = s.data[c] as { workspaceId?: string }[];
      if (list.some((r) => r.workspaceId === id)) s.commit(c, list.filter((r) => r.workspaceId !== id) as never);
    }
    const ok = s.remove("workspaces", [id]);
    if (ok && s.activeWorkspaceId === id) s.setActiveWorkspace(null);
    return ok;
  },

  launchDemo: () => {
    const existing = get().data.workspaces.find((w) => w.name === DEMO.name);
    if (existing) {
      get().setActiveWorkspace(existing.id);
      return existing;
    }
    return get().createWorkspace({
      name: DEMO.name,
      description: "Deterministic demo workspace: 250 synthetic assets across five U.S. regions with 30 days of hourly simulated history (seed 2048). All records are labeled simulated.",
      researchObjective: "Explore spectrum, energy and resilience trade-offs for next-generation U.S. communications infrastructure using reproducible simulated data.",
      regionIds: REGION_DEFS.map((r) => r.id), mode: "simulation", weights: get().preferences.defaultWeights,
    }, { withDemo: true });
  },

  /** Regenerate demo fixture records (assets/dataset/regulatory/environment) only; research results are preserved. */
  resetDemo: (workspaceId) => {
    const s = get();
    const ws = s.data.workspaces.find((w) => w.id === workspaceId);
    if (!ws) return false;
    const isFixture = (r: { id: string }) => r.id.includes("_demo_") || r.id === "ds_demo_fixture";
    for (const c of ["assets", "datasets", "regulatory", "environment"] as const) {
      const list = s.data[c] as { id: string; workspaceId: string }[];
      s.commit(c, list.filter((r) => !(r.workspaceId === workspaceId && isFixture(r))) as never);
    }
    seedDemo(workspaceId, ws.regionIds.length ? ws.regionIds : REGION_DEFS.map((r) => r.id));
    s.log("demo.reset", workspaceId, "ok", "Demo fixture regenerated (seed 2048); research records preserved");
    return true;
  },

  log: (event, entityId, status = "ok", details = "") => {
    const ws = get().activeWorkspaceId ?? "global";
    const a: Activity = { id: newId("act"), workspaceId: ws, timestamp: nowIso(), event, entityId, status, details: details.slice(0, 300) };
    const cur = get().data.activity;
    const mine = cur.filter((x) => x.workspaceId === ws);
    const trimmed = mine.length >= ACTIVITY_LIMIT ? cur.filter((x) => x !== mine[0]) : cur;
    try {
      writeRecords("activity", [...trimmed, a]);
      set((s) => ({ data: { ...s.data, activity: [...trimmed, a] } }));
    } catch {
      /* activity logs are bounded and best-effort */
    }
  },

  setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
  toast: (kind, message) => {
    const t = { id: newId("t"), kind, message };
    set((s) => ({ toasts: [...s.toasts.slice(-4), t] }));
    setTimeout(() => get().dismissToast(t.id), kind === "error" ? 9000 : 5000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  evaluateAlerts: () => {
    const s = get();
    const ws = s.activeWorkspaceId;
    if (!ws) return 0;
    const assets = s.data.assets.filter((a) => a.workspaceId === ws);
    const drafts = evaluateAssetAlerts(assets, defaultThresholdsSafe(s.preferences));
    const { next, added } = mergeAlerts(s.data.alerts, drafts, ws);
    s.commit("alerts", next);
    if (added) s.log("alerts.evaluated", null, "info", `${added} new alert(s) from ${drafts.length} triggered condition(s)`);
    return added;
  },
}));

function defaultThresholdsSafe(p: Preferences) {
  return { ...DEFAULT_THRESHOLDS, ...(p.alertThresholds ?? {}) };
}

function seedDemo(workspaceId: string, regionIds: string[]) {
  const s = useData.getState();
  const assets = generateAssets(workspaceId, regionIds, Math.round((DEMO.assetCount * regionIds.length) / 5) || DEMO.assetCount);
  s.upsert("assets", assets);
  s.upsert("datasets", demoDataset(workspaceId, assets));
  s.upsert("regulatory", demoAuthorizations(workspaceId).filter((a) => regionIds.includes(a.geography.regionId as string)));
  s.upsert("environment", demoEnvironment(workspaceId).filter((e) => !e.regionId || regionIds.includes(e.regionId)));
  s.log("demo.generated", workspaceId, "ok", `${assets.length} simulated assets, seed ${DEMO.seed}`);
}

/** Workspace-scoped records for the active workspace. Assets are narrowed by the workspace's data mode (Live → Wi-Fi proxy only). */
export function useWs<K extends Coll>(c: K): CollectionTypes[K][] {
  const list = useData((s) => s.data[c]);
  const ws = useData((s) => s.activeWorkspaceId);
  const mode = useData((s) => (c === "assets" ? s.data.workspaces.find((w) => w.id === s.activeWorkspaceId)?.mode : undefined));
  return useMemo(() => {
    const mine = (list as { workspaceId?: string }[]).filter((r) => r.workspaceId === ws) as CollectionTypes[K][];
    return c === "assets" ? (assetsForMode(mine as Asset[], mode) as CollectionTypes[K][]) : mine;
  }, [list, ws, mode, c]);
}

/** Every asset in the active workspace, whatever the data mode (for lookups by ID and data management). */
export function useAllWsAssets(): Asset[] {
  const list = useData((s) => s.data.assets);
  const ws = useData((s) => s.activeWorkspaceId);
  return useMemo(() => list.filter((a) => a.workspaceId === ws), [list, ws]);
}

export function useActiveWorkspace(): Workspace | null {
  const ws = useData((s) => s.activeWorkspaceId);
  const list = useData((s) => s.data.workspaces);
  return useMemo(() => list.find((w) => w.id === ws) ?? null, [list, ws]);
}

/** Assets filtered by the global region/type filters. */
export function useFilteredAssets(includeArchived = false): Asset[] {
  const assets = useWs("assets");
  const f = useData((s) => s.filters);
  return useMemo(() => assets.filter((a) => (includeArchived || a.status !== "archived") && (f.regionId === "all" || a.regionId === f.regionId) && (f.assetType === "all" || a.type === f.assetType)), [assets, f, includeArchived]);
}
