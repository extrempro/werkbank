import { getJson, postJson, putJson } from "./api";

/** Seite „Was ist passiert?“ */
export const CATCHUP_PATH = "/was-ist-passiert";
const BASE = "/api/catchup";

export type CatchupPeriod = "besuch" | "24h" | "7d" | "30d";
export type CatchupLevel = "braucht_dich" | "wichtig" | "info";

export const PERIODS: readonly { value: CatchupPeriod; label: string }[] = [
  { value: "besuch", label: "Seit letztem Besuch" },
  { value: "24h", label: "24 Stunden" },
  { value: "7d", label: "7 Tage" },
  { value: "30d", label: "30 Tage" },
];

export interface CatchupItem {
  title: string;
  /** Pfad in der Werkbank */
  link: string;
  at: string;
  read: boolean;
}

export interface CatchupEntry {
  kind: string;
  module: string;
  label: string;
  count: number;
  at: string;
  /** Höchstens zehn, die neuesten zuerst */
  items: CatchupItem[];
}

export interface CatchupGroup {
  level: CatchupLevel;
  label: string;
  count: number;
  entries: CatchupEntry[];
}

export interface ModuleCount {
  module: string;
  total: number;
  needs_you: number;
  important: number;
}

export interface Catchup {
  period: CatchupPeriod;
  since: string;
  total: number;
  levels: CatchupGroup[];
  modules: ModuleCount[];
}

/** Ein Eintrag im Klartext für die Startseite */
export interface CatchupHighlight {
  level: CatchupLevel;
  module: string;
  label: string;
  title: string;
  /** Pfad in der Werkbank */
  link: string;
  at: string;
}

export interface CatchupSummary {
  since: string;
  total: number;
  needs_you: number;
  important: number;
  modules: ModuleCount[];
  /** Höchstens fünf: erst „Braucht dich“, dann „Wichtig“ */
  highlights: CatchupHighlight[];
  /** Bereiche mit Einträgen „Zur Info“ */
  info_modules: string[];
}

export function fetchCatchup(period: CatchupPeriod | null, area: string): Promise<Catchup> {
  const params = new URLSearchParams();
  if (period) {
    params.set("period", period);
  }
  if (area) {
    params.set("bereich", area);
  }
  const query = params.toString();
  return getJson<Catchup>(query ? `${BASE}?${query}` : BASE);
}

/** Zählt den Besuch der Startseite und fasst zusammen, was seitdem passiert ist. */
export function fetchCatchupSummary(): Promise<CatchupSummary> {
  return getJson<CatchupSummary>(`${BASE}/summary`);
}

export function saveCatchupPeriod(period: CatchupPeriod): Promise<{ period: CatchupPeriod }> {
  return putJson(`${BASE}/period`, { period });
}

export function markCatchupSeen(): Promise<{ since: string }> {
  return postJson(`${BASE}/seen`);
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** „heute, 09:10“, „gestern, 17:42“, „Freitag, 17:42“ (bis sechs Tage), sonst „12. Nov., 17:42“. */
export function sinceText(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) {
    return "";
  }
  const time = then.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(then, now)) {
    return `heute, ${time}`;
  }
  if (sameDay(then, yesterday)) {
    return `gestern, ${time}`;
  }
  const days = (now.getTime() - then.getTime()) / 86_400_000;
  if (days < 6) {
    return `${then.toLocaleDateString("de-DE", { weekday: "long" })}, ${time}`;
  }
  return `${then.toLocaleDateString("de-DE", { day: "numeric", month: "short" })}, ${time}`;
}

/** „1 Neuigkeit“ / „3 Neuigkeiten“ */
export function newsText(count: number): string {
  return count === 1 ? "1 Neuigkeit" : `${count} Neuigkeiten`;
}
