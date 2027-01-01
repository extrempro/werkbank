import { isTech, roomTitle } from "./roomKinds";
import type { DeviceChoice } from "./PersonDevices";
import { contains } from "./planGeometry";
import { ApiError, deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { PaletteColor } from "../../palette";
import type { SiteOption } from "../../components/SiteTag";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import { addView, type GroupCount, type ListView } from "../../components/SortGroup";
import {
  INVENTORY_CASES_PATH,
  INVENTORY_HARDWARE_PATH,
  INVENTORY_LOANS_PATH,
  INVENTORY_LOCATIONS_PATH,
  INVENTORY_POSITIONS_PATH,
  INVENTORY_WORKPLACES_PATH,
} from "../../navigation";

const BASE = "/api/inventory";

export const INVENTORY_EDITOR_ROLE = "Bestand.Editor";
/** Städte bis Räume samt Grundriss ändern, an allen Standorten */
export const LOCATIONS_ADMIN_ROLE = "Standorte.Admin";

export type HardwareStatus = "aktiv" | "ausgemustert";
export type Whereabouts = "entsorgt" | "abgegeben" | "leasing" | "hersteller";

export const WHEREABOUTS_LABELS: Record<Whereabouts, string> = {
  entsorgt: "entsorgt",
  abgegeben: "verkauft oder abgegeben",
  leasing: "an Leasing zurück",
  hersteller: "beim Hersteller",
};

export const SOURCE_LABELS: Record<string, string> = {
  manuell: "von Hand",
  ninja: "aus NinjaOne",
};

/** Stand eines Geräts, vom Server bestimmt; „frei“ heißt wirklich zu vergeben */
export type DeviceUse =
  "zugeordnet" | "frei" | "verliehen" | "reserviert" | "rack" | "ungeklaert" | "ausgemustert";

export type DeviceReason = "ueberfaellig" | "weg" | "rueckgabe";

/** Person mit Objekt-ID; ohne Konto in Entra nur der Name */
export interface PersonRef {
  name: string;
  oid: string | null;
}

/** Offener Punkt an einem Gerät, mit dem Verleih oder Vorgang, in dem man ihn klärt */
export interface DeviceTodo {
  reason: DeviceReason;
  since: string;
  loan_id: number | null;
  case_id: number | null;
}

export interface HardwareSummary {
  id: number;
  name: string;
  /** Anzeigename: bei PCs und Notebooks der Hostname, sonst wie `name` */
  label: string;
  kind_id: number;
  kind: string;
  maker: string | null;
  model: string | null;
  serial: string;
  inventory_no: string | null;
  hostname: string;
  source: string;
  status: HardwareStatus;
  /** Raum mit Standort und Etage als Text; null ohne Raum. */
  place: string | null;
  /** Stelle oder Arbeitsplatz als Text; null ohne Zuordnung. */
  holder: string | null;
  /** Ausgegeben an die Nachfolge, nicht an die Person der Stelle */
  owner?: string;
  owner_oid?: string | null;
  /** Garantie laut Lenovo: spätestes Ende (JJJJ-MM-TT) und Stand des Abrufs */
  warranty_end?: string | null;
  warranty_status?: WarrantyStatus | null;
  use: DeviceUse;
  /** Wer das Gerät nutzt: über Stelle oder Arbeitsplatz, bei der Nachfolge diese */
  people: PersonRef[];
  /** Wie `place`, aber auch über Arbeitsplatz oder Stelle */
  where: string | null;
  /** Raum, Etage und Standort zu `where` einzeln */
  room?: string | null;
  floor?: string | null;
  site_id?: number | null;
  lent: {
    id: number;
    person: PersonRef;
    due_on: string;
    overdue: boolean;
    /** Vorab geplant: ab wann; bis dahin nur reserviert */
    starts_on: string | null;
  } | null;
  todo: DeviceTodo[];
  /** Abteilungen, die es nutzen, nach Name: über Stelle, Arbeitsplatz, Verleih oder Rack */
  departments?: DepartmentRef[];
}

export type WarrantyStatus = "ok" | "nicht_gefunden" | "mehrdeutig" | "fehler";

export interface WarrantyEntry {
  name: string;
  /** Basis, Erweiterung, Upgrade, Vertrag … */
  type: string;
  start: string | null;
  end: string | null;
}

/** Garantie laut Lenovo Support-API (letzter Abruf). */
export interface WarrantyInfo {
  status: WarrantyStatus;
  in_warranty: boolean | null;
  ends_on: string | null;
  shipped_on: string | null;
  purchased_on: string | null;
  country: string;
  /** Maschinentyp-Modell aus der Seriennummer; leer, wenn keins erkennbar */
  mtm: string;
  /** Produkt laut Lenovo, wie geliefert (zur Kontrolle) */
  product?: string;
  /** Warum kein Maschinentyp-Modell ermittelt werden konnte; leer, wenn es klappte */
  mtm_error?: string;
  entries: WarrantyEntry[];
  /** Grund des letzten Fehlers; leer, wenn der letzte Abruf geklappt hat */
  error: string;
  checked_at: string;
}

/** Filter der Hardware-Liste nach Garantie; leer: alle */
export type WarrantyFilter = "" | "bald" | "laeuft" | "abgelaufen" | "keine";

export interface Retire {
  retired_on: string;
  reason: string;
  whereabouts: Whereabouts | "";
  wiped: boolean | null;
  note: string;
}

export interface HardwareEvent {
  occurred_at: string;
  who: string;
  /** Objekt-ID der Person; leer bei Einträgen der Werkbank */
  who_oid?: string | null;
  text: string;
}

export interface DeviceLocation {
  room_id: number;
  room: string;
  floor_id: number;
  floor: string;
  section: string;
  site: string;
  city: string;
}

export interface HolderRef {
  kind: "stelle" | "arbeitsplatz";
  id: number;
  label: string;
}

/** Stelle, bei der ein Gerät ist (auch über den Arbeitsplatz), mit ihrer Person */
export interface HolderPosition {
  id: number;
  number: string;
  name: string;
  person: PersonRef | null;
}

export interface Hardware extends HardwareSummary {
  location: DeviceLocation | null;
  /** Standort zu `where`, für die Marke */
  site_ref?: SiteOption | null;
  /** Kenndaten aus NinjaOne; null bei Geräten ohne Eintrag in NinjaOne */
  ninja: NinjaInfo | null;
  /** Monitor: Rechner, an dem er laut NinjaOne zuletzt hing */
  connected_to: LinkedDevice | null;
  /** Rechner: Monitore, die laut NinjaOne zuletzt an ihm hingen */
  monitors: LinkedDevice[];
  /** Technische Daten des Modells aus Lenovo PSREF; null, wenn nie abgefragt */
  psref: PsrefInfo | null;
  /** Garantie laut Lenovo; null, wenn nie abgefragt */
  warranty?: WarrantyInfo | null;
  /** Offener Verleih, in dem das Gerät gerade ist */
  loan: LoanRef | null;
  /** Anschaffungsdatum JJJJ-MM-TT */
  purchased_on: string | null;
  holder_ref: HolderRef | null;
  holder_positions: HolderPosition[];
  position_id: number | null;
  workplace_id: number | null;
  model_id: number | null;
  maker_id: number | null;
  note: string;
  has_storage: boolean;
  created_at: string;
  retire: Retire | null;
  events: HardwareEvent[];
}

export interface HardwareInput {
  kind_id: number;
  model_id: number | null;
  name: string;
  serial: string;
  hostname: string;
  note: string;
  /** Anschaffungsdatum JJJJ-MM-TT oder null */
  purchased_on: string | null;
  room_id: number | null;
  position_id: number | null;
  workplace_id: number | null;
}

export interface RetireInput {
  reason_id: number;
  whereabouts: Whereabouts;
  retired_on: string;
  wiped: boolean;
  note: string;
}

export interface Kind {
  id: number;
  name: string;
  has_storage: boolean;
  used: number;
  /** Nutzungsdauer in Jahren (Erneuerungsbedarf in der Statistik); null = keine */
  lifetime_years?: number | null;
}

export interface Model {
  id: number;
  name: string;
  used: number;
}

export interface Maker {
  id: number;
  name: string;
  models: Model[];
}

export interface Reason {
  id: number;
  name: string;
  used: number;
}

/** Abteilung mit Farbe und Kürzel für ihre Marke (components/DeptTag.tsx) */
export interface DepartmentRef {
  id: number;
  name: string;
  /** Schlüssel aus palette.ts */
  color: string;
  short: string;
}

export interface Department extends DepartmentRef {
  used: number;
}

export interface KitRow {
  label: string;
  count: number;
  kind_ids: number[];
}

export interface Kit {
  id: number;
  name: string;
  /** an so vielen Arbeitsplätzen gewählt */
  used: number;
  rows: KitRow[];
}

/** Zweck eines Pool-Arbeitsplatzes (Stammdaten); ``used`` = so viele Arbeitsplätze. */
export interface Purpose {
  id: number;
  name: string;
  used: number;
}

/** Rolle eines Rack-Geräts (Stammdaten); ``used`` = so viele Rack-Geräte. */
export interface RackRole {
  id: number;
  name: string;
  /** Schlüssel aus palette.ts */
  color: string;
  used: number;
}

export interface MasterData {
  kinds: Kind[];
  makers: Maker[];
  reasons: Reason[];
  departments: Department[];
  purposes: Purpose[];
  rack_roles: RackRole[];
  kits: Kit[];
}

/** Die Reiter eines Geräts; der erste hat keinen eigenen Pfadteil. */
export type HardwareTab = "uebersicht" | "technik" | "verlauf";

export const HARDWARE_TABS: { id: HardwareTab; label: string }[] = [
  { id: "uebersicht", label: "Überblick" },
  { id: "technik", label: "Technik" },
  { id: "verlauf", label: "Verlauf" },
];

export function hardwarePath(id: number, tab: HardwareTab = "uebersicht"): string {
  return tab === "uebersicht"
    ? `${INVENTORY_HARDWARE_PATH}/${id}`
    : `${INVENTORY_HARDWARE_PATH}/${id}/${tab}`;
}

/** Gerät und Reiter aus dem Pfad, z. B. „/bestand/hardware/7/verlauf“; sonst null. */
export function parseHardwarePath(path: string): { id: number; tab: HardwareTab } | null {
  const match = /^\/bestand\/hardware\/(\d{1,9})(?:\/(standort|technik|verlauf))?$/.exec(path);
  if (!match) {
    return null;
  }
  // „standort“ war bis 0.402 ein eigener Reiter und steht jetzt im Überblick
  const tab = HARDWARE_TABS.find((entry) => entry.id === match[2])?.id ?? "uebersicht";
  return { id: Number(match[1]), tab };
}

export type ListState = HardwareStatus | "alle";

/** Status-Chips der Hardware-Liste */
export type HardwareFilter =
  ListState | "zugeordnet" | "rack" | "frei" | "verliehen" | "reserviert" | "ungeklaert";

/** Gleiche offene Punkte, über den ganzen Bestand gezählt */
export interface HardwareTodoGroup {
  reason: DeviceReason;
  count: number;
  /** seit wann der älteste offen ist */
  since: string;
  /** Gerät, wenn es nur eines ist */
  hardware_id: number | null;
}

export interface HardwareList {
  items: HardwareSummary[];
  /** Treffer insgesamt (Status, Art, Suche) */
  total: number;
  /** Arten, die es mit diesem Status gibt */
  kinds: { id: number; name: string }[];
  /** IDs aller Treffer, für „Alle N Treffer wählen“ */
  ids: number[];
  /** Gruppen der ganzen Trefferliste (nur beim Gruppieren) */
  groups?: GroupCount[];
  /** Geräte je Status-Chip, über den ganzen Bestand */
  counts: Record<HardwareFilter, number>;
  todo: { total: number; groups: HardwareTodoGroup[] };
  /** Standorte, an denen Geräte sind */
  sites: SiteOption[];
  /** Abteilungen, die Geräte nutzen */
  departments?: DepartmentRef[];
}

export function fetchHardwareList(
  state: HardwareFilter,
  query = "",
  kindId: number | null = null,
  offset = 0,
  limit = PAGE_SIZE,
  view?: ListView,
  warranty: WarrantyFilter = "",
  reason = "",
  /** Standort und Abteilung (0: ohne) und abgelaufene Nutzungsdauer */
  place: { site?: number | null; renewal?: boolean; department?: number | null } = {},
): Promise<HardwareList> {
  const params = pageQuery(state, query, offset, limit, view);
  return getJson(
    `${BASE}/hardware?${params}${kindId === null ? "" : `&kind=${kindId}`}${
      warranty ? `&warranty=${warranty}` : ""
    }${reason ? `&reason=${encodeURIComponent(reason)}` : ""}${
      place.site == null ? "" : `&site=${place.site}`
    }${place.renewal ? "&renewal=true" : ""}${
      place.department == null ? "" : `&department=${place.department}`
    }`,
  );
}

export type HardwareBulkField = "room_id" | "kind_id" | "model_id" | "purchased_on";

export interface HardwareBulk {
  ids: number[];
  action: "setzen" | "ausmustern";
  field?: HardwareBulkField;
  /** ID als Text, Datum JJJJ-MM-TT; leer = kein Raum, kein Modell, Datum unbekannt */
  value?: string;
  retire?: RetireInput;
}

export function previewHardwareBulk(body: HardwareBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/hardware/bulk/preview`, body, { quiet: true });
}

export function applyHardwareBulk(
  body: HardwareBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> {
  return postJson(`${BASE}/hardware/bulk/apply`, body);
}

/** Geräte als Excel-Datei: die gewählten (`ids`) oder alle Treffer des Filters. */
export function exportHardware(
  filter:
    | { ids: number[] }
    | {
        state: HardwareFilter;
        q: string;
        kind: number | null;
        sort?: string;
        group?: string;
        warranty?: WarrantyFilter;
        reason?: string;
        site?: number | null;
        renewal?: boolean;
        department?: number | null;
      },
): Promise<void> {
  return downloadFile(`${BASE}/hardware/export`, filter, "hardware.xlsx");
}

export function fetchHardware(id: number): Promise<Hardware> {
  return getJson(`${BASE}/hardware/${id}`);
}

export function createHardware(
  body: HardwareInput & { inventory_no: string | null },
): Promise<Hardware> {
  return postJson(`${BASE}/hardware`, body, { quiet: true });
}

export function updateHardware(id: number, body: HardwareInput): Promise<Hardware> {
  return putJson(`${BASE}/hardware/${id}`, body, { quiet: true });
}

/** Ziel einer Zuordnung; beides leer = niemandem */
export interface HolderTarget {
  position_id: number | null;
  workplace_id: number | null;
  /** Eigener Raum danach; leer = der Ort kommt über Stelle oder Arbeitsplatz */
  room_id: number | null;
}

/** Nur die Zuordnung ändern. Hat sie sich seit dem Laden geändert, lehnt der Server ab. */
export function setHolder(
  device: Pick<Hardware, "id" | "position_id" | "workplace_id"> &
    // Fehlt der Raum (Auswahl freier Geräte), prüft der Server ihn nicht
    Partial<Pick<Hardware, "location">>,
  target: HolderTarget,
): Promise<Hardware> {
  return putJson(
    `${BASE}/hardware/${device.id}/holder`,
    {
      ...target,
      before_position_id: device.position_id,
      before_workplace_id: device.workplace_id,
      ...(device.location === undefined
        ? {}
        : { before_room_id: device.location?.room_id ?? null }),
    },
    { quiet: true },
  );
}

export function setInventoryNo(id: number, inventoryNo: string | null): Promise<Hardware> {
  return putJson(
    `${BASE}/hardware/${id}/inventory-no`,
    { inventory_no: inventoryNo },
    { quiet: true },
  );
}

export function retireHardware(id: number, body: RetireInput): Promise<Hardware> {
  return postJson(`${BASE}/hardware/${id}/retire`, body, { quiet: true });
}

export function reactivateHardware(id: number): Promise<Hardware> {
  return postJson(`${BASE}/hardware/${id}/reactivate`, {}, { quiet: true });
}

export function fetchMasterData(): Promise<MasterData> {
  return getJson(`${BASE}/master-data`);
}

export type MasterKind = "kinds" | "makers" | "reasons" | "departments" | "purposes" | "rack-roles";

export function createEntry(
  kind: MasterKind,
  body: { name: string; has_storage?: boolean; color?: string },
): Promise<MasterData> {
  return postJson(`${BASE}/${kind}`, body, { quiet: true });
}

export function updateEntry(
  kind: MasterKind,
  id: number,
  body: { name: string; has_storage?: boolean; color?: string; short?: string },
): Promise<MasterData> {
  return putJson(`${BASE}/${kind}/${id}`, body, { quiet: true });
}

export function deleteEntry(kind: MasterKind | "models" | "kits", id: number): Promise<MasterData> {
  return deleteJson(`${BASE}/${kind}/${id}`, { quiet: true });
}

export function createModel(makerId: number, name: string): Promise<MasterData> {
  return postJson(`${BASE}/makers/${makerId}/models`, { name }, { quiet: true });
}

export function updateModel(id: number, name: string): Promise<MasterData> {
  return putJson(`${BASE}/models/${id}`, { name }, { quiet: true });
}

export function saveKit(id: number | null, body: { name: string; rows: KitRow[] }) {
  return id === null
    ? postJson<MasterData>(`${BASE}/kits`, body, { quiet: true })
    : putJson<MasterData>(`${BASE}/kits/${id}`, body, { quiet: true });
}

/** Text für Hersteller und Modell, z. B. „Hersteller A Monitor 27“; ohne Modell „–“. */
export function modelLabel(device: Pick<HardwareSummary, "maker" | "model">): string {
  return device.model ? `${device.maker ?? ""} ${device.model}`.trim() : "–";
}

/** Was unter dem Anzeigenamen steht: das Modell, ohne Modell die Bezeichnung hinter dem Hostnamen. */
export function deviceSub(
  device: Pick<HardwareSummary, "maker" | "model" | "name" | "label">,
): string {
  if (device.model) {
    return modelLabel(device);
  }
  return device.label === device.name ? "" : device.name;
}

/** Suche über Bezeichnung, Art, Modell, Seriennummer, Inventurnummer, Hostname und Standort. */
/** Datum als „TT.MM.JJJJ“. */
export function formatDay(value: string | null): string {
  if (!value) {
    return "–";
  }
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}.${month}.${year}`;
}

/** Zeitpunkt als Datum in deutscher Schreibweise (ohne Uhrzeit). */
export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "–" : date.toLocaleDateString("de-DE");
}

/** Heute als „JJJJ-MM-TT“ in der Ortszeit. */
export function today(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

// --- Standorte ---------------------------------------------------------------------------

export interface RoomBrief {
  id: number;
  name: string;
  description: string;
  kind: RoomKind;
}

export interface FloorBrief {
  id: number;
  name: string;
  position: number;
  has_plan: boolean;
  rooms: RoomBrief[];
  /** Freie Arbeitsplätze auf der Etage (ohne Stelle, kein Pool); fehlt ohne „IT-Bestand“. */
  workplaces_free?: number;
}

export interface SectionNode {
  id: number;
  name: string;
  floors: FloorBrief[];
}

export interface SiteNode {
  id: number;
  name: string;
  /** Schlüssel aus palette.ts */
  color?: string;
  sections: SectionNode[];
}

export interface CityNode {
  id: number;
  name: string;
  sites: SiteNode[];
}

export interface Locations {
  cities: CityNode[];
}

/** leer: „Büro & übrige“; Technikräume erkennt `isTech` */
export type RoomKind = "" | "flur" | "serverraum" | "verteiler";
export const ROOM_KIND_OPTIONS: readonly { value: RoomKind; label: string }[] = [
  { value: "", label: "Raum" },
  { value: "flur", label: "Flur" },
  { value: "serverraum", label: "Serverraum" },
  { value: "verteiler", label: "Etagenverteiler" },
];

/** „Serverraum“, „Etagenverteiler“ oder „Flur“; leer bei anderen Räumen */
export const roomKindText = (kind: RoomKind) =>
  kind ? (ROOM_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? "") : "";

/** Auswahl „Räume zeigen“ bei „Standorte“ */
export type RoomShow = "alle" | "technik" | "buero";
export const ROOM_SHOW_OPTIONS: readonly { value: RoomShow; label: string }[] = [
  { value: "alle", label: "Alle" },
  { value: "technik", label: "Technik" },
  { value: "buero", label: "Büro & übrige" },
];

export const roomFits = (room: { kind: RoomKind }, show: RoomShow) =>
  show === "alle" || (show === "technik") === isTech(room.kind);

/** Baum nur mit den Räumen der Auswahl, damit alle Zahlen dazu passen. */
export function showRooms(tree: Locations, show: RoomShow): Locations {
  if (show === "alle") {
    return tree;
  }
  const floorOf = (floor: FloorBrief): FloorBrief => ({
    ...floor,
    rooms: floor.rooms.filter((room) => roomFits(room, show)),
    // Freie Plätze gibt es nur je Etage, nicht je Art; sie zählen bei den Büros
    workplaces_free: show === "technik" ? 0 : floor.workplaces_free,
  });
  return {
    cities: tree.cities.map((city) => ({
      ...city,
      sites: city.sites.map((site) => ({
        ...site,
        sections: site.sections.map((section) => ({
          ...section,
          floors: section.floors.map(floorOf),
        })),
      })),
    })),
  };
}

export interface Room {
  id: number;
  name: string;
  /** freiwillig: Nutzung oder Beschreibung */
  description: string;
  /** Technikraum; nur dort stehen Racks */
  kind: RoomKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Ecken der Reihe nach in Prozent des Grundrisses; ohne Ecken ein Rechteck */
  corners?: RoomCorner[] | null;
  hardware: number;
  /** Arbeitsplätze im Raum, davon ohne Stelle */
  workplaces: number;
  workplaces_free: number;
  /** Personen der Stellen an den Arbeitsplätzen im Raum */
  people: PersonRef[];
}

export type RoomCorner = readonly [number, number];

/**
 * Angaben zum Anlegen und Ändern. ``corners``: Ecken eines Vielecks, leer für ein Rechteck; ohne
 * die Angabe bleibt die Form und wandert mit dem Rechteck.
 */
export interface RoomBody extends RoomRect {
  name: string;
  /** ohne Angabe bleiben Beschreibung und Art, wie sie sind */
  description?: string;
  kind?: RoomKind;
  corners?: readonly RoomCorner[];
}

export interface RoomRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Floor {
  id: number;
  name: string;
  position: number;
  section_id: number;
  section: string;
  site_id: number;
  site: string;
  city_id: number;
  city: string;
  /** ``rotation``: Drehung beim Anzeigen im Uhrzeigersinn; Räume und Plätze sind ungedreht gespeichert */
  plan: { url: string; width: number; height: number; rotation: PlanRotation } | null;
  rooms: Room[];
  /** Arbeitsplätze mit gesetztem Platz; x und y in Prozent der Etage */
  workplaces: FloorSpot[];
}

export interface FloorSpot {
  id: number;
  number: string;
  room_id: number;
  x: number;
  y: number;
  shared: boolean;
  /** Pool-Arbeitsplatz: gehört absichtlich keiner Stelle und zählt nie als frei */
  pool?: boolean;
  positions: { number: string; name: string; person_name: string; person_oid?: string }[];
  hardware: { name: string; kind: string }[];
  hardware_more: number;
}

/** Inhalt des Info-Fensters am Platz: Überschrift und Zeilen (nur Text). */
export function spotInfo(spot: FloorSpot, room: string | null): { title: string; lines: string[] } {
  const title = [
    spot.number,
    room ? roomTitle(room) : "",
    spot.pool ? "Pool" : spot.shared ? "geteilt" : "einzeln",
  ]
    .filter(Boolean)
    .join(" · ");
  const lines =
    spot.positions.length === 0
      ? ["Keine Stelle"]
      : spot.positions.map(
          (position) =>
            `${position.number} ${position.name} – ${position.person_name || "unbesetzt"}`,
        );
  if (spot.hardware.length === 0) {
    lines.push("Keine Hardware");
  } else {
    const devices = spot.hardware.map((device) =>
      device.kind ? `${device.name} (${device.kind})` : device.name,
    );
    lines.push(
      `Hardware: ${devices.join(", ")}${spot.hardware_more > 0 ? ` und ${spot.hardware_more} weitere` : ""}`,
    );
  }
  return { title, lines };
}

/** Etage und Raum aus dem Pfad, z. B. „/bestand/standorte/etage/4/raum/9“. */
/** Ebene über der Etage, die bei „Standorte“ gewählt sein kann. */
export type LocationLevel = "stadt" | "standort" | "abschnitt";

export interface LocationRoute {
  floorId: number | null;
  roomId: number | null;
  /** gewählte Stadt, Standort oder Abschnitt (statt einer Etage) */
  node?: { level: LocationLevel; id: number };
}

export function parseLocationPath(path: string): LocationRoute | null {
  if (path === INVENTORY_LOCATIONS_PATH) {
    return { floorId: null, roomId: null };
  }
  const level = /^\/bestand\/standorte\/(stadt|standort|abschnitt)\/(\d{1,9})$/.exec(path);
  if (level) {
    return {
      floorId: null,
      roomId: null,
      node: { level: level[1] as LocationLevel, id: Number(level[2]) },
    };
  }
  const match = /^\/bestand\/standorte\/etage\/(\d{1,9})(?:\/raum\/(\d{1,9}))?$/.exec(path);
  if (!match) {
    return null;
  }
  return { floorId: Number(match[1]), roomId: match[2] ? Number(match[2]) : null };
}

export function levelPath(level: LocationLevel, id: number): string {
  return `${INVENTORY_LOCATIONS_PATH}/${level}/${id}`;
}

export function locationPath(floorId: number, roomId: number | null = null): string {
  const base = `${INVENTORY_LOCATIONS_PATH}/etage/${floorId}`;
  return roomId === null ? base : `${base}/raum/${roomId}`;
}

export function fetchLocations(): Promise<Locations> {
  return getJson(`${BASE}/locations`);
}

export function fetchFloor(id: number): Promise<Floor> {
  return getJson(`${BASE}/floors/${id}`);
}

export type LevelKind = "cities" | "sites" | "sections";

export function createLevel(
  kind: LevelKind,
  body: { name: string; city_id?: number; site_id?: number },
): Promise<Locations> {
  return postJson(`${BASE}/${kind}`, body, { quiet: true });
}

/** Name ändern, am Standort auch die Farbe */
export function renameLevel(
  kind: LevelKind,
  id: number,
  name: string,
  color?: PaletteColor,
): Promise<Locations> {
  return putJson(`${BASE}/${kind}/${id}`, color ? { name, color } : { name }, { quiet: true });
}

export function deleteLevel(kind: LevelKind | "floors", id: number): Promise<Locations> {
  return deleteJson(`${BASE}/${kind}/${id}`, { quiet: true });
}

export function createFloor(body: {
  name: string;
  section_id: number;
  position: number;
}): Promise<Floor> {
  return postJson(`${BASE}/floors`, body, { quiet: true });
}

export function updateFloor(id: number, body: { name: string; position: number }): Promise<Floor> {
  return putJson(`${BASE}/floors/${id}`, body, { quiet: true });
}

export function createRoom(floorId: number, body: RoomBody): Promise<Floor> {
  return postJson(`${BASE}/floors/${floorId}/rooms`, body, { quiet: true });
}

export function updateRoom(id: number, body: RoomBody): Promise<Floor> {
  return putJson(`${BASE}/rooms/${id}`, body, { quiet: true });
}

export function deleteRoom(id: number): Promise<Floor> {
  return deleteJson(`${BASE}/rooms/${id}`, { quiet: true });
}

export function deletePlan(floorId: number): Promise<Floor> {
  return deleteJson(`${BASE}/floors/${floorId}/plan`, { quiet: true });
}

export const PLAN_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Dreht den Grundriss beim Anzeigen (im Uhrzeigersinn). */
export function rotatePlan(floorId: number, rotation: PlanRotation): Promise<Floor> {
  return putJson(`${BASE}/floors/${floorId}/plan/rotation`, { rotation }, { quiet: true });
}

// --- Drehung des Grundrisses ---------------------------------------------------------------
// Gespeichert wird immer in Prozent des ungedrehten Bilds; gedreht wird nur beim Anzeigen.

export type PlanRotation = 0 | 90 | 180 | 270;

export const PLAN_ROTATIONS: readonly PlanRotation[] = [0, 90, 180, 270];

type Point = { x: number; y: number };

/** Punkt des ungedrehten Bilds → Punkt in der Anzeige. */
export function pointToView(point: Point, rotation: PlanRotation): Point {
  switch (rotation) {
    case 90:
      return { x: 100 - point.y, y: point.x };
    case 180:
      return { x: 100 - point.x, y: 100 - point.y };
    case 270:
      return { x: point.y, y: 100 - point.x };
    default:
      return point;
  }
}

/** Punkt in der Anzeige → Punkt des ungedrehten Bilds (zum Speichern). */
export function pointToPlan(point: Point, rotation: PlanRotation): Point {
  switch (rotation) {
    case 90:
      return { x: point.y, y: 100 - point.x };
    case 180:
      return { x: 100 - point.x, y: 100 - point.y };
    case 270:
      return { x: 100 - point.y, y: point.x };
    default:
      return point;
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function rectThrough(a: Point, b: Point): RoomRect {
  const rect = rectFromPoints(a, b);
  return { x: round(rect.x), y: round(rect.y), w: round(rect.w), h: round(rect.h) };
}

/** Rechteck des ungedrehten Bilds → Rechteck in der Anzeige. */
export function rectToView(rect: RoomRect, rotation: PlanRotation): RoomRect {
  return rectThrough(
    pointToView({ x: rect.x, y: rect.y }, rotation),
    pointToView({ x: rect.x + rect.w, y: rect.y + rect.h }, rotation),
  );
}

/** Rechteck in der Anzeige → Rechteck des ungedrehten Bilds (zum Speichern). */
export function rectToPlan(rect: RoomRect, rotation: PlanRotation): RoomRect {
  return rectThrough(
    pointToPlan({ x: rect.x, y: rect.y }, rotation),
    pointToPlan({ x: rect.x + rect.w, y: rect.y + rect.h }, rotation),
  );
}

/** Lädt den Grundriss hoch; der Inhalt der Anfrage ist das Bild selbst. */
export async function uploadPlan(floorId: number, file: File): Promise<Floor> {
  const response = await fetch(`${BASE}/floors/${floorId}/plan`, {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });
  if (!response.ok) {
    let detail: string | null = null;
    try {
      const body: unknown = await response.json();
      if (typeof body === "object" && body !== null && "detail" in body) {
        const value = (body as { detail: unknown }).detail;
        detail = typeof value === "string" ? value : null;
      }
    } catch {
      // ohne Text
    }
    throw new ApiError(response.status, false, detail);
  }
  return (await response.json()) as Floor;
}

/**
 * Nummer und Nutzung aus einem Raumnamen wie „2.14 - Lager“; sonst null. Dieselbe Regel wie
 * auf dem Server (`split_name` in backend/werkbank/modules/inventory/rooms_split.py).
 */
export function splitRoomName(name: string): { number: string; description: string } | null {
  const found =
    /^((?:(?:R|Raum|Zi|Zimmer|Nr)\.?\s?)?\d[\p{L}\p{N}_./]{0,15})(?:\s?[–—:]\s?|\s-\s?|-\s)(\p{L}.*)$/iu.exec(
      name,
    );
  return found?.[1] && found[2] ? { number: found[1], description: found[2] } : null;
}

/** Vorschau: Nummer und Nutzung aller Räume einer Etage trennen. */
export function previewRoomSplit(floorId: number): Promise<BulkPreview> {
  return getJson(`${BASE}/floors/${floorId}/rooms/split`);
}

export function applyRoomSplit(floorId: number): Promise<BulkDone> {
  return postJson(`${BASE}/floors/${floorId}/rooms/split`, {}, { quiet: true });
}

/** Rechteck auf 0–100 % begrenzen und auf zwei Stellen runden. */
/** Kleinster Raum in Prozent der Breite und Höhe, wie am Server */
export const ROOM_MIN = 0.3;

export function clampRect(rect: RoomRect, min = ROOM_MIN): RoomRect {
  const round = (value: number) => Math.round(value * 100) / 100;
  const w = Math.min(100, Math.max(min, rect.w));
  const h = Math.min(100, Math.max(min, rect.h));
  const x = Math.min(100 - w, Math.max(0, rect.x));
  const y = Math.min(100 - h, Math.max(0, rect.y));
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

/** Rechteck aus zwei Punkten (beim Aufziehen), unabhängig von der Richtung. */
export function rectFromPoints(
  start: { x: number; y: number },
  end: { x: number; y: number },
): RoomRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.abs(end.x - start.x),
    h: Math.abs(end.y - start.y),
  };
}

export interface FloorHit {
  kind: "Stadt" | "Standort" | "Abschnitt" | "Etage" | "Raum" | "Rack" | "Access Point";
  name: string;
  path: string;
  /** Ziel bei „Standorte“ */
  href: string;
}

/** Suche im Baum: Städte, Standorte, Abschnitte, Etagen und Räume (höchstens 12). */
export function searchLocations(tree: Locations, query: string): FloorHit[] {
  const needle = query.trim().toLocaleLowerCase("de");
  if (!needle) {
    return [];
  }
  const hits: FloorHit[] = [];
  const has = (value: string) => value.toLocaleLowerCase("de").includes(needle);
  for (const city of tree.cities) {
    if (has(city.name)) {
      hits.push({ kind: "Stadt", name: city.name, path: "", href: levelPath("stadt", city.id) });
    }
    for (const site of city.sites) {
      if (has(site.name)) {
        hits.push({
          kind: "Standort",
          name: site.name,
          path: city.name,
          href: levelPath("standort", site.id),
        });
      }
      for (const section of site.sections) {
        if (has(section.name)) {
          hits.push({
            kind: "Abschnitt",
            name: section.name,
            path: `${city.name} › ${site.name}`,
            href: levelPath("abschnitt", section.id),
          });
        }
        for (const floor of section.floors) {
          const where = `${site.name} › ${section.name}`;
          if (has(floor.name)) {
            hits.push({
              kind: "Etage",
              name: floor.name,
              path: where,
              href: locationPath(floor.id),
            });
          }
          for (const room of floor.rooms) {
            const label = [room.name, room.description].filter(Boolean).join(" ");
            if (has(label) || has(roomKindText(room.kind))) {
              hits.push({
                kind: "Raum",
                name: label,
                path: [roomKindText(room.kind), `${where} › ${floor.name}`]
                  .filter(Boolean)
                  .join(", "),
                href: locationPath(floor.id, room.id),
              });
            }
          }
        }
      }
    }
  }
  return hits.slice(0, 12);
}

export function firstFloorId(tree: Locations): number | null {
  for (const city of tree.cities) {
    for (const site of city.sites) {
      for (const section of site.sections) {
        const floor = section.floors[0];
        if (floor) {
          return floor.id;
        }
      }
    }
  }
  return null;
}

const LAST_LOCATION_KEY = "werkbank-standort-zuletzt";

/** Merkt die zuletzt geöffnete Etage, den Raum oder die Ebene (je Browser). */
export function rememberLocation(path: string): void {
  try {
    window.localStorage.setItem(LAST_LOCATION_KEY, path);
  } catch {
    // ohne Speicher eben nicht gemerkt
  }
}

/**
 * Zuletzt geöffneter Standort, wenn es ihn im Baum noch gibt; sonst null.
 * Gemerkt wird die Adresse (Etage mit Raum, Stadt, Standort oder Abschnitt).
 */
export function lastLocationPath(tree: Locations): string | null {
  let path: string | null;
  try {
    path = window.localStorage.getItem(LAST_LOCATION_KEY);
  } catch {
    return null;
  }
  const prefix = `${INVENTORY_LOCATIONS_PATH}/`;
  if (!path?.startsWith(prefix)) {
    return null;
  }
  const match = /^(etage|stadt|standort|abschnitt)\/(\d+)(?:\/raum\/\d+)?$/.exec(
    path.slice(prefix.length),
  );
  if (!match) {
    return null;
  }
  const id = Number(match[2]);
  const kind = match[1];
  const exists = tree.cities.some(
    (city) =>
      (kind === "stadt" && city.id === id) ||
      city.sites.some(
        (site) =>
          (kind === "standort" && site.id === id) ||
          site.sections.some(
            (section) =>
              (kind === "abschnitt" && section.id === id) ||
              (kind === "etage" && section.floors.some((floor) => floor.id === id)),
          ),
      ),
  );
  return exists ? path : null;
}

/** Raum als Eintrag für die Auswahl mit Suche (z. B. beim Bearbeiten eines Arbeitsplatzes). */
/** Standort eines Geräts als Eintrag für die Raumauswahl (wie die Suche ihn liefert). */
export function locationItem(location: DeviceLocation): LookupItem {
  return {
    id: location.room_id,
    label: roomTitle(location.room),
    detail: `${location.city} / ${location.site} / ${location.section} / ${location.floor}`,
    floor_id: location.floor_id,
  };
}

export function roomItem(tree: Locations, roomId: number | null): LookupItem | null {
  if (roomId === null) {
    return null;
  }
  for (const city of tree.cities) {
    for (const site of city.sites) {
      for (const section of site.sections) {
        for (const floor of section.floors) {
          const room = floor.rooms.find((entry) => entry.id === roomId);
          if (room) {
            return {
              id: room.id,
              label: roomTitle(room.name),
              detail: `${city.name} / ${site.name} / ${section.name} / ${floor.name}`,
              floor_id: floor.id,
            };
          }
        }
      }
    }
  }
  return null;
}

// --- Stellen und Arbeitsplätze ---------------------------------------------------------------

export interface Person {
  oid: string;
  name: string;
  upn: string;
  department?: string;
  job_title?: string;
  enabled?: boolean;
}

export interface PositionBrief {
  id: number;
  number: string;
  name: string;
  /** leer = unbesetzt */
  person_name: string;
  /** fehlt bei einem Namen ohne Konto in Entra */
  person_oid?: string | null;
}

export interface WorkplaceBrief {
  id: number;
  number: string;
  name: string;
  shared: boolean;
  place: string | null;
  pool?: boolean;
}

export interface PositionSummary {
  id: number;
  number: string;
  name: string;
  department_id: number | null;
  department: string;
  department_ref: DepartmentRef | null;
  person: Person | null;
  /** Name ohne Konto in Entra (nur ohne Person) */
  person_text?: string;
  staff_group?: string;
  workplaces: number;
  hardware: number;
  /** Standorte der Arbeitsplätze, z. B. „Haus Nord, Haus Süd“; leer ohne Arbeitsplatz */
  sites: string;
  /** Ohne Konto und ohne Arbeitsplatz und Hardware: in der Liste ausgeblendet */
  hidden?: boolean;
  /** Zur Personalliste: gelistet, fehlt, ausserhalb oder leer (noch kein Abgleich) */
  list_status?: "gelistet" | "fehlt" | "ausserhalb" | "";
  /** Pool-Arbeitsplätze der Abteilung (möglich, nicht fest zugeordnet) */
  pool_workplaces?: number;
  /** Wer die Stelle nach einer Übergabezeit übernimmt */
  successor?: PositionSuccessor | null;
  /** Arbeitsplätze mit Raum */
  seats?: PositionSeat[];
  /** Geräte nach Art, ohne die an geteilten Arbeitsplätzen */
  kinds?: KindCount[];
  /** Was an der Stelle zu klären ist */
  todo?: PositionTodo[];
}

export interface PositionSeat {
  id: number;
  number: string;
  room: string;
  place: string | null;
  shared: boolean;
}

export type PositionReason = "konto" | "personalliste" | "start";

export interface PositionTodo {
  reason: PositionReason;
  exit_id: number | null;
  entry_id: number | null;
  first_day: string | null;
}

export type PositionFilter = "alle" | "besetzt" | "unbesetzt" | "wechsel";

export const POSITION_FILTERS: { id: PositionFilter; label: string }[] = [
  { id: "alle", label: "Alle" },
  { id: "besetzt", label: "Besetzt" },
  { id: "unbesetzt", label: "Unbesetzt" },
  { id: "wechsel", label: "Wechsel steht an" },
];

export interface PositionList extends PageOf<PositionSummary> {
  /** Über den ganzen Bestand, unabhängig von Filter und Suche */
  counts: Record<PositionFilter, number>;
  /** Abteilungen mit Stellen, für den Filter */
  departments?: DepartmentRef[];
  todo: {
    total: number;
    groups: { reason: PositionReason; count: number; position_id: number | null }[];
  };
}

export interface PositionSuccessor {
  entry_id: number;
  name: string;
  first_day: string;
  leave_on: string | null;
  /** Das Konto ist bestätigt */
  confirmed: boolean;
  person_oid: string | null;
}

/** Hardware an einem Arbeitsplatz der Stelle (nicht direkt an der Stelle). */
export interface WorkplaceHardware {
  workplace: WorkplaceBrief;
  /** Wie viele Stellen den Arbeitsplatz nutzen */
  positions: number;
  devices: HardwareSummary[];
}

export interface PoolWorkplace extends WorkplaceBrief {
  purpose: string | null;
  /** Ausstattung nach Vorlage; null ohne Vorlage */
  complete: boolean | null;
  missing: number;
}

export interface Position extends PositionSummary {
  note: string;
  created_at: string;
  /** `lacking`: was laut Vorlage am Arbeitsplatz fehlt */
  workplace_list: (WorkplaceBrief & { lacking?: { label: string; count: number }[] })[];
  /** Pool-Arbeitsplätze der Abteilung, die die Stelle nutzen kann */
  pool_list?: PoolWorkplace[];
  /** Stellen der Abteilung, die sich den Pool teilen */
  pool_positions?: number;
  /** Nur Hardware, die direkt an der Stelle hängt */
  hardware_list: HardwareSummary[];
  workplace_hardware: WorkplaceHardware[];
  events: HardwareEvent[];
}

export interface PositionInput {
  name: string;
  department_id: number | null;
  staff_group: string;
  person: Person | null;
  /** Name ohne Konto in Entra; gilt nur ohne Person */
  person_text: string;
  note: string;
  /** Steht absichtlich nicht in der Personalliste; fehlt: unverändert */
  outside_list?: boolean;
  /** Beim Wechsel der Person: was je Gerät passiert */
  devices?: DeviceChoice[];
}

export interface EquipmentRow {
  label: string;
  need: number;
  have: number;
  kinds: string[];
  /** Geräte, die die Zeile erfüllen: am Arbeitsplatz oder an einer seiner Stellen */
  devices: HardwareSummary[];
}

/** Geräte einer Art, z. B. zwei Monitore */
export interface KindCount {
  kind: string;
  count: number;
}

export interface Equipment {
  kit: string;
  complete: boolean;
  missing: number;
  rows: EquipmentRow[];
  /** Geräte am Arbeitsplatz, die die Vorlage nicht verlangt */
  others: HardwareSummary[];
}

/** Besetzte Arbeitsplätze, an denen dasselbe Teil der Vorlage fehlt */
export interface MissingGroup {
  reason: string;
  count: number;
  /** davon fehlt das Teil mehrfach */
  several: number;
  workplace_id: number | null;
}

export interface WorkplaceList extends PageOf<WorkplaceSummary> {
  /** Über den ganzen Bestand, unabhängig von Filter und Suche */
  counts: Record<WorkplaceFilter, number>;
  todo: { total: number; groups: MissingGroup[] };
  /** Standorte, an denen Arbeitsplätze sind */
  sites: SiteOption[];
  /** Abteilungen, die hier sitzen, für den Filter */
  departments?: DepartmentRef[];
}

export interface WorkplaceSummary {
  id: number;
  number: string;
  name: string;
  shared: boolean;
  /** Pool-Arbeitsplatz: absichtlich ohne Stelle, mit Zweck und freiwilliger Abteilung */
  pool: boolean;
  purpose_id: number | null;
  purpose: string | null;
  department_id: number | null;
  department: string | null;
  department_ref: DepartmentRef | null;
  room_id: number | null;
  place: string | null;
  positions: PositionBrief[];
  kit_id: number | null;
  kit: string | null;
  /** null ohne Vorlage */
  complete: boolean | null;
  missing: number;
  /** Fehlende Teile der Vorlage */
  lacking: { label: string; count: number }[];
  /** Fehlt etwas, obwohl hier jemand sitzt */
  todo: boolean;
  /** Geräte nach Art, samt denen der Stellen, die die Vorlage erfüllen */
  kinds: KindCount[];
  /** Standort (Gebäude) des Raums */
  site?: string | null;
  site_id?: number | null;
  /** Raum und Etage einzeln, wie in `place` */
  room?: string | null;
  floor?: string | null;
}

export interface Workplace extends WorkplaceSummary {
  note: string;
  location: DeviceLocation | null;
  /** Standort des Raums, für die Marke */
  site_ref?: SiteOption | null;
  /** Platz im Raum in Prozent des Raums; null = nicht gesetzt */
  spot_x: number | null;
  spot_y: number | null;
  created_at: string;
  hardware_list: HardwareSummary[];
  equipment: Equipment | null;
  events: HardwareEvent[];
  /** Pool mit Abteilung: Stellen der Abteilung, die ihn nutzen können */
  pool_positions?: PositionBrief[];
}

export interface WorkplaceInput {
  room_id: number | null;
  shared: boolean;
  pool: boolean;
  purpose_id: number | null;
  department_id: number | null;
  kit_id: number | null;
  position_ids: number[];
  note: string;
}

export interface Assignees {
  positions: PositionBrief[];
  workplaces: WorkplaceBrief[];
}

export interface NumberRange {
  key: "stelle" | "arbeitsplatz" | "vorgang" | "verleih";
  label: string;
  prefix: string;
  next_number: string;
  /** Vorhandene Stellen bzw. Arbeitsplätze mit anderem Präfix */
  outdated: number;
}

export type PositionTab = "uebersicht" | "verlauf";

export const POSITION_TABS: { id: PositionTab; label: string }[] = [
  { id: "uebersicht", label: "Überblick" },
  { id: "verlauf", label: "Verlauf" },
];

/** Bis 0.404 eigene Reiter, stehen jetzt im Überblick; alte Links gelten weiter */
const FORMER_POSITION_TABS = ["arbeitsplaetze", "standort", "hardware"];

export type WorkplaceTab = "uebersicht" | "verlauf";

export const WORKPLACE_TABS: { id: WorkplaceTab; label: string }[] = [
  { id: "uebersicht", label: "Überblick" },
  { id: "verlauf", label: "Verlauf" },
];

/** Bis 0.403 eigene Reiter, stehen jetzt im Überblick; alte Links gelten weiter */
const FORMER_WORKPLACE_TABS = ["ausstattung", "hardware", "standort"];

export function detailPath(base: string, id: number, tab: string): string {
  return tab === "uebersicht" ? `${base}/${id}` : `${base}/${id}/${tab}`;
}

export function parseDetailPath<T extends string>(
  base: string,
  path: string,
  tabs: readonly { id: T }[],
  former: readonly string[] = [],
): { id: number; tab: T } | null {
  if (!path.startsWith(`${base}/`)) {
    return null;
  }
  const match = /^(\d{1,9})(?:\/([a-z]{1,20}))?$/.exec(path.slice(base.length + 1));
  if (!match) {
    return null;
  }
  const wanted = match[2] ?? "uebersicht";
  const tab = (former.includes(wanted) ? "uebersicht" : wanted) as T;
  if (!tabs.some((entry) => entry.id === tab) || match[2] === "uebersicht") {
    return null;
  }
  return { id: Number(match[1]), tab };
}

export function positionPath(id: number, tab: PositionTab = "uebersicht"): string {
  return detailPath(INVENTORY_POSITIONS_PATH, id, tab);
}

export function parsePositionPath(path: string): { id: number; tab: PositionTab } | null {
  return parseDetailPath(INVENTORY_POSITIONS_PATH, path, POSITION_TABS, FORMER_POSITION_TABS);
}

export function workplacePath(id: number, tab: WorkplaceTab = "uebersicht"): string {
  return detailPath(INVENTORY_WORKPLACES_PATH, id, tab);
}

export function parseWorkplacePath(path: string): { id: number; tab: WorkplaceTab } | null {
  return parseDetailPath(INVENTORY_WORKPLACES_PATH, path, WORKPLACE_TABS, FORMER_WORKPLACE_TABS);
}

export function searchPeople(query: string): Promise<Person[]> {
  return getJson(`${BASE}/people?q=${encodeURIComponent(query)}`);
}

export interface PageOf<T> {
  items: T[];
  total: number;
  /** IDs aller Treffer, für „Alle N Treffer wählen“ */
  ids?: number[];
  /** Gruppen der ganzen Trefferliste (nur beim Gruppieren) */
  groups?: GroupCount[];
  /** Stellen: Treffer, die ausgeblendet sind (ohne Konto, ohne Arbeitsplatz und Hardware) */
  hidden?: number;
}

export function fetchPositions(
  query = "",
  offset = 0,
  limit = PAGE_SIZE,
  view?: ListView,
  options: {
    hidden?: boolean;
    /** Personalliste: „fehlt“ (nicht in der letzten) oder „ausserhalb“ (absichtlich nicht) */
    liste?: string;
    filter?: PositionFilter;
    /** Grund aus „Zu klären“ */
    reason?: string;
    /** 0: ohne Abteilung */
    department?: number | null;
  } = {},
): Promise<PositionList> {
  const { hidden, liste, filter, reason, department = null } = options;
  const base: Record<string, string> = {
    ...(hidden ? { hidden: "true" } : {}),
    ...(liste ? { liste } : {}),
    ...(filter && filter !== "alle" ? { filter } : {}),
    ...(reason ? { reason } : {}),
    ...(department === null ? {} : { department: String(department) }),
  };
  return getJson(`${BASE}/positions?${listQuery(base, query, offset, limit, view)}`);
}

/** Filter einer Liste für den Excel-Export; mit `ids` nur die gewählten. */
export interface ExportFilter {
  ids?: number[];
  q?: string;
  sort?: string;
  group?: string;
  state?: string;
  kind?: string;
  filter?: string;
  /** Grund aus „Zu klären“ */
  reason?: string;
  /** 0: ohne Abteilung */
  department?: number | null;
  /** Stellen: auch ausgeblendete, Personalliste */
  hidden?: boolean;
  liste?: string;
  /** Verleih, Ausgabe, Rückgabe: „mit“ oder „ohne“ Ticket */
  ticket?: string;
}

export function exportPositions(filter: ExportFilter): Promise<void> {
  return downloadFile(`${BASE}/positions/export`, filter, "stellen.xlsx");
}

export interface PositionBulk {
  ids: number[];
  action: "setzen" | "loeschen";
  /** Abteilung als ID; leer = keine */
  value?: string;
}

export function previewPositionBulk(body: PositionBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/positions/bulk/preview`, body, { quiet: true });
}

export function applyPositionBulk(body: PositionBulk): Promise<BulkDone> {
  return postJson(`${BASE}/positions/bulk/apply`, body);
}

export function exportWorkplaces(filter: ExportFilter): Promise<void> {
  return downloadFile(`${BASE}/workplaces/export`, filter, "arbeitsplaetze.xlsx");
}

export interface WorkplaceBulk {
  ids: number[];
  action: "setzen" | "loeschen";
  field?: "room_id" | "kit_id";
  /** ID als Text; leer = kein Raum bzw. keine Vorlage */
  value?: string;
}

export function previewWorkplaceBulk(body: WorkplaceBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/workplaces/bulk/preview`, body, { quiet: true });
}

export function applyWorkplaceBulk(body: WorkplaceBulk): Promise<BulkDone> {
  return postJson(`${BASE}/workplaces/bulk/apply`, body);
}

export function exportCases(filter: ExportFilter): Promise<void> {
  return downloadFile(`${BASE}/cases/export`, filter, "vorgaenge.xlsx");
}

export interface CaseBulk {
  ids: number[];
  action: "uebernehmen" | "status";
  status?: "neu" | "arbeit";
}

export function previewCaseBulk(body: CaseBulk): Promise<BulkPreview> {
  return postJson(`${BASE}/cases/bulk/preview`, body, { quiet: true });
}

export function applyCaseBulk(body: CaseBulk): Promise<BulkDone> {
  return postJson(`${BASE}/cases/bulk/apply`, body);
}

export function exportLoans(filter: ExportFilter): Promise<void> {
  return downloadFile(`${BASE}/loans/export`, filter, "verleih.xlsx");
}

export function fetchPosition(id: number): Promise<Position> {
  return getJson(`${BASE}/positions/${id}`);
}

/** Ein Gegenstand, für den die Stelle zuständig ist, mit ihren Rollen daran */
export interface PositionDuty {
  key: string;
  kind: "software" | "laufwerk" | "team" | "konto" | "einstellung";
  name: string;
  link: string;
  roles: string[];
}

/** Eintrag der Person in einer Nutzerliste */
export interface SoftwareUse {
  id: number;
  name: string;
  quota_id: number;
  quota_name: string;
  /** Die Liste folgt einer Gruppe in Entra */
  follows: boolean;
}

export interface PositionLoan {
  id: number;
  number: string;
  start_on: string;
  /** Beginnt erst noch, die Geräte sind reserviert */
  planned: boolean;
  due_on: string;
  overdue: boolean;
  devices: string[];
}

export interface PositionLinks {
  duties: PositionDuty[];
  software: SoftwareUse[];
  /** Ohne Leserecht auf Software: nur, dass es Zugänge gibt */
  software_hidden: boolean;
  loans: PositionLoan[];
}

export function fetchPositionLinks(id: number): Promise<PositionLinks> {
  return getJson(`${BASE}/positions/${id}/links`);
}

export function createPosition(body: PositionInput): Promise<Position> {
  return postJson(`${BASE}/positions`, body, { quiet: true });
}

export function updatePosition(id: number, body: PositionInput): Promise<Position> {
  return putJson(`${BASE}/positions/${id}`, body, { quiet: true });
}

export function deletePosition(id: number): Promise<{ id: number }> {
  return deleteJson(`${BASE}/positions/${id}`, { quiet: true });
}

export function fetchWorkplaces(
  filter: WorkplaceFilter = "alle",
  query = "",
  offset = 0,
  limit = PAGE_SIZE,
  view?: ListView,
  /** Fehlendes Teil aus „Zu klären“ */
  reason = "",
  /** 0: ohne Standort */
  site: number | null = null,
  /** 0: ohne Abteilung */
  department: number | null = null,
): Promise<WorkplaceList> {
  const base: Record<string, string> = {
    ...(filter === "alle" ? {} : { filter }),
    ...(reason ? { reason } : {}),
    ...(site === null ? {} : { site: String(site) }),
    ...(department === null ? {} : { department: String(department) }),
  };
  return getJson(`${BASE}/workplaces?${listQuery(base, query, offset, limit, view)}`);
}

export function fetchWorkplace(id: number): Promise<Workplace> {
  return getJson(`${BASE}/workplaces/${id}`);
}

/** Neuer Arbeitsplatz: Raum ist Pflicht, der Platz im Grundriss freiwillig (Prozent des Raums). */
export interface WorkplaceNew extends WorkplaceInput {
  spot_x?: number | null;
  spot_y?: number | null;
}

export function createWorkplace(body: WorkplaceNew): Promise<Workplace> {
  return postJson(`${BASE}/workplaces`, body, { quiet: true });
}

export function updateWorkplace(id: number, body: WorkplaceInput): Promise<Workplace> {
  return putJson(`${BASE}/workplaces/${id}`, body, { quiet: true });
}

/** Platz im Raum setzen (Prozent des Raums) oder mit null entfernen. */
export function setWorkplaceSpot(
  id: number,
  spot: { x: number; y: number } | null,
): Promise<Workplace> {
  return putJson(`${BASE}/workplaces/${id}/spot`, spot ?? { x: null, y: null }, { quiet: true });
}

export type PlaceKind = "stelle" | "arbeitsplatz" | "geraet";

export interface PlaceInfo {
  /** beim Gerät: woher der Ort kommt, wenn es keinen eigenen Raum hat */
  via: { kind: "stelle" | "arbeitsplatz"; id: number; label: string } | null;
  floors: { floor_id: number; rooms: DeviceLocation[]; workplace_ids: number[] }[];
  /** Nur bei der Stelle: Pool-Arbeitsplätze der Abteilung (möglich, nicht fest) */
  pool?: { floor_id: number; rooms: DeviceLocation[]; workplace_ids: number[] }[];
}

export function fetchPlaceInfo(kind: PlaceKind, id: number): Promise<PlaceInfo> {
  return getJson(`${BASE}/whereabouts/${kind}/${id}`);
}

/** Punkt in Prozent der Etage → Prozent im Raum; null, wenn er außerhalb des Raums liegt. */
export function spotInRoom(
  point: { x: number; y: number },
  room: RoomRect & Pick<Room, "corners">,
): { x: number; y: number } | null {
  if (room.w <= 0 || room.h <= 0) {
    return null;
  }
  if (room.corners && !contains(room.corners, [point.x, point.y])) {
    return null;
  }
  const x = ((point.x - room.x) / room.w) * 100;
  const y = ((point.y - room.y) / room.h) * 100;
  if (x < 0 || x > 100 || y < 0 || y > 100) {
    return null;
  }
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

/** „Raum 2.14 · 1. OG · Abschnitt A · Verwaltung Nord · Beispielstadt“ */
export function placeLine(location: DeviceLocation): string {
  return [
    roomTitle(location.room),
    location.floor,
    location.section,
    location.site,
    location.city,
  ].join(" · ");
}

export function deleteWorkplace(id: number): Promise<{ id: number }> {
  return deleteJson(`${BASE}/workplaces/${id}`, { quiet: true });
}

export function fetchAssignees(): Promise<Assignees> {
  return getJson(`${BASE}/assignees`);
}

export function fetchNumberRanges(): Promise<NumberRange[]> {
  return getJson(`${BASE}/number-ranges`);
}

/** Neues Präfix; mit `renumber` (Zahl aus der Vorschau) auch für die vorhandenen Einträge. */
export function updateNumberRange(
  key: NumberRange["key"],
  prefix: string,
  renumber?: number,
): Promise<NumberRange[]> {
  return putJson(`${BASE}/number-ranges/${key}`, { prefix, renumber }, { quiet: true });
}

/** Nur Stellen und Arbeitsplätze lassen sich umstellen, Belege behalten ihre Nummern. */
export type RenumberKey = "stelle" | "arbeitsplatz";

export function previewRenumbering(key: RenumberKey, prefix: string): Promise<BulkPreview> {
  return postJson(`${BASE}/number-ranges/${key}/renumber/preview`, { prefix }, { quiet: true });
}

/** Alte und neue Nummern als Excel-Datei. */
export function exportRenumbering(key: RenumberKey, prefix: string): Promise<void> {
  return downloadFile(
    `${BASE}/number-ranges/${key}/renumber/export`,
    { prefix },
    "neue-nummern.xlsx",
  );
}

/** Eingaben eines Arbeitsplatzes aus seinem aktuellen Stand, z. B. vor einer Änderung. */
/** Art eines Arbeitsplatzes für Listen: „Pool“, „geteilt“ oder „einzeln“. */
export function workplaceKind(entry: Pick<WorkplaceSummary, "pool" | "shared">): string {
  return entry.pool ? "Pool" : entry.shared ? "geteilt" : "einzeln";
}

export function workplaceInput(workplace: WorkplaceSummary & { note?: string }): WorkplaceInput {
  return {
    room_id: workplace.room_id,
    shared: workplace.shared,
    pool: workplace.pool,
    purpose_id: workplace.purpose_id,
    department_id: workplace.department_id,
    kit_id: workplace.kit_id,
    position_ids: workplace.positions.map((entry) => entry.id),
    note: workplace.note ?? "",
  };
}

export type WorkplaceFilter =
  "alle" | "einzeln" | "geteilt" | "pool" | "frei" | "unvollstaendig" | "vollstaendig";

export const WORKPLACE_FILTERS: { id: WorkplaceFilter; label: string }[] = [
  { id: "alle", label: "Alle" },
  { id: "einzeln", label: "Einzeln" },
  { id: "geteilt", label: "Geteilt" },
  { id: "pool", label: "Pool" },
  { id: "frei", label: "Frei" },
  { id: "unvollstaendig", label: "Ausstattung fehlt" },
  { id: "vollstaendig", label: "Ausstattung vollständig" },
];

/** Text zur Ausstattung, z. B. „vollständig“, „2 fehlen“ oder „keine Vorlage“. */
export function equipmentLabel(entry: Pick<WorkplaceSummary, "complete" | "missing">): string {
  if (entry.complete === null) {
    return "keine Vorlage";
  }
  if (entry.complete) {
    return "vollständig";
  }
  return entry.missing === 1 ? "1 fehlt" : `${entry.missing} fehlen`;
}

/** Arbeitsplätze heißen nach ihrer Nummer; der Raum steht jeweils daneben. */
export function workplaceName(entry: Pick<WorkplaceSummary, "number">): string {
  return entry.number;
}

// --- Ausstattungsvorlagen ---------------------------------------------------------------------

export interface DraftRow {
  label: string;
  count: string;
  kindIds: number[];
}

export function draftRows(rows: KitRow[]): DraftRow[] {
  return rows.map((row) => ({ label: row.label, count: String(row.count), kindIds: row.kind_ids }));
}

/** Prüft eine Vorlage; liefert einen Fehlertext oder die Zeilen zum Speichern. */
export function kitProblem(name: string, rows: DraftRow[]): string | KitRow[] {
  if (!name.trim()) {
    return "Bitte trag einen Namen für die Vorlage ein.";
  }
  if (rows.length === 0) {
    return "Eine Vorlage braucht mindestens eine Zeile.";
  }
  const result: KitRow[] = [];
  for (const [index, row] of rows.entries()) {
    const count = Number(row.count);
    if (!row.label.trim()) {
      return `Zeile ${index + 1}: Bitte trag eine Bezeichnung ein.`;
    }
    if (row.kindIds.length === 0) {
      return `Zeile ${index + 1}: Bitte wähle mindestens eine passende Hardware-Art.`;
    }
    if (!Number.isInteger(count) || count < 1 || count > 9) {
      return `Zeile ${index + 1}: Die Anzahl muss zwischen 1 und 9 liegen.`;
    }
    result.push({ label: row.label.trim(), count, kind_ids: row.kindIds });
  }
  return result;
}

// --- NinjaOne und Vorgänge ----------------------------------------------------------------------

export interface NinjaSettings {
  enabled: boolean;
  region: string;
  client_id: string;
  secret_set: boolean;
  secret_storage_available: boolean;
  regions: { id: string; name: string; host: string }[];
  /** Auswahl für neue Geräte; leer heißt: alle */
  organization_ids: number[];
  role_ids: number[];
  /** interner Name des Custom Fields mit den Monitoren; leer: keine Monitore */
  monitor_field: string;
  /** Technische Daten von Lenovo-Rechnern aus Lenovo PSREF holen */
  psref_enabled: boolean;
}

export interface NinjaUpdate {
  enabled: boolean;
  region: string;
  client_id: string;
  organization_ids: number[];
  role_ids: number[];
  monitor_field: string;
  psref_enabled: boolean;
  /** Weglassen: bleibt. Leerer Text: löschen. */
  client_secret?: string;
}

export interface NinjaTest {
  devices: number;
  notebooks: number;
  pcs: number;
  /** davon in der gespeicherten Auswahl */
  in_scope: number;
  /** Monitore im Custom Field */
  monitors: number;
}

export interface NinjaOptions {
  organizations: { id: number; name: string }[];
  roles: { id: number; name: string }[];
}

export function fetchNinjaOptions(): Promise<NinjaOptions> {
  return postJson(`${NINJA_ADMIN}/options`, undefined, { quiet: true });
}

const NINJA_ADMIN = "/api/admin/settings/ninjaone";

export function fetchNinjaSettings(): Promise<NinjaSettings> {
  return getJson(NINJA_ADMIN);
}

export function saveNinjaSettings(update: NinjaUpdate): Promise<NinjaSettings> {
  return putJson(NINJA_ADMIN, update);
}

export function testNinja(): Promise<NinjaTest> {
  return postJson(`${NINJA_ADMIN}/test`);
}

export interface LenovoStats {
  devices: number;
  checked: number;
  ok: number;
  not_found: number;
  ambiguous: number;
  errors: number;
  last_checked_at: string | null;
  /** Modelle (Monitore) mit Maschinentyp-Modell aus Lenovo, davon in PSREF gefunden */
  models_with_mtm: number;
  models_in_psref: number;
}

export interface LenovoSettings {
  enabled: boolean;
  client_id_set: boolean;
  secret_storage_available: boolean;
  stats: LenovoStats;
}

export interface LenovoUpdate {
  enabled: boolean;
  /** Weglassen: bleibt. Leerer Text: löschen. */
  client_id?: string;
}

export interface LenovoTest {
  /** false: kein Lenovo-Gerät im Bestand, geprüft wurde nur die Anmeldung */
  serial_checked: boolean;
  status: WarrantyStatus;
}

const LENOVO_ADMIN = "/api/admin/settings/lenovo";

export function fetchLenovoSettings(): Promise<LenovoSettings> {
  return getJson(LENOVO_ADMIN);
}

export function saveLenovoSettings(update: LenovoUpdate): Promise<LenovoSettings> {
  return putJson(LENOVO_ADMIN, update);
}

export function testLenovo(): Promise<LenovoTest> {
  return postJson(`${LENOVO_ADMIN}/test`);
}

/** Kenndaten aus NinjaOne am Gerät (Stand des letzten Abgleichs). */
export interface NinjaFacts {
  hostname?: string;
  serial?: string;
  kind?: string;
  maker?: string;
  model?: string;
  os?: string;
  ip?: string[];
  last_contact?: string | null;
  ram_gb?: number | null;
  /** Erster Prozessor mit Kernen und Threads */
  cpu?: string;
  /** Lokale Laufwerke mit Größe, z. B. „C: 238 GB (NTFS)“ */
  volumes?: string[];
  policy?: string;
  organization?: string;
  role?: string;
  name?: string;
  maker_code?: string;
  product_code?: string;
  built?: string;
  connector?: string;
  monitor_seen?: string;
  host?: string;
  host_id?: number;
  suggest_workplace_id?: number | null;
  last_seen?: string | null;
  ninja_id?: number;
  /** Vorgänge zum Verleih */
  loan_id?: number;
  loan_number?: string;
  devices?: string[];
  person?: string;
  due_on?: string;
  /** Vorgang „Person nicht mehr aktiv“ */
  person_oid?: string;
  upn?: string;
  reason?: "deaktiviert" | "geloescht";
  position_id?: number;
  position_number?: string;
  position_name?: string;
}

export interface NinjaInfo {
  /** null bei Monitoren aus dem Custom Field */
  ninja_id: number | null;
  facts: NinjaFacts;
  seen_at: string | null;
  missing_since: string | null;
}

export type CaseState = "neu" | "arbeit" | "fertig";
export type CaseKind = "neu" | "weg" | "monitor" | "rueckgabe" | "ueberfaellig" | "person_inaktiv";

export interface LinkedDevice {
  id: number;
  name: string;
  /** Anzeigename: bei PCs und Notebooks der Hostname, sonst wie `name` */
  label: string;
  hostname: string;
  serial: string;
  status: HardwareStatus;
}

export interface CaseSummary {
  id: number;
  number: string;
  kind: CaseKind;
  kind_label: string;
  status: CaseState;
  title: string;
  created_at: string;
  assignee: string | null;
  assignee_oid?: string | null;
}

export interface HardwareRef {
  id: number;
  name: string;
  /** Anzeigename: bei PCs und Notebooks der Hostname, sonst wie `name` */
  label: string;
  hostname: string;
  serial: string;
  status: HardwareStatus;
  /** Beim Ausmustern muss bestätigt sein, dass der Datenträger gelöscht ist */
  has_storage?: boolean;
}

export interface Case extends CaseSummary {
  facts: NinjaFacts;
  decision: string;
  decision_label: string;
  closed_at: string | null;
  hardware: HardwareRef | null;
  hint: HardwareRef | null;
  events: HardwareEvent[];
  /** Entscheidungen, die der Server für diesen Vorgang annimmt (leer, wenn erledigt) */
  options?: string[];
}

export interface CaseList {
  cases: CaseSummary[];
  open: number;
  /** Treffer insgesamt (Status und Suche) */
  total: number;
  ids?: number[];
  groups?: GroupCount[];
}

export type CaseFilter = "offen" | "neu" | "arbeit" | "fertig" | "alle";

export const CASE_FILTERS: { id: CaseFilter; label: string }[] = [
  { id: "offen", label: "Offen" },
  { id: "neu", label: "Neu" },
  { id: "arbeit", label: "In Bearbeitung" },
  { id: "fertig", label: "Fertig" },
  { id: "alle", label: "Alle" },
];

export const CASE_STATES: Record<CaseState, { label: string; pill: string }> = {
  neu: { label: "Neu", pill: "pill-info" },
  arbeit: { label: "In Bearbeitung", pill: "pill-todo" },
  fertig: { label: "Fertig", pill: "pill-ok" },
};

export interface DecisionOption {
  id: string;
  label: string;
  hint: string;
  /** Beschriftung des Knopfs */
  action: string;
  /** Lässt sich nicht einfach zurücknehmen: vorher bestätigen */
  confirm?: boolean;
}

export const DECISION_OPTIONS: Record<CaseKind, DecisionOption[]> = {
  neu: [
    {
      id: "stelle",
      label: "Einer Stelle zuordnen",
      hint: "Das Gerät gehört dann zur Stelle.",
      action: "Zuordnen",
    },
    {
      id: "arbeitsplatz",
      label: "Einem Arbeitsplatz zuordnen",
      hint: "Zum Beispiel ein fester PC am Platz.",
      action: "Zuordnen",
    },
    {
      id: "lager",
      label: "Ins Lager",
      hint: "Nicht zugeordnet, auf Wunsch mit Raum.",
      action: "Ins Lager legen",
    },
    {
      id: "gleich",
      label: "Ist dasselbe Gerät",
      hint: "Ein Gerät im Bestand übernimmt den Eintrag aus NinjaOne, z. B. nach einem Mainboardtausch.",
      action: "Verknüpfen",
      confirm: true,
    },
    {
      id: "uebergehen",
      label: "Nicht in den Bestand aufnehmen",
      hint: "Zum Beispiel ein Testgerät. Der Abgleich meldet es nicht wieder.",
      action: "Nicht aufnehmen",
      confirm: true,
    },
  ],
  monitor: [
    {
      id: "arbeitsplatz",
      label: "Am Arbeitsplatz anlegen",
      hint: "Der Monitor bleibt am Schreibtisch, auch wenn das Notebook woanders ist.",
      action: "Anlegen",
    },
    {
      id: "stelle",
      label: "Der Stelle zuordnen",
      hint: "Wenn der Monitor mit dem Notebook mitgeht, zum Beispiel ein mobiler Monitor.",
      action: "Zuordnen",
    },
    {
      id: "uebergehen",
      label: "Nicht übernehmen",
      hint: "Der Monitor wird nicht erfasst und beim nächsten Abgleich nicht wieder gemeldet.",
      action: "Nicht übernehmen",
      confirm: true,
    },
  ],
  rueckgabe: [
    {
      id: "lager",
      label: "Geprüft, zurück ins Lager",
      hint: "Alles in Ordnung; auf Wunsch mit Raum. Danach kannst du es wieder verleihen.",
      action: "Zurück ins Lager",
    },
    {
      id: "defekt",
      label: "Defekt oder unvollständig",
      hint: "Steht im Verlauf der Geräte. Reparieren oder ausmustern kannst du danach.",
      action: "Als defekt eintragen",
    },
  ],
  // Seit 0.318 als Austritt (ExitsPage)
  person_inaktiv: [],
  ueberfaellig: [
    {
      id: "verlaengert",
      label: "Rückgabe verlängern",
      hint: "Neues Datum; die Erinnerungen richten sich danach.",
      action: "Verlängern",
    },
    {
      id: "geklaert",
      label: "Geklärt",
      hint: "Zum Beispiel mit der Person gesprochen. Die Rückgabe trägst du beim Verleih ein.",
      action: "Als geklärt eintragen",
    },
  ],
  weg: [
    {
      id: "ausgemustert",
      label: "Gerät ausmustern",
      hint: "Es verlässt den Bestand und bleibt mit seinem Verlauf unter „Ausgemustert“.",
      action: "Ausmustern",
      confirm: true,
    },
    {
      id: "verloren",
      label: "Verloren oder gestohlen",
      hint: "Steht im Verlauf des Geräts; ausmustern kannst du es später.",
      action: "Als verloren eintragen",
      confirm: true,
    },
    {
      id: "pruefen",
      label: "Ich prüfe das noch",
      hint: "Vielleicht fehlt nur der Agent. Das Gerät bleibt im Bestand und der Vorgang offen; taucht es wieder auf, schließt er sich.",
      action: "Merken",
    },
  ],
};

/** Das Gerät ist schon ausgemustert: Es fehlt nur noch der Abschluss. */
const RETIRED_OPTION: DecisionOption = {
  id: "ausgemustert",
  label: "Gerät ist ausgemustert",
  hint: "Im Bestand steht es schon nicht mehr.",
  action: "Vorgang abschließen",
};

export interface DecisionInput {
  decision: string;
  position_id?: number;
  workplace_id?: number;
  room_id?: number;
  hardware_id?: number;
  /** bei „verlaengert“: neues Rückgabedatum (JJJJ-MM-TT) */
  due_on?: string;
  /** bei „ausgemustert“, wenn das Gerät noch im Bestand ist */
  retire?: RetireInput;
}

export interface SyncRun {
  started_at: string;
  finished_at: string | null;
  status: "ok" | "fehlgeschlagen";
  devices: number;
  updated: number;
  new_cases: number;
  missing_cases: number;
  error: string;
}

export interface SyncStatus {
  enabled: boolean;
  interval_minutes: number;
  last_run: SyncRun | null;
  next_run_at: string | null;
}

/** Vorgang als Prüfblatt über der Liste (`?auswahl=`); alte Adressen `/vorgaenge/<id>` leitet
 *  die Seite um. */
export function casePath(id: number): string {
  return `${INVENTORY_CASES_PATH}?auswahl=${id}`;
}

export function parseCasePath(path: string): { id: number | null } | null {
  if (path === INVENTORY_CASES_PATH) {
    return { id: null };
  }
  const match = /^\/bestand\/vorgaenge\/(\d{1,9})$/.exec(path);
  return match ? { id: Number(match[1]) } : null;
}

/** Einträge je Seite in den seitenweisen Listen (Hardware, Stellen, Arbeitsplätze, Vorgänge, Verleih) */
export const PAGE_SIZE = 50;

function pageQuery(
  filter: string,
  query: string,
  offset: number,
  limit: number,
  view?: ListView,
): string {
  return listQuery({ state: filter }, query, offset, limit, view);
}

/** Suche und Seite als Abfrage, dazu feste Filter wie ``state``. */
function listQuery(
  base: Record<string, string>,
  query: string,
  offset: number,
  limit: number,
  view?: ListView,
): string {
  const params = new URLSearchParams(base);
  if (query.trim()) {
    params.set("q", query.trim().slice(0, 100));
  }
  if (offset > 0) {
    params.set("offset", String(offset));
  }
  if (limit !== PAGE_SIZE) {
    params.set("limit", String(limit));
  }
  return addView(params, view).toString();
}

export function fetchCases(
  filter: CaseFilter,
  query = "",
  offset = 0,
  limit = PAGE_SIZE,
  kind: CaseKind | "alle" = "alle",
  view?: ListView,
): Promise<CaseList> {
  const params = pageQuery(filter, query, offset, limit, view);
  return getJson(`${BASE}/cases?${params}${kind === "alle" ? "" : `&kind=${kind}`}`);
}

// --- Suche für Auswahlfelder --------------------------------------------------------------

export type LookupKind = "position" | "workplace" | "room" | "hardware";

export interface LookupItem {
  id: number;
  label: string;
  detail: string;
  /** nur bei Räumen: Etage für den Grundriss */
  floor_id?: number | null;
}

export interface LookupResult {
  items: LookupItem[];
  total: number;
}

/** Höchstens 20 Treffer für ein Auswahlfeld; `computers` nur Notebooks und PCs. */
export function lookup(
  kind: LookupKind,
  query: string,
  options: { computers?: boolean; free?: boolean; arts?: readonly string[] } = {},
): Promise<LookupResult> {
  const params = new URLSearchParams({ kind });
  if (query.trim()) {
    params.set("q", query.trim().slice(0, 100));
  }
  if (options.computers) {
    params.set("computers", "true");
  }
  if (options.free) {
    params.set("free", "true");
  }
  for (const art of options.arts ?? []) {
    params.append("art", art);
  }
  return getJson(`${BASE}/lookup?${params.toString()}`);
}

export function fetchCase(id: number): Promise<Case> {
  return getJson(`${BASE}/cases/${id}`);
}

export function addCaseNote(id: number, text: string): Promise<Case> {
  return postJson(`${BASE}/cases/${id}/note`, { text }, { quiet: true });
}

export function decideCase(id: number, body: DecisionInput): Promise<Case> {
  return postJson(`${BASE}/cases/${id}/decide`, body, { quiet: true });
}

export function fetchSyncStatus(): Promise<SyncStatus> {
  return getJson(`${BASE}/ninjaone/status`);
}

export function runSyncNow(): Promise<{ scheduled_at: string }> {
  return postJson(`${BASE}/ninjaone/run`, undefined, { quiet: true });
}

/**
 * Kenndaten aus NinjaOne als Liste für die Anzeige; leere Werte fallen weg. Am Gerät selbst
 * (`onDevice`) fehlt, was schon im Kopf der Seite steht (Seriennummer, Hersteller und Modell,
 * Bezeichnung) oder doppelt wäre (Typ wie Geräterolle, zuletzt in NinjaOne wie der Abgleich).
 */
export function ninjaFactRows(
  facts: NinjaFacts,
  { onDevice = false }: { onDevice?: boolean } = {},
): { label: string; value: string; mono?: boolean }[] {
  const rows: { label: string; value: string; mono?: boolean }[] = [];
  const skip = onDevice
    ? new Set([
        "Seriennummer",
        "Hersteller und Modell",
        "Bezeichnung im Bestand",
        "Zuletzt in NinjaOne",
      ])
    : new Set<string>();
  if (onDevice && facts.kind && facts.kind === facts.role) {
    skip.add("Typ laut NinjaOne");
  }
  const add = (label: string, value: string | null | undefined, mono = false) => {
    if (value && !skip.has(label)) {
      rows.push({ label, value, mono });
    }
  };
  add("Hostname", facts.hostname, true);
  add("Seriennummer", facts.serial, true);
  add("Typ laut NinjaOne", facts.kind);
  add("Hersteller und Modell", [facts.maker, facts.model].filter(Boolean).join(" "));
  add("Product Code", facts.product_code, true);
  add("Baujahr", facts.built);
  add("Anschluss", facts.connector);
  add("Angeschlossen an", facts.host, true);
  add("Zuletzt gesehen (Skript)", facts.monitor_seen ? formatDate(facts.monitor_seen) : "");
  add("Betriebssystem", facts.os);
  add("IP-Adresse", (facts.ip ?? []).join(", "), true);
  add("Prozessor", facts.cpu);
  add("Arbeitsspeicher", facts.ram_gb ? `${facts.ram_gb} GB` : "");
  add("Laufwerke", (facts.volumes ?? []).join(", "));
  add("Organisation", facts.organization);
  add("Geräterolle", facts.role);
  add("Richtlinie", facts.policy);
  add("Zuletzt online", facts.last_contact ? formatDate(facts.last_contact) : "");
  add("Bezeichnung im Bestand", facts.name);
  add("Zuletzt in NinjaOne", facts.last_seen ? formatDate(facts.last_seen) : "");
  return rows;
}

// --- Verleih ------------------------------------------------------------------------------

export type LoanState = "geplant" | "offen" | "ueberfaellig" | "zurueck";
export type LoanFilter = "offen" | "geplant" | "ueberfaellig" | "zurueck" | "alle";

export interface LoanRef {
  id: number;
  number: string;
  person_name: string;
  person_oid?: string | null;
  due_on: string;
}

export interface LoanSummary {
  /** Verknüpfte Tickets („T-123“) */
  tickets?: string[];
  id: number;
  number: string;
  person_name: string;
  person_oid?: string | null;
  issued_on: string;
  due_on: string;
  returned_on: string | null;
  state: LoanState;
  items: number;
  items_open: number;
}

export interface LoanItem {
  hardware_id: number;
  name: string;
  kind: string;
  serial: string;
  inventory_no: string | null;
  returned_on: string | null;
}

export type LoanMessageStatus = "offen" | "gesendet" | "fehler" | "aus";

export interface LoanMessage {
  kind: string;
  kind_label: string;
  channel: "mail" | "teams";
  status: LoanMessageStatus;
  created_at: string;
  sent_at: string | null;
}

export interface Loan extends LoanSummary {
  person_upn: string;
  has_address: boolean;
  note: string;
  created_at: string;
  entries: LoanItem[];
  messages: LoanMessage[];
  cases: { id: number; number: string; kind: CaseKind; status: CaseState }[];
}

export interface LoanList {
  loans: LoanSummary[];
  open: number;
  overdue: number;
  /** Treffer insgesamt (Status und Suche) */
  total: number;
  groups?: GroupCount[];
}

export interface LoanableDevice {
  id: number;
  name: string;
  kind: string;
  serial: string;
  inventory_no: string | null;
}

export interface LoanInput {
  person: { oid: string };
  /** Beginn; später als heute plant den Verleih vor (Geräte reserviert). */
  start_on: string;
  due_on: string;
  hardware_ids: number[];
  note: string;
  /** Ticket, das gleich verknüpft wird */
  ticket_number?: number | null;
}

export const LOAN_FILTERS: { id: LoanFilter; label: string }[] = [
  { id: "offen", label: "Ausgeliehen" },
  { id: "geplant", label: "Geplant" },
  { id: "ueberfaellig", label: "Überfällig" },
  { id: "zurueck", label: "Zurück" },
  { id: "alle", label: "Alle" },
];

export const LOAN_STATES: Record<LoanState, { label: string; pill: string }> = {
  geplant: { label: "Geplant", pill: "pill-neutral" },
  offen: { label: "Ausgeliehen", pill: "pill-info" },
  ueberfaellig: { label: "Überfällig", pill: "pill-bad" },
  zurueck: { label: "Zurück", pill: "pill-ok" },
};

export const MESSAGE_STATES: Record<LoanMessageStatus, string> = {
  offen: "wird verschickt",
  gesendet: "verschickt",
  fehler: "fehlgeschlagen",
  aus: "nicht verschickt",
};

export function loanPath(id: number | "neu"): string {
  return `${INVENTORY_LOANS_PATH}/${id}`;
}

export function parseLoanPath(path: string): { id: number | "neu" | null } | null {
  if (path === INVENTORY_LOANS_PATH) {
    return { id: null };
  }
  if (path === `${INVENTORY_LOANS_PATH}/neu`) {
    return { id: "neu" };
  }
  const match = /^\/bestand\/verleih\/(\d{1,9})$/.exec(path);
  return match ? { id: Number(match[1]) } : null;
}

export function fetchLoans(
  filter: LoanFilter,
  query = "",
  offset = 0,
  limit = PAGE_SIZE,
  view?: ListView,
  ticket = "",
): Promise<LoanList> {
  return getJson(
    `${BASE}/loans?${pageQuery(filter, query, offset, limit, view)}${ticket ? `&ticket=${ticket}` : ""}`,
  );
}

export function fetchLoan(id: number): Promise<Loan> {
  return getJson(`${BASE}/loans/${id}`);
}

export function fetchLoanable(): Promise<LoanableDevice[]> {
  return getJson(`${BASE}/loans/available`);
}

export function createLoan(body: LoanInput): Promise<Loan> {
  return postJson(`${BASE}/loans`, body, { quiet: true });
}

export function returnLoanItems(id: number, hardwareIds: number[]): Promise<Loan> {
  return postJson(`${BASE}/loans/${id}/return`, { hardware_ids: hardwareIds }, { quiet: true });
}

export function changeLoanDue(id: number, dueOn: string): Promise<Loan> {
  return putJson(`${BASE}/loans/${id}/due`, { due_on: dueOn }, { quiet: true });
}

/** Datum in einigen Tagen als JJJJ-MM-TT (lokale Zeit). */
export function daysFrom(start: string, days: number): string {
  const [year = 1970, month = 1, day = 1] = start.split("-").map(Number);
  const date = new Date(year, month - 1, day + days);
  return today(date);
}

/** Ein Gerät passt zur Suche, wenn Name, Art, Seriennummer oder Inventurnummer passen. */
export function filterLoanable(list: LoanableDevice[], query: string): LoanableDevice[] {
  const term = query.trim().toLowerCase();
  if (!term) {
    return list;
  }
  return list.filter((item) =>
    [item.name, item.kind, item.serial, item.inventory_no ?? ""].some((value) =>
      value.toLowerCase().includes(term),
    ),
  );
}

/** Möglichkeiten eines Vorgangs: die der Server anbietet, mit Text und Erklärung von hier. */
export function decisionOptions(entry: {
  kind: CaseKind;
  options?: string[];
  hardware?: HardwareRef | null;
}): DecisionOption[] {
  const offered = entry.options;
  const inStock = entry.hardware && entry.hardware.status !== "ausgemustert";
  const all = DECISION_OPTIONS[entry.kind].map((option) =>
    option.id === RETIRED_OPTION.id && !inStock ? RETIRED_OPTION : option,
  );
  return offered ? all.filter((option) => offered.includes(option.id)) : all;
}

export const CASE_KIND_SHORT: Record<CaseKind, string> = {
  neu: "Neues Gerät",
  weg: "Gerät fehlt",
  monitor: "Neuer Monitor",
  rueckgabe: "Rückgabe prüfen",
  ueberfaellig: "Verleih überfällig",
  person_inaktiv: "Person nicht mehr aktiv",
};

// --- Statistik ----------------------------------------------------------------------------

export interface StatCount {
  label: string;
  count: number;
  /** Wert für den Filter, wenn ein Klick auf den Balken die Seite filtert */
  value?: number | null;
  /** hervorheben (z. B. Betriebssystem ohne Support); steht immer auch im Text */
  warn?: boolean;
}

export type StatFilterKey = "maker" | "kind" | "site" | "department";

export interface StatChart {
  key: string;
  title: string;
  items: StatCount[];
  filter: StatFilterKey | null;
  note: string;
  unit: string;
}

export interface StatOption {
  /** 0 = ohne */
  id: number;
  name: string;
  count: number;
}

export interface StatFilters {
  maker: number | null;
  kind: number | null;
  site: number | null;
  department: number | null;
}

export interface InventoryStatistics {
  makers: StatOption[];
  kinds: StatOption[];
  departments: StatOption[];
  /** Geräte, die zu den Filtern passen */
  total: number;
  charts: StatChart[];
}

export function statisticsQuery(filters: StatFilters): string {
  const params = new URLSearchParams();
  for (const key of ["maker", "kind", "site", "department"] as const) {
    const value = filters[key];
    if (value !== null) {
      params.set(key, String(value));
    }
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function fetchInventoryStatistics(filters: StatFilters): Promise<InventoryStatistics> {
  return getJson(`${BASE}/statistics${statisticsQuery(filters)}`);
}

export function setKindLifetime(kindId: number, years: number | null): Promise<MasterData> {
  return putJson(`${BASE}/kinds/${kindId}/lifetime`, { years });
}

/** „2026-03“ → „03/26“ */
export function monthLabel(value: string): string {
  const [year = "", month = ""] = value.split("-");
  return `${month}/${year.slice(2)}`;
}

/** Anteil in Prozent, gerundet; „<1 %“ für kleine Anteile. */
export function percentText(count: number, total: number): string {
  if (total <= 0) {
    return "0 %";
  }
  const value = (count / total) * 100;
  return value > 0 && value < 1 ? "<1 %" : `${Math.round(value)} %`;
}

/** Höchstens ``max`` Stücke für das Kreisdiagramm; der Rest als „Andere“. */
export function pieSlices(items: StatCount[], max = 8): StatCount[] {
  if (items.length <= max) {
    return items;
  }
  const head = items.slice(0, max - 1);
  const rest = items.slice(max - 1).reduce((sum, item) => sum + item.count, 0);
  const other = head.find((item) => item.label === "Andere");
  if (other) {
    return head.map((item) => (item === other ? { ...item, count: item.count + rest } : item));
  }
  return [...head, { label: "Andere", count: rest }];
}

// --- Lenovo PSREF ---------------------------------------------------------------------

export type PsrefStatus = "ok" | "nicht_gefunden" | "fehler";

export interface PsrefInfo {
  url: string;
  name: string;
  status: PsrefStatus;
  /** Grund des letzten Fehlers; leer, wenn der letzte Abruf geklappt hat */
  error?: string;
  checked_at: string | null;
  specs: { name: string; value: string }[];
}

export const PSREF_STATUS_LABELS: Record<PsrefStatus, string> = {
  ok: "gefunden",
  nicht_gefunden: "nicht gefunden",
  fehler: "Abruf fehlgeschlagen",
};

/**
 * Eckdaten in dieser Reihenfolge, deutsch beschriftet. Prozessor, Arbeitsspeicher, Laufwerke
 * und Betriebssystem kommen aus NinjaOne (wie das Gerät wirklich ist); hier nur, was NinjaOne
 * nicht kennt. Alles steht zusätzlich unter „Alle Merkmale“.
 */
const PSREF_KEYS: readonly [RegExp, string][] = [
  [/^graphics$/i, "Grafik"],
  [/^display$/i, "Bildschirm"],
  [/^camera$/i, "Kamera"],
  [/^microphone$/i, "Mikrofon"],
  [/^speakers?$/i, "Lautsprecher"],
  [/^wlan/i, "WLAN"],
  [/^base warranty$/i, "Garantie ab Werk"],
  [/^end of support$/i, "Support-Ende bei Lenovo"],
];

/** Wichtigste Angaben aus PSREF, deutsch beschriftet. */
export function psrefHighlights(psref: PsrefInfo): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  for (const [pattern, label] of PSREF_KEYS) {
    const spec = psref.specs.find((entry) => pattern.test(entry.name.trim()));
    if (spec) {
      rows.push({ label, value: spec.value });
    }
  }
  return rows;
}

export function refreshPsref(id: number): Promise<Hardware> {
  return postJson(`${BASE}/hardware/${id}/psref`, {}, { quiet: true });
}

/** Garantie dieses Geräts sofort bei Lenovo abfragen. */
export function refreshLenovo(id: number): Promise<Hardware> {
  return postJson(`${BASE}/hardware/${id}/lenovo`, {}, { quiet: true });
}

/** Tage bis zum Ende der Garantie (negativ: abgelaufen), gerechnet ab heute. */
export function warrantyDaysLeft(end: string, today = new Date()): number {
  const [year, month, day] = end.split("-").map(Number);
  const target = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - now) / 86_400_000);
}

/** Bis so viele Tage vor dem Ende gilt eine Garantie als „endet bald“ (wie der Filter). */
export const WARRANTY_SOON_DAYS = 90;
