import type { Behind } from "./behindApi";
import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { ComboItem, ComboResult } from "../../components/ComboField";
import type { SiteOption } from "../../components/SiteTag";
import { NETZ_SUBNETS_PATH } from "../../navigation";
import { ipPath, type IpDns } from "./ipsApi";
import type { OwnArea } from "./ownArea";
import type { ParentNet } from "./parentsApi";
import type { UsedRow } from "./usedApi";
import type { VlanChoice, VlanColored } from "./vlansApi";

const BASE = "/api/netz";

export interface Ref {
  id: number;
  name: string;
}

/** Übergeordnetes Netz, soweit es am Netz darin steht */
export interface ParentRef {
  id: number;
  cidr: string;
  name: string;
}

/** Abteilung mit Farbe und Kürzel für ihre Marke (components/DeptTag.tsx) */
export interface DepartmentRef extends Ref {
  color?: string;
  short?: string;
}

export interface SubnetResponsible {
  /** Zuständige Abteilung; null nur bei älteren Einträgen, an denen noch eine Stelle steht */
  department: DepartmentRef | null;
  /** Ältere Einträge: Nummer und Bezeichnung der Stelle */
  position: string;
  /** Person auf der Stelle; leer, wenn unbesetzt */
  name: string;
  oid: string | null;
  link: string | null;
}

export interface Subnet {
  id: number;
  /** Übergeordnete Netze, in denen es liegt, das größte zuerst */
  within: ParentRef[];
  cidr: string;
  version: number;
  name: string;
  vlan_ref: VlanColored | null;
  dhcp_from: string;
  dhcp_to: string;
  note: string;
  area: Ref | null;
  site: Ref | null;
  responsible: SubnetResponsible | null;
  usable: number;
  used: number;
  /** frei zum Vergeben, ohne DHCP-Bereich */
  free: number;
  hints: number;
  /** Nächste Adresse zum Vergeben; null, wenn keine frei ist */
  next_free: string | null;
  can_edit: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface PublicBlock {
  id: number;
  cidr: string;
  label: string;
  provider: string;
  /** null: keinem Standort zugeordnet */
  site: Ref | null;
  department: DepartmentRef | null;
  usable: number;
  used: number;
}

/** Adresse mit Hinweisen, zum Klären über der Liste */
export interface NetTodo {
  subnet_id: number;
  address: string;
  /** leer, wenn nicht eingetragen */
  name: string;
  registered: boolean;
  /** Netz- oder Broadcast-Adresse, lässt sich nicht vergeben */
  reserved: boolean;
  hints: string[];
}

export interface SubnetsData {
  subnets: Subnet[];
  /** Nur die ersten; `todo_total` zählt alle */
  todo: NetTodo[];
  todo_total: number;
  parents: ParentNet[];
  public: PublicBlock[];
  areas: Ref[];
  /** Bereiche, in die ich Netze legen darf */
  own_areas: OwnArea[];
  sites: SiteOption[];
  /** Zur Auswahl für „Zuständig“ */
  departments: Ref[];
  /** Zur Auswahl am Netz */
  vlans: VlanChoice[];
  without_area: boolean;
  can_create: boolean;
  can_manage: boolean;
  can_firewall: boolean;
}

export interface AddressHit {
  kind: "intern" | "oeffentlich";
  net_id: number;
  net: string;
  item_id: number | null;
  address: string;
  text: string;
}

export type HostKind = "vergeben" | "gateway" | "reserviert";
export const HOST_KINDS: HostKind[] = ["vergeben", "gateway", "reserviert"];

/** Rack-Gerät, dem eine Adresse gehört */
export interface DeviceRef {
  id: number;
  name: string;
  port_id: number | null;
  port: string;
  management: boolean;
}

export interface Host {
  id: number;
  address: string;
  name: string;
  kind: HostKind;
  /** frei gewählt, leer: keiner */
  purpose: string;
  note: string;
  device: DeviceRef | null;
  /** Gehört zu einem Rack-Gerät, das ohne Recht „Racks & Kabel“ nicht zu sehen ist */
  device_hidden: boolean;
  hardware: { id: number; label: string; link: string } | null;
  /** Ein Gerät ist verknüpft, aber ohne Recht im IT-Bestand nicht zu sehen */
  hardware_hidden: boolean;
  behind: Behind;
  in_dhcp: boolean;
  dns: IpDns;
  hints: string[];
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface SeenAddress {
  address: string;
  names: string[];
  hints: string[];
}

export interface SubnetDetail {
  subnet: Subnet;
  /** für die Marke, mit Kurzname und Farbe */
  site: SiteOption | null;
  hosts: Host[];
  /** nicht eingetragen, aber im DNS oder Monitoring */
  seen: SeenAddress[];
  /** Zum Übernehmen, dazu eingetragene Adressen, denen nur das Gerät fehlt */
  used: UsedRow[];
  /** Alle; `used` sind nur die ersten */
  used_total: number;
  next_free: string | null;
  tiles: boolean;
  kinds: Record<HostKind, string>;
  /** interne Zonen für einen Eintrag beim Vergeben; leer ohne Recht */
  dns_zones: Ref[];
  can_pick_hardware: boolean;
  can_pick_device: boolean;
}

export interface Placement {
  area_id: number | null;
  site_id: number | null;
  department_id: number | null;
}

export interface SubnetInput extends Placement {
  cidr: string;
  name: string;
  vlan_id: number | null;
  dhcp_from: string;
  dhcp_to: string;
  note: string;
}

export interface HostInput {
  address: string;
  name: string;
  kind: HostKind;
  hardware_id: number | null;
  rack_device_id: number | null;
  rack_port_id: number | null;
  /** Gerät beim Öffnen der Maske; hat es sich geändert, lehnt der Server ab */
  rack_device_before: number | null;
  purpose: string;
  note: string;
  dns: { zone_id: number; name: string } | null;
}

export interface NetHistory {
  at: string;
  action: string;
  changes: { feld: string; vorher: string; nachher: string }[];
  by: string;
  by_oid: string | null;
  /** Vom Switch gelesen: Die Änderung liegt zwischen diesem Zeitpunkt und `at` */
  read_from?: string | null;
}

export interface ListRow {
  line: number;
  value: string;
  name: string;
  vlan: number | null;
  note: string;
  problem: string | null;
}

export interface ListPreview {
  rows: ListRow[];
  problems: number;
  /** Nur bei Netzen: VLANs, die es noch nicht gibt und die mit entstehen */
  new_vlans?: number[];
}

export interface FirewallNet {
  cidr: string;
  gateway: string;
  name: string;
  vlan: number | null;
  device: string;
  interface: string;
  problem: string | null;
}

export const CIDR_RE = /^[0-9a-fA-F:.]+\/\d{1,3}$/;

/** Belegung in Worten: „12 von 254“; große IPv6-Netze ohne Gesamtzahl. */
export function usageText(used: number, usable: number): string {
  if (usable > 1_000_000_000) {
    return used === 1 ? "1 Adresse" : `${used} Adressen`;
  }
  return `${used} von ${usable.toLocaleString("de")}`;
}

/** Fast voll: weniger als ein Zehntel der Adressen, die man von Hand vergibt, ist frei. Verbindungs-
 *  netze (/30, /31) sind immer voll und zählen nicht, ebenso Netze, die vor allem DHCP vergibt. */
export function isTight({ used, usable, free }: Pick<Subnet, "used" | "usable" | "free">): boolean {
  const byHand = used + free;
  return usable > 2 && byHand > usable / 2 && free < byHand / 10;
}

export function subnetPath(id: number, address?: string): string {
  const query = address ? `?auswahl=${encodeURIComponent(address)}` : "";
  return `${NETZ_SUBNETS_PATH}/${id}${query}`;
}

/** Kennung des Netzes aus der Adresse (/bestand/netz/netze/12), sonst null. */
export function parseSubnetPath(path: string): number | null {
  const match = /^\/bestand\/netz\/netze\/(\d{1,9})$/.exec(path);
  return match ? Number(match[1]) : null;
}

/** Wohin ein Treffer der Adresssuche führt. */
export function hitPath(hit: AddressHit): string {
  return hit.kind === "intern" ? subnetPath(hit.net_id, hit.address) : ipPath(hit.item_id ?? 0);
}

export function fetchSubnets(): Promise<SubnetsData> {
  return getJson(`${BASE}/netze`);
}

export function searchAddresses(query: string): Promise<AddressHit[]> {
  return getJson(`${BASE}/netze/suche?q=${encodeURIComponent(query)}`);
}

export function fetchSubnet(id: number): Promise<SubnetDetail> {
  return getJson(`${BASE}/netze/${id}`);
}

export function fetchSubnetHistory(id: number): Promise<NetHistory[]> {
  return getJson(`${BASE}/netze/${id}/verlauf`);
}

export function createSubnet(input: SubnetInput): Promise<{ id: number }> {
  return postJson(`${BASE}/netze`, input);
}

export function updateSubnet(id: number, input: SubnetInput): Promise<{ id: number }> {
  return putJson(`${BASE}/netze/${id}`, input);
}

export function deleteSubnet(id: number): Promise<{ adressen: number }> {
  return deleteJson(`${BASE}/netze/${id}`);
}

export function createHost(subnet: number, input: HostInput): Promise<{ id: number }> {
  return postJson(`${BASE}/netze/${subnet}/adressen`, input);
}

export function updateHost(id: number, input: HostInput): Promise<{ id: number }> {
  return putJson(`${BASE}/netze/adressen/${id}`, input);
}

export function deleteHost(id: number): Promise<{ deleted: boolean }> {
  return deleteJson(`${BASE}/netze/adressen/${id}`);
}

export function previewSubnetList(text: string, place: Placement): Promise<ListPreview> {
  return postJson(`${BASE}/netze/liste/preview`, { text, ...place });
}

export function applySubnetList(text: string, place: Placement): Promise<{ count: number }> {
  return postJson(`${BASE}/netze/liste/apply`, { text, ...place });
}

export function previewHostList(subnet: number, text: string): Promise<ListPreview> {
  return postJson(`${BASE}/netze/${subnet}/adressen/liste/preview`, { text });
}

export function applyHostList(subnet: number, text: string): Promise<{ count: number }> {
  return postJson(`${BASE}/netze/${subnet}/adressen/liste/apply`, { text });
}

export function fetchFirewallNets(): Promise<FirewallNet[]> {
  return getJson(`${BASE}/netze/firewall`);
}

export function applyFirewallNets(
  items: { cidr: string; name: string; vlan: number | null }[],
  place: Placement,
): Promise<{ count: number }> {
  return postJson(`${BASE}/netze/firewall/apply`, { items, ...place });
}

/** `parentIds`: übergeordnete Netze, die auch ohne ein Netz aus `ids` in die Datei sollen */
export function exportSubnets(ids: number[] | null, parentIds: number[] = []): Promise<void> {
  return downloadFile(`${BASE}/netze/export`, { ids, parent_ids: parentIds }, "netze.xlsx");
}

export interface SubnetBulk {
  ids: number[];
  action: "bereich" | "standort" | "abteilung" | "vlan" | "loeschen";
  value: number | null;
}

export function previewSubnetBulk(body: SubnetBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/netze/bulk/preview`, body);
}

export function applySubnetBulk(body: SubnetBulk): Promise<BulkDone> {
  return postJson(`${BASE}/netze/bulk/apply`, body);
}

export type HostBulk =
  | { ids: number[]; action: "art"; kind: HostKind }
  | { ids: number[]; action: "zweck"; purpose: string }
  /** je Adresse mit dem einzigen Gerät, das genau so heißt */
  | { ids: number[]; action: "verknuepfen" }
  | { ids: number[]; action: "freigeben" };

export function previewHostBulk(body: HostBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/netze/adressen/bulk/preview`, body);
}

export function applyHostBulk(body: HostBulk): Promise<BulkDone> {
  return postJson(`${BASE}/netze/adressen/bulk/apply`, body);
}

export interface ChoiceItem extends ComboItem {
  id: number;
}

function choices(kind: "stellen" | "hardware") {
  return async (query: string): Promise<ComboResult<ChoiceItem>> => {
    const items = await getJson<ChoiceItem[]>(
      `${BASE}/netze/auswahl/${kind}?q=${encodeURIComponent(query)}`,
    );
    return { items, total: items.length };
  };
}

/** Schon verwendete Zwecke, häufige zuerst */
export const fetchPurposes = () => getJson<string[]>(`${BASE}/netze/auswahl/zwecke`);

export const searchHardware = choices("hardware");

// --- Bereiche -------------------------------------------------------------------------------

export interface NetAreaGrant {
  kind: "person" | "profil";
  user_id: string | null;
  oid: string | null;
  profile_id: number | null;
  name: string;
  /** false: Der Person fehlen „Netz“ und „Racks & Kabel“, die Freigabe wirkt nicht */
  effective: boolean;
}

export interface NetArea {
  id: number;
  name: string;
  note: string;
  /** Vorauswahl unter „Zuständig“ für neue Einträge */
  department: DepartmentRef | null;
  subnets: number;
  parents: number;
  vlans: number;
  racks: number;
  access_points: number;
  /** Rack-Geräte, auch nicht eingebaute */
  devices: number;
  grants: NetAreaGrant[];
  updated_at: string;
}

export interface NetAreasData {
  areas: NetArea[];
  /** Netze ohne Bereich */
  unassigned: number;
  unassigned_parents: number;
  unassigned_vlans: number;
  unassigned_racks: number;
  unassigned_devices: number;
  people: { id: string; oid: string; name: string }[];
  profiles: Ref[];
  /** Zur Auswahl als zuständige Abteilung */
  departments: Ref[];
}

export interface NetAreaInput {
  name: string;
  note: string;
  department_id: number | null;
  grants: { user_id: string | null; profile_id: number | null }[];
}

export function fetchNetAreas(): Promise<NetAreasData> {
  return getJson(`${BASE}/bereiche`);
}

export function createNetArea(input: NetAreaInput): Promise<NetAreasData> {
  return postJson(`${BASE}/bereiche`, input);
}

export function updateNetArea(id: number, input: NetAreaInput): Promise<NetAreasData> {
  return putJson(`${BASE}/bereiche/${id}`, input);
}

export function deleteNetArea(id: number): Promise<NetAreasData> {
  return deleteJson(`${BASE}/bereiche/${id}`);
}
