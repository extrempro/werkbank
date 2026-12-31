import { getJson } from "../api";

export interface Outage {
  title: string;
  link: string;
  since: string | null;
}

/** Ein angebundenes System auf der Startseite (`GET /api/start/systems`). */
export interface SystemRow {
  name: string;
  link: string;
  state: "bad" | "todo" | "ok";
  text: string;
  note: string | null;
  /** Stand der Daten */
  at: string | null;
  outages: Outage[];
}

export interface Systems {
  systems: SystemRow[];
  /** Ein System ließ sich nicht auswerten und fehlt */
  incomplete: boolean;
}

/** Systeme, die die Person sehen darf, das Schlimmste zuerst. */
export async function fetchSystems(): Promise<Systems> {
  const data = await getJson<{ systems?: unknown; incomplete?: unknown }>("/api/start/systems");
  if (!Array.isArray(data.systems)) {
    throw new Error("Unerwartete Antwort");
  }
  return { systems: data.systems as SystemRow[], incomplete: data.incomplete === true };
}
