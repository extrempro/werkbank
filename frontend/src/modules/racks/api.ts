import { isTech } from "../inventory/roomKinds";
import type { SiteOption } from "../../components/SiteTag";
import type { PaletteColor } from "../../palette";
import { ApiError, deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { ComboItem, ComboResult } from "../../components/ComboField";
import {
  INVENTORY_LOCATIONS_PATH,
  RACK_CABLES_PATH,
  RACK_DEVICES_PATH,
  RACK_ROOMS_PATH,
  RACK_RUNS_OLD_PATH,
} from "../../navigation";
import type { Floor, Locations, PlanRotation } from "../inventory/api";
import type { OwnArea } from "../network/ownArea";
import { rawPost } from "../projects/api";
import type { ChoiceItem, NetHistory, Ref, SubnetResponsible } from "../network/subnetsApi";

const BASE = "/api/racks";

export type Side = "vorn" | "hinten";
/** Senkrecht neben den Höheneinheiten: links oder rechts, wie man vor der Seite des Racks steht */
export type Edge = "links" | "rechts";
export type TechKind = "serverraum" | "verteiler";
export type RoomKind = TechKind | "flur";
export const ROOM_KINDS: Record<RoomKind, string> = {
  serverraum: "Serverraum",
  verteiler: "Etagenverteiler",
  flur: "Flur",
};
export const PORT_KINDS: Record<string, string> = {
  kupfer: "Kupfer",
  lwl: "LWL",
  stacking: "Stacking",
  strom: "Strom",
};
export interface Photo {
  url: string;
  width: number;
  height: number;
  /** Wo welcher Anschluss sitzt; nur am Modell und an seinem Gerät, sonst leer */
  layout: LayoutGroup[];
  /** Am Gerät: Auf dem Foto ist etwas eingezeichnet, das zu keinem seiner Anschlüsse passt */
  unused?: boolean;
}
/** Lage der Anschlüsse mit dieser Bezeichnung, je Nummer: links, oben, Breite, Höhe als Anteil */
export interface LayoutGroup {
  prefix: string;
  holes: [number, number, number, number][];
}
/** Freiwillige Fotos des Modells */
export type Photos = Record<Side, Photo | null>;
export const UNITS_MAX = 60;
export const PORTS_MAX = 96;
export const GROUPS_MAX = 12;

export interface TechRoom {
  id: number;
  /** Bei Büros nur die Nummer oder „Raum ohne Nummer“, bei Fluren „Flur 2“; fertiger Text: `roomLabel` */
  name: string;
  description: string;
  /** Racks gibt es nur in Technikräumen (`isTech`); leer: Büro und übrige */
  kind: RoomKind | "";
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
  /** Platz im Raum von links; null: noch nicht geordnet, steht am Ende */
  position: number | null;
  used: number;
  devices: number;
  note: string;
}

/** Belegter Platz für die kleine Zeichnung und die Suche der Übersicht */
export interface Slot {
  id: number;
  name: string;
  /** unterste Höheneinheit; null: senkrecht an der Seite */
  unit: number | null;
  units: number;
  active: boolean;
}

/** Rack in der Übersicht */
export interface ListedRack extends Rack {
  /** Größter freier Platz am Stück, vorn und hinten frei */
  gap: number;
  slots: Slot[];
}

/** Bereiche, in die ich etwas legen darf, und was ich sonst darf */
export interface Rights {
  areas: Ref[];
  own_areas: OwnArea[];
  /** Zur Auswahl für „Zuständig“ */
  departments: Ref[];
  without_area: boolean;
  can_create: boolean;
  can_manage: boolean;
}

export interface RacksData extends Rights {
  racks: ListedRack[];
  rooms: TechRoom[];
  /** Kurzname und Farbe je Standort */
  sites: SiteOption[];
}

/** Rolle mit ihrer Farbe (Schlüssel aus palette.ts) */
export interface RoleRef extends Ref {
  color: string;
}

/** Switch-Stack an einem Gerät, mit seiner Nummer darin */
export interface StackRef {
  id: number;
  name: string;
  number: number;
  master: boolean;
  /** Zahl der Mitglieder */
  count: number;
  /** Fehlt beim Stack; `cluster`: HA-Cluster aus Firewalls, steht in der Liste genauso zusammen */
  kind?: "cluster";
}

/** HA-Cluster an einer Firewall, erkannt an dem, was die FortiGate meldet */
export interface ClusterRef {
  id: number;
  name: string;
  /** Platz in der Liste der Knoten; sagt nicht, welcher gerade arbeitet */
  number: number;
  count: number;
}

export interface Cluster {
  name: string;
  /** Der erste trägt die gemeinsamen Adressen */
  nodes: { device_id: number; name: string }[];
}

export interface StackMember {
  device_id: number;
  name: string;
  number: number;
  master: boolean;
  rack: string;
  unit: number | null;
  side: Side;
  room_id: number | null;
  room: string;
  /** Verwaltungsadresse, nur mit „Netz“ */
  address: string;
  can_edit: boolean;
}

export interface Stack {
  id: number;
  name: string;
  /** nach ihrer Nummer */
  members: StackMember[];
}

export interface StackInput {
  name: string;
  members: { device_id: number; number: number; master: boolean }[];
}

export interface Mounted {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  active: boolean;
  model: string;
  /** unterste Höheneinheit, in halben Schritten */
  unit: number;
  units: number;
  side: Side;
  half_depth: boolean;
  can_edit: boolean;
  photos: Photos;
  stack: StackRef | null;
  /** Nur am Patchfeld: was es führt, nach den eingetragenen Anschlüssen */
  media: Medium[];
}

export type Medium = "kupfer" | "lwl";

/** Senkrechte Steckdosenleiste an der Seite eines Racks, ohne Höheneinheit */
export interface Upright {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  active: boolean;
  model: string;
  /** Seite des Racks */
  side: Side;
  edge: Edge;
  can_edit: boolean;
}

export interface RackView {
  rack: Rack;
  /** von oben nach unten */
  devices: Mounted[];
  /** je Seite von außen nach innen */
  upright: Upright[];
}

/** Gerät, das ohne Rack im Raum steht */
export interface LooseDevice {
  id: number;
  name: string;
  kind_text: string;
  model: string;
  spot: string;
}

export interface RoomData {
  room: TechRoom;
  racks: RackView[];
  loose: LooseDevice[];
  has_plan: boolean;
  can_create: boolean;
  /** Pflegt alle Racks im Raum und darf sie ordnen */
  can_order: boolean;
  /** Feste Leitungen, die in diesem Raum enden */
  runs: Run[];
}

/** Anschluss in der Raumansicht mit Kabeln */
export interface WiredPort {
  id: number;
  device_id: number;
  group_id: number;
  number: number;
  name: string;
  label: string;
  kind: string;
  /** Seite des Geräts, nicht des Racks */
  side: Side;
  rows: number;
  cable_id: number | null;
  /** Fasertyp des Kabels darin; leer: Kupfer, Strom, nicht angegeben oder frei */
  fiber: string;
}

/** Alles, was in einem Raum steckt */
export interface Wiring {
  ports: WiredPort[];
  cables: { id: number; label: string; a: number; b: number }[];
  /** je Nummer einer festen Leitung; `room_id` null: das andere Ende liegt auch hier */
  lines: {
    run_id: number;
    run: string;
    no: number;
    a: number;
    b: number;
    room_id: number | null;
    room: string;
    fiber: string;
  }[];
  /** Kassettenrahmen; das Kabel läuft durch seine Kassette */
  frames: Frame[];
  /** Kabel und Leitungen zu Geräten ohne Rack; `a` und `b` sind Anschlüsse */
  outside: {
    /** null: Leitung, hinten am Patchfeld aufgelegt */
    cable_id: number | null;
    label: string;
    a: number;
    b: number;
    device: string;
    port: string;
    room: string;
  }[];
}

/** Kassette, aus der ein Patchkabel kommt */
export interface CassetteRef {
  id: number;
  device_id: number;
  device: string;
  slot: number;
}

/** Kassette in einem Rahmen: ein Patchkabel mit fester Nummer */
export interface Cassette {
  id: number;
  slot: number;
  label: string;
  /** kupfer oder lwl */
  kind: string;
  cable: string;
  cable_text: string;
  /** in Zentimetern */
  length: number;
  length_text: string;
  /** so viele Höheneinheiten weit reicht sie laut Hersteller */
  reach: number;
  /** Schlüssel aus cassettes.ts, `CASSETTE_COLORS` */
  color: string;
  color_text: string;
  defect: boolean;
  /** null: eingezogen */
  cable_id: number | null;
}

/** Rahmen mit allen Kassetten, auch den belegten */
export interface Frame {
  id: number;
  name: string;
  rack_id: number;
  /** null: sitzt seitlich */
  unit: number | null;
  place: string;
  cassettes: Cassette[];
}

export interface CassetteEnd {
  port_id: number;
  device_id: number;
  /** z. B. „SW-1, Anschluss 5“ */
  title: string;
}

export interface PluggedCassette extends Cassette {
  /** leer: eingezogen */
  ends: CassetteEnd[];
  can_unplug: boolean;
}

/** Seite eines Kassettenrahmens */
export interface FrameView {
  slots: number;
  cassettes: PluggedCassette[];
  cables: { key: string; kind: string; name: string }[];
  lengths: { key: number; name: string; reach: number }[];
  colors: { key: string; name: string }[];
  /** nächste Nummer je Art; leer: Die Art hat keine */
  numbers: Record<string, string>;
  /** lose Kabel im Rack des Rahmens */
  loose: number;
  mounted: boolean;
  can_edit: boolean;
  can_connect: boolean;
}

export interface CassetteInput {
  cable: string;
  length: number;
  color: string;
  /** null: beim Einsetzen die nächste Nummer, beim Ändern bleibt sie; leer: ohne Nummer */
  label: string | null;
}

export interface LooseCable {
  id: number;
  label: string;
  kind: string;
  ends: CassetteEnd[];
  /** Kassette, die von der Lage her passt; null: keine */
  cassette_id: number | null;
}

/** Etage ohne alles, was zum Bestand gehört; Räume ohne Technik haben nur Nummer, Lage und Art */
interface OpenFloor {
  id: number;
  name: string;
  position: number;
  section_id: number;
  section: string;
  site_id: number;
  site: string;
  city_id: number;
  city: string;
  plan: { url: string; width: number; height: number; rotation: PlanRotation } | null;
  rooms: {
    id: number;
    name: string;
    description: string;
    kind: RoomKind | "";
    x: number;
    y: number;
    w: number;
    h: number;
    corners: [number, number][] | null;
  }[];
}

export interface Standing {
  room: TechRoom;
  /** Wo im Raum, freiwillig */
  spot: string;
}

export interface Device extends Entry {
  kind: string;
  kind_text: string;
  /** false: passiv, also ohne Firmware, Wartung und IP-Adressen */
  active: boolean;
  model: string;
  /** Aufgabe aus den Stammdaten, z. B. „Core-Switch“; kein Zugriffsrecht */
  role: RoleRef | null;
  units: number;
  half_depth: boolean;
  /** `unit` ist null, wenn es seitlich sitzt (`edge`) */
  place: {
    rack_id: number;
    rack: string;
    unit: number | null;
    side: Side;
    edge: Edge | "";
    room: TechRoom;
  } | null;
  /** Ohne Rack in einem Raum; auch das null: nicht eingebaut */
  standing: Standing | null;
  /** Nur ohne Rack: Es hängt laut Werkbank noch nicht am Netz; „patchfeld“: endet dort */
  uplink: "" | "fehlt" | "patchfeld";
  maintenance_until: string | null;
  linked: boolean;
  /** Leer ohne Angabe oder ohne Recht, sie zu sehen */
  serial: string;
  hints: string[];
  /** Gemeinsam genutzt: ohne Bereich und ohne zuständige Abteilung */
  shared: boolean;
  /** Gemeinsam, und es steckt noch etwas: Was Kabel löst, darf nur, wer verwaltet */
  locked: boolean;
  /** Zahl der Anschlüsse, die PoE liefern bzw. brauchen */
  poe_gives: number;
  poe_needs: number;
  /** Freie Netzwerkanschlüsse; null: kein Switch oder noch ohne eingetragene Kabel */
  free_ports: number | null;
  /** Switch, an dem noch kein einziges Kabel eingetragen ist */
  uncabled: boolean;
  stack: StackRef | null;
  cluster?: ClusterRef | null;
}

/** Art der Geräte */
export interface Kind {
  key: string;
  name: string;
  /** Aktiv oder passiv: immer gleich, aus den Anschlüssen oder zur Wahl */
  rule: "aktiv" | "passiv" | "anschluss" | "wahl";
}

export interface DevicesData extends Rights {
  /** Alle Standorte mit Farbe, für die Marke am Platz */
  sites: SiteOption[];
  roles: RoleRef[];
  kinds: Kind[];
  devices: Device[];
  /** Im IT-Monitoring gefunden und noch nicht eingetragen; 0 ohne die Rechte dafür */
  found_devices: number;
}

export interface PortGroup {
  id: number;
  kind: string;
  kind_text: string;
  prefix: string;
  side: Side;
  rows: number;
  flow: Flow;
  plug: Plug;
  ports: Port[];
}

/** Eingang oder Ausgang bei Strom; leer: nicht angegeben */
export type Flow = "" | "eingang" | "ausgang";
/** Steckerform bei Strom und LWL; leer: nicht angegeben */
export type Plug = "" | PowerPlug | FiberPlug;
export type PowerPlug = "C13" | "C14" | "C19" | "C20" | "Schuko";
export type FiberPlug = "SFP" | "QSFP" | "LC" | "SC" | "ST" | "E2000" | "MPO";

export type Poe = "" | "liefert" | "braucht";
export type PoeStandard = "" | "af" | "at" | "bt";

export interface Port {
  id: number;
  number: number;
  name: string;
  label: string;
  /** Strom über das Kabel */
  poe: Poe;
  poe_standard: PoeStandard;
  /** anderes Ende des Kabels, z. B. „SW-1, SFP 1“; leer: nichts gesteckt */
  connected: string;
  /** Feste Leitung, die hinten aufgelegt ist */
  run: { id: number; name: string; no: number } | null;
  /** Nur am Patchfeld: Gerät im Raum, dessen Leitung hinten aufgelegt ist; leer: keins */
  line: string;
  /** Am Gerät ohne Rack: `connected` ist eine Leitung zum Patchfeld, kein Kabel */
  lined: boolean;
  /** Access Point, der hier angeschlossen ist; leer: keiner */
  access_point: string;
  /** Kennung des VLANs ohne Kennzeichnung (untagged) */
  vlan: number | null;
  /** Kennungen der tagged VLANs, nach Nummer */
  tagged: number[];
  /** Gibt alle VLANs weiter */
  vlan_all: boolean;
  /** Am Switch gelesene Nummern, für die es hier noch kein VLAN gibt */
  open_vlan: number | null;
  open_tagged: number[];
}

/** VLAN an einem Anschluss oder zur Auswahl */
export interface PortVlan {
  id: number;
  number: number;
  name: string;
  /** Schlüssel aus palette.ts */
  color: string;
  /** Gilt am Standort des Geräts nicht */
  elsewhere: boolean;
}

export interface PortVlansInput {
  port_ids: number[];
  untagged: number | null;
  tagged: number[];
  everything: boolean;
}

/** Verbindung zur Station davor: gestecktes Kabel, Nummer einer festen Leitung oder Leitung aus
 *  einem Raum, die hinten am Patchfeld aufgelegt ist */
export interface WayVia {
  type: "kabel" | "strecke" | "leitung";
  id: number;
  name: string;
  no: number | null;
  kind: string;
  /** Fasertyp bei LWL, z. B. „os2“ (fiber.ts); leer: nicht angegeben */
  fiber: string;
  /** Nur bei Kabeln, die aus einer Kassette kommen */
  cassette: CassetteRef | null;
}

export interface WayStop {
  port_id: number;
  port: string;
  label: string;
  device_id: number;
  device: string;
  kind_text: string;
  patch: boolean;
  poe: Poe;
  poe_standard: PoeStandard;
  place: string;
  room: TechRoom | null;
  via: WayVia | null;
  /** Access Point an diesem Anschluss am Patchfeld */
  access_point: { id: number; name: string; floor_id: number } | null;
}

export interface Way {
  port_id: number;
  port: string;
  label: string;
  kind: string;
  kind_text: string;
  device_id: number;
  device: string;
  can_label: boolean;
  cable: {
    id: number;
    label: string;
    fiber: string;
    other: string;
    can_edit: boolean;
    /** Aus einer Kassette: nur, wer auch den Rahmen pflegt */
    can_rename: boolean;
    /** null: loses Patchkabel */
    cassette: CassetteRef | null;
  } | null;
  /** Leitung in den Raum; `port_id` ist der Anschluss am Gerät dort */
  line: { port_id: number; other: string; can_edit: boolean } | null;
  stops: WayStop[];
  open_ends: number[];
  can_connect: boolean;
  cut: boolean;
  /** PoE passt an den Enden nicht zusammen; leer: alles in Ordnung */
  poe_hint: string;
  /** Nur bei einem Stromanschluss, an dem ein Kabel steckt */
  supply: Supply | null;
  /** Was der ganze Weg voraussichtlich überträgt; nur bei verbundenem LWL */
  reach: Reach | null;
}

/** Vom Verbraucher zur Quelle; ohne `via` geht es im selben Gerät weiter */
export interface SupplyRoute {
  stops: WayStop[];
  end: "usv" | "offen" | "unklar" | "kreis" | "mehr";
}

export interface Supply {
  /** leer: Die Richtung des Kabels ist offen */
  routes: SupplyRoute[];
  cut: boolean;
}

/** Was ohne eine USV wäre; wie der Server (supply.py), leer: keine USV bekannt */
export type PowerSafety = "" | "nur" | "geteilt" | "offen" | "sicher";

/** Strom eines Geräts, soweit Kabel eingetragen sind */
export interface Power {
  ups: string[];
  /** der ungünstigste Fall über alle seine USVs */
  safety: PowerSafety;
  fed: boolean;
  free_inputs: number;
  /** Leisten und USVs auf dem Weg, bei denen die Stromrichtung fehlt */
  unclear: { id: number; name: string }[];
  loads: {
    id: number;
    name: string;
    kind_text: string;
    place: string;
    /** Leisten, an denen es steckt */
    via: string[];
    /** alle USVs, an denen es hängt */
    ups: string[];
    safety: PowerSafety;
    /** selbst eine USV, hat eine Batterie */
    is_ups: boolean;
    free_inputs: number;
  }[];
}

/** Gerät mit seinen freien Anschlüssen */
export interface FreeDevice {
  id: number;
  name: string;
  kind_text: string;
  place: string;
  /** Nur in einem anderen Raum, z. B. „Raum 2.02“ */
  room: string;
  rack_id: number | null;
  /** null: sitzt seitlich */
  unit: number | null;
  ports: { id: number; name: string; label: string; leads_to: string; poe: string }[];
}

export interface FreePorts {
  kind: string;
  kind_text: string;
  room: string;
  /** Nummer, die das Kabel voraussichtlich bekommt; leer: Diese Art hat keine */
  number: string;
  devices: FreeDevice[];
  /** Wo der Anschluss sitzt, von dem es losgeht */
  rack_id: number | null;
  unit: number | null;
  /** Rahmen im Raum, in denen eine passende Kassette frei ist */
  frames: Frame[];
}

/** Womit sich ein Gerät ohne Rack in einem Raum verbinden ließe */
export interface RoomTargets {
  room: string;
  panels: {
    id: number;
    name: string;
    place: string;
    room: string;
    /** Das bisherige Kabel ließe sich hierhin umstecken */
    takes_cable: boolean;
    /** `onward`: wohin es vorn weitergeht; leer: Dort steckt noch nichts */
    ports: { id: number; name: string; label: string; onward: string }[];
  }[];
  devices: FreeDevice[];
}

/** Vorgabe, wie neue Kabel heißen, je Art */
export interface CableNumbers {
  ranges: {
    kind: string;
    kind_text: string;
    on: boolean;
    prefix: string;
    digits: number;
    next: number;
    /** So heißt das nächste Kabel */
    example: string;
  }[];
  can_edit: boolean;
}

export interface CableNumberInput {
  kind: string;
  on: boolean;
  prefix: string;
  digits: number;
  /** null: Der Zähler bleibt, wie er ist */
  next: number | null;
}

export interface RunEnd {
  device_id: number;
  device: string;
  place: string;
  room: TechRoom | null;
  /** Steckerform der belegten Anschlüsse; leer: am Patchfeld nicht angegeben */
  plug: string;
}

/** Ein Ende eines Patchkabels */
export interface CableEnd {
  port_id: number;
  port: string;
  label: string;
  device_id: number;
  device: string;
  /** Schlüssel der Geräteart, z. B. „switch“ */
  device_kind: string;
  patch: boolean;
  place: string;
  /** Steckerform, z. B. „RJ45“ oder „LC“; leer: nicht angegeben */
  plug: string;
}

/** Wohin es hinter einem Patchfeld weitergeht */
export interface CableNext {
  /** Letzte Station; null: gleich dahinter liegt der Access Point */
  end: CableEnd | null;
  room_id: number | null;
  /** Namen der festen Leitungen dorthin */
  runs: string[];
  access_point: string;
  /** An der letzten Station steckt vorn ein Kabel */
  plugged: boolean;
}

/** Patchkabel in der Liste; geht es nur an einem Ende weiter, ist es `b` */
export interface Cable {
  id: number;
  label: string;
  kind: string;
  /** Fasertyp bei LWL, aus einer Kassette deren Typ; leer: nicht angegeben */
  fiber: string;
  kind_text: string;
  room_id: number | null;
  /** Raum des anderen Endes, wenn es woanders ist */
  other_room_id: number | null;
  /** Bereiche der beiden Geräte */
  areas: number[];
  a: CableEnd;
  b: CableEnd;
  next: CableNext | null;
  /** Hinter `a`; nur zwischen zwei Patchfeldern */
  back: CableNext | null;
  can_edit: boolean;
  /** Aus einer Kassette: nur, wer auch den Rahmen pflegt */
  can_rename: boolean;
  /** Kassette, aus der es kommt; null: loses Patchkabel */
  cassette: CassetteRef | null;
  created_at: string;
  created_by: string;
  created_by_oid: string | null;
}

/** Eine Station einer Verbindung */
export interface ConnectionStop extends CableEnd {
  kind_text: string;
  room_id: number | null;
  /** Access Point, der hinten aufgelegt ist; leer: keiner */
  access_point: string;
  /** Verbindung von der Station davor; bei der ersten null */
  via: Pick<WayVia, "type" | "id" | "name" | "no" | "fiber"> | null;
}

/** Von einem Ende bis zum anderen, durch Patchfelder und feste Leitungen hindurch */
export interface Connection {
  /** Kleinste Kennung ihrer Anschlüsse */
  id: number;
  kind: string;
  kind_text: string;
  stops: ConnectionStop[];
  /** Anschlüsse am Rand, hinter denen nichts eingetragen ist */
  open_ends: number[];
  areas: number[];
  /** Das neueste Kabel darin; null: nur eine Leitung in den Raum */
  created_at: string | null;
}

export interface Cables {
  cables: Cable[];
  connections: Connection[];
  sites: SiteOption[];
  /** Räume, die in der Liste vorkommen */
  rooms: TechRoom[];
  /** Zum Filtern, auch für die festen Leitungen */
  areas: Ref[];
  own_areas: OwnArea[];
}

/** Feste Leitung: verlegt zwischen zwei Patchfeldern */
export interface Run {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  count: number;
  /** Nummern, an denen auf mindestens einer Seite ein Kabel steckt */
  used: number;
  /** Fasertyp bei LWL; leer: nicht angegeben */
  fiber: string;
  /** Zahl der Prüfprotokolle */
  tests: number;
  /** Nummern, für die es ein Prüfprotokoll gibt */
  tested: number;
  /** Nummern, deren jüngstes Prüfprotokoll Mängel nennt */
  faults: number;
  /** Datum der jüngsten Messung */
  tested_on: string | null;
  /** Gbit/s, die voraussichtlich gehen, und wie viele Nummern sie schaffen; null: unbekannt */
  reach: number | null;
  reach_count: number;
  a: RunEnd;
  b: RunEnd;
  /** Bereiche der beiden Patchfelder */
  areas: number[];
  can_edit: boolean;
  created_at: string;
  updated_at: string;
  updated_by: string;
  updated_by_oid: string | null;
}

export interface RunPort {
  port_id: number;
  name: string;
  label: string;
  connected: string;
}

/** ja: voraussichtlich; knapp: unsicher; nein: nicht vorgesehen; offen: nicht beurteilbar */
export type ReachState = "ja" | "knapp" | "nein" | "offen";

export interface ReachLevel {
  speed: number;
  state: ReachState;
  /** Übliches Modul zur Faser; leer: über ein Paar nicht vorgesehen */
  module: string;
  /** Nur mit besonderen Modulen, zählt nicht für `top` */
  special: boolean;
  limit_m: number | null;
  limit_db: number | null;
  why: string;
}

/** Einschätzung des Servers für ein Faserpaar (reach.py) */
export interface Reach {
  levels: ReachLevel[];
  top: number | null;
  /** Warum sich nichts sagen lässt; leer: beurteilt */
  open: string;
  /** Woran die nächste Stufe scheitert */
  stop: "" | "laenge" | "daempfung" | "maengel";
  meters: number;
  measured: number;
  /** Patchfelder auf dem Weg */
  plugs: number;
  fiber: string;
  failed: boolean;
  days: string[];
}

export interface RunDetail {
  run: Run;
  lines: { no: number; a: RunPort | null; b: RunPort | null }[];
  /** neueste zuerst */
  tests: RunTest[];
  /** Standorte der beiden Enden; einer, wenn es derselbe ist */
  sites: SiteOption[];
  /** ab Nr. 1; nur bei LWL */
  reaches: Reach[];
}

/** Prüfprotokoll einer festen Leitung */
/** Aus einem Prüfprotokoll gelesene Werte einer Faser */
export interface FiberValues {
  fiber: number;
  /** Meter; null: nicht messbar */
  length: number | null;
  /** Dämpfung in dB je Wellenlänge; null: nicht gemessen */
  loss: (number | null)[];
  /** null: steht im Protokoll nicht eindeutig */
  passed: boolean | null;
  /** Befund des Messgeräts, z. B. die Fehlerstelle */
  hint: string;
}

export interface FiberReading extends FiberValues {
  /** Nummer der festen Leitung */
  no: number;
}

/** Messwerte, den Nummern der festen Leitung zugeordnet */
export interface Readings {
  device: string;
  /** Wellenlängen in nm */
  waves: number[];
  fibers: FiberReading[];
}

/** Was der Server in einem Protokoll gelesen hat, noch nicht gespeichert */
export interface Report {
  device: string;
  measured_on: string | null;
  measured_by: string;
  waves: number[];
  /** leer: Messwerte sind nicht lesbar */
  fibers: FiberValues[];
  note: string;
}

export interface RunTest {
  id: number;
  measured_on: string;
  measured_by: string;
  passed: boolean;
  /** leer: gilt für die ganze Leitung */
  numbers: number[];
  /** Nummern mit Mängeln; leer bei „mit Mängeln“: alle, für die es gilt */
  faults: number[];
  /** null: von Hand eingetragen */
  readings: Readings | null;
  note: string;
  filename: string;
  created_at: string;
  created_by: string;
  created_by_oid: string | null;
}

export interface RunTestInput {
  measured_on: string;
  measured_by: string;
  passed: boolean;
  /** z. B. „1-4, 7“; leer: die ganze Leitung */
  numbers: string;
  note: string;
  /** Nur beim Hochladen: Messwerte aus dem PDF übernehmen */
  assignment?: { fibers: string; first: number; per_number: 1 | 2 };
}

export interface RunInput {
  name: string;
  fiber: string;
  a_port_id: number;
  b_port_id: number;
  count: number;
}

export interface Panel {
  id: number;
  name: string;
  place: string;
  room: string;
  site: string;
  free: number;
  can_edit: boolean;
}

export type AddressKind = "intern" | "oeffentlich";

export interface DeviceAddress {
  kind: AddressKind;
  id: number;
  address: string;
  /** Name der Adresse, bei öffentlichen der Dienst */
  name: string;
  /** Netz bzw. Block */
  net_id: number;
  purpose: string;
  port_id: number | null;
  port: string;
  management: boolean;
  /** false: nur über den IT-Bestand verknüpft */
  linked: boolean;
  /** aus den DNS-Zonen */
  names: string[];
  /** was im Reverse-Eintrag anders heißt */
  reverse: string[];
}

export interface FieldValue {
  id: number;
  name: string;
  type: "text" | "datum";
  value: string;
}

export interface DeviceDetail {
  device: Device;
  /** Standort mit Farbe, für die Marke; null: nicht eingebaut */
  site_ref: SiteOption | null;
  /** wie an `device` */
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
  addresses: DeviceAddress[];
  can_see_addresses: boolean;
  /** false: passiv, bekommt keine neuen */
  has_addresses: boolean;
  fields: FieldValue[];
  ports: PortGroup[];
  /** VLANs, die an den Anschlüssen vorkommen */
  vlans: PortVlan[];
  /** Nur Switches, und nur mit dem Recht „Netz“ */
  has_vlans: boolean;
  photos: Photos;
  stack: Stack | null;
  cluster?: Cluster | null;
  /** Nur Switches bilden einen Stack */
  stackable: boolean;
  /** Beim Einbauen zieht der Raum im IT-Bestand mit */
  syncs_room: boolean;
  /** Das Modell hat seither andere Anschlüsse bekommen, das Gerät noch nicht */
  outdated: { model_id: number; before: string; after: string } | null;
}

export interface PortGroupInput {
  id: number | null;
  kind: string;
  prefix: string;
  count: number;
  side: Side;
  rows: number;
  /** null: keins, bei vorhandenen Gruppen bleibt es, wie es ist. `ports` leer: alle */
  poe: { role: Poe; standard: PoeStandard; ports: string } | null;
  /** Eingang oder Ausgang bei Strom; null: keine Angabe */
  flow: Flow | null;
  /** Steckerform bei Strom; null: keine Angabe */
  plug: Plug | null;
}

export interface RackModel {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  /** gewählt bei „Sonstiges“, Vorgabe für neue Geräte */
  passive: boolean;
  units: number;
  half_depth: boolean;
  ports: PortGroupInput[];
  ports_text: string;
  inventory_model: Ref | null;
  photos: Photos;
  /** Gleich bei gleicher Zahl, Art und Seite der Anschlüsse; leer ohne Anschlüsse */
  build: string;
  /** Geräte, die seinen Namen tragen */
  devices: number;
  former: FormerModel[];
  /** alle früheren Namen, klein geschrieben; Geräte können sie noch tragen */
  old_names: string[];
}

/** Modell, das in einem anderen aufgegangen ist und sich wieder trennen lässt */
export interface FormerModel {
  id: number;
  name: string;
  ports_text: string;
  devices: number;
}

export interface MergeDevice {
  id: number;
  name: string;
  place: string;
  area: string;
  ports_text: string;
  build: string;
  cables: number;
}

export interface MergeInput {
  /** Das Modell, das bleibt */
  keep: number;
  ids: number[];
  name: string;
  photos_from: number | null;
}

export interface RackField {
  id: number;
  name: string;
  type: "text" | "datum";
  kinds: string[];
  used: number;
}

/** Rolle der Rack-Geräte, eine Liste für alle Bereiche */
export interface RackRole extends RoleRef {
  used: number;
  /** Bereich, der sie angelegt hat */
  area: Ref | null;
  can_rename: boolean;
  /** Farbe ändern und löschen; verwendete lassen sich trotzdem nicht löschen */
  can_edit: boolean;
}

export interface Catalog {
  models: RackModel[];
  fields: RackField[];
  kinds: Kind[];
  inventory_models: Ref[];
  roles: RackRole[];
  can_create_roles: boolean;
  /** Bereiche zur Wahl für eine neue Rolle; leer, wenn sie keinem gehören soll */
  role_areas: Ref[];
  can_create: boolean;
  can_manage: boolean;
}

export interface RackInput {
  room_id: number;
  name: string;
  units: number;
  note: string;
  area_id: number | null;
  department_id: number | null;
}

/** Nächster freier Name für ein neues Rack in diesem Raum */
export const suggestRackName = (room: number) =>
  getJson<{ name: string }>(`${BASE}/raum/${room}/rackname`);

/** Entweder in Höheneinheiten (`unit`) oder seitlich (`edge`) */
export interface PlaceInput {
  rack_id: number;
  unit: number | null;
  side: Side;
  edge?: Edge | "";
}

/** Ohne Rack in einem Raum der Standorte */
export interface RoomPlaceInput {
  room_id: number;
  spot: string;
}
export type AnyPlaceInput = PlaceInput | RoomPlaceInput;

/** Womit ein Gerät ohne Rack am Netz hängt. Beim Anlegen hat sein Anschluss noch keine Kennung. */
export type LinkInput = {
  way: "patchfeld" | "direkt";
  /** Anschluss am Patchfeld oder am anderen Gerät */
  target_id: number;
  /** Fasertyp, nur bei einem direkten LWL-Kabel */
  fiber: string;
} & ({ port_id: number } | { prefix: string; number: number });

export interface ModelInput {
  name: string;
  kind: string;
  passive: boolean;
  units: number;
  half_depth: boolean;
  ports: PortGroupInput[];
  inventory_model_id: number | null;
}

interface DeviceBase {
  name: string;
  /** Gemeinsam genutzt, dann ohne Bereich und Abteilung; fehlt es, bleibt es, wie es ist */
  shared?: boolean;
  area_id: number | null;
  department_id: number | null;
  hardware_id: number | null;
  role_id: number | null;
  /** statt `role_id`: gleich mit anlegen */
  new_role: string | null;
  serial: string;
}

export interface DeviceCreate extends DeviceBase {
  model_id: number | null;
  new_model: ModelInput | null;
  inventory: { kind_id: number } | null;
  place: AnyPlaceInput | null;
  /** Nur ohne Rack in einem Raum: gleich verbinden */
  link?: LinkInput | null;
}

export interface DeviceInput extends DeviceBase {
  kind: string;
  passive: boolean;
  model: string;
  /** Gewähltes Modell, geht vor `model`; null: der Text gilt */
  model_id: number | null;
  /** Auch die Anschlüsse des Modells übernehmen */
  model_ports: boolean;
  /** Prüfwert der gezeigten Vorschau */
  preview: string;
  units: number;
  half_depth: boolean;
}

/** Was aus den Anschlüssen eines Geräts wird, wenn es die eines Modells bekommt */
export interface ModelChange {
  same: boolean;
  ports_before: string;
  ports_after: string;
  /** andere Bezeichnung, die Kabel bleiben */
  renamed: { before: string; after: string }[];
  /** Kabel, die getrennt werden, z. B. „SFP 1 zu SW-2, SFP 1“ */
  cuts: string[];
  access_points: string[];
  /** Kennungen der Anschlüsse, die wegfallen */
  gone: number[];
  /** Warum es nicht geht; leer: es geht */
  problem: string;
  /** Was gegen die Art des Modells spricht */
  kind_problem: string;
  token: string;
}

/** Gerät, dessen Modell seither andere Anschlüsse bekommen hat */
export interface ModelDevice {
  id: number;
  name: string;
  place: string;
  change: ModelChange;
}

export interface ModelDevices {
  model: string;
  devices: ModelDevice[];
  /** Insgesamt, die ich pflege */
  total: number;
  foreign: number;
}

export interface InfoInput {
  firmware: string;
  maintenance_until: string | null;
  note: string;
  fields: Record<string, string>;
}

type Saved = Promise<{ id: number }>;
type Deleted = Promise<{ deleted: boolean }>;

// --- Adressen der Seiten --------------------------------------------------------------------

/** „Zurück“ im Raum führt zum Grundriss, wenn man von „Standorte“ kommt. */
export const FROM_LOCATIONS = "standorte";

/** Racks eines Raums; mit Gerät oder Rack hebt die Ansicht es hervor. */
export function roomPath(
  id: number,
  focus: {
    device?: number;
    rack?: number;
    from?: typeof FROM_LOCATIONS;
    /** Ansicht mit Kabeln, auf Wunsch gleich mit dem Weg eines Anschlusses */
    cables?: true | { port: number };
    /** Kabel in 3D statt flach */
    solid?: boolean;
  } = {},
): string {
  const query = [
    focus.cables ? `ansicht=${focus.solid ? "3d" : "kabel"}` : "",
    typeof focus.cables === "object" ? `anschluss=${focus.cables.port}` : "",
    focus.device ? `geraet=${focus.device}` : focus.rack ? `rack=${focus.rack}` : "",
    focus.from ? `von=${focus.from}` : "",
  ]
    .filter(Boolean)
    .join("&");
  return `${RACK_ROOMS_PATH}/${id}${query ? `?${query}` : ""}`;
}

/** Raum: Technikräume bei den Racks, alle anderen bei den Standorten */
export const anyRoomPath = (room: TechRoom, focus?: Parameters<typeof roomPath>[1]) =>
  isTech(room.kind)
    ? roomPath(room.id, focus)
    : `${INVENTORY_LOCATIONS_PATH}/etage/${room.floor_id}/raum/${room.id}`;

/** Gerät; mit Anschluss zeigt die Seite gleich dessen Weg. */
export function devicePath(id: number, port?: number): string {
  return `${RACK_DEVICES_PATH}/${id}${port ? `?anschluss=${port}` : ""}`;
}

/** Gerät mit hervorgehobenen Anschlüssen eines VLANs */
export const deviceVlanPath = (id: number, vlan: number) => `${devicePath(id)}?vlan=${vlan}`;

export function fetchPortVlans(device: number): Promise<PortVlan[]> {
  return getJson(`${BASE}/geraete/${device}/vlans`);
}

export function savePortVlans(device: number, input: PortVlansInput): Promise<{ id: number }> {
  return putJson(`${BASE}/geraete/${device}/vlans`, input);
}

export const runPath = (id: number) => `${RACK_CABLES_PATH}/fest/${id}`;

function idAfter(base: string, path: string): number | null {
  const rest = path.startsWith(`${base}/`) ? path.slice(base.length + 1) : "";
  return /^\d{1,9}$/.test(rest) ? Number(rest) : null;
}

export const parseRoomPath = (path: string) => idAfter(RACK_ROOMS_PATH, path);
export const parseDevicePath = (path: string) => idAfter(RACK_DEVICES_PATH, path);
export const parseRunPath = (path: string) => idAfter(`${RACK_CABLES_PATH}/fest`, path);

/** Neue Adresse für Links auf die frühere Seite „Strecken“, sonst null */
export function movedRunPath(path: string, search: string): string | null {
  const id = idAfter(RACK_RUNS_OLD_PATH, path);
  if (id !== null) {
    return `${runPath(id)}${search}`;
  }
  if (path !== RACK_RUNS_OLD_PATH) {
    return null;
  }
  const query = new URLSearchParams(search);
  query.set("reiter", "fest");
  return `${RACK_CABLES_PATH}?${query}`;
}

// --- Racks ----------------------------------------------------------------------------------

export const fetchRacks = () => getJson<RacksData>(BASE);
export const fetchRoom = (id: number) => getJson<RoomData>(`${BASE}/raum/${id}`);
/** `before`: Reihenfolge, die zu sehen war; hat sie inzwischen jemand geändert, kommt 409 */
export const orderRacks = (room: number, rack_ids: readonly number[], before: readonly number[]) =>
  putJson<{ id: number }>(`${BASE}/raum/${room}/reihenfolge`, { rack_ids, before });
export const fetchWiring = (room: number) => getJson<Wiring>(`${BASE}/raum/${room}/kabel`);

/** Standorte zum Lesen, auch ohne „IT-Bestand“: ohne Arbeitsplätze, Personen und Geräte. */
export const fetchOpenLocations = () => getJson<Locations>(`${BASE}/standorte`);
export const fetchOpenFloor = (id: number): Promise<Floor> =>
  getJson<OpenFloor>(`${BASE}/etage/${id}`).then((floor) => ({
    ...floor,
    rooms: floor.rooms.map((room) => ({
      ...room,
      hardware: 0,
      workplaces: 0,
      workplaces_free: 0,
      people: [],
    })),
    workplaces: [],
  }));

export const fetchRackHistory = (id: number) => getJson<NetHistory[]>(`${BASE}/rack/${id}/verlauf`);
export const createRack = (input: RackInput): Saved => postJson(`${BASE}/rack`, input);
export const updateRack = (id: number, input: RackInput): Saved =>
  putJson(`${BASE}/rack/${id}`, input);
export const deleteRack = (id: number): Deleted => deleteJson(`${BASE}/rack/${id}`);
export const exportRacks = (ids: number[] | null) =>
  downloadFile(`${BASE}/export`, { ids }, "racks.xlsx");

export interface RackBulk {
  ids: number[];
  action: "bereich" | "abteilung" | "loeschen";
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
export const fetchPower = (id: number) => getJson<Power>(`${DEVICES}/${id}/strom`);
export const createDevice = (input: DeviceCreate): Saved => postJson(DEVICES, input);
export const updateDevice = (id: number, input: DeviceInput): Saved =>
  putJson(`${DEVICES}/${id}`, input);
export const previewModel = (id: number, model: number) =>
  getJson<ModelChange>(`${DEVICES}/${id}/modell/${model}`);
/** Mit `before` lehnt der Server ab, wenn das Gerät dort nicht mehr sitzt; null: nirgends.
 *  Ohne `link` bleiben die Kabel, die vom neuen Platz aus noch hinreichen. */
export const moveDevice = (
  id: number,
  place: AnyPlaceInput | null,
  before?: AnyPlaceInput | null,
  link?: LinkInput | null,
): Saved => putJson(`${DEVICES}/${id}/platz`, { place, before, link });
/** `port`: Anschluss des Geräts, das in den Raum umzieht */
export const fetchTargets = (room: number, kind: string, port: number | null) =>
  getJson<RoomTargets>(
    `${BASE}/raum/${room}/ziele?kind=${encodeURIComponent(kind)}${port === null ? "" : `&port_id=${port}`}`,
  );
/** Leitung vom Gerät im Raum zum Patchfeld; `port` ist der Anschluss am Gerät */
export const layLine = (port: number, panel: number): Saved =>
  postJson(`${BASE}/leitung`, { port_id: port, panel_port_id: panel });
export const removeLine = (port: number): Deleted => deleteJson(`${BASE}/leitung/${port}`);
export const updateInfo = (id: number, input: InfoInput): Saved =>
  putJson(`${DEVICES}/${id}/infos`, input);
export const updatePorts = (id: number, groups: PortGroupInput[]): Saved =>
  putJson(`${DEVICES}/${id}/anschluesse`, { groups });
export const updatePort = (
  id: number,
  input: { label: string; poe: Poe | null; poe_standard: PoeStandard },
): Saved => putJson(`${BASE}/anschluesse/${id}`, input);
const addressUrl = (id: number, kind: AddressKind, address: number) =>
  `${DEVICES}/${id}/adressen/${kind}/${address}`;
/** Adresse zuordnen oder ändern; `purpose` null: bleibt */
export const linkAddress = (
  id: number,
  kind: AddressKind,
  address: number,
  input: { port_id: number | null; purpose: string | null; management: boolean },
): Saved => putJson(addressUrl(id, kind, address), input);
/** Neue Adresse vergeben und gleich zuordnen; sie heißt wie das Gerät */
export const giveAddress = (
  id: number,
  input: {
    subnet_id: number;
    address: string;
    port_id: number | null;
    purpose: string;
    management: boolean;
  },
): Saved => postJson(`${DEVICES}/${id}/adressen`, input);
export const unlinkAddress = (id: number, kind: AddressKind, address: number): Saved =>
  deleteJson(addressUrl(id, kind, address));
export const deleteDevice = (id: number): Deleted => deleteJson(`${DEVICES}/${id}`);
export const exportDevices = (ids: number[] | null) =>
  downloadFile(`${DEVICES}/export`, { ids }, "geraete.xlsx");

/** Eintrag unter „Racks“ zu einem Gerät aus dem IT-Bestand */
export const fetchRackOfHardware = (id: number) =>
  getJson<{ device_id: number; name: string; place: string; hints: string[] } | null>(
    `${BASE}/hardware/${id}`,
  );

export interface DeviceBulk {
  ids: number[];
  action:
    "bereich" | "gemeinsam" | "abteilung" | "rolle" | "wartung" | "art" | "ausbauen" | "loeschen";
  value?: number | null;
  until?: string | null;
  kind?: string;
  passive?: boolean;
}

export const previewDeviceBulk = (body: DeviceBulk) =>
  postJson<BulkPreview>(`${DEVICES}/bulk/preview`, body);
export const applyDeviceBulk = (body: DeviceBulk) =>
  postJson<BulkDone>(`${DEVICES}/bulk/apply`, body);

// --- Stacks ---------------------------------------------------------------------------------

export const fetchStack = (id: number) => getJson<Stack>(`${BASE}/stack/${id}`);
export const createStack = (input: StackInput): Saved => postJson(`${BASE}/stack`, input);
/** `known`: der Stack beim Öffnen; hat ihn jemand geändert, lehnt der Server ab */
export const updateStack = (id: number, input: StackInput & { known: StackInput }): Saved =>
  putJson(`${BASE}/stack/${id}`, input);
export const dissolveStack = (id: number): Deleted => deleteJson(`${BASE}/stack/${id}`);

// --- Kabel und feste Leitungen --------------------------------------------------------------

export const fetchWay = (port: number) => getJson<Way>(`${BASE}/anschluesse/${port}`);
export const fetchFreePorts = (port: number) =>
  getJson<FreePorts>(`${BASE}/anschluesse/${port}/freie`);
/** Hinweis, wenn PoE beim Verbinden nicht passt; leer: alles in Ordnung */
export const checkPoe = (port: number, other: number) =>
  getJson<{ hint: string; fibers: string[] }>(`${BASE}/anschluesse/${port}/poe?other=${other}`);
/** `label` null: Der Server vergibt die nächste Nummer; leer: ohne Bezeichnung */
export const connectPorts = (
  port: number,
  other: number,
  label: string | null,
  /** Kabel aus dieser Kassette, dann mit ihrer Nummer; null: loses Patchkabel */
  cassette: number | null = null,
  fiber = "",
) =>
  postJson<{ id: number; label: string }>(`${BASE}/kabel`, {
    port_id: port,
    other_id: other,
    label,
    fiber,
    ...(cassette !== null && { cassette_id: cassette }),
  });
export const fetchCableNumbers = () => getJson<CableNumbers>(`${BASE}/kabelnummern`);
export const saveCableNumbers = (ranges: CableNumberInput[]) =>
  putJson<CableNumbers>(`${BASE}/kabelnummern`, { ranges });
/** `fiber` null: bleibt, wie er ist */
export const updateCable = (id: number, label: string, fiber: string | null): Saved =>
  putJson(`${BASE}/kabel/${id}`, { label, fiber });
export const fetchCables = () => getJson<Cables>(`${BASE}/kabel`);
export const exportCables = (ids: number[] | null) =>
  downloadFile(`${BASE}/kabel/export`, { ids }, "patchkabel.xlsx");
export const exportConnections = (ids: number[] | null) =>
  downloadFile(`${BASE}/kabel/verbindungen/export`, { ids }, "verbindungen.xlsx");
export const disconnectCable = (id: number): Deleted => deleteJson(`${BASE}/kabel/${id}`);

// --- Kassettenrahmen ------------------------------------------------------------------------

const frameUrl = (device: number) => `${BASE}/geraete/${device}/kassetten`;
const cassetteUrl = (id: number) => `${BASE}/kassetten/${id}`;
export const fetchFrame = (device: number) => getJson<FrameView>(frameUrl(device));
export const insertCassettes = (device: number, input: CassetteInput & { slots: number[] }) =>
  postJson<{ count: number }>(frameUrl(device), input);
export const updateCassette = (id: number, input: CassetteInput) =>
  putJson<{ count: number }>(cassetteUrl(id), input);
/** `label`: Nummer der Kassette, die weggeht */
export const swapCassette = (id: number, label: string) =>
  postJson<{ label: string }>(`${cassetteUrl(id)}/tausch`, { label });
export const reportCassette = (id: number, defect: boolean) =>
  putJson<{ count: number }>(`${cassetteUrl(id)}/defekt`, { defect });
export const removeCassette = (id: number) => deleteJson(cassetteUrl(id));
/** Freie Anschlüsse für das erste Ende, an eigenen Geräten */
export const fetchFirstEnds = (id: number) =>
  getJson<FreeDevice[]>(`${cassetteUrl(id)}/anschluesse`);
export const fetchLooseCables = (device: number) =>
  getJson<LooseCable[]>(`${frameUrl(device)}/kabel`);
export const assignCables = (device: number, pairs: { cassette_id: number; cable_id: number }[]) =>
  postJson<{ count: number }>(`${frameUrl(device)}/zuordnen`, { pairs });
export const exportFrame = (device: number) =>
  downloadFile(`${frameUrl(device)}/export`, {}, "kassetten.xlsx");

const RUNS = `${BASE}/strecken`;

export const fetchRuns = () => getJson<{ runs: Run[]; can_create: boolean }>(RUNS);
export const fetchRun = (id: number) => getJson<RunDetail>(`${RUNS}/${id}`);
export const fetchPanels = () => getJson<Panel[]>(`${RUNS}/patchfelder`);
export const createRun = (input: RunInput): Saved => postJson(RUNS, input);
export const updateRun = (id: number, name: string, fiber: string): Saved =>
  putJson(`${RUNS}/${id}`, { name, fiber });
const testsUrl = (run: number) => `${RUNS}/${run}/protokolle`;
/** Liest das Protokoll, ohne es zu speichern; null: nicht lesbar */
export const readRunTest = (run: number, file: File) =>
  rawPost<Report | null>(`${testsUrl(run)}/lesen`, file, {});
export const uploadRunTest = (run: number, file: File, input: RunTestInput): Saved =>
  rawPost(testsUrl(run), file, { "X-Protokoll": encodeURIComponent(JSON.stringify(input)) });
export const updateRunTest = (run: number, id: number, input: RunTestInput): Saved =>
  putJson(`${testsUrl(run)}/${id}`, input);
export const deleteRunTest = (run: number, id: number): Deleted =>
  deleteJson(`${testsUrl(run)}/${id}`);
/** `view`: im Browser ansehen statt herunterladen */
export const runTestUrl = (run: number, id: number, view = false) =>
  `${testsUrl(run)}/${id}/datei${view ? "?view=true" : ""}`;
export const deleteRun = (id: number): Deleted => deleteJson(`${RUNS}/${id}`);
export const exportRuns = (ids: number[] | null) =>
  downloadFile(`${RUNS}/export`, { ids }, "feste-leitungen.xlsx");

export interface RunBulk {
  ids: number[];
  action: "loeschen" | "faser";
  /** nur bei „faser“ */
  fiber?: string;
}

export const previewRunBulk = (body: RunBulk) =>
  postJson<BulkPreview>(`${RUNS}/bulk/preview`, body);
export const applyRunBulk = (body: RunBulk) => postJson<BulkDone>(`${RUNS}/bulk/apply`, body);

// --- Modelle und eigene Felder --------------------------------------------------------------

export const fetchCatalog = () => getJson<Catalog>(`${BASE}/modelle`);
export const createModel = (input: ModelInput): Saved => postJson(`${BASE}/modelle`, input);
/** `outdated`: so viele Geräte haben noch die alten Anschlüsse */
export const updateModel = (
  id: number,
  input: ModelInput,
): Promise<{ id: number; outdated: number }> => putJson(`${BASE}/modelle/${id}`, input);
export const fetchModelDevices = (id: number, device: number | null) =>
  getJson<ModelDevices>(
    `${BASE}/modelle/${id}/geraete${device === null ? "" : `?device_id=${device}`}`,
  );
export const adaptDevices = (id: number, devices: readonly { id: number; preview: string }[]) =>
  postJson<{ count: number }>(`${BASE}/modelle/${id}/geraete`, { devices });
/** Das Gerät behält seine Anschlüsse und folgt dem Modell nicht mehr */
export const keepPorts = (id: number): Saved => deleteJson(`${DEVICES}/${id}/vormerkung`);
export const deleteModel = (id: number): Deleted => deleteJson(`${BASE}/modelle/${id}`);
/** Je Modell die Geräte, die seinen Namen tragen */
export const previewMerge = (ids: number[]) =>
  postJson<{ devices: Record<string, MergeDevice[]> }>(`${BASE}/modelle/zusammenlegen/vorschau`, {
    ids,
  });
export const mergeModels = (input: MergeInput) =>
  postJson<{ id: number; devices: number }>(`${BASE}/modelle/zusammenlegen`, input);
export const splitModel = (model: number, former: number) =>
  postJson<{ id: number; devices: number }>(`${BASE}/modelle/${model}/trennen/${former}`, {});
const photoUrl = (model: number, side: Side) => `${BASE}/modelle/${model}/foto/${side}`;
export const deletePhoto = (model: number, side: Side): Deleted =>
  deleteJson(photoUrl(model, side));
export const saveLayout = (
  model: number,
  side: Side,
  photo: string,
  groups: LayoutGroup[],
): Saved => putJson(`${photoUrl(model, side)}/anschluesse`, { photo, groups });
/** Kennung eines gespeicherten Fotos, zu der die Lage der Anschlüsse gehört */
export const photoKey = (photo: Photo) => photo.url.split("?v=")[1] ?? "";
/** Der Inhalt der Anfrage ist das Bild selbst. Liefert die Kennung des Fotos. */
export async function savePhoto(model: number, side: Side, data: Blob): Promise<string> {
  const response = await fetch(photoUrl(model, side), {
    method: "PUT",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": data.type },
    body: data,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    const detail = typeof body?.detail === "string" ? body.detail : null;
    throw new ApiError(response.status, false, detail);
  }
  return ((await response.json()) as { photo: string }).photo;
}

export interface FieldInput {
  name: string;
  type: "text" | "datum";
  kinds: string[];
}

export const createField = (input: FieldInput): Saved => postJson(`${BASE}/felder`, input);
export const updateField = (id: number, input: FieldInput): Saved =>
  putJson(`${BASE}/felder/${id}`, input);
export const createRole = (input: {
  name: string;
  color: PaletteColor;
  area_id: number | null;
}): Saved => postJson(`${BASE}/rollen`, input);
/** Ohne `name` bleibt er, wie er ist: Umbenennen braucht ein weiteres Recht */
export const updateRole = (id: number, input: { name?: string; color: PaletteColor }): Saved =>
  putJson(`${BASE}/rollen/${id}`, input);
export const deleteRole = (id: number): Deleted => deleteJson(`${BASE}/rollen/${id}`);
export const deleteField = (id: number): Deleted => deleteJson(`${BASE}/felder/${id}`);

// --- Auswahllisten --------------------------------------------------------------------------

export interface HardwareItem extends ChoiceItem {
  /** Vorlage, die zum Modell im IT-Bestand gehört */
  model_id?: number | null;
}

function choices<T extends ChoiceItem>(kind: "hardware" | "geraete" | "stacks" | "stack-switches") {
  return async (query: string): Promise<ComboResult<T>> => {
    const items = await getJson<T[]>(`${BASE}/auswahl/${kind}?q=${encodeURIComponent(query)}`);
    return { items, total: items.length };
  };
}

export const searchHardware = choices<HardwareItem>("hardware");
export const searchStacks = choices<ChoiceItem>("stacks");
/** Eigene Switches ohne Stack */
export const searchSwitches = choices<ChoiceItem>("stack-switches");
/** Geräte, denen sich eine Adresse zuordnen lässt */
export const searchDevices = choices<ChoiceItem>("geraete");

export interface AddressItem extends ComboItem {
  id: string;
  address_id: number;
  kind: AddressKind;
  purpose: string;
  /** Gerät, zu dem sie schon gehört */
  taken: string;
}

export async function searchAddresses(query: string): Promise<ComboResult<AddressItem>> {
  const found = await getJson<(Omit<AddressItem, "id" | "address_id"> & { id: number })[]>(
    `${BASE}/auswahl/adressen?q=${encodeURIComponent(query)}`,
  );
  // Interne und öffentliche Adressen zählen jede für sich
  const items = found.map((item) => ({
    ...item,
    id: `${item.kind}-${item.id}`,
    address_id: item.id,
  }));
  return { items, total: items.length };
}

export const fetchInventoryKinds = () => getJson<Ref[]>(`${BASE}/auswahl/bestand-arten`);
