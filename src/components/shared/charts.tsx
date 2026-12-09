import { useEffect, useMemo, useRef } from "react";
import {
  Area, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell,
} from "recharts";
import type { ForecastPoint } from "@/lib/schemas";
import { fmt } from "@/lib/util";

export const PALETTE = { spectrum: "#2563EB", energy: "#CA8A04", resilience: "#059669", prediction: "#7C3AED", critical: "#DC2626", nav: "#10243B", muted: "#94A3B8", teal: "#0891B2", rose: "#E11D48" };
export const SERIES_COLORS = [PALETTE.spectrum, PALETTE.energy, PALETTE.resilience, PALETTE.prediction, PALETTE.teal, PALETTE.rose, PALETTE.nav];

const tickTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}h`;
};
const tooltipTime = (iso: unknown) => (typeof iso === "string" ? `${iso.slice(0, 16).replace("T", " ")} UTC` : String(iso));

/** Historical observations and predicted values displayed separately; quantile band shown as uncertainty. */
export function ForecastChart({ history, forecast, unit, threshold, quantiles = ["0.1", "0.9"], historyLabel = "Historical (simulated)", forecastLabel = "Forecast" }: {
  history: { timestamp: string; value: number }[]; forecast: ForecastPoint[]; unit: string; threshold?: number | null; quantiles?: [string, string] | string[];
  historyLabel?: string; forecastLabel?: string;
}) {
  const data = useMemo(() => {
    const h = history.map((p) => ({ t: p.timestamp, hist: p.value }));
    const f = forecast.map((p) => {
      const lo = p.quantiles[quantiles[0]];
      const hi = p.quantiles[quantiles[1]];
      return { t: p.timestamp, fc: p.value, band: lo !== undefined && hi !== undefined ? [lo, hi] : undefined };
    });
    if (h.length && f.length) (f[0] as Record<string, unknown>).hist = undefined;
    return [...h, ...f];
  }, [history, forecast, quantiles]);
  const hasBand = forecast.some((p) => p.quantiles[quantiles[0]] !== undefined);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
        <XAxis dataKey="t" tickFormatter={tickTime} minTickGap={40} fontSize={11} />
        <YAxis fontSize={11} width={56} tickFormatter={(v) => fmt(v, 1)} label={{ value: unit, angle: -90, position: "insideLeft", fontSize: 11 }} />
        <Tooltip labelFormatter={tooltipTime} formatter={(v: unknown, n: unknown) => [Array.isArray(v) ? `${fmt(v[0], 2)} – ${fmt(v[1], 2)} ${unit}` : `${fmt(v as number, 2)} ${unit}`, String(n)]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {hasBand && <Area dataKey="band" name={`Uncertainty band (q${quantiles[0]}–q${quantiles[1]})`} stroke="none" fill={PALETTE.prediction} fillOpacity={0.15} isAnimationActive={false} />}
        <Line dataKey="hist" name={historyLabel} stroke={PALETTE.nav} dot={false} strokeWidth={1.5} isAnimationActive={false} connectNulls={false} />
        <Line dataKey="fc" name={forecastLabel} stroke={PALETTE.prediction} strokeDasharray="6 3" dot={false} strokeWidth={2} isAnimationActive={false} />
        {threshold !== null && threshold !== undefined && <ReferenceLine y={threshold} stroke={PALETTE.critical} strokeDasharray="4 4" label={{ value: `threshold ${fmt(threshold, 1)}`, fontSize: 11, fill: PALETTE.critical, position: "insideTopRight" }} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function TimeSeriesChart({ data, series, unit, xKey = "timestamp", area, threshold }: {
  data: Record<string, unknown>[]; series: { key: string; name: string; color?: string; dashed?: boolean }[]; unit?: string; xKey?: string; area?: boolean; threshold?: number | null;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
        <XAxis dataKey={xKey} tickFormatter={(v) => (typeof v === "string" && v.includes("T") ? tickTime(v) : String(v))} minTickGap={40} fontSize={11} />
        <YAxis fontSize={11} width={60} tickFormatter={(v) => fmt(v, 1)} label={unit ? { value: unit, angle: -90, position: "insideLeft", fontSize: 11 } : undefined} />
        <Tooltip labelFormatter={tooltipTime} formatter={(v: unknown, n: unknown) => [`${fmt(v as number, 2)}${unit ? ` ${unit}` : ""}`, String(n)]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {series.map((s, i) => area
          ? <Area key={s.key} dataKey={s.key} name={s.name} stroke={s.color ?? SERIES_COLORS[i % 7]} fill={s.color ?? SERIES_COLORS[i % 7]} fillOpacity={0.12} isAnimationActive={false} />
          : <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color ?? SERIES_COLORS[i % 7]} strokeDasharray={s.dashed ? "6 3" : undefined} dot={false} strokeWidth={1.75} isAnimationActive={false} />)}
        {threshold !== null && threshold !== undefined && <ReferenceLine y={threshold} stroke={PALETTE.critical} strokeDasharray="4 4" />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function SimpleBarChart({ data, xKey, bars, unit, layout = "horizontal", colorByIndex }: {
  data: Record<string, unknown>[]; xKey: string; bars: { key: string; name: string; color?: string }[]; unit?: string; layout?: "horizontal" | "vertical"; colorByIndex?: string[];
}) {
  const vertical = layout === "vertical";
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout={vertical ? "vertical" : "horizontal"} margin={{ top: 8, right: 16, bottom: 0, left: vertical ? 24 : 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
        {vertical ? <><XAxis type="number" fontSize={11} tickFormatter={(v) => fmt(v, 1)} /><YAxis type="category" dataKey={xKey} fontSize={11} width={130} /></>
          : <><XAxis dataKey={xKey} fontSize={11} interval={0} tick={{ fontSize: 10 }} /><YAxis fontSize={11} width={56} tickFormatter={(v) => fmt(v, 1)} /></>}
        <Tooltip formatter={(v: unknown, n: unknown) => [`${fmt(v as number, 2)}${unit ? ` ${unit}` : ""}`, String(n)]} />
        {bars.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {bars.map((b, i) => (
          <Bar key={b.key} dataKey={b.key} name={b.name} fill={b.color ?? SERIES_COLORS[i]} radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {colorByIndex && bars.length === 1 && data.map((_, j) => <Cell key={j} fill={colorByIndex[j % colorByIndex.length]} />)}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function MiniLine({ data, dataKey, color = PALETTE.spectrum }: { data: Record<string, unknown>[]; dataKey: string; color?: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data}><Line dataKey={dataKey} stroke={color} dot={false} strokeWidth={1.5} isAnimationActive={false} /></LineChart>
    </ResponsiveContainer>
  );
}

/** Pareto plot using Plotly (lazy-loaded): pairwise objective scatter with Pareto set highlighted. */
export function ParetoChart({ points, xKey, yKey, xLabel, yLabel, onSelect, selectedId }: {
  points: { id: string; pareto: boolean; feasible: boolean; [k: string]: unknown }[]; xKey: string; yKey: string; xLabel: string; yLabel: string; onSelect?: (id: string) => void; selectedId?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let disposed = false;
    let el: HTMLDivElement | null = null;
    import("plotly.js-dist-min").then((mod) => {
      const Plotly = (mod as unknown as { default: typeof import("plotly.js-dist-min") }).default ?? mod;
      if (disposed || !ref.current) return;
      el = ref.current;
      const dark = document.documentElement.classList.contains("dark");
      const group = (f: (p: (typeof points)[number]) => boolean) => points.filter(f);
      const tr = (arr: typeof points, name: string, color: string, size: number, symbol = "circle") => ({
        type: "scatter", mode: "markers", name, x: arr.map((p) => p[xKey]), y: arr.map((p) => p[yKey]), text: arr.map((p) => p.id), customdata: arr.map((p) => p.id),
        marker: { color, size, symbol, line: { width: 1, color: dark ? "#0b1320" : "#fff" } },
        hovertemplate: `%{text}<br>${xLabel}: %{x:.3f}<br>${yLabel}: %{y:.3f}<extra>${name}</extra>`,
      });
      const data = [
        tr(group((p) => !p.feasible), "Infeasible / unevaluable", "#CBD5E1", 5, "x"),
        tr(group((p) => p.feasible && !p.pareto), "Feasible (dominated)", "#93C5FD", 6),
        tr(group((p) => p.pareto), "Pareto set (non-dominated)", PALETTE.prediction, 9, "diamond"),
        ...(selectedId ? [tr(group((p) => p.id === selectedId), "Selected", PALETTE.critical, 14, "star")] : []),
      ];
      Plotly.react(el, data as never, {
        margin: { l: 56, r: 12, t: 8, b: 48 }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: "Inter Variable, sans-serif", size: 11, color: dark ? "#cbd5e1" : "#334155" },
        xaxis: { title: { text: xLabel }, gridcolor: dark ? "#22324a" : "#E2E8F0", zeroline: false },
        yaxis: { title: { text: yLabel }, gridcolor: dark ? "#22324a" : "#E2E8F0", zeroline: false },
        legend: { orientation: "h", y: -0.22 }, hovermode: "closest",
      } as never, { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d"] } as never);
      (el as unknown as { on: (e: string, cb: (ev: { points: { customdata: string }[] }) => void) => void }).on?.("plotly_click", (ev) => {
        const id = ev.points?.[0]?.customdata;
        if (id && onSelect) onSelect(id);
      });
    });
    return () => {
      disposed = true;
      if (el) import("plotly.js-dist-min").then((m) => ((m as unknown as { default: { purge: (e: HTMLElement) => void } }).default ?? m).purge(el!));
    };
  }, [points, xKey, yKey, xLabel, yLabel, onSelect, selectedId]);
  return <div ref={ref} className="h-full w-full" />;
}

/** Heatmap grid (risk matrix / interference matrix) — values shown as text too (never color alone). */
export function Heatmap({ rows, cols, values, max = 100, format = (v: number) => fmt(v, 0), label }: { rows: string[]; cols: string[]; values: (number | null)[][]; max?: number; format?: (v: number) => string; label: string }) {
  const color = (v: number | null) => {
    if (v === null) return "transparent";
    const t = Math.min(1, Math.max(0, v / max));
    return `rgba(220, 38, 38, ${0.08 + t * 0.75})`;
  };
  return (
    <div className="overflow-auto">
      <table className="border-collapse text-[11px]" aria-label={label}>
        <thead>
          <tr><th className="p-1" /> {cols.map((c) => <th key={c} scope="col" className="max-w-20 truncate p-1 font-medium text-muted" title={c}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r}>
              <th scope="row" className="max-w-40 truncate pr-2 text-right font-medium text-muted" title={r}>{r}</th>
              {cols.map((c, j) => {
                const v = values[i][j];
                return <td key={c} className="h-8 min-w-12 border border-line text-center num" style={{ background: color(v) }} title={`${r} × ${c}: ${v === null ? "unknown" : format(v)}`}>{v === null ? "?" : format(v)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
