import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GET as health } from "../../api/health";
import { GET as modelsStatus } from "../../api/models/status";
import { POST as predict } from "../../api/predict/[engineId]";

const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const KEYS = ["HF_TOKEN", "HF_ENDPOINT_CHRONOS_2", "HF_REVISION_CHRONOS_2", "SPECTRA_ACCESS_KEY", "EIA_API_KEY"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of KEYS) { saved[k] = ENV[k]; delete ENV[k]; } });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete ENV[k]; else ENV[k] = saved[k]; } vi.unstubAllGlobals(); });

function body(engineId = "SPE-01", n = 72, horizon = 24) {
  const t0 = Date.parse("2026-01-01T00:00:00Z");
  return { schemaVersion: "1.0", requestId: "r1", workspaceId: "w", engineId, modelId: "chronos-2", datasetId: "d", assetIds: ["a"], frequency: "hourly", forecastHorizon: horizon, target: "utilizationPercent", unit: "percent", quantiles: [0.1, 0.5, 0.9], series: { timestamps: Array.from({ length: n }, (_, i) => new Date(t0 + i * 3.6e6).toISOString()), values: Array.from({ length: n }, (_, i) => 50 + (i % 24)) } };
}
const post = (path: string, b: unknown, headers: Record<string, string> = {}) => new Request(`http://x${path}`, { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json", ...headers } });

describe("gateway", () => {
  it("health returns version without secrets", async () => {
    const r = health();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, version: "2.0.0" });
  });

  it("models report not_configured without env and never leak values", async () => {
    ENV.HF_ENDPOINT_CHRONOS_2 = "https://secret-endpoint.example";
    const text = await modelsStatus(new Request("http://x/api/models/status")).text();
    expect(text).not.toContain("secret-endpoint");
    const m = JSON.parse(text).models.find((x: { id: string }) => x.id === "chronos-2");
    expect(m).toMatchObject({ configured: false, enabled: false, status: "not_configured" });
  });

  it("access key is enforced when configured", async () => {
    ENV.SPECTRA_ACCESS_KEY = "k123";
    expect(modelsStatus(new Request("http://x/api/models/status")).status).toBe(401);
    expect(modelsStatus(new Request("http://x/api/models/status", { headers: { "x-spectra-access-key": "k123" } })).status).toBe(200);
  });

  it("rejects engines outside the forecasting allowlist", async () => {
    expect((await predict(post("/api/predict/SPE-99", body("SPE-99")))).status).toBe(404);
    expect((await predict(post("/api/predict/SPE-02", body("SPE-02")))).status).toBe(404);
  });

  it("validates bounds", async () => {
    expect((await predict(post("/api/predict/SPE-01", body("SPE-01", 10)))).status).toBe(400);
    expect((await predict(post("/api/predict/SPE-01", body("SPE-01", 72, 500)))).status).toBe(400);
    const big = new Request("http://x/api/predict/SPE-01", { method: "POST", body: "x".repeat(600 * 1024) });
    expect((await predict(big)).status).toBe(413);
  });

  it("returns 503 when the model is not configured (no fabricated forecast)", async () => {
    const r = await predict(post("/api/predict/SPE-01", body()));
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe("model_not_configured");
  });

  it("calls the configured endpoint and validates the contract", async () => {
    ENV.HF_TOKEN = "hf_x"; ENV.HF_ENDPOINT_CHRONOS_2 = "https://ep.example"; ENV.HF_REVISION_CHRONOS_2 = "abc123";
    const forecast = Array.from({ length: 24 }, (_, i) => ({ timestamp: new Date(Date.parse("2026-01-04T00:00:00Z") + i * 3.6e6).toISOString(), value: 50, quantiles: { "0.1": 40, "0.5": 50, "0.9": 60 } }));
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ forecast })));
    vi.stubGlobal("fetch", fetchMock);
    const r = await predict(post("/api/predict/SPE-01", body()));
    expect(r.status).toBe(200);
    const out = await r.json();
    expect(out.modelRevision).toBe("abc123");
    expect(out.forecast).toHaveLength(24);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((call[1].headers as Record<string, string>).authorization).toBe("Bearer hf_x");
    expect(JSON.stringify(out)).not.toContain("hf_x");

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ forecast: forecast.slice(0, 3) }))));
    expect((await predict(post("/api/predict/SPE-01", body()))).status).toBe(502);
  });

});
