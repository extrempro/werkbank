import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import { NETZ_VLANS_PATH } from "../../navigation";
import type { Placement, Ref } from "./subnetsApi";

const BASE = "/api/netz/vlans";
const VLAN_MAX = 4094;

/** VLAN an einem Netz und zur Auswahl */
export interface VlanRef {
  id: number;
  number: number;
  name: string;
}

export interface VlanChoice extends VlanRef {
  /** null: gilt überall */
  site_id: number | null;
}

export interface VlanNet {
  id: number;
  cidr: string;
  name: string;
  site: string;
}

export interface Vlan extends VlanRef {
  note: string;
  /** null: gilt überall */
  site: Ref | null;
  area: Ref | null;
  department: Ref | null;
  nets: VlanNet[];
  can_edit: boolean;
  /** Steht an Netzen in Bereichen, die ich nicht pflege */
  foreign_nets: boolean;
  /** Zahl der Anschlüsse, an denen es einzeln eingetragen ist */
  ports: number;
  /** Darunter sind Anschlüsse an Geräten, die ich nicht pflege */
  foreign_ports: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

/** Ein Switch mit diesem VLAN; Anschlüsse als Text, z. B. „1-24, SFP 1“ */
export interface VlanDevice {
  id: number;
  name: string;
  untagged: string;
  tagged: string;
}

export interface VlanDetail extends Vlan {
  devices: VlanDevice[];
  /** Hier läuft es über Anschlüsse, die alle VLANs weitergeben */
  through: VlanDevice[];
  /** false: ohne das Recht „Racks & Kabel“ */
  can_see_ports: boolean;
}

export interface VlansData {
  vlans: Vlan[];
  areas: Ref[];
  /** Bereiche, in die ich VLANs legen darf */
  own_areas: Ref[];
  sites: Ref[];
  departments: Ref[];
  without_area: boolean;
  can_create: boolean;
  can_manage: boolean;
  can_firewall: boolean;
}

export interface VlanInput extends Placement {
  number: number;
  name: string;
  note: string;
}

/** VLAN aus dem FortiGate-Abruf */
export interface FirewallVlan {
  number: number;
  name: string;
  /** z. B. „firewall-01: vlan20“ */
  sources: string[];
  /** Schon eingetragen: überall bzw. an diesen Standorten */
  everywhere: boolean;
  sites: number[];
}

export interface VlanBulk {
  ids: number[];
  action: "bereich" | "standort" | "abteilung" | "loeschen";
  value: number | null;
}

/** „20 Clients“; ohne eigenen Namen nur „VLAN 20“. */
export function vlanText(vlan: VlanRef): string {
  const plain = `VLAN ${vlan.number}`;
  return vlan.name === plain ? plain : `${vlan.number} ${vlan.name}`;
}

/** Nummer aus einem Feld; undefined, wenn es keine Zahl von 1 bis 4094 ist. */
export function vlanOf(text: string): number | null | undefined {
  const clean = text.trim();
  if (clean === "") {
    return null;
  }
  const value = Number(clean);
  return /^\d{1,4}$/.test(clean) && value >= 1 && value <= VLAN_MAX ? value : undefined;
}

export function vlanPath(id: number): string {
  return `${NETZ_VLANS_PATH}/${id}`;
}

/** Kennung des VLANs aus der Adresse (/bestand/netz/vlans/12), sonst null. */
export function parseVlanPath(path: string): number | null {
  const match = /^\/bestand\/netz\/vlans\/(\d{1,9})$/.exec(path);
  return match ? Number(match[1]) : null;
}

export function fetchVlans(): Promise<VlansData> {
  return getJson(BASE);
}

export function fetchVlan(id: number): Promise<VlanDetail> {
  return getJson(`${BASE}/${id}`);
}

export function createVlan(input: VlanInput): Promise<{ id: number }> {
  return postJson(BASE, input);
}

export function updateVlan(id: number, input: VlanInput): Promise<{ id: number }> {
  return putJson(`${BASE}/${id}`, input);
}

export function deleteVlan(id: number): Promise<{ netze: number; anschluesse: number }> {
  return deleteJson(`${BASE}/${id}`);
}

export function exportVlans(ids: number[] | null): Promise<void> {
  return downloadFile(`${BASE}/export`, { ids }, "vlans.xlsx");
}

export function fetchFirewallVlans(): Promise<FirewallVlan[]> {
  return getJson(`${BASE}/firewall`);
}

export function applyFirewallVlans(
  items: { number: number; name: string }[],
  place: Placement,
): Promise<{ count: number }> {
  return postJson(`${BASE}/firewall/apply`, { items, ...place });
}

export function previewVlanBulk(body: VlanBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/bulk/preview`, body);
}

export function applyVlanBulk(body: VlanBulk): Promise<BulkDone> {
  return postJson(`${BASE}/bulk/apply`, body);
}
