/** Shared helpers for the SPECTRA-6G server gateway (Vercel Functions, Web Request/Response API).
 *  Secrets are read from process.env here only and are never echoed in responses. */
export const VERSION = "2.0.0";

declare const process: { env: Record<string, string | undefined> };
export const env = (k: string): string | undefined => {
  const v = process.env[k];
  return v && v.trim() ? v.trim() : undefined;
};

export function rid(): string {
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const baseHeaders = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };

export function json(body: unknown, status = 200, requestId = rid()): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...baseHeaders, "x-request-id": requestId } });
}

export function error(status: number, code: string, message: string, retryable = false, requestId = rid()): Response {
  return json({ code, message, retryable, requestId, status }, status, requestId);
}

/** Optional deployment access key. When SPECTRA_ACCESS_KEY is set, every gateway call must carry it
 *  in x-spectra-access-key (inject it at a fronting proxy; never ship it in the browser bundle). */
export function checkAccess(req: Request, requestId: string): Response | null {
  const expected = env("SPECTRA_ACCESS_KEY");
  if (!expected) return null;
  const got = req.headers.get("x-spectra-access-key") ?? "";
  if (got.length !== expected.length) return error(401, "unauthorized", "Missing or invalid access key", false, requestId);
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0 ? null : error(401, "unauthorized", "Missing or invalid access key", false, requestId);
}

export const REMOTE_MODELS = [
  { id: "chronos-2", repository: "amazon/chronos-2", endpointEnv: "HF_ENDPOINT_CHRONOS_2", revisionEnv: "HF_REVISION_CHRONOS_2" },
  { id: "timesfm", repository: "google/timesfm-2.5-200m-transformers", endpointEnv: "HF_ENDPOINT_TIMESFM", revisionEnv: "HF_REVISION_TIMESFM" },
  { id: "granite", repository: "ibm-granite/granite-timeseries-ttm-r2", endpointEnv: "HF_ENDPOINT_GRANITE", revisionEnv: "HF_REVISION_GRANITE" },
] as const;
export const FORECAST_ENGINES = ["SPE-01", "SPE-03", "SPE-05", "SPE-06", "SPE-08"] as const;

export function modelStatuses() {
  const token = !!env("HF_TOKEN");
  return [
    ...REMOTE_MODELS.map((m) => {
      const endpoint = !!env(m.endpointEnv);
      const configured = token && endpoint;
      return { id: m.id, repository: m.repository, configured, enabled: configured, revision: env(m.revisionEnv) ?? null, status: configured ? "configured" : !token ? "not_configured" : "endpoint_missing" };
    }),
  ];
}

export async function readJsonBounded(req: Request, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; status: number; code: string; message: string }> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { ok: false, status: 413, code: "payload_too_large", message: `Request exceeds ${maxBytes} bytes` };
  const text = await req.text();
  if (text.length > maxBytes) return { ok: false, status: 413, code: "payload_too_large", message: `Request exceeds ${maxBytes} bytes` };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, code: "invalid_json", message: "Body is not valid JSON" };
  }
}
