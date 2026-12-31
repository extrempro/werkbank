import { downloadFile, getJson, postJson } from "../../api";
import type { Mounted, Side } from "./api";
import { freeUnits, suggested, type Placed, type Size } from "./layout";

const BASE = "/api/racks/gefunden";

/** So viele legt der Server auf einmal an */
export const CREATE_MAX = 60;

export interface FoundDevice {
  serial: string;
  name: string;
  kind: "switch" | "firewall";
  kind_text: string;
  /** Je Modell gleich: Anfang der Seriennummer bzw. das gemeldete Modell */
  type: string;
  /** FortiGate, die den Switch verwaltet, bzw. der Cluster einer Firewall */
  gate: string;
  read_at: string | null;
  /** Seit über einem Tag nicht mehr gelesen */
  old: boolean;
  /** Rack-Gerät, das wahrscheinlich schon dieses ist */
  known: { id: number; name: string } | null;
}

export interface FoundType {
  kind: FoundDevice["kind"];
  key: string;
  /** Modell, das vorhandene Geräte dieses Typs haben */
  model_id: number | null;
  /** Vorschlag für ein neues Modell */
  name: string;
  /** Gelesene Anschlüsse, davon LWL (bei einer FortiGate steht die Zahl fest) */
  ports: number;
  light: number;
  ports_text: string;
}

export interface FoundData {
  devices: FoundDevice[];
  types: FoundType[];
}

export interface FoundInput {
  area_id: number | null;
  department_id: number | null;
  rack_id: number | null;
  /** Ohne Rack in diesem Raum; nur ohne `rack_id` */
  room_id: number | null;
  side: Side;
  types: {
    kind: string;
    key: string;
    model_id: number | null;
    new_model: { name: string; units: number; light: number } | null;
  }[];
  devices: { serial: string; name: string; unit: number | null }[];
}

export const fetchFound = () => getJson<FoundData>(BASE);
export const createFound = (input: FoundInput) => postJson<{ ids: number[] }>(BASE, input);
export const exportFound = (serials: string[] | null) =>
  downloadFile(`${BASE}/export`, { serials }, "gefundene-geraete.xlsx");

export const typeKey = ({ kind, type }: Pick<FoundDevice, "kind" | "type">) => `${kind}:${type}`;

/** Ein Gerät, das einen Platz im Rack sucht; `wanted`: selbst eingetragene Höheneinheit */
export interface Seeker {
  size: Size | null;
  wanted: number | null;
}

/**
 * Plätze für mehrere Geräte in einem Rack: Wer eine Höheneinheit eingetragen hat, behält sie, die
 * übrigen bekommen der Reihe nach den ersten freien Platz. null: kein Platz oder Größe unbekannt.
 */
export function seatsFor(
  units: number,
  devices: readonly Mounted[],
  side: Side,
  seekers: readonly Seeker[],
): { unit: number | null; free: boolean }[] {
  const taken: (Placed & { id: number })[] = [...devices];
  const out = seekers.map(() => ({ unit: null as number | null, free: false }));
  const seat = ({ size }: Seeker, index: number, pick: (free: number[]) => number | undefined) => {
    if (!size) {
      return;
    }
    const free = freeUnits(units, taken, size, side);
    const unit = pick(free);
    if (unit === undefined) {
      return;
    }
    out[index] = { unit, free: free.includes(unit) };
    taken.push({ ...size, id: -1 - index, name: "", unit, side });
  };
  seekers.forEach((seeker, index) => {
    const { wanted } = seeker;
    if (wanted !== null) {
      seat(seeker, index, () => wanted);
    }
  });
  seekers.forEach((seeker, index) => {
    if (seeker.wanted === null) {
      seat(seeker, index, (free) => suggested(free)[0]);
    }
  });
  return out;
}
