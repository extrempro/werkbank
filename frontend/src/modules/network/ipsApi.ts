import type { Behind } from "./behindApi";
import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { SiteOption } from "../../components/SiteTag";
import { NETZ_IPS_PATH } from "../../navigation";
import type { DepartmentBulk, ZoneContract } from "./api";
import type { DepartmentRef, DeviceRef, Ref } from "./subnetsApi";

const BASE = "/api/netz";

export type Purpose = "nat" | "dienst" | "gateway" | "vpn" | "mail" | "reserviert" | "sonstiges";

export const PURPOSES: Purpose[] = [
  "nat",
  "dienst",
  "gateway",
  "vpn",
  "mail",
  "reserviert",
  "sonstiges",
];

/** Sortierung der eingetragenen Adressen */
export type IpSort = "adresse" | "zweck" | "eingetragen";

export interface IpDns {
  names: string[];
  via_cname: string[];
  ptr: string[];
  /** Gibt es in der Werkbank eine Reverse-Zone für die Adresse? */
  reverse_zone: boolean;
}

export interface FwUse {
  kind: "vip" | "ippool" | "interface";
  device: string;
  name: string;
  detail: string;
}

export interface IpFirewall {
  /** leer ohne Recht „FortiGate lesen“; dann nur `count` */
  uses: FwUse[];
  count: number;
}

export interface IpSoftware {
  id: number;
  name: string;
  /** Seite der Software nur mit Recht auf die Software */
  link: string | null;
}

export interface IpResponsible {
  role: string;
  name: string;
  oid: string | null;
  external: boolean;
  vacant: boolean;
  position: string;
}

export interface IpAddress {
  id: number;
  address: string;
  block_id: number;
  block: string;
  purpose: Purpose;
  service: string;
  target: string;
  note: string;
  device: DeviceRef | null;
  /** Gehört zu einem Rack-Gerät, das ohne Recht „Racks & Kabel“ nicht zu sehen ist */
  device_hidden: boolean;
  /** Gerät am Ziel im eigenen Netz, sonst das an der Adresse selbst */
  behind: Behind;
  dns: IpDns;
  firewall: IpFirewall;
  software: IpSoftware | null;
  /** Zuständige aus den Zuständigkeiten der Software; null ohne Recht */
  responsible: IpResponsible[] | null;
  responsible_link: string | null;
  hints: string[];
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface FreeUse {
  address: string;
  dns: IpDns;
  firewall: IpFirewall;
  hints: string[];
}

export interface IpBlock {
  id: number;
  cidr: string;
  version: number;
  label: string;
  provider: string;
  /** null: keinem Standort zugeordnet */
  site: Ref | null;
  /** Zuständige Abteilung; null bei älteren Blöcken, bis jemand eine wählt */
  department: DepartmentRef | null;
  contract: ZoneContract | null;
  note: string;
  usable: number;
  used: number;
  hints: number;
  /** Freie Bereiche zeigen (IPv4 bis 256 Adressen) */
  tiles: boolean;
  /** nicht eingetragene Adressen, die das DNS oder die Firewall nutzt */
  free_used: FreeUse[];
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface ExternalUse {
  key: string;
  name: string;
  address: string;
  zone: string;
  accepted: boolean;
  reason: string;
  accepted_by: string;
  accepted_by_oid: string | null;
  accepted_at: string | null;
}

export interface IpsData {
  /** Darf die Person Einzelheiten der Firewall sehen (FortiGate lesen)? */
  firewall_details: boolean;
  /** Stand des FortiGate-Abrufs; null ohne Abruf */
  firewall_at: string | null;
  blocks: IpBlock[];
  addresses: IpAddress[];
  external: ExternalUse[];
  purposes: Record<Purpose, string>;
  sites: SiteOption[];
  /** Zur Auswahl für „Zuständig“ */
  departments: DepartmentRef[];
  can_edit: boolean;
  can_pick_contract: boolean;
  can_pick_device: boolean;
}

export interface BlockInput {
  cidr: string;
  label: string;
  provider: string;
  contract_id: number | null;
  site_id: number | null;
  department_id: number | null;
  note: string;
}

export interface AddressInput {
  address: string;
  purpose: Purpose;
  service: string;
  target: string;
  software_id: number | null;
  rack_device_id: number | null;
  rack_port_id: number | null;
  /** Gerät beim Öffnen der Maske; hat es sich geändert, lehnt der Server ab */
  rack_device_before: number | null;
  note: string;
}

export interface IpHistory {
  at: string;
  action: "eingetragen" | "geaendert" | "freigegeben";
  changes: { feld: string; vorher: string; nachher: string }[];
  by: string;
  by_oid: string | null;
}

export function fetchIpHistory(address: string): Promise<IpHistory[]> {
  return getJson(`${BASE}/ip-verlauf?adresse=${encodeURIComponent(address)}`);
}

export function previewBlockBulk(body: DepartmentBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/ip-blocks/bulk/preview`, body);
}

export function applyBlockBulk(body: DepartmentBulk): Promise<BulkDone> {
  return postJson(`${BASE}/ip-blocks/bulk/apply`, body);
}

export function fetchSoftwareChoices(): Promise<{ id: number; name: string }[]> {
  return getJson(`${BASE}/choices/software`);
}

/** Seite der öffentlichen IPs mit dieser Adresse */
export const ipPath = (id: number) => `${NETZ_IPS_PATH}?auswahl=ip-${id}`;

export function fetchIps(): Promise<IpsData> {
  return getJson(`${BASE}/ips`);
}

export function createBlock(input: BlockInput): Promise<{ id: number }> {
  return postJson(`${BASE}/ip-blocks`, input);
}

export function updateBlock(id: number, input: BlockInput): Promise<{ id: number }> {
  return putJson(`${BASE}/ip-blocks/${id}`, input);
}

export function deleteBlock(id: number): Promise<{ adressen: number }> {
  return deleteJson(`${BASE}/ip-blocks/${id}`);
}

export function createAddress(input: AddressInput): Promise<{ id: number }> {
  return postJson(`${BASE}/ips`, input);
}

export function updateAddress(id: number, input: AddressInput): Promise<{ id: number }> {
  return putJson(`${BASE}/ips/${id}`, input);
}

export function deleteAddress(id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/ips/${id}`);
}

export function exportAddresses(ids: number[] | null): Promise<void> {
  return downloadFile(`${BASE}/ips/export`, { ids }, "oeffentliche-ips.xlsx");
}

export type AddressBulk =
  { ids: number[]; action: "zweck"; purpose: Purpose } | { ids: number[]; action: "loeschen" };

export function previewAddressBulk(body: AddressBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/ips/bulk/preview`, body);
}

export function applyAddressBulk(body: AddressBulk): Promise<BulkDone> {
  return postJson(`${BASE}/ips/bulk/apply`, body);
}

export function acceptExternal(key: string, reason: string): Promise<{ accepted: boolean }> {
  return postJson(`${BASE}/ips/extern/accept`, { key, reason });
}

export function reopenExternal(key: string): Promise<{ accepted: boolean }> {
  return postJson(`${BASE}/ips/extern/reopen`, { key });
}

/** Alle Adressen eines IPv4-Blocks (nur für die freien Bereiche, bis 256). */
export function ipv4Range(cidr: string): string[] {
  const [base, prefixText] = cidr.split("/");
  const prefix = Number(prefixText);
  const parts = (base ?? "").split(".").map(Number);
  if (parts.length !== 4 || !Number.isInteger(prefix) || prefix < 24 || prefix > 32) {
    return [];
  }
  const start =
    (((parts[0] ?? 0) << 24) |
      ((parts[1] ?? 0) << 16) |
      ((parts[2] ?? 0) << 8) |
      (parts[3] ?? 0)) >>>
    0;
  const count = 2 ** (32 - prefix);
  const out: string[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const value = (start + offset) >>> 0;
    out.push([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join("."));
  }
  return out;
}

/** Netz- und Broadcast-Adresse eines IPv4-Blocks (nicht bei /31 und /32). */
export function edgeLabel(cidr: string, address: string, all: string[]): string | null {
  const prefix = Number(cidr.split("/")[1]);
  if (prefix >= 31) {
    return null;
  }
  if (address === all[0]) {
    return "Netz";
  }
  if (address === all.at(-1)) {
    return "Broadcast";
  }
  return null;
}

/** Zum Sortieren: Adressen numerisch. */
export function addressKey(address: string): string {
  if (address.includes(":")) {
    return `6:${address}`;
  }
  return `4:${address
    .split(".")
    .map((part) => part.padStart(3, "0"))
    .join(".")}`;
}
