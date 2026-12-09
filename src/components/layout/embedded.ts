import { createContext, useContext } from "react";

/** True when a module page is rendered as a section of a combined page (Hub): it then drops its own container and title. */
export const EmbeddedContext = createContext(false);
export const useEmbedded = () => useContext(EmbeddedContext);

/** URL params for a fresh in-page state that keep the combined page's selected section. */
export function keepSection(sp: URLSearchParams, init?: Record<string, string>): URLSearchParams {
  const n = new URLSearchParams(init);
  const v = sp.get("view");
  if (v) n.set("view", v);
  return n;
}
