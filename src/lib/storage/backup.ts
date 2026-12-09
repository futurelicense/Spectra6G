/** Portable workspace backup & validated restore with conflict handling (M20-F09, F10; T-013). */
import { COLLECTIONS, SCHEMA_VERSION, type RecordCollection } from "./storage";
import { COLLECTION_SCHEMAS, WorkspaceSchema, type Workspace } from "../schemas";
import { nowIso, newId } from "../util";
import { DEMO } from "../demo/generator";
import { OPTIMIZATION_VERSION } from "../optimization/engine";
import { SIMULATION_VERSION } from "../simulation/engine";
import { COMPUTATION_VERSION } from "../compute/formulas";

export const WORKSPACE_COLLECTIONS = COLLECTIONS.filter((c) => c.scope === "workspace" && c.name !== "apiCache").map((c) => c.name) as RecordCollection[];

export interface BackupFile {
  format: "spectra-6g-workspace-backup";
  schemaVersion: 2;
  exportedAt: string;
  versions: Record<string, string>;
  fixtureSeeds: number[];
  externalDependencies: { datasetId: string; contentHash: string; storageMode: string }[];
  workspace: Workspace;
  collections: Partial<Record<RecordCollection, Record<string, unknown>[]>>;
}

export function buildBackup(ws: Workspace, data: Partial<Record<RecordCollection, Record<string, unknown>[]>>): BackupFile {
  const collections: BackupFile["collections"] = {};
  for (const c of WORKSPACE_COLLECTIONS) collections[c] = (data[c] ?? []).filter((r) => r.workspaceId === ws.id);
  const datasets = (collections.datasets ?? []) as { id: string; contentHash: string; storageMode: string; fixtureSeed: number | null }[];
  return {
    format: "spectra-6g-workspace-backup",
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowIso(),
    versions: { app: "2.0.0", computation: COMPUTATION_VERSION, optimization: OPTIMIZATION_VERSION, simulation: SIMULATION_VERSION, demoFixture: DEMO.generatorVersion },
    fixtureSeeds: Array.from(new Set(datasets.map((d) => d.fixtureSeed).filter((s): s is number => s !== null))),
    externalDependencies: datasets.filter((d) => d.storageMode !== "inline").map((d) => ({ datasetId: d.id, contentHash: d.contentHash, storageMode: d.storageMode })),
    workspace: ws,
    collections,
  };
}

export interface RestorePreview {
  ok: boolean;
  errors: string[];
  warnings: string[];
  workspace: Workspace | null;
  counts: Record<string, { valid: number; invalid: number }>;
  conflict: { workspaceIdExists: boolean; recordIdConflicts: number };
  danglingReferences: string[];
  file: BackupFile | null;
}

const MAX_BYTES = 8 * 1024 * 1024;

/** Parse and validate a backup file. Pure data — no HTML or code is ever evaluated. */
export function previewRestore(text: string, existingWorkspaceIds: string[], existingRecordIds: Set<string>): RestorePreview {
  const empty: RestorePreview = { ok: false, errors: [], warnings: [], workspace: null, counts: {}, conflict: { workspaceIdExists: false, recordIdConflicts: 0 }, danglingReferences: [], file: null };
  if (text.length > MAX_BYTES) return { ...empty, errors: ["File exceeds 8 MB import limit"] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ...empty, errors: ["Not valid JSON"] };
  }
  const f = parsed as Partial<BackupFile>;
  if (f?.format !== "spectra-6g-workspace-backup") return { ...empty, errors: ["Not a SPECTRA-6G workspace backup (format marker missing)"] };
  if (f.schemaVersion !== SCHEMA_VERSION) return { ...empty, errors: [`Unsupported schema version ${String(f.schemaVersion)} (expected ${SCHEMA_VERSION})`] };
  const ws = WorkspaceSchema.safeParse(f.workspace);
  if (!ws.success) return { ...empty, errors: ["Workspace record invalid: " + ws.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")] };
  const counts: RestorePreview["counts"] = {};
  const warnings: string[] = [];
  const ids = new Set<string>();
  let conflicts = 0;
  const cleaned: BackupFile["collections"] = {};
  for (const c of WORKSPACE_COLLECTIONS) {
    const recs = (f.collections?.[c] ?? []) as unknown[];
    if (!Array.isArray(recs)) continue;
    const schema = (COLLECTION_SCHEMAS as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[c];
    let valid = 0, invalid = 0;
    const keep: Record<string, unknown>[] = [];
    for (const r of recs) {
      if (schema && !schema.safeParse(r).success) { invalid++; continue; }
      const rec = r as Record<string, unknown>;
      if (rec.workspaceId !== ws.data.id) { invalid++; continue; }
      valid++; keep.push(rec);
      if (typeof rec.id === "string") { ids.add(rec.id); if (existingRecordIds.has(rec.id)) conflicts++; }
    }
    counts[c] = { valid, invalid };
    if (invalid) warnings.push(`${invalid} invalid ${c} record(s) will be skipped`);
    cleaned[c] = keep;
  }
  // reference checks
  const dangling: string[] = [];
  const datasetIds = new Set((cleaned.datasets ?? []).map((d) => d.id as string));
  const assetIds = new Set((cleaned.assets ?? []).map((d) => d.id as string));
  for (const p of cleaned.predictions ?? []) if (!datasetIds.has(p.datasetId as string)) dangling.push(`prediction ${p.id} → dataset ${p.datasetId}`);
  for (const s of cleaned.scenarios ?? []) if (!datasetIds.has(s.baselineDatasetId as string)) dangling.push(`scenario ${s.id} → dataset ${s.baselineDatasetId}`);
  for (const s of cleaned.simulations ?? []) if (!(cleaned.scenarios ?? []).some((x) => x.id === s.scenarioId)) dangling.push(`simulation ${s.id} → scenario ${s.scenarioId}`);
  for (const s of cleaned.spectrum ?? []) if (!assetIds.has(s.assetId as string)) dangling.push(`spectrum snapshot ${s.id} → asset ${s.assetId}`);
  if (dangling.length) warnings.push(`${dangling.length} dangling reference(s); records are kept and flagged`);
  return {
    ok: true, errors: [], warnings, workspace: ws.data, counts,
    conflict: { workspaceIdExists: existingWorkspaceIds.includes(ws.data.id), recordIdConflicts: conflicts },
    danglingReferences: dangling.slice(0, 50), file: { ...(f as BackupFile), workspace: ws.data, collections: cleaned },
  };
}

/** Remap workspace (and conflicting record) IDs consistently so references survive. */
export function remapBackup(file: BackupFile, newName?: string): BackupFile {
  const newWs = newId("ws");
  const map = new Map<string, string>([[file.workspace.id, newWs]]);
  for (const c of WORKSPACE_COLLECTIONS) for (const r of file.collections[c] ?? []) if (typeof r.id === "string") map.set(r.id, `${r.id}__r${newWs.slice(-6)}`);
  const swap = (v: unknown): unknown => {
    if (typeof v === "string") return map.get(v) ?? v;
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]));
    return v;
  };
  const collections: BackupFile["collections"] = {};
  for (const c of WORKSPACE_COLLECTIONS) collections[c] = (file.collections[c] ?? []).map((r) => swap(r) as Record<string, unknown>);
  return { ...file, workspace: { ...file.workspace, id: newWs, name: newName ?? `${file.workspace.name} (restored)`, updatedAt: nowIso() }, collections };
}
