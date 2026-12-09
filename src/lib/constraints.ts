import type { ConstraintSet } from "./schemas";
import { useData } from "@/store/data";
import { newId, nowIso } from "./util";

export function blankConstraintSet(workspaceId: string, name = "Constraint set"): ConstraintSet {
  const ts = nowIso();
  return {
    id: newId("cs"), workspaceId, createdAt: ts, updatedAt: ts, revision: 1, name,
    frequencyMinMHz: null, frequencyMaxMHz: null, maxBandwidthMHz: null, maxTxPowerDbm: null, minThroughputMbps: null, maxLatencyMs: null,
    maxPowerKw: null, minReserveKwh: null, minAvailabilityPercent: null, minSinrDb: null, authorizationIds: [], experimentalOnly: true,
  };
}

/** Merge constraint values into the workspace's working constraint set (created if absent). Returns its id. */
export function transferConstraints(workspaceId: string, patch: Partial<ConstraintSet>, source: string): string | null {
  const s = useData.getState();
  const list = s.data.constraints.filter((c) => c.workspaceId === workspaceId);
  const cur = list.find((c) => c.name === "Working constraints") ?? blankConstraintSet(workspaceId, "Working constraints");
  const next: ConstraintSet = { ...cur, ...patch, updatedAt: nowIso(), revision: cur.revision + (list.includes(cur) ? 1 : 0) };
  if (!s.upsert("constraints", next)) return null;
  s.log("constraints.transferred", next.id, "ok", `${source}: ${Object.keys(patch).join(", ")}`);
  s.toast("success", `Constraints transferred to optimization (${Object.keys(patch).join(", ")})`);
  return next.id;
}
