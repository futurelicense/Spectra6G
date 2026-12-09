import { json, VERSION } from "./_lib";

export function GET(): Response {
  return json({ ok: true, version: VERSION, time: new Date().toISOString() });
}
