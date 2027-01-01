import type { Behind } from "./behindApi";
import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import { NETZ_DNS_PATH } from "../../navigation";
import type { DepartmentRef } from "./subnetsApi";

export type ZoneKind = "oeffentlich" | "intern";
export type ZoneCheck = "oeffentlich" | "intern" | "keine";
/** Stand eines Eintrags aus dem letzten Abgleich; „ohne_pruefung“ und „offen“ von der Werkbank */
export type RecordStatus =
  "ok" | "abweichend" | "fehlt" | "fehler" | "inaktiv" | "ohne_pruefung" | "uebernommen" | "offen";

export interface ZoneContract {
  id: number;
  /** leer: kein Leserecht im IT-Budget */
  title: string;
  link: string | null;
}

export interface Zone {
  id: number;
  name: string;
  kind: ZoneKind;
  check: ZoneCheck;
  provider: string;
  /** Zuständige Abteilung; null bei älteren Zonen, bis jemand eine wählt */
  department: DepartmentRef | null;
  contract: ZoneContract | null;
  default_ttl: number | null;
  note: string;
  records: number;
  problems: number;
  accepted: number;
  unchecked: number;
  /** Einträge, die stimmen */
  ok: number;
  /** Kennt der letzte Abgleich nicht: neu oder extern verwaltet */
  differing: number;
  kept: number;
  inactive: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface ZoneList {
  zones: Zone[];
  can_edit: boolean;
  /** Zur Auswahl für „Zuständig“ */
  departments: DepartmentRef[];
}

/** Mehrere DNS-Zonen oder öffentliche Blöcke einer Abteilung zuordnen */
export interface DepartmentBulk {
  ids: number[];
  action: "abteilung";
  value: number;
}

export interface DnsRecord {
  id: number;
  name: string;
  fqdn: string;
  type: string;
  value: string;
  ttl: number | null;
  active: boolean;
  checked: boolean;
  note: string;
  status: RecordStatus;
  accepted: boolean;
  key: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
  /** Gerät hinter dem Eintrag; null, wenn er auf keine bekannte Adresse zeigt */
  behind: Behind | null;
}

export interface ZoneDetail {
  zone: Zone;
  records: DnsRecord[];
  can_edit: boolean;
  types: string[];
  checked_types: string[];
  can_pick_contract: boolean;
  departments: DepartmentRef[];
}

export interface ZoneInput {
  name: string;
  kind: ZoneKind;
  check: ZoneCheck;
  provider: string;
  department_id: number | null;
  contract_id: number | null;
  default_ttl: number | null;
  note: string;
}

export interface RecordInput {
  name: string;
  type: string;
  value: string;
  ttl: number | null;
  active: boolean;
  checked: boolean;
  note: string;
}

export const KIND_LABELS: Record<ZoneKind, string> = {
  oeffentlich: "öffentlich",
  intern: "intern",
};

export const CHECK_LABELS: Record<ZoneCheck, string> = {
  oeffentlich: "öffentlicher Resolver",
  intern: "interne DNS-Server",
  keine: "ohne Prüfung",
};

export const RECORD_STATUS_LABELS: Record<RecordStatus, string> = {
  ok: "stimmt",
  abweichend: "abweichend",
  fehlt: "fehlt",
  fehler: "Fehler",
  inaktiv: "nicht aktiv",
  ohne_pruefung: "ohne Prüfung",
  uebernommen: "wird neu geprüft",
  offen: "noch nicht geprüft",
};

export const RECORD_STATUS_PILL: Record<RecordStatus, string> = {
  ok: "pill pill-ok",
  abweichend: "pill pill-bad",
  fehlt: "pill pill-bad",
  fehler: "pill pill-todo",
  inaktiv: "pill pill-neutral",
  ohne_pruefung: "pill pill-neutral",
  uebernommen: "pill pill-neutral",
  offen: "pill pill-neutral",
};

const BASE = "/api/netz";

export function zonePath(id: number): string {
  return `${NETZ_DNS_PATH}/${id}`;
}

/** Reiter „Abgleich“ einer Zone, auf Wunsch mit geöffnetem Eintrag (Schlüssel aus dem Abgleich) */
export function zoneCheckPath(id: number, key?: string): string {
  const row = key === undefined ? "" : `&auswahl=${encodeURIComponent(key)}`;
  return `${zonePath(id)}?reiter=abgleich${row}`;
}

/** Kennung der Zone aus der Adresse (/bestand/netz/dns/12), sonst null. */
export function parseZonePath(path: string): number | null {
  const match = /^\/bestand\/netz\/dns\/(\d{1,9})$/.exec(path);
  return match ? Number(match[1]) : null;
}

/** Netz zu einer Reverse-Zone: „113.0.203.in-addr.arpa“ gehört zu „203.0.113.0/24“ */
export function reverseNet(name: string): string | null {
  const found = /^((?:\d{1,3}\.){1,3})in-addr\.arpa$/.exec(name);
  if (!found?.[1]) {
    return null;
  }
  const parts = found[1].split(".").filter(Boolean).reverse();
  return `${[...parts, "0", "0", "0"].slice(0, 4).join(".")}/${parts.length * 8}`;
}

export function fetchZones(): Promise<ZoneList> {
  return getJson(`${BASE}/zones`);
}

export interface RecordHit {
  id: number;
  zone_id: number;
  fqdn: string;
  type: string;
  value: string;
  active: boolean;
}

export interface RecordHits {
  hits: RecordHit[];
  more: boolean;
}

/** Einzelne Einträge aus allen Zonen */
export function searchRecords(query: string): Promise<RecordHits> {
  return getJson(`${BASE}/records/suche?q=${encodeURIComponent(query)}`);
}

export function fetchZone(id: number): Promise<ZoneDetail> {
  return getJson(`${BASE}/zones/${id}`);
}

export function createZone(input: ZoneInput): Promise<Zone> {
  return postJson(`${BASE}/zones`, input);
}

export function updateZone(id: number, input: ZoneInput): Promise<Zone> {
  return putJson(`${BASE}/zones/${id}`, input);
}

export function deleteZone(id: number): Promise<{ records: number }> {
  return deleteJson(`${BASE}/zones/${id}`);
}

export function createRecord(zoneId: number, input: RecordInput): Promise<DnsRecord> {
  return postJson(`${BASE}/zones/${zoneId}/records`, input);
}

export function updateRecord(id: number, input: RecordInput): Promise<DnsRecord> {
  return putJson(`${BASE}/records/${id}`, input);
}

/** Fremde SPF-Einträge, auf die ein Eintrag verweist: Texte je Name, null ohne Antwort */
export interface SpfTexts {
  /** false: Der Server fragt für diesen Eintrag kein öffentliches DNS */
  available: boolean;
  texts: Record<string, string[] | null>;
}

export function fetchSpf(id: number): Promise<SpfTexts> {
  return getJson(`${BASE}/records/${id}/spf`);
}

export function deleteRecord(id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/records/${id}`);
}

export interface ZoneFileSample {
  name: string;
  type: string;
  value: string;
}

export interface ZoneFilePreview {
  read: number;
  new: number;
  same: number;
  removed: number;
  errors: string[];
  new_samples: ZoneFileSample[];
  removed_samples: ZoneFileSample[];
  origin_mismatch: string | null;
  default_ttl: number | null;
  /** Datei nicht ganz gelesen: Übernehmen gesperrt */
  incomplete: string | null;
}

export type ZoneFileMode = "ergaenzen" | "ersetzen";

export function previewZoneFile(
  zoneId: number,
  text: string,
  mode: ZoneFileMode,
): Promise<ZoneFilePreview> {
  return postJson(`${BASE}/zones/${zoneId}/import/preview`, { text, mode });
}

export function applyZoneFile(
  zoneId: number,
  text: string,
  mode: ZoneFileMode,
): Promise<ZoneFilePreview> {
  return postJson(`${BASE}/zones/${zoneId}/import/apply`, { text, mode });
}

/** Zonendatei herunterladen (GET, Dateiname vom Server). */
export function zoneFileUrl(zoneId: number): string {
  return `${BASE}/zones/${zoneId}/zonefile`;
}

export function previewZoneBulk(body: DepartmentBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/zones/bulk/preview`, body);
}

export function applyZoneBulk(body: DepartmentBulk): Promise<BulkDone> {
  return postJson(`${BASE}/zones/bulk/apply`, body);
}

export function exportZones(ids: number[] | null): Promise<void> {
  return downloadFile(`${BASE}/zones/export`, { ids }, "dns-zonen.xlsx");
}

export function exportRecords(zone: Zone, ids: number[] | null): Promise<void> {
  return downloadFile(`${BASE}/zones/${zone.id}/export`, { ids }, `dns-${zone.name}.xlsx`);
}

export type RecordBulk =
  | { ids: number[]; action: "ttl"; ttl: number | null }
  | { ids: number[]; action: "pruefung" | "aktiv"; on: boolean }
  | { ids: number[]; action: "loeschen" };

export function previewRecordBulk(body: RecordBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/records/bulk/preview`, body);
}

export function applyRecordBulk(body: RecordBulk): Promise<BulkDone> {
  return postJson(`${BASE}/records/bulk/apply`, body);
}

export interface ContractChoice {
  id: number;
  title: string;
}

export function fetchContractChoices(): Promise<ContractChoice[]> {
  return getJson(`${BASE}/choices/contracts`);
}

/** Name einer Zeile wie im DNS: „@“ ist die Zone selbst. */
export function shownName(record: DnsRecord): string {
  return record.name === "@" ? "@" : record.name;
}
