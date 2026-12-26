import { deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { ComboResult } from "../../components/ComboField";
import { RACK_DEVICES_PATH, RACK_ROOMS_PATH } from "../../navigation";
import type { ChoiceItem, NetHistory, Ref, SubnetResponsible } from "../network/subnetsApi";

const BASE = "/api/racks";

export type Side = "vorn" | "hinten";
export type RoomKind = "serverraum" | "verteiler";
export const ROOM_KINDS: Record<RoomKind, string> = {
  serverraum: "Serverraum",
  verteiler: "Etagenverteiler",
};
export const PORT_KINDS: Record<string, string> = {
  kupfer: "Kupfer",
  lwl: "LWL",
  strom: "Strom",
};
export const UNITS_MAX = 60;
export const PORTS_MAX = 96;
export const GROUPS_MAX = 12;

export interface TechRoom {
  id: number;
  name: string;
  description: string;
  kind: RoomKind;
  floor_id: number;
  floor: string;
  section: string;
  site_id: number;
  site: string;
}

/** Was Racks und Geräte gemeinsam haben */
interface Entry {
  id: number;
  name: string;
  area: Ref | null;
  responsible: SubnetResponsible | null;
  can_edit: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface Rack extends Entry {
  room: TechRoom;
  units: number;
  used: number;
  devices: number;
  note: string;
}

/** Bereiche, in die ich etwas legen darf, und was ich sonst darf */
export interface Rights {
  areas: Ref[];
  own_areas: Ref[];
  without_area: boolean;
  can_create: boolean;
  can_manage: boolean;
}

export interface RacksData extends Rights {
  racks: Rack[];
  rooms: TechRoom[];
}

export interface Mounted {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  /** unterste Höheneinheit */
  unit: number;
  units: number;
  side: Side;
  half_depth: boolean;
}

export interface RackView {
  rack: Rack;
  /** von oben nach unten */
  devices: Mounted[];
}

export interface RoomData {
  room: TechRoom;
  racks: RackView[];
  has_plan: boolean;
  can_create: boolean;
}

export interface RackFloor {
  id: number;
  name: string;
  section: string;
  site: string;
  plan: { url: string; width: number; height: number; rotation: 0 | 90 | 180 | 270 };
  rooms: {
    id: number;
    name: string;
    kind: RoomKind;
    kind_text: string;
    x: number;
    y: number;
    w: number;
    h: number;
    corners: [number, number][] | null;
    racks: number;
  }[];
}

export interface Device extends Entry {
  kind: string;
  kind_text: string;
  model: string;
  units: number;
  half_depth: boolean;
  place: { rack_id: number; rack: string; unit: number; side: Side; room: TechRoom } | null;
  maintenance_until: string | null;
  linked: boolean;
  hints: string[];
}

export interface DevicesData extends Rights {
  devices: Device[];
}

export interface PortGroup {
  id: number;
  kind: string;
  kind_text: string;
  prefix: string;
  side: Side;
  rows: number;
  ports: { id: number; number: number; name: string; label: string }[];
}

export interface DeviceAddress {
  id: number;
  address: string;
  name: string;
  net_id: number;
}

export interface FieldValue {
  id: number;
  name: string;
  type: "text" | "datum";
  value: string;
}

export interface DeviceDetail {
  device: Device;
  /** false: passiv, also ohne Firmware, Wartung und Adresse */
  active: boolean;
  serial: string;
  hardware: {
    id: number;
    label: string;
    maker_model: string;
    serial: string;
    warranty_until: string | null;
    os: string;
    link: string | null;
    inventory_no: string;
    purchased_on: string | null;
    note: string;
  } | null;
  note: string;
  firmware: string;
  firmware_on: string | null;
  address: DeviceAddress | null;
  addresses: DeviceAddress[];
  can_see_addresses: boolean;
  fields: FieldValue[];
  ports: PortGroup[];
}

export interface PortGroupInput {
  id: number | null;
  kind: string;
  prefix: string;
  count: number;
  side: Side;
  rows: number;
}

export interface RackModel {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  units: number;
  half_depth: boolean;
  ports: PortGroupInput[];
  ports_text: string;
  inventory_model: Ref | null;
}

export interface RackField {
  id: number;
  name: string;
  type: "text" | "datum";
  kinds: string[];
  used: number;
}

export interface Catalog {
  models: RackModel[];
  fields: RackField[];
  kinds: { key: string; name: string }[];
  inventory_models: Ref[];
  can_create: boolean;
  can_manage: boolean;
}

export interface RackInput {
  room_id: number;
  name: string;
  units: number;
  note: string;
  area_id: number | null;
  position_id: number | null;
}

export interface PlaceInput {
  rack_id: number;
  unit: number;
  side: Side;
}

export interface ModelInput {
  name: string;
  kind: string;
  units: number;
  half_depth: boolean;
  ports: PortGroupInput[];
  inventory_model_id: number | null;
}

interface DeviceBase {
  name: string;
  area_id: number | null;
  position_id: number | null;
  hardware_id: number | null;
  serial: string;
}

export interface DeviceCreate extends DeviceBase {
  model_id: number | null;
  new_model: ModelInput | null;
  inventory: { kind_id: number } | null;
  place: PlaceInput | null;
}

export interface DeviceInput extends DeviceBase {
  kind: string;
  model: string;
  units: number;
  half_depth: boolean;
}

export interface InfoInput {
  firmware: string;
  maintenance_until: string | null;
  note: string;
  host_id: number | null;
  fields: Record<string, string>;
}

type Saved = Promise<{ id: number }>;
type Deleted = Promise<{ deleted: boolean }>;

// --- Adressen der Seiten --------------------------------------------------------------------

/** Racks eines Raums; mit Gerät oder Rack hebt die Ansicht es hervor. */
export function roomPath(id: number, focus: { device?: number; rack?: number } = {}): string {
  const query = focus.device ? `?geraet=${focus.device}` : focus.rack ? `?rack=${focus.rack}` : "";
  return `${RACK_ROOMS_PATH}/${id}${query}`;
}

export function devicePath(id: number): string {
  return `${RACK_DEVICES_PATH}/${id}`;
}

function idAfter(base: string, path: string): number | null {
  const rest = path.startsWith(`${base}/`) ? path.slice(base.length + 1) : "";
  return /^\d{1,9}$/.test(rest) ? Number(rest) : null;
}

export const parseRoomPath = (path: string) => idAfter(RACK_ROOMS_PATH, path);
export const parseDevicePath = (path: string) => idAfter(RACK_DEVICES_PATH, path);

// --- Racks ----------------------------------------------------------------------------------

export const fetchRacks = () => getJson<RacksData>(BASE);
export const fetchRoom = (id: number) => getJson<RoomData>(`${BASE}/raum/${id}`);
export const fetchFloor = (id: number) => getJson<RackFloor>(`${BASE}/etage/${id}`);
export const fetchRackHistory = (id: number) => getJson<NetHistory[]>(`${BASE}/rack/${id}/verlauf`);
export const createRack = (input: RackInput): Saved => postJson(`${BASE}/rack`, input);
export const updateRack = (id: number, input: RackInput): Saved =>
  putJson(`${BASE}/rack/${id}`, input);
export const deleteRack = (id: number): Deleted => deleteJson(`${BASE}/rack/${id}`);
export const exportRacks = (ids: number[] | null) =>
  downloadFile(`${BASE}/export`, { ids }, "racks.xlsx");

export interface RackBulk {
  ids: number[];
  action: "bereich" | "zustaendig" | "loeschen";
  value: number | null;
}

export const previewRackBulk = (body: RackBulk) =>
  postJson<BulkPreview>(`${BASE}/bulk/preview`, body);
export const applyRackBulk = (body: RackBulk) => postJson<BulkDone>(`${BASE}/bulk/apply`, body);

// --- Geräte ---------------------------------------------------------------------------------

const DEVICES = `${BASE}/geraete`;

export const fetchDevices = () => getJson<DevicesData>(DEVICES);
export const fetchDevice = (id: number) => getJson<DeviceDetail>(`${DEVICES}/${id}`);
export const fetchDeviceHistory = (id: number) => getJson<NetHistory[]>(`${DEVICES}/${id}/verlauf`);
export const createDevice = (input: DeviceCreate): Saved => postJson(DEVICES, input);
export const updateDevice = (id: number, input: DeviceInput): Saved =>
  putJson(`${DEVICES}/${id}`, input);
export const moveDevice = (id: number, place: PlaceInput | null): Saved =>
  putJson(`${DEVICES}/${id}/platz`, { place });
export const updateInfo = (id: number, input: InfoInput): Saved =>
  putJson(`${DEVICES}/${id}/infos`, input);
export const updatePorts = (id: number, groups: PortGroupInput[]): Saved =>
  putJson(`${DEVICES}/${id}/anschluesse`, { groups });
export const labelPort = (id: number, label: string): Saved =>
  putJson(`${BASE}/anschluesse/${id}`, { label });
export const deleteDevice = (id: number): Deleted => deleteJson(`${DEVICES}/${id}`);
export const exportDevices = (ids: number[] | null) =>
  downloadFile(`${DEVICES}/export`, { ids }, "geraete.xlsx");

/** Eintrag unter „Racks“ zu einem Gerät aus dem IT-Bestand */
export const fetchRackOfHardware = (id: number) =>
  getJson<{ device_id: number; name: string; place: string } | null>(`${BASE}/hardware/${id}`);

export interface DeviceBulk {
  ids: number[];
  action: "bereich" | "zustaendig" | "wartung" | "ausbauen" | "loeschen";
  value?: number | null;
  until?: string | null;
}

export const previewDeviceBulk = (body: DeviceBulk) =>
  postJson<BulkPreview>(`${DEVICES}/bulk/preview`, body);
export const applyDeviceBulk = (body: DeviceBulk) =>
  postJson<BulkDone>(`${DEVICES}/bulk/apply`, body);

// --- Modelle und eigene Felder --------------------------------------------------------------

export const fetchCatalog = () => getJson<Catalog>(`${BASE}/modelle`);
export const createModel = (input: ModelInput): Saved => postJson(`${BASE}/modelle`, input);
export const updateModel = (id: number, input: ModelInput): Saved =>
  putJson(`${BASE}/modelle/${id}`, input);
export const deleteModel = (id: number): Deleted => deleteJson(`${BASE}/modelle/${id}`);

export interface FieldInput {
  name: string;
  type: "text" | "datum";
  kinds: string[];
}

export const createField = (input: FieldInput): Saved => postJson(`${BASE}/felder`, input);
export const updateField = (id: number, input: FieldInput): Saved =>
  putJson(`${BASE}/felder/${id}`, input);
export const deleteField = (id: number): Deleted => deleteJson(`${BASE}/felder/${id}`);

// --- Auswahllisten --------------------------------------------------------------------------

export interface HardwareItem extends ChoiceItem {
  /** Vorlage, die zum Modell im IT-Bestand gehört */
  model_id?: number | null;
}

function choices<T extends ChoiceItem>(kind: "stellen" | "hardware" | "adressen") {
  return async (query: string): Promise<ComboResult<T>> => {
    const items = await getJson<T[]>(`${BASE}/auswahl/${kind}?q=${encodeURIComponent(query)}`);
    return { items, total: items.length };
  };
}

export const searchPositions = choices("stellen");
export const searchHardware = choices<HardwareItem>("hardware");
export const searchAddresses = choices("adressen");
export const fetchInventoryKinds = () => getJson<Ref[]>(`${BASE}/auswahl/bestand-arten`);
