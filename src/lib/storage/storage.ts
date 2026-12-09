/**
 * Quota-safe, versioned localStorage persistence using StorageEnvelope.
 * - namespace spectra:v2:, schemaVersion 2
 * - validate on read and write; copy-on-write; QuotaExceededError keeps last valid records
 * - evict expired regenerable cache (apiCache) first; never silently remove research results
 * - cross-tab revision detection via storage events
 */
import { COLLECTION_SCHEMAS } from "../schemas";
import { nowIso } from "../util";

export const NAMESPACE = "spectra:v2:";
export const SCHEMA_VERSION = 2;
export const BUDGET_BYTES = 3_145_728;
export const WARNING_FRACTION = 0.8;

export const COLLECTIONS = [
  { name: "app", scope: "global", retention: "user_controlled" },
  { name: "preferences", scope: "global", retention: "user_controlled" },
  { name: "workspaces", scope: "global", retention: "user_controlled" },
  { name: "activeWorkspace", scope: "global", retention: "user_controlled" },
  { name: "assets", scope: "workspace", retention: "user_controlled" },
  { name: "regions", scope: "workspace", retention: "user_controlled" },
  { name: "datasets", scope: "workspace", retention: "user_controlled" },
  { name: "apiCache", scope: "workspace", retention: "evictable" },
  { name: "spectrum", scope: "workspace", retention: "user_controlled" },
  { name: "energy", scope: "workspace", retention: "user_controlled" },
  { name: "network", scope: "workspace", retention: "user_controlled" },
  { name: "resilience", scope: "workspace", retention: "user_controlled" },
  { name: "environment", scope: "workspace", retention: "user_controlled" },
  { name: "models", scope: "global", retention: "user_controlled" },
  { name: "predictions", scope: "workspace", retention: "user_controlled" },
  { name: "scenarios", scope: "workspace", retention: "user_controlled" },
  { name: "simulations", scope: "workspace", retention: "user_controlled" },
  { name: "optimization", scope: "workspace", retention: "user_controlled" },
  { name: "validation", scope: "workspace", retention: "user_controlled" },
  { name: "regulatory", scope: "workspace", retention: "user_controlled" },
  { name: "reports", scope: "workspace", retention: "user_controlled" },
  { name: "alerts", scope: "workspace", retention: "user_controlled" },
  { name: "activity", scope: "workspace", retention: "bounded_logs" },
  // Extension (documented in README): ConstraintSet records referenced by Scenario.constraintSetId.
  { name: "constraints", scope: "workspace", retention: "user_controlled" },
] as const;

export type CollectionName = (typeof COLLECTIONS)[number]["name"];
export type RecordCollection = Exclude<CollectionName, "app" | "preferences" | "activeWorkspace">;
export const ACTIVITY_LIMIT = 500;

export interface Envelope<T = unknown> {
  schemaVersion: 2;
  collection: CollectionName;
  updatedAt: string;
  revision: number;
  records: T[];
}

export class StorageFullError extends Error {
  constructor(public collection: string, public attemptedBytes: number) {
    super(`Storage quota exceeded while saving "${collection}". The previous valid records were kept.`);
    this.name = "StorageFullError";
  }
}
export class ValidationError extends Error {
  constructor(public collection: string, public issues: string[]) {
    super(`Invalid ${collection} record: ${issues.slice(0, 3).join("; ")}`);
    this.name = "ValidationError";
  }
}

const key = (c: CollectionName) => NAMESPACE + c;

function getLS(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readEnvelope<T = unknown>(c: CollectionName): Envelope<T> {
  const ls = getLS();
  const empty: Envelope<T> = { schemaVersion: 2, collection: c, updatedAt: nowIso(), revision: 0 as never, records: [] };
  if (!ls) return empty;
  const raw = ls.getItem(key(c));
  if (!raw) return empty;
  try {
    const env = JSON.parse(raw) as Envelope<T>;
    if (env.schemaVersion !== SCHEMA_VERSION || !Array.isArray(env.records)) return empty;
    return env;
  } catch {
    return empty;
  }
}

/** Read records, dropping (and reporting) invalid ones rather than crashing. */
export function readRecords<T>(c: CollectionName): { records: T[]; invalid: number } {
  const env = readEnvelope<T>(c);
  const schema = (COLLECTION_SCHEMAS as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[c];
  if (!schema) return { records: env.records, invalid: 0 };
  const valid: T[] = [];
  let invalid = 0;
  for (const r of env.records) {
    if (schema.safeParse(r).success) valid.push(r);
    else invalid++;
  }
  return { records: valid, invalid };
}

export function validateRecords(c: CollectionName, records: unknown[]): void {
  const schema = (COLLECTION_SCHEMAS as Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } } }>)[c];
  if (!schema) return;
  for (const r of records) {
    const res = schema.safeParse(r);
    if (!res.success) {
      throw new ValidationError(c, (res.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`));
    }
  }
}

/** Write records atomically; on quota failure evicts expired cache once, then fails keeping previous data. */
export function writeRecords<T>(c: CollectionName, records: T[], opts: { skipValidation?: boolean } = {}): Envelope<T> {
  if (!opts.skipValidation) validateRecords(c, records);
  const ls = getLS();
  const prev = readEnvelope<T>(c);
  const next: Envelope<T> = { schemaVersion: 2, collection: c, updatedAt: nowIso(), revision: (prev.revision || 0) + 1, records: [...records] };
  if (!ls) return next;
  const serialized = JSON.stringify(next);
  try {
    ls.setItem(key(c), serialized);
  } catch (e) {
    if (isQuotaError(e)) {
      const freed = evictCache({ expiredOnly: false });
      if (freed > 0 && c !== "apiCache") {
        try {
          ls.setItem(key(c), serialized);
          return next;
        } catch {
          /* fall through */
        }
      }
      throw new StorageFullError(c, serialized.length * 2);
    }
    throw e;
  }
  return next;
}

export function readValue<T>(c: CollectionName, fallback: T): T {
  const env = readEnvelope<T>(c);
  return env.records.length ? env.records[0] : fallback;
}
export function writeValue<T>(c: CollectionName, value: T) {
  return writeRecords<T>(c, [value], { skipValidation: true });
}

export function isQuotaError(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22);
}

/** Evict regenerable cache. Returns number of entries removed. */
export function evictCache(opts: { expiredOnly: boolean }): number {
  const ls = getLS();
  if (!ls) return 0;
  const env = readEnvelope<{ expiresAt: string }>("apiCache");
  const now = Date.now();
  const keep = opts.expiredOnly ? env.records.filter((r) => Date.parse(r.expiresAt) > now) : [];
  const removed = env.records.length - keep.length;
  if (removed > 0) {
    ls.setItem(key("apiCache"), JSON.stringify({ ...env, records: keep, revision: env.revision + 1, updatedAt: nowIso() }));
  }
  return removed;
}

export interface StorageEstimate {
  totalBytes: number;
  budgetBytes: number;
  fraction: number;
  warning: boolean;
  byCollection: { name: CollectionName; bytes: number; records: number; retention: string }[];
}

export function estimateStorage(): StorageEstimate {
  const ls = getLS();
  const byCollection = COLLECTIONS.map((c) => {
    const raw = ls?.getItem(key(c.name)) ?? "";
    let records = 0;
    try {
      records = raw ? (JSON.parse(raw).records?.length ?? 0) : 0;
    } catch {
      /* ignore */
    }
    return { name: c.name, bytes: (raw.length + key(c.name).length) * 2, records, retention: c.retention };
  });
  const totalBytes = byCollection.reduce((a, b) => a + b.bytes, 0);
  const fraction = totalBytes / BUDGET_BYTES;
  return { totalBytes, budgetBytes: BUDGET_BYTES, fraction, warning: fraction >= WARNING_FRACTION, byCollection };
}

/** Cross-tab change subscription. */
export function onExternalChange(cb: (c: CollectionName) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const h = (e: StorageEvent) => {
    if (e.key?.startsWith(NAMESPACE)) cb(e.key.slice(NAMESPACE.length) as CollectionName);
  };
  window.addEventListener("storage", h);
  return () => window.removeEventListener("storage", h);
}

export interface AppMeta { schemaVersion: number; lastMigration: string | null; installedAt: string }

/** Run migrations. V2 is the first schema; foreign/older namespaces are left untouched (export-before-migrate policy). */
export function runMigrations(): AppMeta {
  const meta = readValue<AppMeta | null>("app", null);
  if (meta && meta.schemaVersion === SCHEMA_VERSION) return meta;
  const next: AppMeta = { schemaVersion: SCHEMA_VERSION, lastMigration: meta ? nowIso() : null, installedAt: meta?.installedAt ?? nowIso() };
  writeValue("app", next);
  return next;
}

export function clearCollection(c: CollectionName) {
  getLS()?.removeItem(key(c));
}
