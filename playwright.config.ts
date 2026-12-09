import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4173", trace: "retain-on-failure", acceptDownloads: true },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The Wi-Fi bridge reads a fixture instead of this machine's real Wi-Fi during tests.
  webServer: { command: "npm run build && npx vite preview --port 4173 --strictPort", url: "http://localhost:4173", reuseExistingServer: true, timeout: 180_000, env: { SPECTRA_WIFI_FIXTURE: "tests/fixtures/wifi", SPECTRA_WIFI_FILE: "test-results/wifi-bridge/wifi-scans.csv" } },
});
