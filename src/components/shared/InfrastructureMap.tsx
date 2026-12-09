/**
 * MapLibre map with bundled U.S. state boundaries (no external tiles; no fabricated coverage).
 * Clustered markers; synthetic locations rendered as hollow rings vs filled observed markers.
 */
import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap, MapLayerMouseEvent } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import usStates from "@/assets/us-states.json";

// MapLibre resolves its worker relative to its own module; after bundling that file no longer sits next to the chunk.
maplibregl.setWorkerUrl(workerUrl);
import type { Asset, EnvironmentRecord } from "@/lib/schemas";

export type MapLayer = "assets" | "spectrum" | "energy" | "network" | "resilience" | "weather";

export interface MapProps {
  assets: Asset[];
  hazards?: EnvironmentRecord[];
  layers: Record<MapLayer, boolean>;
  colorBy: "type" | "risk" | "spectrum" | "energy";
  riskOf?: (a: Asset) => number | null;
  onSelect?: (id: string) => void;
  onAreaSelect?: (bbox: [number, number, number, number]) => void;
  focusBounds?: [number, number, number, number] | null;
  dark?: boolean;
}

const TYPE_COLORS: Record<string, string> = {
  macro_base_station: "#2563EB", small_cell: "#0891B2", experimental_node: "#7C3AED", edge_node: "#0F766E",
  data_center: "#10243B", backhaul: "#64748B", renewable_system: "#CA8A04", backup_power: "#059669",
};

function toFC(assets: Asset[], layers: MapProps["layers"], colorBy: MapProps["colorBy"], riskOf?: MapProps["riskOf"]) {
  const visible = assets.filter((a) => {
    const radio = ["macro_base_station", "small_cell", "experimental_node"].includes(a.type);
    if (!layers.assets) return false;
    if (layers.spectrum && !layers.energy && !layers.network && !layers.resilience) return radio;
    return true;
  });
  return {
    type: "FeatureCollection" as const,
    features: visible.map((a) => {
      const risk = riskOf?.(a) ?? null;
      let color = TYPE_COLORS[a.type] ?? "#2563EB";
      if (colorBy === "risk") color = risk === null ? "#94A3B8" : risk < 50 ? "#DC2626" : risk < 65 ? "#EA580C" : risk < 80 ? "#CA8A04" : "#059669";
      if (colorBy === "spectrum") { const u = a.spectrum.utilizationPercent; color = u === null ? "#94A3B8" : u > 85 ? "#DC2626" : u > 65 ? "#CA8A04" : "#2563EB"; }
      if (colorBy === "energy") { const p = a.energy.powerKw; color = p === null ? "#94A3B8" : p > 50 ? "#7C2D12" : p > 5 ? "#CA8A04" : "#FDE68A"; }
      return {
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [a.longitude, a.latitude] },
        properties: { id: a.id, name: a.name, type: a.type, cls: a.provenance.classification, synthetic: a.provenance.classification === "simulated" ? 1 : 0, color },
      };
    }),
  };
}

function hazardFC(h: EnvironmentRecord[]) {
  return {
    type: "FeatureCollection" as const,
    features: h.filter((x) => x.latitude !== null && x.longitude !== null && x.radiusKm !== null).map((x) => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 48; i++) {
        const ang = (i / 48) * 2 * Math.PI;
        const dLat = (x.radiusKm! / 111) * Math.sin(ang);
        const dLon = (x.radiusKm! / (111 * Math.cos((x.latitude! * Math.PI) / 180))) * Math.cos(ang);
        pts.push([x.longitude! + dLon, x.latitude! + dLat]);
      }
      return { type: "Feature" as const, geometry: { type: "Polygon" as const, coordinates: [pts] }, properties: { id: x.id, name: x.hazardType, severity: x.severity, forecast: x.forecastFor ? 1 : 0 } };
    }),
  };
}

export function InfrastructureMap({ assets, hazards = [], layers, colorBy, riskOf, onSelect, onAreaSelect, focusBounds, dark }: MapProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const ready = useRef(false);
  const latest = useRef({ assets, hazards, layers, colorBy, riskOf, onSelect, onAreaSelect });
  latest.current = { assets, hazards, layers, colorBy, riskOf, onSelect, onAreaSelect };

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: {
        version: 8,
        sources: { states: { type: "geojson", data: usStates as never } },
        layers: [
          { id: "bg", type: "background", paint: { "background-color": dark ? "#0b1320" : "#EEF2F7" } },
          { id: "states-fill", type: "fill", source: "states", paint: { "fill-color": dark ? "#111c2d" : "#FFFFFF", "fill-opacity": 1 } },
          { id: "states-line", type: "line", source: "states", paint: { "line-color": dark ? "#2a3c57" : "#CBD5E1", "line-width": 0.8 } },
        ],
      },
      center: [-96, 38.5], zoom: 3.2, minZoom: 2, maxZoom: 14, attributionControl: { compact: true, customAttribution: "Boundaries: U.S. Census (simplified)" },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("hazards", { type: "geojson", data: hazardFC(latest.current.hazards) as never });
      m.addLayer({ id: "hazard-fill", type: "fill", source: "hazards", paint: { "fill-color": ["match", ["get", "severity"], "extreme", "#7F1D1D", "severe", "#DC2626", "moderate", "#EA580C", "#F59E0B"], "fill-opacity": 0.14 } });
      m.addLayer({ id: "hazard-line", type: "line", source: "hazards", paint: { "line-color": "#DC2626", "line-width": 1.2, "line-dasharray": ["case", ["==", ["get", "forecast"], 1], ["literal", [2, 2]], ["literal", [1, 0]]] as never } });
      m.addSource("assets", { type: "geojson", data: toFC(latest.current.assets, latest.current.layers, latest.current.colorBy, latest.current.riskOf) as never, cluster: true, clusterRadius: 40, clusterMaxZoom: 9 });
      m.addLayer({ id: "clusters", type: "circle", source: "assets", filter: ["has", "point_count"], paint: { "circle-color": "#10243B", "circle-opacity": 0.85, "circle-radius": ["step", ["get", "point_count"], 12, 10, 16, 50, 22], "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      m.on("mouseenter", "clusters", (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        m.getCanvas().style.cursor = "pointer";
        if (f) m.getCanvas().title = `${(f.properties as { point_count: number }).point_count} assets — click to expand`;
      });
      m.on("mouseleave", "clusters", () => { m.getCanvas().style.cursor = ""; m.getCanvas().title = ""; });
      // synthetic = hollow ring, observed = filled dot
      m.addLayer({ id: "pts-observed", type: "circle", source: "assets", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "synthetic"], 0]], paint: { "circle-color": ["get", "color"], "circle-radius": 6, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
      m.addLayer({ id: "pts-synthetic", type: "circle", source: "assets", filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "synthetic"], 1]], paint: { "circle-color": "#fff", "circle-opacity": 0.9, "circle-radius": 5.5, "circle-stroke-color": ["get", "color"], "circle-stroke-width": 2.5 } });
      for (const layer of ["pts-observed", "pts-synthetic"]) {
        m.on("click", layer, (e: MapLayerMouseEvent) => {
          const f = e.features?.[0];
          if (!f) return;
          const p = f.properties as { id: string; name: string; type: string; cls: string };
          new maplibregl.Popup({ closeButton: true, offset: 8 }).setLngLat(e.lngLat).setHTML(`<strong>${escapeHtml(p.name)}</strong><br/><span style="font-size:11px">${escapeHtml(p.type.replace(/_/g, " "))} · ${escapeHtml(p.cls)}${p.cls === "simulated" ? " (synthetic location)" : ""}</span>`).addTo(m);
          latest.current.onSelect?.(p.id);
        });
        m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
      }
      m.on("click", "clusters", async (e: MapLayerMouseEvent) => {
        const f = m.queryRenderedFeatures(e.point, { layers: ["clusters"] })[0];
        if (!f) return;
        const src = m.getSource("assets") as GeoJSONSource;
        const zoom = await src.getClusterExpansionZoom((f.properties as { cluster_id: number }).cluster_id);
        m.easeTo({ center: (f.geometry as unknown as { coordinates: [number, number] }).coordinates, zoom });
      });
      // shift+drag box select is native; we expose "select visible area" via button in page.
      ready.current = true;
      sync();
    });
    map.current = m;
    return () => { ready.current = false; m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  function sync() {
    const m = map.current;
    if (!m || !ready.current) return;
    const L = latest.current;
    (m.getSource("assets") as GeoJSONSource | undefined)?.setData(toFC(L.assets, L.layers, L.colorBy, L.riskOf) as never);
    (m.getSource("hazards") as GeoJSONSource | undefined)?.setData(hazardFC(L.layers.weather ? L.hazards : []) as never);
  }

  useEffect(sync, [assets, hazards, layers, colorBy, riskOf]);

  useEffect(() => {
    if (focusBounds && map.current) map.current.fitBounds([[focusBounds[0], focusBounds[1]], [focusBounds[2], focusBounds[3]]], { padding: 30, duration: 600 });
  }, [focusBounds]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full rounded-lg" aria-label="Infrastructure map of synthetic and observed asset locations. A table alternative is available below." role="region" />
      {onAreaSelect && (
        <button type="button" className="absolute bottom-3 left-3 rounded-md border border-line bg-card px-2.5 py-1.5 text-xs font-medium shadow hover:bg-subtle"
          onClick={() => { const b = map.current?.getBounds(); if (b) latest.current.onAreaSelect?.([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]); }}>
          Select visible area
        </button>
      )}
    </div>
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
