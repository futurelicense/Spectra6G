/** Comparative analytics (M16): aligned records, signed deltas, benefit direction, compatibility checks. */
import { delta, percentDelta } from "./compute/formulas";

export interface CompRecord { key: string; label: string; source: "simulation" | "optimization"; scope: { assetIds: string[]; durationHours: number | null; timeStepMinutes: number | null; engine: string }; values: Record<string, number | null>; units: Record<string, string>; assumptions: string[] }
export type DeltaRow = { metric: string; unit: string; baseline: number | null; comparison: number | null; abs: number | null; pct: number | null; direction: "beneficial" | "adverse" | "neutral" | "unknown"; incompatible: string | null };

export function compareRecords(base: CompRecord, cmp: CompRecord, better: Record<string, "higher" | "lower">, labels: Record<string, string>): DeltaRow[] {
  const keys = Array.from(new Set([...Object.keys(base.values), ...Object.keys(cmp.values)]));
  return keys.map((k) => {
    const ub = base.units[k], uc = cmp.units[k];
    const incompatible = ub && uc && ub !== uc ? `unit mismatch (${ub} vs ${uc})` : !ub || !uc ? "metric missing in one record" : null;
    const b = base.values[k] ?? null, c = cmp.values[k] ?? null;
    const abs = incompatible ? null : delta(c, b);
    const pct = incompatible ? null : percentDelta(c, b);
    const dir = abs === null ? "unknown" : Math.abs(abs) < 1e-12 ? "neutral" : (better[k] === "higher") === abs > 0 ? "beneficial" : "adverse";
    return { metric: labels[k] ?? k, unit: ub ?? uc ?? "", baseline: b, comparison: c, abs, pct, direction: dir, incompatible };
  });
}

export function scopeWarnings(a: CompRecord, b: CompRecord): string[] {
  const w: string[] = [];
  if (a.source !== b.source) w.push(`Different record types (${a.source} vs ${b.source}) — metrics are not directly comparable.`);
  if (a.scope.durationHours !== b.scope.durationHours) w.push(`Different time periods (${a.scope.durationHours ?? "?"} h vs ${b.scope.durationHours ?? "?"} h) — totals are not aligned.`);
  if (a.scope.timeStepMinutes !== b.scope.timeStepMinutes) w.push(`Different time steps (${a.scope.timeStepMinutes} vs ${b.scope.timeStepMinutes} min).`);
  const sa = new Set(a.scope.assetIds), sb = new Set(b.scope.assetIds);
  if (sa.size !== sb.size || [...sa].some((x) => !sb.has(x))) w.push(`Different asset scope (${sa.size} vs ${sb.size} assets).`);
  if (a.scope.engine !== b.scope.engine) w.push(`Different engine versions (${a.scope.engine} vs ${b.scope.engine}).`);
  return w;
}
