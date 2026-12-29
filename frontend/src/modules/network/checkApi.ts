import { getJson, postJson } from "../../api";

/** „uebernommen“: Stand aus dem DNS übernommen, der nächste Lauf prüft neu */
export type DnsStatus = "ok" | "abweichend" | "fehlt" | "inaktiv" | "fehler" | "uebernommen";

export interface DnsRun {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: "ok" | "fehlgeschlagen";
  error: string | null;
  zones: number;
  records: number;
  queries: number;
  counts: Partial<Record<DnsStatus, number>>;
  /** Extern verwaltete Subdomains (NS-Delegation in der Zone), nicht geprüft */
  delegations: string[];
  /** Typen, die der Abgleich nicht abfragt, mit Anzahl */
  skipped_types: Record<string, number>;
}

export interface DnsRow {
  key: string;
  fqdn: string;
  type: string;
  zone: string;
  status: DnsStatus;
  /** Seit dem vorletzten Lauf als Problem hinzugekommen */
  new: boolean;
  /** Soll aus der Werkbank (aktive Einträge) */
  expected: string[];
  /** Soll, das gerade nicht aktiv ist */
  inactive: string[];
  public: string[];
  missing: string[];
  extra: string[];
  notes: string[];
  /** Zone und Eintrag in der Werkbank */
  link: string | null;
  /** „oeffentlich“ (Resolver) oder „intern“ (DNS-Server aus der Verwaltung) */
  source?: "oeffentlich" | "intern";
  /** Intern mit zwei Servern: abweichende Antwort des zweiten */
  second?: string[] | null;
  /** TTL im DNS (gemessen) und in der Zone, nur wenn sie abweicht, dazu ein Vorschlag */
  public_ttl?: number | null;
  zone_ttl?: number | null;
  suggested_ttl?: number | null;
  /** Ziel, wenn der Name im DNS ein CNAME ist */
  cname?: string | null;
  /** Lässt sich der Stand aus dem DNS übernehmen? Wenn nicht, der Grund */
  can_adopt?: boolean;
  adopt_blocked?: string | null;
  /** Bewusst so gelassen (gilt, solange sich Status und Werte nicht ändern) */
  accepted?: boolean;
  accepted_reason?: string;
  accepted_by?: string;
  accepted_by_oid?: string | null;
  accepted_at?: string | null;
}

export interface DnsHistory {
  started_at: string;
  status: "ok" | "fehlgeschlagen";
  counts: Partial<Record<DnsStatus, number>>;
}

export interface DnsOverview {
  enabled: boolean;
  interval_hours: number;
  last_run: DnsRun | null;
  result_run: DnsRun | null;
  next_run_at: string | null;
  rows: DnsRow[];
  history: DnsHistory[];
}

const BASE = "/api/netz/abgleich";

export function fetchDnsOverview(): Promise<DnsOverview> {
  return getJson(BASE);
}

export function runDnsCheckNow(): Promise<{ scheduled_at: string }> {
  return postJson(`${BASE}/run`);
}

/** Abweichung bewusst so lassen (Netz pflegen), mit Grund. */
export function acceptDnsRow(key: string, reason: string): Promise<{ accepted: boolean }> {
  return postJson(`${BASE}/accept`, { key, reason });
}

export function reopenDnsRow(key: string): Promise<{ accepted: boolean }> {
  return postJson(`${BASE}/reopen`, { key });
}

export interface AdoptResult {
  added: number;
  removed: number;
  deactivated: number;
  /** Einträge, bei denen „Im Abgleich prüfen“ wieder eingeschaltet wurde */
  rechecked: number;
  /** Neue TTL, wenn sie abwich */
  ttl: number | null;
  /** Ziel des CNAME, der dafür in die Zone kam */
  cname: string | null;
  /** Der nächste Abgleich ist vorgezogen (nein, wenn er ausgeschaltet ist) */
  recheck: boolean;
}

/** Öffentlichen Stand als Soll übernehmen (Netz pflegen). */
export function adoptPublic(key: string, ttl: number | null): Promise<AdoptResult> {
  return postJson(`${BASE}/adopt`, { key, ttl });
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** Rückmeldung nach dem Übernehmen: was sich in der Zone wirklich geändert hat. */
export function adoptSummary(result: AdoptResult): string {
  const parts = [
    result.added > 0 && `${count(result.added, "Wert", "Werte")} neu`,
    result.removed > 0 && `${count(result.removed, "Wert", "Werte")} entfernt`,
    result.deactivated > 0 &&
      `${count(result.deactivated, "Eintrag", "Einträge")} jetzt nicht aktiv`,
    result.cname && `CNAME auf ${result.cname} eingetragen`,
    result.ttl !== null && `TTL jetzt ${result.ttl} s`,
    result.rechecked > 0 &&
      `„Im Abgleich prüfen“ bei ${count(result.rechecked, "Eintrag", "Einträgen")} wieder eingeschaltet`,
  ].filter(Boolean);
  const changed =
    parts.length > 0
      ? `Übernommen: ${parts.join(", ")}.`
      : "In der Zone stand schon alles so wie im DNS.";
  const next = result.recheck
    ? "Der Eintrag wird neu geprüft."
    : "Der Abgleich ist ausgeschaltet; geprüft wird erst, wenn er wieder läuft.";
  return `${changed} ${next}`;
}

export const PROBLEM_STATUSES: readonly DnsStatus[] = ["abweichend", "fehlt", "fehler"];

export const STATUS_LABELS: Record<DnsStatus, string> = {
  ok: "in Ordnung",
  abweichend: "abweichend",
  fehlt: "fehlt öffentlich",
  inaktiv: "inaktiv",
  fehler: "Fehler",
  uebernommen: "wird neu geprüft",
};

/** Ansicht der Einträge: Gruppen oder ein einzelner Status. */
export type DnsView =
  "probleme" | "neu" | "alle" | "ok" | "abweichend" | "fehlt" | "fehler" | "gelassen";

/** Bewusst so gelassene Zeilen stehen nur unter „Bewusst so gelassen“ und „Alle“. */
function inView(row: DnsRow, view: DnsView): boolean {
  if (view === "alle") {
    return true;
  }
  if (view === "gelassen") {
    return Boolean(row.accepted);
  }
  if (row.accepted) {
    return false;
  }
  if (view === "probleme") {
    return PROBLEM_STATUSES.includes(row.status);
  }
  if (view === "neu") {
    return row.new;
  }
  return row.status === view;
}

const STATUS_VIEWS: readonly DnsView[] = ["ok", "abweichend", "fehlt", "fehler"];

/** Zeilen für die gewählte Ansicht und den Suchtext (Name, Zone, Typ, Werte). */
export function filterRows(rows: DnsRow[], view: DnsView, query: string): DnsRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (!inView(row, view)) {
      return false;
    }
    const text = [row.fqdn, row.zone, row.type, ...row.expected, ...row.public]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Zeilen nach Zone gruppiert, Zonen alphabetisch. */
export function groupByZone(rows: DnsRow[]): [string, DnsRow[]][] {
  const groups = new Map<string, DnsRow[]>();
  for (const row of rows) {
    groups.set(row.zone, [...(groups.get(row.zone) ?? []), row]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** Je Tag der letzte erfolgreiche Lauf, für das Diagramm (Tage in UTC). */
export function dailyHistory(
  history: DnsHistory[],
): { day: string; counts: DnsHistory["counts"] }[] {
  const byDay = new Map<string, DnsHistory["counts"]>();
  for (const run of history) {
    if (run.status === "ok") {
      byDay.set(run.started_at.slice(0, 10), run.counts);
    }
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, counts]) => ({ day, counts }));
}

/** Ansicht aus der Adresse (…?ansicht=neu); sonst Probleme. */
export function viewFromSearch(search: string): DnsView {
  const value = new URLSearchParams(search).get("ansicht");
  const views: readonly string[] = ["neu", "alle", "gelassen", ...STATUS_VIEWS];
  return value && views.includes(value) ? (value as DnsView) : "probleme";
}

/** Anzahl der Zeilen je Ansicht, für die Filter. */
export function viewCounts(rows: DnsRow[]): Record<DnsView, number> {
  const count = (view: DnsView) => rows.filter((row) => inView(row, view)).length;
  return {
    probleme: count("probleme"),
    neu: count("neu"),
    alle: rows.length,
    ok: count("ok"),
    abweichend: count("abweichend"),
    fehlt: count("fehlt"),
    fehler: count("fehler"),
    gelassen: count("gelassen"),
  };
}
