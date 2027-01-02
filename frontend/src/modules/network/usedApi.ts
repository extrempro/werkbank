import { getJson, postJson } from "../../api";
import type { BehindDevice } from "./behindApi";
import type { HostKind } from "./subnetsApi";

/** Gerät sicher, nur vermutet, mehrere möglich oder keins gefunden */
export type UsedLevel = "sicher" | "vermutet" | "mehrere" | "ohne";

/** Genutzte Adresse zum Übernehmen, fertig vom Server */
export interface UsedRow {
  subnet_id: number;
  cidr: string;
  net: string;
  address: string;
  /** Schon eingetragen: nur das Gerät kommt dazu */
  host_id: number | null;
  level: UsedLevel;
  /** Vorschlag, leer: keiner bekannt */
  name: string;
  reason: string;
  device: BehindDevice | null;
  /** Bei „mehrere“ zur Auswahl */
  choices: BehindDevice[];
  /** Adresse einer FortiGate */
  gateway: boolean;
}

export interface UsedList {
  rows: UsedRow[];
  /** Alle; `rows` sind nur die ersten */
  total: number;
}

export interface TakeRow {
  subnet_id: number;
  address: string;
  host_id: number | null;
  name: string;
  kind: HostKind;
  device: { source: BehindDevice["source"]; id: number } | null;
}

/** So viele liefert der Server höchstens auf einmal (`USED_MAX`) */
export const USED_MAX = 500;

export const fetchUsed = () => getJson<UsedList>("/api/netz/genutzt");

export const takeUsed = (rows: TakeRow[]) =>
  postJson<{ count: number; devices: number }>("/api/netz/genutzt", { rows });

/** Die nicht eingetragene Adresse, falls sie genutzt wird */
export const usedAt = (rows: readonly UsedRow[], address: string): UsedRow | null =>
  rows.find((row) => row.host_id === null && row.address === address.trim()) ?? null;

/** Was für die Maske „Adresse vergeben“ schon bekannt ist */
export function presetOf(row: UsedRow | null) {
  const item = row?.device ? { id: row.device.id, label: row.device.name, detail: "" } : null;
  return {
    name: row?.name ?? "",
    kind: (row?.gateway ? "gateway" : "vergeben") satisfies HostKind as HostKind,
    rack: row?.device?.source === "rack" ? item : null,
    hardware: row?.device?.source === "bestand" ? item : null,
  };
}
