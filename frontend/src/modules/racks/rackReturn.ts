import { useEffect, useState } from "react";
import { useSearchParam } from "../../router";
import { devicePath, FROM_LOCATIONS, roomPath, type Device, type Edge, type Side } from "./api";

/** Ansicht des Raums, aus der man ein Gerät geöffnet hat */
export interface RoomOrigin {
  /** Kabel flach oder in 3D; ohne Angabe die Racks */
  cables?: "kabel" | "3d";
  from?: typeof FROM_LOCATIONS;
}

const ORIGIN = "rack";

/** Gerät aus der Rackansicht öffnen: Die Adresse merkt sich, wohin „Zurück“ führt. */
export function deviceFromRoom(id: number, { cables, from }: RoomOrigin = {}): string {
  return `${devicePath(id)}?von=${[ORIGIN, cables, from].filter(Boolean).join("-")}`;
}

/** Raumansicht, aus der man kam (`?von=`); null: von woanders */
export function useRoomOrigin(): RoomOrigin | null {
  const [origin, ...rest] = useSearchParam("von").split("-");
  if (origin !== ORIGIN) {
    return null;
  }
  return {
    cables: rest.includes("3d") ? "3d" : rest.includes("kabel") ? "kabel" : undefined,
    from: rest.includes(FROM_LOCATIONS) ? FROM_LOCATIONS : undefined,
  };
}

type Place = NonNullable<Device["place"]>;

/** Zurück zum Gerät an seinem Platz, in der Ansicht, aus der man kam */
export const backToRack = (device: number, place: Place, { cables, from }: RoomOrigin): string =>
  roomPath(place.room.id, {
    device,
    from,
    cables: cables ? true : undefined,
    solid: cables === "3d",
  });

/** Ein gerade ausgebautes Gerät: sein alter Platz und was dabei getrennt wurde */
export interface Removed {
  id: number;
  name: string;
  units: number;
  half_depth: boolean;
  place: { rack_id: number; unit: number | null; side: Side; edge: Edge | "" };
  /** Ort in Worten, z. B. „Rack A1, HE 2 bis 3“ */
  where: string;
  /** z. B. „2 Kabel“; leer, wenn nichts daran hing */
  lost: string;
}

let pending: Removed | null = null;

/** Für die Rackansicht, zu der es nach dem Ausbauen geht */
export function leaveRemoved(removed: Removed) {
  pending = removed;
}

/** Beginnt mit dem Gerät, das eben ausgebaut wurde, falls es eins gibt. */
export function useRemoved() {
  const state = useState<Removed | null>(() => pending);
  useEffect(() => {
    pending = null;
  }, []);
  return state;
}

const counted = (count: number, one: string, many: string) =>
  count > 0 ? `${count} ${count === 1 ? one : many}` : "";

/** „2 Kabel und 1 Access Point“: was beim Ausbauen getrennt wird */
export const lostText = (cables: number, accessPoints: number): string =>
  [counted(cables, "Kabel", "Kabel"), counted(accessPoints, "Access Point", "Access Points")]
    .filter(Boolean)
    .join(" und ");

/** Einzahl für den Satz um `lostText` */
export const isOne = (lost: string): boolean => lost.startsWith("1 ") && !lost.includes(" und ");
