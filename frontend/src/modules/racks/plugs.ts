import type { Flow, Plug } from "./api";

/** Steckerformen am Gerät, wie der Server sie kennt */
export const PLUGS: Record<Exclude<Plug, "">, string> = {
  C13: "C13, Buchse bis 10 A",
  C19: "C19, Buchse bis 16 A",
  C14: "C14, Eingang bis 10 A",
  C20: "C20, Eingang bis 16 A",
  Schuko: "Schuko, Buchse",
};
/** In C13 und C19 steckt ein Verbraucher, in C14 und C20 die Zuleitung. */
export const FLOW_OF: Record<Plug, Flow> = {
  "": "",
  C13: "ausgang",
  C19: "ausgang",
  C14: "eingang",
  C20: "eingang",
  Schuko: "ausgang",
};
