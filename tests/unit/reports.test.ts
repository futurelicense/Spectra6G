import { describe, it, expect } from "vitest";
import { buildReport, REPORT_TEMPLATES } from "@/lib/reports";
import { generateAssets } from "@/lib/demo/generator";
import { sanitizeCell } from "@/lib/export/exporters";
import type { Workspace } from "@/lib/schemas";

const ws: Workspace = { id: "ws_test", name: "T", description: "", researchObjective: "x", regionIds: ["US-TX"], mode: "simulation", weights: { spectrum: 0.4, energy: 0.3, resilience: 0.3 }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", revision: 1 };
const data = { workspace: ws, assets: generateAssets("ws_test"), predictions: [], optimization: [], simulations: [], scenarios: [], validation: [] };

describe("reports", () => {
  it("states missing validation explicitly and labels simulated data", () => {
    const t = REPORT_TEMPLATES.find((x) => x.id === "prediction")!;
    const r = buildReport({ title: "P", template: t.id, sections: [...t.sections], recordIds: [], limitations: [] }, data);
    expect(r.missing.some((m) => /validation/i.test(m))).toBe(true);
    expect(r.classifications).toContain("simulated");
    const v = r.sections.find((s) => s.heading === "Validation")!;
    expect(v.paragraphs!.join(" ")).toMatch(/NO VALIDATION/);
  });

  it("comprehensive report includes formulas with units and a never-claims-benefit limitation", () => {
    const t = REPORT_TEMPLATES.find((x) => x.id === "comprehensive_research")!;
    const r = buildReport({ title: "C", template: t.id, sections: [...t.sections], recordIds: [], limitations: ["custom"] }, data);
    expect(r.sections).toHaveLength(12);
    const f = r.tables.find((x) => x.title === "Formulas")!;
    expect(f.rows.every((row) => row.unit)).toBe(true);
    expect(r.limitations).toContain("custom");
    expect(r.limitations.join(" ")).toMatch(/not .*demonstrated real-world benefit/);
  });

  it("neutralizes spreadsheet formula injection", () => {
    for (const s of ["=1+1", "+cmd", "-2+3", "@SUM(A1)"]) expect(String(sanitizeCell(s)).startsWith("'")).toBe(true);
    expect(sanitizeCell(-5)).toBe(-5);
  });
});
