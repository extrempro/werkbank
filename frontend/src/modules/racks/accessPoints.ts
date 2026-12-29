import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { Floor } from "../inventory/api";
import { INVENTORY_LOCATIONS_PATH, RACK_ACCESS_POINTS_PATH } from "../../navigation";
import type { NetHistory, Ref } from "../network/subnetsApi";
import { contains, type Pt } from "../inventory/planGeometry";

const BASE = "/api/racks/access-points";
export const NAME_MAX = 40;
export const NOTE_MAX = 1000;

/** Stand laut FortiGate; leer: von Hand eingetragen */
export type DeviceState = "online" | "offline" | "fehlt" | "unbekannt" | "";

export interface PlanDevice {
  id: number;
  /** Name in der FortiGate */
  name: string;
  model: string;
  serial: string;
  firmware: string;
  by_hand: boolean;
  state: DeviceState;
  seen_at: string | null;
  /** FortiGate, die es meldet; leer: von Hand oder ohne Recht „FortiGate“ */
  firewall: string;
}

/** Gerät aus der FortiGate, das noch keinen Platz hat */
export interface NewDevice extends PlanDevice {
  /** gleichnamiger Platz, dessen Gerät weg ist */
  swap_place_id: number | null;
}

/** Ein Platz für einen Access Point; das Gerät darauf kann wechseln */
export interface AccessPoint {
  id: number;
  name: string;
  /** Lage in Prozent des ungedrehten Grundrisses; null: Etage ohne Grundriss */
  x: number | null;
  y: number | null;
  floor_id: number;
  floor: string;
  section_id: number;
  site_id: number;
  site: string;
  city_id: number;
  room: Ref | null;
  area: Ref | null;
  needs_poe: boolean;
  device: PlanDevice | null;
  port: { id: number; title: string } | null;
  can_edit: boolean;
}

export interface AccessPoints {
  places: AccessPoint[];
  new_devices: NewDevice[];
  sees_new: boolean;
  areas: Ref[];
  own_areas: Ref[];
  can_create: boolean;
  next_name: string;
}

export interface AccessPointDetail extends AccessPoint {
  /** null: nicht zu sehen */
  note: string | null;
  hardware: { id: number; label: string } | null;
  history: NetHistory[];
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

/** Zeile der Liste über alle Standorte */
export interface ListedPoint {
  /** Platz; ein Gerät ohne Platz trägt seine Nummer mit Minus */
  id: number;
  name: string;
  /** null: noch nicht eingezeichnet */
  floor_id: number | null;
  floor: string;
  site: string;
  /** leer: Der Standort hat nur einen Abschnitt */
  section: string;
  room: Ref | null;
  area: Ref | null;
  needs_poe: boolean;
  device: PlanDevice | null;
  port: { id: number; title: string } | null;
  /** Noch nicht eingezeichnet, und die Person darf es einzeichnen */
  can_place: boolean;
  /** Anschluss am Switch; null: Der Weg endet vorher */
  uplink: { id: number; title: string } | null;
}

export interface Socket {
  id: number;
  name: string;
  label: string;
  leads_to: string;
  poe: string;
  taken_by: string;
  taken_by_id: number | null;
}

export interface SocketPanel {
  id: number;
  name: string;
  place: string;
  room: string;
  same_floor: boolean;
  ports: Socket[];
}

export interface Position {
  x: number;
  y: number;
}

export type DeviceInput =
  | { source: "fortigate"; device_id: number; from_place_id?: number }
  | { source: "hand"; model: string; serial: string }
  | { source: "ohne" };

export interface PlaceInput {
  name: string;
  area_id: number | null;
  port_id: number | null;
  needs_poe: boolean;
  /** null: bleibt, wie sie ist */
  note: string | null;
}

export type PlaceCreate = PlaceInput & {
  floor_id: number;
  position: Position | null;
  device: DeviceInput;
};

type Saved = Promise<{ id: number }>;

export const fetchAccessPoints = () => getJson<AccessPoints>(BASE);
export const fetchAccessPointList = () => getJson<ListedPoint[]>(`${BASE}/liste`);
export const exportAccessPoints = (ids: number[] | null) =>
  downloadFile(`${BASE}/export`, { ids }, "access-points.xlsx");
export const fetchAccessPoint = (id: number) => getJson<AccessPointDetail>(`${BASE}/${id}`);
export const fetchSockets = (floorId: number) =>
  getJson<SocketPanel[]>(`${BASE}/anschluesse?floor_id=${floorId}`);
export const createAccessPoint = (input: PlaceCreate): Saved => postJson(BASE, input);
export const updateAccessPoint = (id: number, input: PlaceInput): Saved =>
  putJson(`${BASE}/${id}`, input);
export const moveAccessPoint = (id: number, input: Position): Saved =>
  putJson(`${BASE}/${id}/lage`, input);
export const swapDevice = (id: number, input: DeviceInput): Saved =>
  putJson(`${BASE}/${id}/geraet`, input);
export const deleteAccessPoint = (id: number): Promise<{ deleted: boolean }> =>
  deleteJson(`${BASE}/${id}`);

/** Etage mit hervorgehobenem Access Point */
export const accessPointPath = (point: { id: number; floor_id: number }) =>
  `${INVENTORY_LOCATIONS_PATH}/etage/${point.floor_id}?ap=${point.id}`;

/** Hängt an der Adresse der Etage, wenn man aus der Liste kommt: Dann führt ein Link zurück */
export const FROM_LIST = "von=access-points";

/** Zurück in die Liste; mit `selected` ist dort gleich sein Blatt offen */
export const accessPointListPath = (selected = "") =>
  RACK_ACCESS_POINTS_PATH + (selected && `?auswahl=${encodeURIComponent(selected)}`);

export type PinState = DeviceState | "leer";
export const stateOf = (point: Pick<AccessPoint, "device">): PinState =>
  point.device ? point.device.state : "leer";

export const STATE_TEXT: Record<PinState, string> = {
  online: "online",
  offline: "offline",
  fehlt: "fehlt in der FortiGate",
  unbekannt: "Status unbekannt",
  "": "von Hand gepflegt",
  leer: "kein Gerät",
};

/** Raum an dieser Stelle, bei mehreren der kleinste; auf dem Flur keiner. Wie am Server. */
export function roomAt(floor: Floor, at: Position): Floor["rooms"][number] | null {
  const point: Pt = [at.x, at.y];
  return (
    floor.rooms
      .filter(
        (room) =>
          at.x >= room.x &&
          at.x <= room.x + room.w &&
          at.y >= room.y &&
          at.y <= room.y + room.h &&
          (!room.corners || contains(room.corners, point)),
      )
      .sort((a, b) => a.w * a.h - b.w * b.h)[0] ?? null
  );
}

export const deviceText = (device: PlanDevice) =>
  [device.model, device.serial].filter(Boolean).join(", ") || device.name;

/** Neues Gerät, das den Namen dieses Platzes trägt, während dessen altes Gerät weg ist */
export const heirOf = (data: AccessPoints, placeId: number): NewDevice | null =>
  data.new_devices.find((device) => device.swap_place_id === placeId) ?? null;

/** Standort, dazu der Abschnitt, wenn es mehrere gibt; leer: noch nicht eingezeichnet */
export const siteOf = (point: ListedPoint) =>
  [point.site, point.section].filter(Boolean).join(", ");
export const floorOf = (point: ListedPoint) => `${siteOf(point)}, ${point.floor}`;
export const roomText = (point: Pick<ListedPoint, "room">) =>
  point.room ? `Raum ${point.room.name}` : "außerhalb der Räume";
/** Vom Eintrag der Liste zum Grundriss, mit Rückweg */
export const planPath = ({ id, floor_id }: ListedPoint) =>
  floor_id === null
    ? `${INVENTORY_LOCATIONS_PATH}?${FROM_LIST}`
    : `${accessPointPath({ id, floor_id })}&${FROM_LIST}`;
