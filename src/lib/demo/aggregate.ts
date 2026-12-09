/** Aggregations over regenerated fixture history (ratios of sums). Assets without fixture history are excluded and counted. */
import type { Asset, Dataset } from "../schemas";
import { generateHistory, type HourPoint } from "./generator";

const cache = new Map<string, HourPoint[]>();
export function historyCached(a: Asset): HourPoint[] | null {
  if (a.provenance.sourceId !== "demo-fixture") return null;
  const k = a.id + a.revision + a.updatedAt;
  let h = cache.get(k);
  if (!h) {
    h = generateHistory(a);
    if (cache.size > 400) cache.clear();
    cache.set(k, h);
  }
  return h;
}

/** History from fixture (demo assets) or an imported inline time-series dataset. Missing values stay null. */
export function assetHistory(a: Asset, datasets: Dataset[]): HourPoint[] | null {
  const fx = historyCached(a);
  if (fx) return fx;
  const ds = datasets.find((d) => d.kind === "timeseries" && d.storageMode === "inline" && d.records.some((r) => r.assetId === a.id));
  if (!ds) return null;
  const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return ds.records.filter((r) => r.assetId === a.id).map((r) => ({
    timestamp: String(r.timestamp), trafficMbps: num(r.trafficMbps), utilizationPercent: num(r.utilizationPercent), powerKw: num(r.powerKw),
    generationKw: num(r.generationKw), temperatureC: num(r.temperatureC), availabilityPercent: num(r.availabilityPercent), sinrDb: num(r.sinrDb), latencyMs: num(r.latencyMs),
  })).sort((x, y) => x.timestamp.localeCompare(y.timestamp)) as unknown as HourPoint[];
}

export interface DailyAgg { day: string; trafficGb: number | null; energyKwh: number | null; avgPowerKw: number | null; se: number | null; ee: number | null; generationKwh: number | null; peakUtil: number | null; availabilityPercent: number | null; meanSinrDb: number | null }

type Acc = { thr: number; thrN: number; thrRadio: number; bwHours: number; e: number; eN: number; thrE: number; eThr: number; gen: number; genN: number; util: number | null; avail: number; availN: number; sinr: number; sinrN: number };
const isN = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Daily ratio-of-sums aggregates over every asset with hourly history: regenerated fixture history
 * (demo assets) and, when datasets are passed, imported inline time series (CSV imports, Wi-Fi proxy).
 * A quantity with no contributing hours that day is null, never 0. Ratios use only hours that carry both parts.
 */
export function aggregateDaily(assets: Asset[], from?: string | null, to?: string | null, datasets?: Dataset[]): { days: DailyAgg[]; included: number; excluded: number; classifications: Asset["provenance"]["classification"][] } {
  const by = new Map<string, Acc>();
  const cls = new Set<Asset["provenance"]["classification"]>();
  let included = 0, excluded = 0;
  for (const a of assets) {
    const h = (datasets ? assetHistory(a, datasets) : historyCached(a)) as (Partial<Record<keyof HourPoint, unknown>> & { timestamp: string })[] | null;
    if (!h || !h.length) { excluded++; continue; }
    included++;
    cls.add(a.provenance.classification);
    const bw = a.spectrum.bandwidthMHz;
    for (const p of h) {
      const day = p.timestamp.slice(0, 10);
      if ((from && day < from) || (to && day > to)) continue;
      let d = by.get(day);
      if (!d) { d = { thr: 0, thrN: 0, thrRadio: 0, bwHours: 0, e: 0, eN: 0, thrE: 0, eThr: 0, gen: 0, genN: 0, util: null, avail: 0, availN: 0, sinr: 0, sinrN: 0 }; by.set(day, d); }
      const thr = p.trafficMbps, pw = p.powerKw;
      if (isN(thr)) { d.thr += thr; d.thrN++; if (bw !== null) { d.thrRadio += thr; d.bwHours += bw; } }
      if (isN(pw)) { d.e += pw; d.eN++; } // 1-hour steps → kWh
      if (isN(thr) && isN(pw)) { d.thrE += thr; d.eThr += pw; }
      if (isN(p.generationKw)) { d.gen += p.generationKw; d.genN++; }
      if (isN(p.utilizationPercent)) d.util = Math.max(d.util ?? 0, p.utilizationPercent);
      if (isN(p.availabilityPercent)) { d.avail += p.availabilityPercent; d.availN++; }
      if (isN(p.sinrDb)) { d.sinr += p.sinrDb; d.sinrN++; }
    }
  }
  const days = [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({
    day,
    trafficGb: d.thrN ? (d.thr * 3600) / 8000 : null, // Mbps·h → GB
    energyKwh: d.eN ? d.e : null,
    avgPowerKw: d.eN ? d.e / 24 : null,
    se: d.bwHours > 0 ? d.thrRadio / d.bwHours : null,
    ee: d.eThr > 0 ? (d.thrE * 1e6 * 3600) / (d.eThr * 3.6e6) : null,
    generationKwh: d.genN ? d.gen : null,
    peakUtil: d.util,
    availabilityPercent: d.availN ? d.avail / d.availN : null,
    meanSinrDb: d.sinrN ? d.sinr / d.sinrN : null,
  }));
  return { days, included, excluded, classifications: [...cls] };
}
