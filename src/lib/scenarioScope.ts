/**
 * Scenario scope (asset region / bounding box / strategy source). The Scenario contract is strict and has no scope
 * field, so scope is stored in Preferences.scenarioScopes (Preferences is a passthrough record) keyed by scenario id.
 * Simulation results always snapshot the resolved asset IDs, so results never depend on this mutable hint.
 */
import { useData } from "@/store/data";
import type { Asset } from "./schemas";

export interface ScenarioScope { regionId: string | null; bbox: [number, number, number, number] | null; optimizationId: string | null; candidateId: string | null; templateId: string | null; hazardId: string | null; assetTypes: string[] | null }
export const EMPTY_SCOPE: ScenarioScope = { regionId: null, bbox: null, optimizationId: null, candidateId: null, templateId: null, hazardId: null, assetTypes: null };

export function getScope(scenarioId: string): ScenarioScope {
  const all = (useData.getState().preferences as { scenarioScopes?: Record<string, ScenarioScope> }).scenarioScopes ?? {};
  return { ...EMPTY_SCOPE, ...(all[scenarioId] ?? {}) };
}
export function setScope(scenarioId: string, scope: ScenarioScope | null) {
  const s = useData.getState();
  const all = { ...((s.preferences as { scenarioScopes?: Record<string, ScenarioScope> }).scenarioScopes ?? {}) };
  if (scope) all[scenarioId] = scope; else delete all[scenarioId];
  s.setPreferences({ scenarioScopes: all } as never);
}
export function parseBbox(s: string | null): [number, number, number, number] | null {
  if (!s) return null;
  const p = s.split(",").map(Number);
  return p.length === 4 && p.every(Number.isFinite) && p[0] < p[2] && p[1] < p[3] ? (p as [number, number, number, number]) : null;
}
export function assetsInScope(assets: Asset[], scope: ScenarioScope): Asset[] {
  return assets.filter((a) => a.status !== "archived"
    && (!scope.regionId || scope.regionId === "all" || a.regionId === scope.regionId)
    && (!scope.bbox || (a.longitude >= scope.bbox[0] && a.longitude <= scope.bbox[2] && a.latitude >= scope.bbox[1] && a.latitude <= scope.bbox[3]))
    && (!scope.assetTypes || !scope.assetTypes.length || scope.assetTypes.includes(a.type)));
}
