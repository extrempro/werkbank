import { downloadFile, getJson, postJson } from "../../api";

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
  /** Kein zuständiger Nameserver hat geantwortet: Alle TTLs sind geschätzt */
  ttl_estimated?: boolean;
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
  /** Server, der die TTL genau nennt; ohne ihn ist sie aus der Restzeit geschätzt */
  ttl_server?: string | null;
  /** Ziel, wenn der Name im DNS ein CNAME ist */
  cname?: string | null;
  /** Lässt sich der Stand aus dem DNS übernehmen? Wenn nicht, der Grund */
  can_adopt?: boolean;
  /** Kennzeichen des angezeigten Stands, geht beim Entscheiden mit zurück */
  stamp?: string;
  adopt_blocked?: string | null;
  /** Bewusst so gelassen (gilt, solange sich Status und Werte nicht ändern) */
  accepted?: boolean;
  accepted_reason?: string;
  accepted_by?: string;
  accepted_by_oid?: string | null;
  accepted_at?: string | null;
}

/** Ein in den letzten 24 Stunden entschiedener Eintrag */
export interface DnsDecided {
  key: string;
  fqdn: string;
  type: string;
  kind: "uebernommen" | "gelassen";
  /** Bei „uebernommen“: Ergebnis der Prüfung danach */
  state: "wartet" | "stimmt" | "weicht_ab" | null;
  result: AdoptResult | null;
  /** Bei „gelassen“ */
  reason: string;
  by: string;
  by_oid: string | null;
  at: string;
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
  decided?: DnsDecided[];
  history: DnsHistory[];
}

const BASE = "/api/netz/abgleich";

export function fetchDnsOverview(): Promise<DnsOverview> {
  return getJson(BASE);
}

export function runDnsCheckNow(): Promise<{ scheduled_at: string }> {
  return postJson(`${BASE}/run`);
}

/** Eintrag mit dem Stand, der gerade angezeigt wird */
const seen = (row: Pick<DnsRow, "key" | "stamp">) => ({ key: row.key, stamp: row.stamp });

/** Abweichung bewusst so lassen (Netz pflegen), mit Grund. */
export function acceptDnsRow(row: DnsRow, reason: string): Promise<{ accepted: boolean }> {
  return postJson(`${BASE}/accept`, { ...seen(row), reason });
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

/** Stand aus dem DNS als Soll übernehmen (Netz pflegen). */
export function adoptPublic(row: DnsRow, ttl: number | null): Promise<AdoptResult> {
  return postJson(`${BASE}/adopt`, { ...seen(row), ttl });
}

/** Höchstens so viele Einträge auf einmal (Server) */
export const BULK_MAX = 500;

export interface AdoptJob {
  row: DnsRow;
  ttl: number | null;
}

export interface CheckBulkResult {
  done: string[];
  skipped: { key: string; reason: string }[];
  recheck: boolean;
}

export function adoptMany(jobs: AdoptJob[]): Promise<CheckBulkResult> {
  return postJson(`${BASE}/adopt/bulk`, {
    items: jobs.map(({ row, ttl }) => ({ ...seen(row), ttl })),
  });
}

export function acceptMany(rows: DnsRow[], reason: string): Promise<CheckBulkResult> {
  return postJson(`${BASE}/accept/bulk`, { items: rows.map(seen), reason });
}

export function exportCheck(keys: string[]): Promise<void> {
  return downloadFile(`${BASE}/export`, { keys }, "dns-abgleich.xlsx");
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** Was sich beim Übernehmen in der Zone wirklich geändert hat. */
export function changeText(result: AdoptResult): string {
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
  return parts.length > 0
    ? `Übernommen: ${parts.join(", ")}.`
    : "In der Zone stand schon alles so wie im DNS.";
}

/** Rückmeldung nach einer Mehrfachaktion, z. B. „3 Einträge übernommen, 1 übersprungen: …“ */
export function bulkText(result: CheckBulkResult, verb: string): string {
  const done = `${count(result.done.length, "Eintrag", "Einträge")} ${verb}`;
  const first = result.skipped[0];
  if (!first) {
    return `${done}.`;
  }
  const reasons = result.skipped
    .slice(0, 3)
    .map((item) => `${item.key.replaceAll("|", " ")}: ${item.reason}`)
    .join(" ");
  const rest = result.skipped.length - 3;
  return `${done}, ${result.skipped.length} übersprungen. ${reasons}${rest > 0 ? ` + ${rest} weitere` : ""}`;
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
