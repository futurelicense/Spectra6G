import { Link } from "react-router-dom";
import { PageContainer } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/shared/widgets";
import { Callout, Card } from "@/components/ui";
import { NAV_GROUPS, NAV_ITEMS } from "@/app/nav";

const GUIDES = [
  { t: "Getting started", b: "Follow the loop in the sidebar: Assets → Forecast → Optimize → Simulate → Reports. Launch the demo workspace from Welcome, or create a workspace (7-step wizard) and import assets as CSV/JSON/GeoJSON. All data stay in this browser (localStorage, 3 MB budget)." },
  { t: "Data classifications", b: "Observed (measured/official), estimated (derived or manual), simulated (synthetic or modeled), predicted (model output). Badges appear on every chart, table and export." },
  { t: "Predictions", b: "Remote Hugging Face models run only through the server gateway with explicit consent. Without configuration, explicit local statistical fallbacks are labeled, or the result is unavailable." },
  { t: "Optimize → simulate → compare", b: "Define ranges and constraints in Optimize, send the recommended candidate to a scenario, run it in Simulate, then compare variants in Simulate → Compare." },
  { t: "Reports and backup", b: "Build reports with provenance and limitations (PDF/CSV/XLSX/JSON). Export a full workspace backup from Settings and restore with conflict handling." },
  { t: "Server gateway", b: "Deploy to Vercel with the HF_* variables set on the server. The browser never stores secrets; without the gateway all remote features report not_deployed." },
];

export default function Documentation() {
  return (
    <PageContainer>
      <PageHeader title="Documentation" description="How to use SPECTRA-6G — a research and advisory simulation platform for U.S. 6G spectrum, energy and resilience intelligence." />
      <Callout tone="warning" className="mb-5">Not an operational network control system. Recommendations are simulated and never sent to equipment. Not legal compliance certification.</Callout>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{GUIDES.map((g) => <Card key={g.t} title={g.t}><p className="text-sm text-muted">{g.b}</p></Card>)}</div>
      <h2 className="mb-3 mt-8 text-lg font-semibold">Pages</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {NAV_GROUPS.map((g) => (
          <Card key={g} title={g}>
            <ul className="space-y-1 text-sm">{NAV_ITEMS.filter((i) => i.group === g).map((i) => <li key={i.route}><Link className="text-spectrum underline" to={i.route}>{i.label}</Link> <span className="text-muted">— {i.hint}</span></li>)}</ul>
          </Card>
        ))}
      </div>
      <p className="mt-6 text-sm"><Link className="text-spectrum underline" to="/help?view=methodology">Methodology and formulas →</Link></p>
    </PageContainer>
  );
}
