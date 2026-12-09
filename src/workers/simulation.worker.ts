/// <reference lib="webworker" />
import { runSimulation, type SimInput } from "../lib/simulation/engine";

type In = { type: "start"; input: SimInput } | { type: "cancel" };
let cancelled = false;
self.onmessage = (e: MessageEvent<In>) => {
  if (e.data.type === "cancel") { cancelled = true; return; }
  cancelled = false;
  try {
    const out = runSimulation(e.data.input, (done, total) => self.postMessage({ type: "progress", done, total }), () => cancelled);
    self.postMessage({ type: "result", output: out });
  } catch (err) {
    self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
