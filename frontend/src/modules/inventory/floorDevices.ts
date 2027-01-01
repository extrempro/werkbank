/* Geräte, die direkt in einem Raum oder Flur stehen: aus dem IT-Bestand mit eigenem Raum und
   Infrastruktur-Geräte ohne Rack. Der Server liefert je Gerät einen Eintrag. */
import { getJson, putJson } from "../../api";
import type { IconName } from "../../components/Icon";
import { roomAt, type Position } from "../racks/accessPoints";
import { devicePath } from "../racks/api";
import { deviceIcon } from "../racks/kindIcons";
import { hardwarePath, type Floor } from "./api";
import { kindSign } from "./devices";
import { roomTitle } from "./roomKinds";

const BASE = "/api/racks/grundriss";

export interface FloorDevice {
  source: "bestand" | "infrastruktur";
  /** Erst zusammen mit `source` eindeutig, siehe `keyOf` */
  id: number;
  name: string;
  kind: string;
  kind_key: string;
  model: string;
  room_id: number;
  spot: string;
  /** In Prozent der Etage; null: nicht eingezeichnet */
  x: number | null;
  y: number | null;
  can_edit: boolean;
}

export interface Point {
  room_id: number;
  x: number | null;
  y: number | null;
  before_room_id: number;
  /** So viele Kabel werden gelöst, bestätigt von der Person */
  cables?: number;
  spot?: string;
}

export const fetchFloorDevices = (floorId: number): Promise<FloorDevice[]> =>
  getJson(`${BASE}/etagen/${floorId}`);
export const placeFloorDevice = (device: FloorDevice, point: Point): Promise<{ id: number }> =>
  putJson(`${BASE}/${device.source}/${device.id}`, point);
export const fetchLeaving = (device: FloorDevice, roomId: number): Promise<{ cables: number }> =>
  getJson(`${BASE}/infrastruktur/${device.id}/umzug/${roomId}`);

export const keyOf = (device: FloorDevice) => `${device.source}-${device.id}`;
export const iconOf = (device: FloorDevice): IconName =>
  device.source === "infrastruktur" ? deviceIcon(device.kind_key) : kindSign(device.kind);
export const pathOf = (device: FloorDevice) =>
  device.source === "infrastruktur" ? devicePath(device.id) : hardwarePath(device.id);

export const roomName = (floor: Floor, roomId: number) =>
  roomTitle(floor.rooms.find((room) => room.id === roomId)?.name ?? "");

const SPOTS = [
  [0.5, 0.5],
  [0.3, 0.3],
  [0.7, 0.3],
  [0.3, 0.7],
  [0.7, 0.7],
  [0.5, 0.15],
  [0.15, 0.5],
  [0.5, 0.85],
  [0.85, 0.5],
] as const;

/** Eine Stelle im Raum, auch wenn er ein T oder L ist und seine Mitte draußen liegt */
export function insideOf(floor: Floor, roomId: number): Position | null {
  const room = floor.rooms.find((entry) => entry.id === roomId);
  if (!room) {
    return null;
  }
  const spots = SPOTS.map(([u, v]) => ({ x: room.x + room.w * u, y: room.y + room.h * v }));
  // Sonst knapp neben einer Ecke: Irgendwo dort ist jeder Raum breit genug
  const corners = (room.corners ?? []).flatMap(([x, y]) =>
    [-1, 1].flatMap((dx) => [-1, 1].map((dy) => ({ x: x + dx * 0.2, y: y + dy * 0.2 }))),
  );
  return [...spots, ...corners].find((at) => roomAt(floor, at)?.id === roomId) ?? null;
}
