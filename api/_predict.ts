/** Shared prediction logic: validation, allowlist and the Hugging Face custom-handler adapter. */
import { FORECAST_ENGINES, REMOTE_MODELS, env } from "./_lib";

export const MAX_BODY_BYTES = 512 * 1024;
export const MAX_SERIES = 5000;
export const UPSTREAM_TIMEOUT_MS = 25_000;

type Fail = { ok: false; status: number; code: string; message: string; retryable?: boolean };
interface Req { requestId: string; engineId: string; modelId: string; forecastHorizon: number; quantiles: number[]; series: { timestamps: string[]; values: number[] } }

export function validate(body: unknown, engineId: string): { ok: true; req: Req } | Fail {
  if (!(FORECAST_ENGINES as readonly string[]).includes(engineId)) return { ok: false, status: 404, code: "unknown_engine", message: `Engine ${engineId} is not on the allowlist` };
  const b = body as Partial<Req> & { schemaVersion?: string; engineId?: string };
  if (!b || typeof b !== "object" || b.schemaVersion !== "1.0") return { ok: false, status: 400, code: "invalid_request", message: "schemaVersion 1.0 required" };
  if (b.engineId !== engineId) return { ok: false, status: 400, code: "invalid_request", message: "engineId mismatch" };
  if (typeof b.requestId !== "string" || !b.requestId || typeof b.modelId !== "string") return { ok: false, status: 400, code: "invalid_request", message: "requestId and modelId required" };
  if (!Number.isInteger(b.forecastHorizon) || (b.forecastHorizon as number) < 1 || (b.forecastHorizon as number) > 168) return { ok: false, status: 400, code: "invalid_request", message: "forecastHorizon must be an integer 1–168" };
  if (!Array.isArray(b.quantiles) || b.quantiles.length > 9 || !b.quantiles.every((q) => typeof q === "number" && q >= 0 && q <= 1)) return { ok: false, status: 400, code: "invalid_request", message: "quantiles must be ≤ 9 numbers in [0,1]" };
  const s = b.series;
  if (!s || !Array.isArray(s.timestamps) || !Array.isArray(s.values) || s.timestamps.length !== s.values.length) return { ok: false, status: 400, code: "invalid_request", message: "series timestamps/values must be equal-length arrays" };
  if (s.values.length < 48 || s.values.length > MAX_SERIES) return { ok: false, status: 400, code: "invalid_request", message: `series length must be 48–${MAX_SERIES}` };
  if (!s.values.every((v) => typeof v === "number" && Number.isFinite(v))) return { ok: false, status: 400, code: "invalid_request", message: "series values must be finite numbers" };
  if (!s.timestamps.every((t) => typeof t === "string" && Number.isFinite(Date.parse(t)))) return { ok: false, status: 400, code: "invalid_request", message: "series timestamps must be ISO 8601" };
  return { ok: true, req: b as Req };
}

/** Calls a dedicated endpoint / custom handler. Contract (documented in README):
 *  POST { inputs: { target: number[], timestamps: string[] }, parameters: { prediction_length, quantile_levels } }
 *  → { forecast: [{ timestamp, value, quantiles: { "0.1": n, ... } }], modelRevision? } */
export async function runRemote(req: Req, signal?: AbortSignal): Promise<{ ok: true; forecast: unknown[]; modelRevision: string | null } | Fail> {
  const model = REMOTE_MODELS.find((m) => m.id === req.modelId);
  if (!model) return { ok: false, status: 400, code: "model_not_allowed", message: `Model ${req.modelId} is not on the allowlist` };
  const token = env("HF_TOKEN");
  const endpoint = env(model.endpointEnv);
  if (!token || !endpoint) return { ok: false, status: 503, code: "model_not_configured", message: `Model ${model.id} has no configured endpoint on this server` };
  if (!/^https:\/\//.test(endpoint)) return { ok: false, status: 503, code: "model_not_configured", message: "Configured endpoint must use https" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  signal?.addEventListener("abort", () => ctrl.abort());
  try {
    const res = await fetch(endpoint, {
      method: "POST", signal: ctrl.signal,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ inputs: { target: req.series.values, timestamps: req.series.timestamps }, parameters: { prediction_length: req.forecastHorizon, quantile_levels: req.quantiles } }),
    });
    if (res.status === 503) return { ok: false, status: 503, code: "upstream_loading", message: "Model endpoint is starting or scaled to zero; retry later", retryable: true };
    if (res.status === 429) return { ok: false, status: 429, code: "rate_limited", message: "Upstream rate limit", retryable: true };
    if (!res.ok) return { ok: false, status: 502, code: "upstream_error", message: `Upstream returned HTTP ${res.status}`, retryable: res.status >= 500 };
    const text = await res.text();
    if (text.length > 2_000_000) return { ok: false, status: 502, code: "invalid_upstream", message: "Upstream response too large" };
    const out = JSON.parse(text) as { forecast?: unknown; modelRevision?: unknown };
    if (!Array.isArray(out.forecast) || out.forecast.length !== req.forecastHorizon) return { ok: false, status: 502, code: "invalid_upstream", message: "Upstream response does not match the custom-handler contract" };
    const okPts = out.forecast.every((p) => { const x = p as { timestamp?: unknown; value?: unknown; quantiles?: unknown }; return typeof x.timestamp === "string" && typeof x.value === "number" && Number.isFinite(x.value) && typeof x.quantiles === "object" && x.quantiles !== null; });
    if (!okPts) return { ok: false, status: 502, code: "invalid_upstream", message: "Upstream forecast points are malformed" };
    const pinned = env(model.revisionEnv) ?? null;
    return { ok: true, forecast: out.forecast, modelRevision: typeof out.modelRevision === "string" ? out.modelRevision : pinned };
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return { ok: false, status: aborted ? 504 : 502, code: aborted ? "timeout" : "upstream_unreachable", message: aborted ? "Upstream timed out" : "Upstream unreachable", retryable: true };
  } finally {
    clearTimeout(timer);
  }
}
