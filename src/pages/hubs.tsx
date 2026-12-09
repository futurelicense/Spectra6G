/** Combined pages: each groups former modules as sections. Old routes redirect here (see main.tsx). */
import { lazy } from "react";
import { Hub } from "@/components/layout/Hub";

const L = (f: () => Promise<{ default: React.ComponentType }>) => lazy(f);
const M01 = L(() => import("./M01Dashboard"));
const M02 = L(() => import("./M02Infrastructure"));
const M03 = L(() => import("./M03Assets"));
const M04 = L(() => import("./M04Spectrum"));
const M05 = L(() => import("./M05Interference"));
const M07 = L(() => import("./M07Energy"));
const M08 = L(() => import("./M08Renewable"));
const M09 = L(() => import("./M09Network"));
const M10 = L(() => import("./M10Resilience"));
const M11 = L(() => import("./M11Environment"));
const M12 = L(() => import("./M12Prediction"));
const M14 = L(() => import("./M14Scenarios"));
const M15 = L(() => import("./M15Simulation"));
const M16 = L(() => import("./M16Comparison"));
const M17 = L(() => import("./M17Validation"));
const M18 = L(() => import("./M18Regulatory"));
const Methodology = L(() => import("./Methodology"));
const Documentation = L(() => import("./Documentation"));
const Feedback = L(() => import("./Feedback"));

export function OverviewHub() {
  return <Hub title="Overview" description="Portfolio indices, alerts and the national infrastructure map. All figures carry their data classification." views={[
    { id: "summary", label: "Summary", C: M01, tabs: ["overview", "metric-detail"] },
    { id: "explorer", label: "Map", C: M02, tabs: ["map", "regional-detail"] },
  ]} />;
}

export function AssetsHub() {
  return <Hub title="Assets" description="Infrastructure registry and spectrum authorization records. Imported and edited records keep their source classification." views={[
    { id: "assets", label: "Registry", C: M03, tabs: ["registry", "asset-detail", "asset-editor"] },
    { id: "authorizations", label: "Authorizations", C: M18, tabs: ["records", "assessment"] },
  ]} />;
}

export function DomainsHub() {
  return <Hub title="Domains" description="Spectrum, network, energy and resilience views of the same asset portfolio. Forecasts run in the Forecast page." views={[
    { id: "spectrum", label: "Spectrum", C: M04, tabs: ["allocation-records"] },
    { id: "interference", label: "Interference", C: M05 },
    { id: "network", label: "Network", C: M09, tabs: ["measurement-explorer", "congestion"] },
    { id: "energy", label: "Energy", C: M07, tabs: ["energy-profile"] },
    { id: "renewable", label: "Renewable", C: M08, tabs: ["renewable-workspace", "battery-simulation", "configuration-comparison"] },
    { id: "resilience", label: "Resilience", C: M10, tabs: ["continuity-assessment", "risk-thresholds"] },
    { id: "environment", label: "Hazards", C: M11 },
  ]} />;
}

export function ForecastHub() {
  return <Hub title="Forecast" description="Time-series forecasts and their backtests. Remote models run only through the server gateway with consent; otherwise explicit local statistical fallbacks are used and labeled." views={[
    { id: "lab", label: "Forecasts", C: M12, tabs: ["new-prediction", "prediction-detail", "model-registry", "history"] },
    { id: "validation", label: "Backtests", C: M17, tabs: ["backtest-setup", "results"] },
  ]} />;
}

export function SimulateHub() {
  return <Hub title="Simulate" description="Define stress scenarios, run baseline / stressed / optimized variants with shared random draws, and compare results." views={[
    { id: "scenarios", label: "Scenarios", C: M14, tabs: ["library", "scenario-editor"] },
    { id: "run", label: "Run", C: M15, tabs: ["setup", "run-results", "history"] },
    { id: "compare", label: "Compare", C: M16, tabs: ["comparison", "trade-off-detail"] },
  ]} />;
}

export function HelpHub() {
  return <Hub title="Help" description="How the platform works, the formulas it uses, and a way to send feedback." views={[
    { id: "documentation", label: "Guide", C: Documentation },
    { id: "methodology", label: "Methodology", C: Methodology },
    { id: "feedback", label: "Feedback", C: Feedback },
  ]} />;
}
