# SPECTRA-6G Intelligence Platform v2.0

A research and advisory simulation platform for U.S. 6G spectrum, energy and resilience intelligence. It is built from the **SPECTRA-6G V2.0 Master Frontend Specification** (`docs/SPECTRA-6G_V2_Master_Frontend_Specification.json`). The spec's 20 modules are consolidated into eight pages that follow one research loop:

| Page | Route | Contains (spec modules) |
|---|---|---|
| Overview | `/dashboard` | Summary (M01), Map (M02) |
| Assets | `/assets` | Registry (M03), Authorizations (M18 records and assessment) |
| Domains | `/domains` | Spectrum (M04), Interference (M05), Network (M09), Energy (M07), Renewable (M08), Resilience (M10), Hazards (M11) |
| Forecast | `/forecast` | Forecasts (M12), Backtests (M17) |
| Optimize | `/optimization` | M13, plus robustness from M17 |
| Simulate | `/simulate` | Scenarios (M14), Run (M15), Compare (M16) |
| Reports | `/reports` | M19 |
| Settings | `/settings` | M20 in four sections |
| Help | `/help` | Guide, Methodology, Feedback |

Sections are selected with `?view=`; each section keeps its own `?tab=`. The old module routes (`/spectrum`, `/prediction`, `/scenarios`, …) redirect to the matching section and keep their query string.

**Removed in the consolidation (2026-12-08):**
- Adaptive Spectrum Management (M06), a second optimizer; use Optimize.
- The Regulatory constraint editor; constraints are edited in Optimize (Interference can still send a SINR limit there).
- Per-domain forecast tabs; all forecasts run in Forecast.
- The classification/regression engines (SPE-02, 04, 07, 09) and SPE-10, which could only report "no model". Domains shows labeled threshold checks for interference, congestion, failure and recovery instead.
- Forecast-lab overview, model comparison and feature explorer tabs.
- Provider integration cards, the "Sync" button, `/api/data/:provider`, `/api/integrations/status`, `/api/models/registry` and `/api/predict/batch`: none had a verified adapter or caller.

> **Not an operational network control system.** Nothing is sent to equipment. The platform does not certify legal compliance, and synthetic results never demonstrate real-world improvement.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173 → Welcome → "Launch demo"
npm test             # Vitest unit tests (formulas, engines, storage, reports, gateway)
npm run e2e          # Playwright T-014…T-017 (builds and serves on :4173)
npm run build        # Type-check and production build into dist/
```

The deterministic demo (seed 2048) works fully offline: it generates assets, hourly history, authorizations and hazards, and runs the local prediction fallbacks, optimization, simulation, comparison, validation and reports.

## Local mode (default)

The app is fully usable without the server gateway. Everything runs in the browser and is saved to `localStorage` under `spectra:v2:`:
- Forecasts use the local statistical models (seasonal naive by default, or moving average), labeled `local_statistical`.
- Optimization and simulation run in Web Workers.
- Records are imported or entered by hand; there are no provider sync buttons.

Remote models (Chronos-2, TimesFM, Granite) appear as optional and cannot be selected until the gateway reports them configured. On load, registry entries left by older versions (the `custom-*` classifiers) are removed from storage. The default model is set in Settings → Models.

## Wi-Fi proxy telemetry

There is no live 6G telemetry, so the app can use real Wi-Fi measurements as a stand-in. They are labeled "Wi-Fi proxy — not 6G measurements" in every asset and dataset, and are never presented as 6G.

**Data mode.** Choose **Live · Wi-Fi proxy** in the header's mode selector, or when creating a workspace.
- In this mode every page shows only Wi-Fi proxy assets, and the header shows a "Wi-Fi proxy — not 6G" badge.
- With no Wi-Fi data yet, each page shows a banner linking to the import.
- The stored value is still the spec's `live`. In this app, live data means the Wi-Fi collector.
- The other modes (Simulation, Uploaded, Hybrid) show all assets, as before.

**Connect (recommended).** In Settings → Data → Wi-Fi, enter your location and click **Connect**. This reads the computer's own Wi-Fi: the connected network and nearby access points.
- A browser cannot read Wi-Fi, so a small bridge does it (`tools/wifi-bridge/bridge.mjs`). It runs inside the app's server for `npm run dev` and `npm run preview`.
- For a deployed copy, run `npm run wifi-bridge` on the computer, which starts it on 127.0.0.1:8765. Add `--allow-origin https://your-app` so the deployed site can reach it.
- After Connect, the bridge scans on a timer (1, 5 or 15 min) and appends to `wifi-scans.csv`, which is git-ignored. It keeps going while the server runs, even with the tab closed.
- The app syncs new scans into localStorage every 30 s while in Live · Wi-Fi mode, and resumes collection after a server restart.
- The bridge runs fixed `iw`/`nmcli`/`ping` commands only. It answers this machine only, and rejects other websites (origins other than localhost and the allowed list).
- Linux only.

Some routers use one hardware address on both 2.4 and 5 GHz, so each radio is identified by hardware address plus band.

**Or import a CSV** (another computer, or offline):

1. **Collect.** On a Linux laptop, run `public/tools/wifi-collector.sh -o wifi-scans.csv`. The script can also be downloaded from Settings → Data.
   - It needs `iw`. It uses `nmcli` to trigger scans without root.
   - Every 5 minutes it appends nearby access points to the CSV: frequency, signal in dBm, channel use from the BSS Load element, and station count. It also records a gateway ping for the connected access point.
   - The CSV stays on the machine and is git-ignored.
2. **Import.** In Settings → Data → "Import Wi-Fi scans", choose the file and enter the collector's location. Each access point becomes an asset (`small_cell`, technology `Wi-Fi proxy (band)`), and an hourly dataset is saved to localStorage.
   - Network names and hardware addresses are hidden unless you choose to keep them.
   - Importing again merges with the earlier data. Asset IDs are a hash of the hardware address, so they stay the same.

| Field | Meaning | Class |
|---|---|---|
| `utilizationPercent` | Access point's advertised channel use (x/255). Null if not advertised | observed |
| `sinrDb` | Signal ÷ (overlapping access points + −95 dBm noise floor) | estimated |
| `availabilityPercent` | Share of the hour's scans in which the access point was visible | observed |
| `latencyMs` | Gateway ping, connected access point only | observed |
| `bandwidthMHz` (asset) | Channel width the access point advertises (HT/VHT operation). Null if none is advertised | observed |

**Where the data goes.** Each sync (or import) updates the assets and the hourly dataset, then re-checks the alert thresholds. Pages that use it:
- Overview: trend chart (peak utilization, visibility) and alerts.
- Spectrum and Interference: Wi-Fi bands labeled "proxy — not 6G".
- Network: latency, availability, and the daily availability chart.
- Assets and Forecast.

Composite indices (SEI, EEI, IRI, SPI) stay unavailable. They need throughput, power and resilience inputs that Wi-Fi scans don't provide, so they are never filled in.

Hours without scans are left as gaps. Forecasts use the latest run of at least 48 consecutive hours and say how many earlier points were left out. Spectrum demand (SPE-01) and service continuity (SPE-08) can run on this data.

**Limits:**
- It covers one site, from one laptop's point of view.
- All access points are placed at the collector's location.
- Channel width is recorded from HT/VHT elements only. Access points that only use 6 GHz (no HT/VHT) leave it empty, and files written before this change have no width.

## Architecture

| Layer | Choice |
|---|---|
| UI | React 19, TypeScript, Vite, React Router 7, Tailwind v4 |
| State | Zustand store over versioned `localStorage` envelopes (`spectra:v2:<collection>`, 3 MB budget, warning at 80 %) |
| Validation | Zod 4 schemas on every write, import and restore |
| Charts / maps | Recharts; Plotly for the Pareto frontier (lazy-loaded); MapLibre with bundled U.S. state polygons (no external tiles) |
| Compute | Web Workers for optimization and simulation; deterministic seeded PRNG (mulberry32) |
| Export | CSV and XLSX (formula-injection sanitized), JSON and PDF (jsPDF). Every export carries classifications, sources, assumptions, limitations and a timestamp. |
| Gateway | Vercel Functions in `api/`. Secrets are read from server environment variables only. |

### Data principles
- **Never invent data.** A missing value stays `null` with a stated reason, and is never treated as zero. Portfolio efficiencies are ratios of sums.
- **Classifications everywhere**: observed, estimated, simulated or predicted, shown on every chart, table and export.
- **Remote inference requires explicit consent.** Without a configured model, the result is an explicit, labeled local statistical fallback (when allowed) or is reported as unavailable. Classifier engines (SPE-02, 04, 07) and SPE-09 never output a probability without a trained model; they show labeled threshold assessments instead.

## Storage extensions (beyond the spec's collection list)

| Key | Purpose |
|---|---|
| `spectra:v2:constraints` | `ConstraintSet` records (workspace scope, user-controlled retention). M05 and M18 upsert a **"Working constraints"** set that M13 loads. Included in backups. |
| `preferences.scenarioScopes` | Map of scenario id → `{ regionId, bbox, assetTypes, optimizationId, candidateId, hazardId }`. The Scenario schema is strict, so scope is kept in the passthrough Preferences record (`src/lib/scenarioScope.ts`). |
| `preferences.alertThresholds`, `normalization`, `defaultModelId` | Settings → General and defaults, and Models. |

Scenarios are archived with a `"[archived] "` name prefix, because the schema has no archive status.

Imported time-series data (Settings → Data, storage and backup) are stored inline as `Dataset` records with `storageMode: "inline"`. The energy, renewable, network, prediction and validation views read them for non-demo assets. Intervals longer than 2 h are treated as gaps and are never integrated.

## Server gateway (`api/`)

| Route | Behaviour |
|---|---|
| `GET /api/health` | `{ ok, version, time }` |
| `GET /api/models/status` | Remote models are enabled only when `HF_TOKEN` and the model's endpoint variable are both set. Endpoint URLs and tokens are never returned. |
| `POST /api/predict/:engineId` | Forecasting engines only (SPE-01, 03, 05, 06, 08); 512 KB body limit; series 48–5000 points; horizon 1–168; at most 9 quantiles; 25 s upstream timeout. Answers 503 when not configured. Responses are checked against the contract below. |

If `SPECTRA_ACCESS_KEY` is set, every route requires the `x-spectra-access-key` header. Inject it at a fronting proxy; never ship it to the browser.

**Custom-handler contract** for HF endpoints (Chronos-2, TimesFM 2.5, Granite TTM):

```jsonc
// request
{ "inputs": { "target": [number], "timestamps": [iso] }, "parameters": { "prediction_length": 24, "quantile_levels": [0.1, 0.5, 0.9] } }
// response (exactly prediction_length points)
{ "forecast": [{ "timestamp": iso, "value": number, "quantiles": { "0.1": n, "0.5": n, "0.9": n } }], "modelRevision": "sha?" }
```

### Deploying to Vercel
1. Import the repository; `vercel.json` sets up the Vite build, the SPA rewrite (everything except `/api/` and `/assets/`) and security headers.
2. Set the variables from `.env.example` in Project → Settings → Environment Variables. Leave them empty to run without remote features: the UI then reports `not_configured` or `not_deployed`.
3. On a static host without functions, the gateway answers `not_deployed` and the app falls back to local computation.

## Limitations
- The demo fixture is synthetic. Its locations, engineering coefficients, failure probabilities and tariffs are research assumptions, not real sites or calibrated risk.
- No external data adapter (FCC ULS, EIA, PVWatts, NWS, USGS, FEMA, OpenCelliD) is verified in this release. Import data with documented sources instead.
- Optimization returns the best feasible *sampled* candidates, not guaranteed global optima.
- The saved normalization bounds are recorded for reports, but index computation uses the documented defaults in this version.
- Local storage is limited to about 3 MB. Export backups regularly.

## Testing
- **Unit** (`tests/unit`): formula registry and guards, optimization, simulation determinism, local forecasts, storage quota and validation, backup and restore, report assembly, CSV sanitization, and the gateway (allowlist, bounds, secret non-disclosure, upstream contract).
- **E2E** (`tests/e2e`):
  - T-014: full research loop and export.
  - T-015: every page and section renders, and old routes redirect.
  - T-018: local mode, including registry pruning and a one-click local forecast.
  - T-019: Wi-Fi import feeds assets, domains and forecasts.
  - T-020: connecting through the bridge. The test server's bridge reads a fixture from `tests/fixtures/wifi`, never real Wi-Fi.
  - T-016: reload persistence.
  - T-017: cancelled simulations are never marked completed.
