import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/shared/widgets";
import { DataTable } from "@/components/shared/core";
import { Callout, Card, KV } from "@/components/ui";
import { FORMULA_REGISTRY, NORMALIZATION_DEFAULTS, COMPUTATION_VERSION, DEFAULT_WEIGHTS } from "@/lib/compute/formulas";
import { OPTIMIZATION_VERSION, CANDIDATE_BUDGET, DECISION_VARIABLES } from "@/lib/optimization/engine";
import { ENGINEERING_DEFAULTS } from "@/lib/optimization/baseline";
import { SIMULATION_VERSION, SIM_LIMITS, TEMPLATES } from "@/lib/simulation/engine";
import { ENGINES } from "@/lib/prediction/engines";

export default function Methodology() {
  return (
    <PageContainer>
      <PageHeader title="Methodology" description={`Formulas, normalization, prediction, optimization and simulation methods used across the platform. Computation ${COMPUTATION_VERSION}.`} />
      <div className="space-y-5">
        <Callout tone="info" title="Principles">Missing inputs stay null with a reason and are never treated as zero. Portfolio efficiencies are ratios of sums. Every chart, table and export carries data classifications (observed, estimated, simulated, predicted). Synthetic results never demonstrate real-world improvement.</Callout>
        <Card title="Formula registry">
          <DataTable caption="Formulas" rows={FORMULA_REGISTRY.map((f) => ({ ...f }))} dense pageSize={20} columns={[{ key: "id", header: "ID" }, { key: "expression", header: "Expression", render: (f) => <span className="num text-xs">{f.expression}</span> }, { key: "unit", header: "Unit" }, { key: "guards", header: "Guards" }]} />
        </Card>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Normalization (NORM)">
            <KV cols={1} items={[
              ["Spectral efficiency", `${NORMALIZATION_DEFAULTS.spectrumEfficiency.lower}–${NORMALIZATION_DEFAULTS.spectrumEfficiency.upper} bit/s/Hz`],
              ["SINR", `${NORMALIZATION_DEFAULTS.sinr.lower}–${NORMALIZATION_DEFAULTS.sinr.upper} dB`],
              ["Energy efficiency", `${NORMALIZATION_DEFAULTS.energyEfficiency.lower}–${NORMALIZATION_DEFAULTS.energyEfficiency.upper} bit/J`],
              ["Energy intensity (W_n, lower is better)", `${NORMALIZATION_DEFAULTS.energyIntensity.lower}–${NORMALIZATION_DEFAULTS.energyIntensity.upper} kWh/GB`],
              ["Utilization desirability", `piecewise linear, ideal ${NORMALIZATION_DEFAULTS.utilizationDesirability.idealLow * 100}–${NORMALIZATION_DEFAULTS.utilizationDesirability.idealHigh * 100}%`],
              ["Recovery capability", `1 − recovery/${NORMALIZATION_DEFAULTS.recoveryCapability.targetMaximumHours} h, clipped`],
              ["Default weights", `S ${DEFAULT_WEIGHTS.spectrum} · E ${DEFAULT_WEIGHTS.energy} · R ${DEFAULT_WEIGHTS.resilience}`],
            ]} />
          </Card>
          <Card title="Prediction">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Order: validate series → remote model via gateway (only if enabled and consented) → cached result (same request hash, model revision and dataset hash) → explicit local fallback (if allowed) → unavailable.</li>
              <li>Local fallbacks: seasonal naive (24 h) and 24 h moving average; intervals from in-sample residual quantiles widened by √horizon. Labeled local_statistical, never Hugging Face.</li>
              <li>Interference, congestion, failure and recovery have no trained models, so no probabilities are produced; Domains shows labeled threshold checks instead.</li>
              <li>{ENGINES.length} engines: {ENGINES.map((e) => e.id).join(", ")}.</li>
            </ul>
          </Card>
          <Card title={`Optimization (${OPTIMIZATION_VERSION})`}>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Decision variables: {DECISION_VARIABLES.join(", ")}.</li>
              <li>Exhaustive grid when it fits the budget, otherwise seeded sampling (mulberry32), max {CANDIDATE_BUDGET} candidates; candidate 0 is the baseline.</li>
              <li>Hard constraints reject candidates; unknown authorization, SINR or demand make candidates unevaluable, never feasible.</li>
              <li>Pareto dominance: S ≥, E ≤, R ≥ with at least one strict. Score = wS·S − wE·E + wR·R; tie-break higher R, lower E, ID.</li>
              <li>Capacity = BW·η·log₂(1+SINR)·duty (Shannon with implementation efficiency); latency from an M/M/1 queue; availability improves by factor {ENGINEERING_DEFAULTS.redundancyUnavailabilityFactor} per redundancy unit.</li>
              <li>Engineering coefficients: PA efficiency {ENGINEERING_DEFAULTS.paEfficiency}, {ENGINEERING_DEFAULTS.sectors} sectors — {ENGINEERING_DEFAULTS.status.replace(/_/g, " ")}.</li>
            </ul>
          </Card>
          <Card title={`Simulation (${SIMULATION_VERSION})`}>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Baseline, stressed and optimized variants share identical exogenous seeds per repetition (derived from the scenario seed).</li>
              <li>Limits: {SIM_LIMITS.maxRepetitions} repetitions, {SIM_LIMITS.maxTimeSteps} time steps, {SIM_LIMITS.maxAssetStepEvaluations.toLocaleString()} asset-step evaluations.</li>
              <li>Battery charges from renewable surplus only, never below reserve; conservation residual is reported.</li>
              <li>Templates: {TEMPLATES.map((t) => `${t.id} ${t.name}`).join("; ")}.</li>
            </ul>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
