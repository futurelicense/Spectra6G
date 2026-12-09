import { checkAccess, error, json, readJsonBounded, rid } from "../_lib";
import { MAX_BODY_BYTES, runRemote, validate } from "../_predict";

export async function POST(req: Request): Promise<Response> {
  const id = rid();
  const denied = checkAccess(req, id);
  if (denied) return denied;
  const engineId = decodeURIComponent(new URL(req.url).pathname.split("/").pop() ?? "");
  const body = await readJsonBounded(req, MAX_BODY_BYTES);
  if (!body.ok) return error(body.status, body.code, body.message, false, id);
  const v = validate(body.value, engineId);
  if (!v.ok) return error(v.status, v.code, v.message, !!v.retryable, id);
  const r = await runRemote(v.req, req.signal);
  if (!r.ok) return error(r.status, r.code, r.message, !!r.retryable, id);
  return json({ requestId: v.req.requestId, engineId, modelId: v.req.modelId, modelRevision: r.modelRevision, forecast: r.forecast }, 200, id);
}
