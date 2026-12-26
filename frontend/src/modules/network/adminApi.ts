import { deleteJson, getJson, postJson, putJson } from "../../api";

/** Verwaltung › Verbindungen › DNS-Abgleich */
export interface NetzDnsSettings {
  enabled: boolean;
  resolver: string;
  compare_ttl: boolean;
  resolvers: { id: string; name: string }[];
  /** Interne DNS-Server (IP-Adressen, höchstens zwei) */
  internal_servers: string[];
}

export interface NetzDnsUpdate {
  enabled: boolean;
  resolver: string;
  compare_ttl: boolean;
  internal_servers: string[];
}

export interface InternalTest {
  zone: string;
  servers: { server: string; ok: boolean; message: string }[];
}

export function testInternalServers(): Promise<InternalTest> {
  return postJson("/api/admin/settings/netz-dns/test-intern");
}

export function fetchNetzDnsSettings(): Promise<NetzDnsSettings> {
  return getJson("/api/admin/settings/netz-dns");
}

export function saveNetzDnsSettings(update: NetzDnsUpdate): Promise<NetzDnsSettings> {
  return putJson("/api/admin/settings/netz-dns", update);
}

/** Verwaltung › Verbindungen › NetBox (nur noch für die Übernahme der Zonen) */
export interface NetboxSettings {
  configured: boolean;
  url: string;
  token_set: boolean;
  token_storage_available: boolean;
  view_id: number | null;
  ca_set: boolean;
  imported_at: string | null;
}

export interface NetboxUpdate {
  url: string;
  /** undefined: unverändert; "": löschen */
  token?: string;
  view_id: number | null;
  ca_pem?: string;
}

export interface NetboxTest {
  version: string;
  dns_plugin: string | null;
  views: { id: number; name: string }[];
  zones: number;
  /** Listen für „Aus NetBox holen“, die der Token nicht lesen darf */
  missing: string[];
}

export interface NetboxImportZone {
  name: string;
  records: number;
  exists: boolean;
  unchecked: boolean;
}

export interface NetboxImport {
  zones: NetboxImportZone[];
  records: number;
  inactive: number;
  skipped: string[];
  accepted: number;
}

const NETBOX = "/api/admin/settings/netbox";

export function fetchNetboxSettings(): Promise<NetboxSettings> {
  return getJson(NETBOX);
}

export function saveNetboxSettings(update: NetboxUpdate): Promise<NetboxSettings> {
  return putJson(NETBOX, update);
}

export function testNetbox(): Promise<NetboxTest> {
  return postJson(`${NETBOX}/test`);
}

export function previewNetboxImport(): Promise<NetboxImport> {
  return postJson(`${NETBOX}/import/preview`);
}

export function applyNetboxImport(): Promise<NetboxImport> {
  return postJson(`${NETBOX}/import/apply`);
}

export function removeNetbox(): Promise<NetboxSettings> {
  return deleteJson(NETBOX);
}
