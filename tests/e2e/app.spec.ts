import { test, expect, type Page } from "@playwright/test";

const ROUTES = [
  "/dashboard", "/dashboard?view=explorer", "/assets", "/assets?view=authorizations",
  ...["spectrum", "interference", "network", "energy", "renewable", "resilience", "environment"].map((v) => `/domains?view=${v}`),
  "/forecast", "/forecast?view=validation", "/optimization", "/optimization?tab=candidate-evaluation", "/optimization?tab=sensitivity", "/optimization?tab=robustness", "/optimization?tab=overview",
  "/simulate", "/simulate?view=run", "/simulate?view=compare", "/reports", "/settings", "/settings?tab=data", "/settings?tab=models", "/settings?tab=activity",
];
const OLD_ROUTES: [string, RegExp][] = [["/spectrum", /\/domains\?view=spectrum/], ["/prediction?tab=history", /\/forecast\?tab=history/], ["/comparison", /\/simulate\?view=compare/], ["/regulatory", /\/assets\?view=authorizations/], ["/feedback", /\/help\?view=feedback/]];

async function launchDemo(page: Page) {
  await page.goto("/welcome");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/welcome");
  await page.getByRole("button", { name: /Launch demo/ }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function createScenario(page: Page, repetitions?: number) {
  await page.goto("/simulate");
  await page.getByRole("button", { name: /Create/ }).first().click();
  if (repetitions) await page.locator("#se-reps").fill(String(repetitions));
  await page.getByRole("button", { name: /^Save$/ }).click();
  await expect(page.getByText(/Scenario ".*" saved|Scenario invalid/).first()).toBeVisible();
  await expect(page.getByText(/Scenario invalid/)).toHaveCount(0);
  await expect(page).toHaveURL(/id=/);
}

test("T-015 every page and section renders without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  await launchDemo(page);
  for (const r of ROUTES) {
    await page.goto(r);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText(/Something went wrong|Unexpected Application Error/)).toHaveCount(0);
  }
  for (const r of ["/help", "/help?view=methodology", "/help?view=feedback", "/no-such-page"]) {
    await page.goto(r);
    await expect(page.getByText(/Help|Page not found/).first()).toBeVisible();
  }
  for (const [from, to] of OLD_ROUTES) {
    await page.goto(from);
    await expect(page).toHaveURL(to);
  }
  expect(errors).toEqual([]);
});

test("T-014 demo → local prediction → optimize → simulate → compare → export", async ({ page }) => {
  await launchDemo(page);

  // Local prediction (remote models are not configured; explicit local fallback)
  await page.goto("/forecast?tab=new-prediction&engine=SPE-01");
  const assetSel = page.getByRole("combobox", { name: "Asset" }).last();
  await assetSel.selectOption({ index: 1 });
  await page.getByRole("button", { name: /Run forecast/ }).click();
  await expect(page.getByText("Forecast (local statistical)").first()).toBeVisible();

  // Optimize
  await page.goto("/optimization");
  await page.getByRole("combobox", { name: "Baseline asset" }).selectOption({ index: 1 });
  await page.getByRole("tab", { name: "Run and results" }).click();
  await page.getByRole("button", { name: /Run optimization/ }).click();
  await expect(page.getByText(/Generated/).first()).toBeVisible({ timeout: 60_000 });

  // Simulate
  await createScenario(page);
  await page.goto("/simulate?view=run");
  await page.getByRole("button", { name: /Run simulation/ }).click();
  await expect(page.getByRole("button", { name: /Compare/ }).first()).toBeVisible({ timeout: 90_000 });

  // Compare
  await page.getByRole("button", { name: /Compare/ }).first().click();
  await expect(page).toHaveURL(/view=compare/);
  await expect(page.getByText(/Aligned KPI table/)).toBeVisible();

  // Export (JSON carries provenance)
  await page.getByRole("button", { name: /^Export$/ }).first().click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^JSON$/ }).click()]);
  const text = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString("utf8"));
  expect(text).toMatch(/simulated/);
});

test("T-018 local mode: stale registry pruned, one-click local forecast persists", async ({ page }) => {
  await launchDemo(page);
  // Simulate registry entries left in localStorage by an older version
  await page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith("spectra:v2:") && x.endsWith(":models"))!;
    const env = JSON.parse(localStorage.getItem(k)!);
    env.records.push({ id: "custom-interference", repository: null, task: "classification", deployment: "custom", enabled: false, status: "requires_training_and_deployment", revision: null });
    localStorage.setItem(k, JSON.stringify(env));
  });
  await page.goto("/settings?tab=models");
  await expect(page.getByText(/Local mode/).first()).toBeVisible();
  await expect(page.getByText("custom-interference")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Default model" })).toHaveValue("local-seasonal-naive");

  await page.goto("/forecast?tab=new-prediction&engine=SPE-01");
  await page.getByRole("button", { name: /Run forecast/ }).click();
  await expect(page.getByText("Forecast (local statistical)").first()).toBeVisible();
  await page.reload();
  await page.goto("/forecast?tab=history");
  await expect(page.getByRole("cell", { name: "local statistical" }).first()).toBeVisible();
});

function wifiCsv(hours: number, skip: number[]): string {
  const lines = ["timestamp,interface,bssid,ssid,freq_mhz,signal_dbm,channel_util_255,station_count,connected,gateway_rtt_ms,gateway_loss_percent"];
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  for (let h = 0; h < hours; h++) {
    if (skip.includes(h)) continue;
    const ts = new Date(t0 + h * 3600e3).toISOString();
    lines.push(`${ts},wlan0,aa:bb:cc:00:00:01,TestNet,2437,-50,${Math.round(100 + 80 * Math.sin(h / 4))},4,1,2.5,0`);
    lines.push(`${ts},wlan0,aa:bb:cc:00:00:02,OtherNet,2442,-72,40,2,0,,`);
  }
  return lines.join("\n");
}

test("T-019 Wi-Fi proxy import feeds assets, interference and forecasts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  await launchDemo(page);
  const script = await page.request.get("/tools/wifi-collector.sh");
  expect(await script.text()).toMatch(/SPECTRA-6G Wi-Fi collector/);

  // Select Live · Wi-Fi in the header: with no Wi-Fi data yet, pages say so and hide demo assets
  await page.getByRole("combobox", { name: "Data mode" }).selectOption("live");
  await expect(page.getByText("Wi-Fi proxy — not 6G")).toBeVisible();
  await page.goto("/assets");
  await expect(page.getByText(/Live · Wi-Fi mode has no data yet/)).toBeVisible();
  await expect(page.getByText("San Antonio BESS 001")).toHaveCount(0);
  await page.getByRole("link", { name: "Connect Wi-Fi" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=data/);
  await page.getByText(/Or import a collector CSV/).click();
  await page.getByLabel("Wi-Fi collector CSV").setInputFiles({ name: "wifi-scans.csv", mimeType: "text/csv", buffer: Buffer.from(wifiCsv(60, [3])) });
  await page.locator("#wf-lat").fill("40.7128");
  await page.locator("#wf-lon").fill("-74.006");
  await expect(page.getByText("56 h")).toBeVisible();
  await page.getByRole("button", { name: /Import 2 access points/ }).click();
  await expect(page.getByText(/Imported 2 access points/)).toBeVisible();

  await page.goto("/assets");
  await expect(page.getByText(/· 2\.4 GHz ch 6/).first()).toBeVisible();
  await expect(page.getByText(/has no data yet/)).toHaveCount(0);
  await expect(page.getByText("San Antonio BESS 001")).toHaveCount(0);
  await expect(page.getByText("TestNet")).toHaveCount(0);

  for (const r of ["/dashboard", "/dashboard?view=explorer", "/domains?view=spectrum", "/domains?view=interference", "/domains?view=network", "/domains?view=resilience", "/optimization", "/simulate"]) {
    await page.goto(r);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText(/Something went wrong|Unexpected Application Error/)).toHaveCount(0);
  }

  await page.goto("/forecast?tab=new-prediction&engine=SPE-01");
  const sel = page.getByRole("combobox", { name: "Asset" }).last();
  const value = await sel.locator("option", { hasText: "2.4 GHz ch 6" }).getAttribute("value");
  await sel.selectOption(value!);
  await page.getByRole("button", { name: /Run forecast/ }).click();
  await expect(page.getByText("Forecast (local statistical)").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("T-020 connect to this computer's Wi-Fi through the bridge", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  await launchDemo(page);
  await page.goto("/settings?tab=data");
  await expect(page.getByText("Connected network:")).toBeVisible();
  await expect(page.getByText("FixtureNet")).toBeVisible();
  await page.locator("#wf-lat").fill("40.7128");
  await page.locator("#wf-lon").fill("-74.006");
  await page.getByRole("button", { name: /Connect and switch to Live · Wi-Fi/ }).click();
  await expect(page.getByText(/Connected to this computer's Wi-Fi/).first()).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Data mode" })).toHaveValue("live");
  await expect(page.getByText(/Wi-Fi live · (just now|\d+ min ago)/)).toBeVisible({ timeout: 40_000 });
  // The page that was open while data arrived must still be standing
  await expect(page.getByRole("heading", { name: "Connect to this computer's Wi-Fi" })).toBeVisible();
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);

  await page.goto("/assets");
  await expect(page.getByText(/2\.4 GHz ch 9/).first()).toBeVisible();
  await expect(page.getByText(/5 GHz ch 56/).first()).toBeVisible();
  await expect(page.getByText("FixtureNet")).toHaveCount(0);
  await expect(page.getByText(/has no data yet/)).toHaveCount(0);

  // The analysis pages pick the synced Wi-Fi data up
  await page.goto("/dashboard");
  await expect(page.getByText(/over 4 assets with hourly history/)).toBeVisible();
  await expect(page.getByText("No historical records in range")).toHaveCount(0);
  await page.goto("/domains?view=spectrum");
  await page.locator("#s-band").selectOption("wifi5");
  await expect(page.getByText(/No radio assets/)).toHaveCount(0);
  await page.goto("/domains?view=interference");
  await expect(page.getByText(/2 radio assets in band/)).toBeVisible();
  await page.goto("/domains?view=network");
  await expect(page.getByText("Daily availability")).toBeVisible();
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);

  await page.goto("/settings?tab=data");
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByRole("button", { name: /^Connect/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("T-016 reload preserves saved results", async ({ page }) => {
  await launchDemo(page);
  await createScenario(page);
  await page.goto("/simulate?view=run");
  await page.getByRole("button", { name: /Run simulation/ }).click();
  await expect(page.getByRole("button", { name: /Compare/ }).first()).toBeVisible({ timeout: 90_000 });
  await page.reload();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByRole("table", { name: /Simulation history/ }).getByText("completed").first()).toBeVisible();
  await page.goto("/simulate");
  await expect(page.getByRole("table").first().getByRole("button", { name: /Run/ }).first()).toBeVisible();
});

test("T-017 cancel simulation without marking completed", async ({ page }) => {
  await launchDemo(page);
  await createScenario(page, 25);
  await page.goto("/simulate?view=run");
  await page.getByRole("button", { name: /Run simulation/ }).click();
  await page.getByRole("button", { name: /^Cancel$/ }).click();
  await expect(page.getByText(/recorded as cancelled/)).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  const table = page.getByRole("table", { name: /Simulation history/ });
  await expect(table.getByText("cancelled").first()).toBeVisible();
  await expect(table.getByText("completed")).toHaveCount(0);
});
