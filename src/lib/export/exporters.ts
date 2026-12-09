/** Exports: CSV, XLSX, JSON, PDF — all carry provenance and sanitize spreadsheet formula injection. */
import { downloadBlob, nowIso } from "../util";

export interface ExportTable {
  title: string;
  columns: { key: string; label: string; unit?: string }[];
  rows: Record<string, unknown>[];
}

export interface ExportMeta {
  title: string;
  workspace: string;
  classifications: string[];
  sources: string[];
  methodVersions?: Record<string, string>;
  assumptions?: string[];
  limitations?: string[];
  generatedAt?: string;
}

const DANGEROUS = /^[=+\-@\t\r]/;
/** Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) by prefixing a single quote. */
export function sanitizeCell(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return DANGEROUS.test(s) ? `'${s}` : s;
}

function csvEscape(v: unknown): string {
  const s = sanitizeCell(v);
  if (s === null) return "";
  const str = String(s);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function toCsv(table: ExportTable, meta?: ExportMeta): string {
  const lines: string[] = [];
  if (meta) {
    lines.push(`# ${csvEscape(meta.title)}`);
    lines.push(`# Workspace: ${csvEscape(meta.workspace)}`);
    lines.push(`# Data classifications: ${csvEscape(meta.classifications.join(" | "))}`);
    lines.push(`# Sources: ${csvEscape(meta.sources.join(" | "))}`);
    lines.push(`# Generated: ${meta.generatedAt ?? nowIso()}`);
  }
  lines.push(table.columns.map((c) => csvEscape(c.unit ? `${c.label} (${c.unit})` : c.label)).join(","));
  for (const r of table.rows) lines.push(table.columns.map((c) => csvEscape(r[c.key])).join(","));
  return lines.join("\r\n");
}

export function exportCsv(table: ExportTable, meta: ExportMeta, filename: string) {
  downloadBlob("﻿" + toCsv(table, meta), filename.endsWith(".csv") ? filename : `${filename}.csv`, "text/csv;charset=utf-8");
}

export function exportJson(data: unknown, meta: ExportMeta, filename: string) {
  const payload = { meta: { ...meta, generatedAt: meta.generatedAt ?? nowIso(), application: "SPECTRA-6G Intelligence Platform 2.0.0" }, data };
  downloadBlob(JSON.stringify(payload, null, 2), filename.endsWith(".json") ? filename : `${filename}.json`, "application/json");
}

export async function exportXlsx(tables: ExportTable[], meta: ExportMeta, filename: string) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const metaRows = [
    ["Title", meta.title], ["Workspace", meta.workspace], ["Generated", meta.generatedAt ?? nowIso()],
    ["Data classifications", meta.classifications.join(" | ")], ["Sources", meta.sources.join(" | ")],
    ...Object.entries(meta.methodVersions ?? {}).map(([k, v]) => [`Version: ${k}`, v]),
    ...(meta.assumptions ?? []).map((a, i) => [`Assumption ${i + 1}`, a]),
    ...(meta.limitations ?? []).map((a, i) => [`Limitation ${i + 1}`, a]),
  ].map((r) => r.map(sanitizeCell));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(metaRows), "Provenance");
  tables.forEach((t, i) => {
    const aoa = [t.columns.map((c) => sanitizeCell(c.unit ? `${c.label} (${c.unit})` : c.label)), ...t.rows.map((r) => t.columns.map((c) => sanitizeCell(r[c.key])))];
    const name = t.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 28) || `Sheet${i + 1}`;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), wb.SheetNames.includes(name) ? `${name.slice(0, 25)}_${i}` : name);
  });
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(out, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

export interface PdfSection { heading: string; paragraphs?: string[]; table?: ExportTable }

export async function exportPdf(sections: PdfSection[], meta: ExportMeta, filename: string) {
  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth();
  let y = 56;
  const margin = 48;
  const ensure = (h: number) => { if (y + h > doc.internal.pageSize.getHeight() - 56) { doc.addPage(); y = 56; } };
  doc.setFillColor(16, 36, 59); doc.rect(0, 0, W, 34, "F");
  doc.setTextColor(255); doc.setFontSize(10); doc.text("SPECTRA-6G Intelligence Platform — research & advisory simulation", margin, 22);
  doc.setTextColor(16, 36, 59); doc.setFontSize(18); doc.text(meta.title, margin, y); y += 22;
  doc.setFontSize(9); doc.setTextColor(80);
  for (const l of [`Workspace: ${meta.workspace}`, `Generated: ${meta.generatedAt ?? nowIso()}`, `Data classifications: ${meta.classifications.join(", ")}`, `Sources: ${meta.sources.join("; ")}`]) {
    const lines = doc.splitTextToSize(l, W - margin * 2); doc.text(lines, margin, y); y += lines.length * 12;
  }
  if (meta.classifications.includes("simulated")) {
    y += 4; doc.setTextColor(202, 138, 4); doc.text("Contains SIMULATED data. Results do not demonstrate real-world improvement.", margin, y); y += 14;
  }
  for (const s of sections) {
    ensure(40); y += 10;
    doc.setTextColor(16, 36, 59); doc.setFontSize(13); doc.text(s.heading, margin, y); y += 16;
    doc.setFontSize(9.5); doc.setTextColor(40);
    for (const p of s.paragraphs ?? []) {
      const lines = doc.splitTextToSize(p, W - margin * 2);
      ensure(lines.length * 12); doc.text(lines, margin, y); y += lines.length * 12 + 4;
    }
    if (s.table && s.table.rows.length) {
      autoTable(doc, {
        startY: y, margin: { left: margin, right: margin },
        head: [s.table.columns.map((c) => (c.unit ? `${c.label} (${c.unit})` : c.label))],
        body: s.table.rows.slice(0, 500).map((r) => s.table!.columns.map((c) => { const v = r[c.key]; return v === null || v === undefined ? "—" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toPrecision(5)) : String(v); })),
        styles: { fontSize: 7.5, cellPadding: 3 }, headStyles: { fillColor: [16, 36, 59] },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;
      if (s.table.rows.length > 500) { doc.text(`(${s.table.rows.length - 500} further rows omitted in PDF; see CSV/XLSX/JSON export)`, margin, y); y += 12; }
    }
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`Page ${i} of ${pages} · Not a regulatory certification · No live radio control`, margin, doc.internal.pageSize.getHeight() - 24);
  }
  doc.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
}
