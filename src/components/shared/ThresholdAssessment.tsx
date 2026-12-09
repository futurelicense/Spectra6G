import { useState } from "react";
import { DataTable } from "./core";
import { Badge, Card, Field, NumberInput } from "@/components/ui";
import type { Asset } from "@/lib/schemas";

/** Deterministic comparison of recorded values against a user threshold. Labeled as such — never a probability. */
export function ThresholdAssessment({ id, title, rows, metricLabel, unit, defaultThreshold, op, valueOf }: {
  id: string; title: string; rows: Asset[]; metricLabel: string; unit: string; defaultThreshold: number; op: "gt" | "lt"; valueOf: (a: Asset) => number | null;
}) {
  const [threshold, setThreshold] = useState<number | null>(defaultThreshold);
  const res = rows.map((a) => {
    const v = valueOf(a);
    return { id: a.id, name: a.name, value: v, assessment: v === null || threshold === null ? "unknown" : (op === "gt" ? v > threshold : v < threshold) ? "breaches threshold" : "within threshold" };
  });
  const breach = res.filter((r) => r.assessment === "breaches threshold").length;
  const unknown = res.filter((r) => r.assessment === "unknown").length;
  return (
    <Card title={title} description="Comparison against recorded values — a threshold check, not a calibrated probability or prediction." actions={<Badge tone="warning">threshold check</Badge>}>
      <div className="mb-3 flex flex-wrap items-end gap-4">
        <Field label={`${metricLabel} threshold (${unit}), breach when ${op === "gt" ? "above" : "below"}`} htmlFor={`ta-${id}`}><NumberInput id={`ta-${id}`} value={threshold} onChange={setThreshold} className="w-40" /></Field>
        <p className="pb-2 text-sm">{breach} breach · {unknown} unknown (missing values) · {res.length} assessed</p>
      </div>
      <DataTable caption={title} rows={res} pageSize={10} columns={[{ key: "name", header: "Asset" }, { key: "value", header: metricLabel, unit, align: "right" }, { key: "assessment", header: "Result", render: (r) => <Badge tone={r.assessment === "breaches threshold" ? "critical" : r.assessment === "unknown" ? "neutral" : "success"}>{r.assessment}</Badge> }]} />
    </Card>
  );
}
