/** Client for the server-side gateway (Vercel Functions). Holds no secrets; all provider auth is server-side. */
import type { PredictionRequest } from "./schemas";

export interface GatewayError { code: string; message: string; retryable: boolean; requestId: string; status: number }

export class GatewayRequestError extends Error {
  constructor(public detail: GatewayError) {
    super(detail.message);
    this.name = "GatewayRequestError";
  }
}

const TIMEOUT_MS = 30_000;

async function call<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException("timeout", "TimeoutError")), TIMEOUT_MS);
  signal?.addEventListener("abort", () => ctrl.abort(signal.reason));
  let res: Response;
  try {
    res = await fetch(path, { ...init, signal: ctrl.signal, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  } catch (e) {
    clearTimeout(timer);
    const isTimeout = e instanceof DOMException && e.name === "TimeoutError";
    throw new GatewayRequestError({ code: isTimeout ? "timeout" : "network_unreachable", message: isTimeout ? "Gateway timed out" : "Gateway unreachable (offline, or no server functions deployed in this environment)", retryable: true, requestId: "", status: isTimeout ? 504 : 0 });
  }
  clearTimeout(timer);
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) {
    throw new GatewayRequestError({ code: "not_deployed", message: "Gateway route not available in this environment (no serverless functions running)", retryable: false, requestId: "", status: res.status === 200 ? 503 : res.status });
  }
  const body = await res.json();
  if (!res.ok) {
    throw new GatewayRequestError({ code: body?.code ?? "error", message: body?.message ?? `HTTP ${res.status}`, retryable: !!body?.retryable, requestId: body?.requestId ?? "", status: res.status });
  }
  return body as T;
}

export interface HealthResponse { ok: boolean; version: string; time: string }
export interface ModelStatus { id: string; configured: boolean; enabled: boolean; revision: string | null; status: string }

export const gateway = {
  health: () => call<HealthResponse>("/api/health"),
  modelsStatus: () => call<{ models: ModelStatus[] }>("/api/models/status"),
  predict: <T = unknown>(engineId: string, req: PredictionRequest, signal?: AbortSignal) =>
    call<T>(`/api/predict/${engineId}`, { method: "POST", body: JSON.stringify(req) }, signal),
};
