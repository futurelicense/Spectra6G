import { LayoutDashboard, Server, Layers, BrainCircuit, Target, PlayCircle, FileText, Settings, LifeBuoy, type LucideIcon } from "lucide-react";

export const NAV_GROUPS = ["Explore", "Research", "Output", "System"] as const;

export interface NavItem { moduleId: string; label: string; route: string; group: (typeof NAV_GROUPS)[number]; icon: LucideIcon; hint: string }

/** Eight sections following the research loop: assets → forecast → optimize → simulate → report. */
export const NAV_ITEMS: NavItem[] = [
  { moduleId: "", label: "Overview", route: "/dashboard", group: "Explore", icon: LayoutDashboard, hint: "Indices, alerts and map" },
  { moduleId: "", label: "Assets", route: "/assets", group: "Explore", icon: Server, hint: "Registry and authorizations" },
  { moduleId: "", label: "Domains", route: "/domains", group: "Explore", icon: Layers, hint: "Spectrum, network, energy, resilience, hazards" },
  { moduleId: "", label: "Forecast", route: "/forecast", group: "Research", icon: BrainCircuit, hint: "Forecasts and backtests" },
  { moduleId: "", label: "Optimize", route: "/optimization", group: "Research", icon: Target, hint: "Search configurations under constraints" },
  { moduleId: "", label: "Simulate", route: "/simulate", group: "Research", icon: PlayCircle, hint: "Scenarios, runs and comparison" },
  { moduleId: "", label: "Reports", route: "/reports", group: "Output", icon: FileText, hint: "Exports with provenance" },
  { moduleId: "", label: "Settings", route: "/settings", group: "System", icon: Settings, hint: "Data, models, backup, activity" },
  { moduleId: "", label: "Help", route: "/help", group: "System", icon: LifeBuoy, hint: "Guide, methodology, feedback" },
];

export const ASSET_TYPE_LABELS: Record<string, string> = {
  macro_base_station: "Macro base station", small_cell: "Small cell", experimental_node: "Experimental node", edge_node: "Edge node",
  data_center: "Data center", backhaul: "Backhaul", renewable_system: "Renewable system", backup_power: "Backup power",
};
