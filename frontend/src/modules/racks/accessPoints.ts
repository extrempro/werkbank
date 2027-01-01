import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { Floor } from "../inventory/api";
import { INVENTORY_LOCATIONS_PATH, RACK_ACCESS_POINTS_PATH } from "../../navigation";
import type { OwnArea } from "../network/ownArea";
import type { NetHistory, Ref } from "../network/subnetsApi";
import { contains, type Pt } from "../inventory/planGeometry";
import { roomTitle } from "../inventory/roomKinds";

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
  /** Standorte, die seine Firewall versorgt; leer: nicht bekannt */
  site_ids: number[];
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
  /** Standorte, zu denen eine Firewall gehört, auch wenn dort nichts mehr offen ist */
  gate_sites: number[];
  areas: Ref[];
  own_areas: OwnArea[];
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

/** Standort mit der Farbe seiner Marke */
export interface MarkedSite extends Ref {
  color: string;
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
  /** Standort des Platzes; ohne Platz die, die seine Firewall versorgt (leer: nicht bekannt) */
  sites: MarkedSite[];
  /** leer: Der Standort hat nur einen Abschnitt */
  section: string;
  room: Ref | null;
  area: Ref | null;
  /** Der Bereich ist mir freigegeben */
  own_area: boolean;
  needs_poe: boolean;
  device: PlanDevice | null;
  port: { id: number; title: string } | null;
  /** Noch nicht eingezeichnet, und die Person darf es einzeichnen */
  can_place: boolean;
  /** Anschluss am Switch; null: Der Weg endet vorher */
  uplink: { id: number; title: string } | null;
  /** null: ohne die Rechte „Netz“ und „FortiGate“, oder es gibt nichts zu prüfen */
  vlans: { state: VlanCheckState; missing: string[]; reason: string } | null;
}

export type VlanCheckState = "" | "liegt_an" | "fehlt" | "teilweise" | "nicht_pruefbar";

export interface VlanLabel {
  number: number;
  /** „30 Geräte“, ohne Eintrag nur die Nummer */
  text: string;
}

export interface Ssid {
  id: number;
  ssid: string;
  /** Name in der FortiGate, wenn er anders lautet */
  name: string;
  bands: string[];
  bridge: boolean;
  /** leer bei Bridge: ohne Kennzeichnung */
  vlans: VlanLabel[];
  /** verteilt die Geräte auf mehrere VLANs */
  pool: boolean;
  schedule: string;
  /** null: RADIUS vergibt hier keine VLANs */
  radius: {
    /** null: noch nicht hinterlegt */
    vlans: VlanLabel[] | null;
    at: string | null;
    by: string;
    by_oid: string | null;
  } | null;
}

export interface VlanNeed {
  /** 0: ohne Kennzeichnung */
  vlan: number;
  /** leer: Es ist nicht bekannt, welches untagged anliegt */
  text: string;
  why: string[];
  /** null: nicht zu prüfen */
  present: "liegt_an" | "fehlt" | "nur_untagged" | null;
}

export interface VlanCheck {
  state: VlanCheckState;
  reason: string;
  needs: VlanNeed[];
  /** liegt an, braucht hier aber keine SSID; höchstens die ersten */
  more: string[];
  more_count: number;
  /** SSIDs, bei denen offen ist, welche VLANs RADIUS vergibt */
  unclear: string[];
  read_at: string | null;
  port: string;
  device_id: number | null;
}

/** Was die FortiGate über SSIDs und Betrieb meldet, und der Abgleich am Switch-Anschluss */
export interface Wlan {
  online: boolean;
  /** null: nicht gelesen */
  ssids: Ssid[] | null;
  /** null: ohne das Recht „Netz“ */
  check: VlanCheck | null;
  run: {
    joined: string | null;
    restarted: string | null;
    failure: string;
    /** Mbit/s */
    speed: number | null;
    neighbour: string;
    neighbour_state: "" | "passt" | "weicht_ab";
    radios: { band: string; channel: number; load: number }[];
  };
  can_edit: boolean;
}

export interface RadiusChoices {
  ssid: string;
  firewall: string;
  picked: number[];
  choices: (VlanLabel & { hint: string })[];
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
/** Zeile der Liste; null: Die FortiGate hat dazu noch nichts gemeldet */
export const fetchWlan = (rowId: number) => getJson<Wlan | null>(`${BASE}/wlan/${rowId}`);
/** Eine Firewall und die Standorte, an denen ihre Access Points hängen */
export interface GateSites {
  id: number;
  name: string;
  /** von Hand gewählt; leer: Es gilt `detected` */
  chosen: number[];
  /** von selbst erkannt: Rack der Firewall, schon eingezeichnete Access Points */
  detected: number[];
  /** Access Points ohne Platz */
  open: number;
  at: string | null;
  by: string;
  by_oid: string | null;
}

export const fetchGateSites = () =>
  getJson<{ gates: GateSites[]; sites: Ref[] }>(`${BASE}/standorte`);

export const saveGateSites = (gates: { id: number; site_ids: number[] }[]) =>
  putJson<{ changed: number }>(`${BASE}/standorte`, { gates });

export const fetchRadiusVlans = (ssidId: number) =>
  getJson<RadiusChoices>(`${BASE}/ssids/${ssidId}/radius`);
/** null: wieder offen; leer: RADIUS vergibt hier keine */
export const saveRadiusVlans = (ssidId: number, vlans: number[] | null): Saved =>
  putJson(`${BASE}/ssids/${ssidId}/radius`, { vlans });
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

/** Was an diesen Standorten noch einzuzeichnen ist */
export interface Share {
  here: NewDevice[];
  /** Ihre Firewall gehört noch zu keinem Standort */
  loose: NewDevice[];
  /** Zu diesen Standorten gehört noch keine Firewall; `here` sind dann die aus `loose` */
  unknown: boolean;
}

export function shareOf(data: AccessPoints, siteIds: readonly number[]): Share {
  const loose = data.new_devices.filter((device) => device.site_ids.length === 0);
  if (!siteIds.some((id) => data.gate_sites.includes(id))) {
    return { here: loose, loose, unknown: true };
  }
  const here = data.new_devices.filter((device) =>
    device.site_ids.some((id) => siteIds.includes(id)),
  );
  return { here, loose, unknown: false };
}

/** Neues Gerät, das den Namen dieses Platzes trägt, während dessen altes Gerät weg ist */
export const heirOf = (data: AccessPoints, placeId: number): NewDevice | null =>
  data.new_devices.find((device) => device.swap_place_id === placeId) ?? null;

/** Standort, dazu der Abschnitt, wenn es mehrere gibt; leer: noch nicht eingezeichnet */
export const siteOf = (point: ListedPoint) =>
  [point.site, point.section].filter(Boolean).join(", ");
export const floorOf = (point: ListedPoint) => `${siteOf(point)}, ${point.floor}`;
export const roomText = (point: Pick<ListedPoint, "room">) =>
  point.room ? roomTitle(point.room.name) : "außerhalb der Räume";
/** Vom Eintrag der Liste zum Grundriss, mit Rückweg */
export const planPath = ({ id, floor_id }: ListedPoint) =>
  floor_id === null
    ? `${INVENTORY_LOCATIONS_PATH}?${FROM_LIST}`
    : `${accessPointPath({ id, floor_id })}&${FROM_LIST}`;

/** „VLAN 30 fehlt“ für die Liste und den Kopf des Blatts; leer: nichts fehlt */
export function missingText(point: Pick<ListedPoint, "vlans">): string {
  const missing = point.vlans?.missing ?? [];
  // Nur die Nummern, „untagged“ bleibt, wie es ist
  const numbers = missing.map((text) => text.split(" ")[0]);
  const rest = numbers.length - 3;
  const shown = numbers.slice(0, 3).join(", ") + (rest > 0 ? ` und ${rest} weitere` : "");
  return numbers.length === 0 ? "" : `VLAN ${shown} ${numbers.length > 1 ? "fehlen" : "fehlt"}`;
}
