import { describe, it, expect } from "vitest";
import { spectralEfficiency, energyEfficiency, energyKwh, spi, sinrDb, dbmToWatts, normalize, normalizeWeights, backupHours, percentDelta, utilizationDesirability, iri, ratioOfSums } from "@/lib/compute/formulas";
import { mae, mape, rmse, coverage, pinball } from "@/lib/validation/metrics";
import { sanitizeCell, toCsv } from "@/lib/export/exporters";
import { dispatch } from "@/lib/simulation/battery";
import { backtest } from "@/lib/validation/backtest";

describe("computation formulas", () => {
  it("T-001 SE 500 Mbps / 100 MHz = 5 bit/s/Hz", () => expect(spectralEfficiency(500, 100)).toBe(5));
  it("T-002 EE 500 Mbps / 4.8 kW = 104166.6667 bit/J", () => expect(energyEfficiency(500, 4.8)).toBeCloseTo(104166.6667, 3));
  it("T-003 4.8 kW × 24 h = 115.2 kWh", () => {
    const r = energyKwh(Array.from({ length: 24 }, () => ({ powerKw: 4.8, deltaHours: 1 })));
    expect(r.value).toBeCloseTo(115.2, 9);
    expect(energyKwh([{ powerKw: 4.8, deltaHours: 24 }]).value).toBeCloseTo(115.2, 9);
  });
  it("T-004 SPI 78,65,76 at .4,.3,.3 = 73.5", () => expect(spi(78, 65, 76, { spectrum: 0.4, energy: 0.3, resilience: 0.3 })).toBeCloseTo(73.5, 9));
  it("T-005 zero denominator returns null (never zero)", () => {
    expect(spectralEfficiency(500, 0)).toBeNull();
    expect(energyEfficiency(500, 0)).toBeNull();
    expect(backupHours(100, 10, 0.95, 0)).toBeNull();
    expect(percentDelta(5, 0)).toBeNull();
    expect(spectralEfficiency(null, 100)).toBeNull();
  });
  it("SINR converts dBm to watts before summation", () => {
    expect(dbmToWatts(30)).toBeCloseTo(1, 12);
    // signal 0 dBm (1 mW); two interferers at -10 dBm (0.1 mW each) + noise -10 dBm (0.1 mW) → 1/0.3
    expect(sinrDb(0, [-10, -10], -10)).toBeCloseTo(10 * Math.log10(1 / 0.3), 9);
    expect(sinrDb(0, [-10], null)).toBeNull();
  });
  it("normalization rejects U<=L and clips", () => {
    expect(() => normalize(1, 5, 5)).toThrow();
    expect(normalize(15, 0, 10)).toBe(1);
    expect(normalize(2, 0, 10, true)).toBeCloseTo(0.8);
  });
  it("weights: zero total rejected, normalized to 1", () => {
    expect(() => normalizeWeights({ spectrum: 0, energy: 0, resilience: 0 })).toThrow();
    const w = normalizeWeights({ spectrum: 2, energy: 1, resilience: 1 });
    expect(w.spectrum + w.energy + w.resilience).toBeCloseTo(1);
  });
  it("utilization desirability piecewise", () => {
    expect(utilizationDesirability(0.6)).toBe(1);
    expect(utilizationDesirability(0.25)).toBeCloseTo(0.5);
    expect(utilizationDesirability(0.9)).toBeCloseTo(0.5);
  });
  it("IRI unavailable when F missing", () => expect(iri(0.99, 0.5, 0.5, null)).toBeNull());
  it("M01-F10 ratio of sums, not mean of ratios", () => {
    // assets: 100 Mbps/10 MHz (10) and 10 Mbps/100 MHz (0.1) → ratio of sums 110/110 = 1, mean of ratios 5.05
    expect(ratioOfSums([100, 10], [10, 100])).toBe(1);
  });
});

describe("validation metrics", () => {
  it("T-008 MAE [1,2,3] vs [2,2,1] = 1", () => expect(mae([1, 2, 3], [2, 2, 1])).toBe(1));
  it("RMSE, MAPE excludes zero actuals, coverage, pinball", () => {
    expect(rmse([1, 2, 3], [2, 2, 1])).toBeCloseTo(Math.sqrt(5 / 3));
    const m = mape([0, 2, 4], [1, 1, 2]);
    expect(m.excludedZeroActuals).toBe(1);
    expect(m.value).toBeCloseTo(50);
    expect(coverage([1, 5], [0, 0], [2, 2])).toBe(0.5);
    expect(pinball([10], [8], 0.9)).toBeCloseTo(1.8);
  });
  it("T-022 no holdout truth produces not_evaluated", () => {
    const ts = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 0, 1, i)).toISOString());
    const r = backtest(ts, ts.map(() => 1), { trainWindow: 48, testHorizon: 24, stride: 24, maxFolds: 5, methods: ["local-seasonal-naive"], quantiles: [0.1, 0.5, 0.9] });
    expect(r.status).toBe("not_evaluated");
  });
  it("chronological folds exclude future observations", () => {
    const n = 24 * 10;
    const ts = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1, i)).toISOString());
    const vals = ts.map((_, i) => 10 + Math.sin((i / 24) * 2 * Math.PI));
    const r = backtest(ts, vals, { trainWindow: 72, testHorizon: 24, stride: 24, maxFolds: 5, methods: ["local-seasonal-naive", "naive-last"], quantiles: [0.1, 0.5, 0.9] });
    expect(r.status).toBe("evaluated");
    for (const f of r.folds) expect(Date.parse(f.trainEnd)).toBeLessThan(Date.parse(f.testStart));
    expect(r.scores.find((s) => s.method === "local-seasonal-naive")!.MAE).toBeCloseTo(0, 9);
  });
});

describe("exports", () => {
  it("T-020 CSV formula injection sanitized", () => {
    expect(sanitizeCell("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(sanitizeCell("+1")).toBe("'+1");
    expect(sanitizeCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(sanitizeCell(-5)).toBe(-5);
    const csv = toCsv({ title: "t", columns: [{ key: "a", label: "A" }], rows: [{ a: "=1+1" }] });
    expect(csv).toContain("'=1+1");
  });
});

describe("battery dispatch", () => {
  it("T-007 energy conservation and SOC bounds", () => {
    const n = 72;
    const ts = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1, i)).toISOString());
    const demand = ts.map(() => 5);
    const gen = ts.map((_, i) => Math.max(0, 12 * Math.sin(((i % 24) - 6) / 12 * Math.PI)));
    const r = dispatch(ts, demand, gen, { capacityKwh: 40, reserveKwh: 8, chargeEfficiency: 0.95, dischargeEfficiency: 0.95, maxChargeKw: 10, maxDischargeKw: 10, initialSocKwh: 20 }, 1, 2);
    expect(r.totals.conservationError).toBeLessThan(1e-9);
    expect(r.minSocKwh).toBeGreaterThanOrEqual(8 - 1e-9);
    expect(r.maxSocKwh).toBeLessThanOrEqual(40 + 1e-9);
    expect(r.renewableSharePercent!).toBeGreaterThanOrEqual(0);
    expect(r.renewableSharePercent!).toBeLessThanOrEqual(100);
    expect(r.totals.unservedKwh).toBeGreaterThan(0); // grid limited to 2 kW → unserved reported
    const balance = r.totals.demandKwh - (r.totals.renewableConsumedKwh + r.totals.gridKwh + r.totals.unservedKwh);
    expect(Math.abs(balance)).toBeLessThan(1e-9);
  });
});
