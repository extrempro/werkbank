import type { SiteOption } from "../../components/SiteTag";
import { deleteJson, getJson, postJson, putJson } from "../../api";
import { NETZ_SUBNETS_PATH } from "../../navigation";
import type { ParentRef, Placement, DepartmentRef, Ref, Subnet } from "./subnetsApi";

const BASE = "/api/netz/uebergeordnet";

/** Übergeordnetes Netz: gliedert die Netze darin, nimmt selbst keine Adressen auf */
export interface ParentNet {
  id: number;
  /** Übergeordnete Netze darum herum, das größte zuerst */
  within: ParentRef[];
  cidr: string;
  version: number;
  name: string;
  note: string;
  area: Ref | null;
  site: Ref | null;
  department: DepartmentRef | null;
  /** Netze darin, über alle Stufen */
  nets: number;
  /** Prozent der Adressen, die in Netzen liegen */
  share: number;
  can_edit: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface ParentPart {
  kind: "netz" | "uebergeordnet" | "frei";
  first: string;
  last: string;
  size: number;
  share: number;
  subnet: Subnet | null;
  parent: ParentNet | null;
  /** Nur bei „frei“: je Größe das erste Netz, das hineinpasst, das größte zuerst */
  sizes: string[];
}

export interface ParentDetail {
  parent: ParentNet;
  /** Standort mit Farbe */
  site_ref: SiteOption | null;
  parts: ParentPart[];
  free: number;
  can_create: boolean;
}

export interface ParentInput extends Placement {
  cidr: string;
  name: string;
  note: string;
}

export function parentPath(id: number): string {
  return `${NETZ_SUBNETS_PATH}/uebergeordnet/${id}`;
}

/** Kennung aus der Adresse (/bestand/netz/netze/uebergeordnet/12), sonst null. */
export function parseParentPath(path: string): number | null {
  const match = /^\/bestand\/netz\/netze\/uebergeordnet\/(\d{1,9})$/.exec(path);
  return match ? Number(match[1]) : null;
}

export function fetchParent(id: number): Promise<ParentDetail> {
  return getJson(`${BASE}/${id}`);
}

export function createParent(input: ParentInput): Promise<{ id: number }> {
  return postJson(BASE, input);
}

export function updateParent(id: number, input: ParentInput): Promise<{ id: number }> {
  return putJson(`${BASE}/${id}`, input);
}

export function deleteParent(id: number): Promise<{ netze: number }> {
  return deleteJson(`${BASE}/${id}`);
}

/** „31 % verplant“; kleine Anteile nicht als 0 */
export function shareText(share: number): string {
  if (share === 0) {
    return "0 % verplant";
  }
  if (share < 1) {
    return "unter 1 % verplant";
  }
  // Nicht auf 100 runden, solange noch etwas frei ist
  return `${share < 100 ? Math.min(99, Math.round(share)) : 100} % verplant`;
}

/** Größe eines Bereichs; IPv6 hat zu viele Adressen für eine lesbare Zahl */
export function sizeText(size: number): string {
  if (size > 1_000_000_000) {
    return "sehr viele Adressen";
  }
  return size === 1 ? "1 Adresse" : `${size.toLocaleString("de")} Adressen`;
}

/** Vorgabe für ein neues Netz in einem freien Bereich: die übliche Größe, sonst die größte */
export function usualSize(sizes: readonly string[]): string {
  return sizes.find((cidr) => cidr.endsWith("/24") || cidr.endsWith("/64")) ?? sizes[0] ?? "";
}
