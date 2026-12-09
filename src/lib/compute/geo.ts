export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toR = (d: number) => (d * Math.PI) / 180;
  const dLat = toR(lat2 - lat1), dLon = toR(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export const validLatLon = (lat: unknown, lon: unknown) =>
  typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;

/** Continental U.S. + AK/HI loose bounds for sanity warnings (not rejection). */
export const inUS = (lat: number, lon: number) => (lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66) || (lat >= 51 && lat <= 72 && lon >= -170 && lon <= -129) || (lat >= 18 && lat <= 23 && lon >= -161 && lon <= -154);

const SEV = { minor: 0.25, moderate: 0.5, severe: 0.75, extreme: 1, unknown: null } as const;

/**
 * Documented exposure score (0–100): severity weight × distance decay inside the hazard radius plus distance threshold.
 * Returns null (unknown) when geometry or severity is unavailable. Exposure does NOT assert failure.
 */
export function exposureScore(assetLat: number, assetLon: number, hz: { latitude: number | null; longitude: number | null; radiusKm: number | null; severity: keyof typeof SEV }, distanceThresholdKm: number): { score: number | null; distanceKm: number | null } {
  if (hz.latitude === null || hz.longitude === null || hz.radiusKm === null) return { score: null, distanceKm: null };
  const s = SEV[hz.severity];
  if (s === null) return { score: null, distanceKm: null };
  const d = haversineKm(assetLat, assetLon, hz.latitude, hz.longitude);
  const reach = hz.radiusKm + distanceThresholdKm;
  if (d >= reach) return { score: 0, distanceKm: d };
  const decay = d <= hz.radiusKm ? 1 : 1 - (d - hz.radiusKm) / Math.max(distanceThresholdKm, 1e-9);
  return { score: 100 * s * decay, distanceKm: d };
}

/** Thermal load estimate with explicit coefficient (kW per °C above reference). */
export const thermalLoadKw = (tempC: number, refC: number, kwPerC: number) => Math.max(0, tempC - refC) * kwPerC;
