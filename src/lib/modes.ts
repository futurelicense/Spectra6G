import type { Asset, DataMode } from "./schemas";

/** Source id stamped on every asset and dataset made by the Wi-Fi importer. */
export const WIFI_SOURCE_ID = "wifi-collector";
export const isWifiAsset = (a: Pick<Asset, "provenance">) => a.provenance.sourceId === WIFI_SOURCE_ID;

/**
 * The stored value stays "live" (the spec's enum). There is no live 6G telemetry, so live data
 * means the Wi-Fi proxy collector, and Live mode shows only Wi-Fi proxy assets.
 */
export const MODE_LABELS: Record<DataMode, string> = { simulation: "Simulation", live: "Live · Wi-Fi proxy", uploaded: "Uploaded", hybrid: "Hybrid" };
export const MODE_HINTS: Record<DataMode, string> = {
  simulation: "Seeded experimental measurements (default).",
  live: "Real measurements from nearby Wi-Fi access points, collected on your laptop. A stand-in for 6G telemetry; always labeled Wi-Fi proxy, never 6G.",
  uploaded: "Your own CSV/JSON datasets with provenance recorded.",
  hybrid: "Combine sources with field-level lineage.",
};

/** Assets visible in a data mode. Only Live narrows the set; the other modes show every asset. */
export function assetsForMode<T extends Pick<Asset, "provenance">>(assets: T[], mode: DataMode | undefined): T[] {
  return mode === "live" ? assets.filter(isWifiAsset) : assets;
}
