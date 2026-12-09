import { Component, useMemo, useState, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronRight, Database, FlaskConical, Info, Table2, BarChart3, Search } from "lucide-react";
import type { Classification, Provenance } from "@/lib/schemas";
import { Badge, Button, Callout, Drawer, Input, KV } from "@/components/ui";
import { cn, fmt, fmtDate } from "@/lib/util";

/* ---------------- Provenance ---------------- */

const CLS_TONE: Record<Classification, "neutral" | "energy" | "prediction" | "resilience"> = { observed: "resilience", estimated: "neutral", predicted: "prediction", simulated: "energy" };
const CLS_ICON: Record<Classification, ReactNode> = {
  observed: <Database className="h-3 w-3" aria-hidden />, estimated: <Info className="h-3 w-3" aria-hidden />,
  predicted: <BarChart3 className="h-3 w-3" aria-hidden />, simulated: <FlaskConical className="h-3 w-3" aria-hidden />,
};

export function DataProvenanceBadge({ classification, onClick, suffix }: { classification: Classification | Classification[]; onClick?: () => void; suffix?: string }) {
  const list = Array.isArray(classification) ? classification : [classification];
  const unique = Array.from(new Set(list));
  if (!unique.length) return <Badge tone="neutral">no data</Badge>;
  const content = unique.map((c) => (
    <Badge key={c} tone={CLS_TONE[c]} title={`Data classification: ${c}`}>{CLS_ICON[c]}{c}{suffix ? ` · ${suffix}` : ""}</Badge>
  ));
  return onClick ? <button type="button" onClick={onClick} className="inline-flex gap-1 rounded-full" aria-label={`Inspect provenance (${unique.join(", ")})`}>{content}</button> : <span className="inline-flex flex-wrap gap-1">{content}</span>;
}

export function ProvenancePanel({ p }: { p: Provenance }) {
  return (
    <div className="space-y-3">
      <KV items={[
        ["Classification", <DataProvenanceBadge key="c" classification={p.classification} />],
        ["Origin classifications", p.originClassifications.join(", ")],
        ["Source ID", <span key="s" className="num">{p.sourceId}</span>],
        ["Dataset", p.datasetId ?? "—"],
        ["Observed at", fmtDate(p.observedAt)],
        ["Generated at", fmtDate(p.generatedAt)],
        ["Method version", p.methodVersion ?? "—"],
        ["Validation", p.validationStatus.replace(/_/g, " ")],
      ]} />
      <div>
        <p className="text-[11px] uppercase tracking-wide text-muted">Source reference</p>
        <p className="mt-0.5 break-words text-sm">{p.sourceReference}</p>
      </div>
      {p.assumptions.length > 0 && (
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted">Assumptions</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm">{p.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export function ProvenanceDrawer({ open, onClose, provenance, title = "Data provenance", children }: { open: boolean; onClose: () => void; provenance: Provenance | null; title?: string; children?: ReactNode }) {
  return (
    <Drawer open={open} onClose={onClose} title={title}>
      {provenance ? <ProvenancePanel p={provenance} /> : <p className="text-muted">No provenance record.</p>}
      {children && <div className="mt-5 border-t border-line pt-4">{children}</div>}
    </Drawer>
  );
}

/* ---------------- Metric card ---------------- */

export function MetricCard({ label, value, unit, digits = 1, hint, tone = "spectrum", classification, to, onInspect, missingReason, icon }: {
  label: string; value: number | null; unit?: string; digits?: number; hint?: ReactNode; tone?: "spectrum" | "energy" | "resilience" | "prediction" | "critical" | "nav";
  classification?: Classification[]; to?: string; onInspect?: () => void; missingReason?: string; icon?: ReactNode;
}) {
  const bar = { spectrum: "bg-spectrum", energy: "bg-energy", resilience: "bg-resilience", prediction: "bg-prediction", critical: "bg-critical", nav: "bg-nav" }[tone];
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-card p-4">
      <span className={cn("absolute inset-y-0 left-0 w-1", bar)} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted">{icon}{label}</p>
        {classification && <DataProvenanceBadge classification={classification} />}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight num">
        {value === null ? <span className="text-muted" title={missingReason ?? "Unavailable"}>—</span> : fmt(value, digits)}
        {value !== null && unit && <span className="ml-1 text-sm font-normal text-muted">{unit}</span>}
      </p>
      {value === null && <p className="mt-1 text-[11px] text-orange-700 dark:text-orange-300">Unavailable{missingReason ? `: ${missingReason}` : ""}</p>}
      {hint && <div className="mt-1 text-[11px] text-muted">{hint}</div>}
      {(to || onInspect) && (
        <div className="mt-2 flex gap-3 text-xs">
          {onInspect && <button type="button" onClick={onInspect} className="font-medium text-spectrum hover:underline">Calculation</button>}
          {to && <Link to={to} className="inline-flex items-center font-medium text-spectrum hover:underline">Open module<ChevronRight className="h-3 w-3" /></Link>}
        </div>
      )}
    </div>
  );
}

/* ---------------- Data table ---------------- */

export interface Column<T> {
  key: string;
  header: string;
  unit?: string;
  render?: (row: T) => ReactNode;
  value?: (row: T) => number | string | null | undefined;
  align?: "left" | "right";
  className?: string;
}

export function DataTable<T extends { id?: string }>({ rows, columns, caption, searchable, pageSize = 25, onRowClick, selectable, selected, onSelect, empty, rowKey, dense }: {
  rows: T[]; columns: Column<T>[]; caption: string; searchable?: boolean; pageSize?: number; onRowClick?: (r: T) => void;
  selectable?: boolean; selected?: Set<string>; onSelect?: (ids: Set<string>) => void; empty?: ReactNode; rowKey?: (r: T, i: number) => string; dense?: boolean;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const key = (r: T, i: number) => rowKey?.(r, i) ?? r.id ?? String(i);
  const filtered = useMemo(() => {
    let out = rows;
    if (q.trim()) {
      const s = q.toLowerCase();
      out = out.filter((r) => columns.some((c) => String(c.value ? c.value(r) ?? "" : (r as Record<string, unknown>)[c.key] ?? "").toLowerCase().includes(s)));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      const get = (r: T) => (col?.value ? col.value(r) : (r as Record<string, unknown>)[sort.key]) as number | string | null | undefined;
      out = [...out].sort((a, b) => {
        const x = get(a), y = get(b);
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir;
      });
    }
    return out;
  }, [rows, q, sort, columns]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const slice = filtered.slice(cur * pageSize, cur * pageSize + pageSize);
  const allOnPage = selectable && slice.length > 0 && slice.every((r, i) => selected?.has(key(r, i + cur * pageSize)));
  return (
    <div className="space-y-2">
      {searchable && (
        <div className="relative max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden />
          <Input aria-label={`Search ${caption}`} placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} className="pl-8" />
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-max border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-subtle text-left text-[11px] uppercase tracking-wide text-muted">
            <tr>
              {selectable && (
                <th scope="col" className="w-8 px-3 py-2">
                  <input type="checkbox" aria-label="Select all rows on this page" className="accent-spectrum" checked={!!allOnPage}
                    onChange={(e) => { const n = new Set(selected); slice.forEach((r, i) => (e.target.checked ? n.add(key(r, i + cur * pageSize)) : n.delete(key(r, i + cur * pageSize)))); onSelect?.(n); }} />
                </th>
              )}
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn("px-3 py-2 font-semibold", c.align === "right" && "text-right")} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  <button type="button" className="inline-flex items-center gap-1 hover:text-fg" onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))}>
                    {c.header}{c.unit && <span className="normal-case text-muted/80">({c.unit})</span>}
                    {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 && (
              <tr><td colSpan={columns.length + (selectable ? 1 : 0)} className="px-3 py-8 text-center text-muted">{empty ?? "No records"}</td></tr>
            )}
            {slice.map((r, i) => {
              const k = key(r, i + cur * pageSize);
              return (
                <tr key={k} className={cn("border-t border-line", onRowClick && "cursor-pointer hover:bg-subtle", selected?.has(k) && "bg-blue-50/60 dark:bg-blue-950/30")}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  onKeyDown={onRowClick ? (e) => { if (e.key === "Enter") onRowClick(r); } : undefined}
                  tabIndex={onRowClick ? 0 : undefined}>
                  {selectable && (
                    <td className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select row ${k}`} className="accent-spectrum" checked={!!selected?.has(k)}
                        onChange={(e) => { const n = new Set(selected); if (e.target.checked) n.add(k); else n.delete(k); onSelect?.(n); }} />
                    </td>
                  )}
                  {columns.map((c) => {
                    const raw = c.render ? c.render(r) : (c.value ? c.value(r) : (r as Record<string, unknown>)[c.key]);
                    const disp = typeof raw === "number" ? fmt(raw, 3) : raw === null || raw === undefined ? <span className="text-muted">—</span> : (raw as ReactNode);
                    return <td key={c.key} className={cn(dense ? "px-3 py-1" : "px-3 py-2", c.align === "right" && "text-right num", c.className)}>{disp}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="flex items-center justify-between text-xs text-muted" aria-label={`${caption} pagination`}>
          <span>{filtered.length.toLocaleString()} rows · page {cur + 1} of {pages}</span>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</Button>
          </div>
        </nav>
      )}
    </div>
  );
}

/* ---------------- Chart frame with table alternative ---------------- */

export function ChartFrame({ title, description, classification, children, table, actions, height = 280, id }: {
  title: string; description?: ReactNode; classification?: Classification[]; children: ReactNode;
  table?: { columns: Column<Record<string, unknown>>[]; rows: Record<string, unknown>[] }; actions?: ReactNode; height?: number; id?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="rounded-xl border border-line bg-card" aria-label={title} id={id}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {classification && <DataProvenanceBadge classification={classification} />}
          {actions}
          {table && (
            <Button size="sm" variant="ghost" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} aria-label={asTable ? "Show chart" : "Show data table alternative"}>
              {asTable ? <BarChart3 className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}{asTable ? "Chart" : "Table"}
            </Button>
          )}
        </div>
      </header>
      <div className="p-3">
        {asTable && table ? (
          <DataTable caption={`${title} data`} rows={table.rows} columns={table.columns} pageSize={12} dense rowKey={(_, i) => String(i)} />
        ) : (
          <div role="img" aria-label={`${title}. Use the Table button for an accessible data table.`} style={{ height }}>{children}</div>
        )}
      </div>
    </section>
  );
}

/* ---------------- Empty / error / page states ---------------- */

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-card px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-subtle p-3 text-muted">{icon ?? <Database className="h-6 w-6" aria-hidden />}</div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(`[${this.props.label ?? "module"}]`, error, info.componentStack); }
  render() {
    if (this.state.error) {
      return (
        <div className="p-6">
          <Callout tone="critical" title={`${this.props.label ?? "This module"} failed to render`}>
            <p className="font-mono text-xs">{this.state.error.message}</p>
            <p className="mt-2">Your saved records are unaffected. You can retry, or export a backup from Settings → Backup and restore.</p>
            <Button className="mt-3" size="sm" variant="outline" onClick={() => this.setState({ error: null })}>Retry</Button>
          </Callout>
        </div>
      );
    }
    return this.props.children;
  }
}

export type GlobalState = "initializing" | "empty" | "loading" | "ready" | "partial" | "stale" | "offline" | "executing" | "failed" | "completed" | "storage_full" | "not_configured";

export function StateBanner({ state, message }: { state: GlobalState; message?: ReactNode }) {
  if (state === "ready" || state === "completed") return null;
  const map: Record<string, { tone: "info" | "warning" | "critical"; title: string }> = {
    initializing: { tone: "info", title: "Initializing" }, empty: { tone: "info", title: "No data yet" }, loading: { tone: "info", title: "Loading" },
    partial: { tone: "warning", title: "Partial data" }, stale: { tone: "warning", title: "Stale data" }, offline: { tone: "warning", title: "Offline" },
    executing: { tone: "info", title: "Executing" }, failed: { tone: "critical", title: "Failed" }, storage_full: { tone: "critical", title: "Browser storage full" },
    not_configured: { tone: "warning", title: "Not configured" },
  };
  const m = map[state];
  return <Callout tone={m.tone} title={m.title}><span aria-live="polite">{message}</span></Callout>;
}

export function Delta({ value, unit, betterWhen, digits = 2 }: { value: number | null; unit?: string; betterWhen: "higher" | "lower"; digits?: number }) {
  if (value === null) return <span className="text-muted">—</span>;
  const good = value === 0 ? null : betterWhen === "higher" ? value > 0 : value < 0;
  return (
    <span className={cn("num inline-flex items-center gap-0.5", good === null ? "text-muted" : good ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400")}>
      {value > 0 ? <ArrowUp className="h-3 w-3" aria-hidden /> : value < 0 ? <ArrowDown className="h-3 w-3" aria-hidden /> : null}
      {value > 0 ? "+" : ""}{fmt(value, digits)}{unit ? ` ${unit}` : ""}
      <span className="sr-only">{good === null ? "(no change)" : good ? "(beneficial)" : "(adverse)"}</span>
    </span>
  );
}

export function Warn({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-1.5 text-xs text-orange-800 dark:text-orange-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-none" aria-hidden />{children}</p>;
}
