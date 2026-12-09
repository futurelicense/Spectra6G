import { checkAccess, json, modelStatuses, rid } from "../_lib";

export function GET(req: Request): Response {
  const id = rid();
  const denied = checkAccess(req, id);
  if (denied) return denied;
  return json({ models: modelStatuses() }, 200, id);
}
