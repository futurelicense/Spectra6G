/** Band lookup for analysis pages: the 6G study bands plus Wi-Fi bands (proxy telemetry — never presented as 6G). */
import { DEMO_BANDS } from "./demo/generator";

export interface SpectrumBand { id: string; label: string; minMHz: number; maxMHz: number; wifi?: boolean }

export const WIFI_BANDS: SpectrumBand[] = [
  { id: "wifi24", label: "2.4 GHz Wi-Fi (proxy — not 6G)", minMHz: 2400, maxMHz: 2495, wifi: true },
  { id: "wifi5", label: "5 GHz Wi-Fi (proxy — not 6G)", minMHz: 5150, maxMHz: 5895, wifi: true },
  { id: "wifi6", label: "6 GHz Wi-Fi (proxy — not 6G)", minMHz: 5925, maxMHz: 7124, wifi: true },
];

export const SPECTRUM_BANDS: SpectrumBand[] = [...DEMO_BANDS, ...WIFI_BANDS];

export function bandOf(freq: number | null): SpectrumBand | null {
  if (freq === null) return null;
  return SPECTRUM_BANDS.find((b) => freq >= b.minMHz && freq <= b.maxMHz) ?? null;
}
