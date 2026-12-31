import { downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkDone, BulkPreview } from "../../components/Bulk";
import type { Placement, Ref } from "../network/subnetsApi";

const BASE = "/api/racks/vlan-abgleich";

/** VLANs an einem Anschluss, eingetragen oder gelesen */
export interface VlanSide {
  /** „20 Clients“; leer: keins */
  untagged: string;
  /** Am Switch steht VLAN 1, über den Uplink ist es dieses; leer: keine Rede davon */
  via: string;
  tagged: string[];
  /** Weitere, die nicht einzeln genannt sind */
  more: number;
  everything: boolean;
}

export interface Deviation {
  /** Kennung des Anschlusses */
  id: number;
  device_id: number;
  device: string;
  port: string;
  entered: VlanSide;
  found: VlanSide;
  /** Name des Anschlusses in der Quelle und sein Bündel */
  read_port: string;
  lag: string;
  /** Stand, auf den sich eine Entscheidung bezieht */
  value: string;
  since: string | null;
  /** Warum sich das Gelesene gerade nicht übernehmen lässt; leer: geht */
  problem: string;
  /** VLANs, die erst angelegt werden müssen */
  missing: number[];
  /** Kennungen der eingetragenen VLANs, um die es geht */
  changed: number[];
  kept: { reason: string; by: string; by_oid: string | null; at: string } | null;
  /** Der Anschluss ist festgehalten, die übrigen des Switches kommen vom Switch */
  held: boolean;
  can_edit: boolean;
}

export type SourceKind = "zabbix" | "fortigate";
export type SourceState = "aktuell" | "unvollstaendig" | "veraltet" | "keine_daten";

export interface VlanSource {
  id: number;
  kind: SourceKind;
  /** Leer ohne das Recht im IT-Monitoring */
  name: string;
  auto: boolean;
  /** Gilt für den ganzen Stack */
  stack: boolean;
  state: SourceState;
  read_at: string | null;
  note: string;
}

export interface SwitchVlans {
  id: number;
  name: string;
  place: string;
  site: Ref | null;
  stack: Ref | null;
  source: VlanSource | null;
  /** Hier soll nichts gelesen werden */
  declined: boolean;
  suggestion: { reading_id: number; kind: SourceKind; name: string; reason: string } | null;
  /** Gelesen, aber keinem Anschluss zugeordnet */
  loose: { name: string; text: string; usable: boolean }[];
  /** Von Hand zugeordnet: gelesener Name → Anschluss */
  by_hand: Record<string, number>;
  /** Anschlüsse, an denen etwas gelesen, aber noch nichts eingetragen ist */
  offer: number;
  offer_blocked: number;
  missing: number[];
  /** Gelten hier an Anschlüssen, sind am Standort aber nicht eingetragen */
  unknown: number[];
  open: number;
  /** Gelesenes steht von selbst an den Anschlüssen */
  auto: boolean;
  /** So viele Anschlüsse sind davon ausgenommen, weil sie festgehalten sind */
  held: number;
  can_edit: boolean;
  can_link: boolean;
}

/** Anschluss eines umgestellten Switches, der nicht einfach dem Switch folgt */
export interface PortOrigin {
  id: number;
  mode: "fest" | "radius";
  reason: string;
  by: string;
  by_oid: string | null;
  at: string | null;
}

/** „vlan1“: führt über den Uplink eindeutig in ein anderes VLAN; „unklar“: muss jemand klären */
export type UplinkState = "vlan1" | "unklar";

/** An diesem Switch ist VLAN 1 gelesen; so geht es über den Uplink weiter */
export interface DefaultVlan {
  state: UplinkState;
  /** Woran es bei „unklar“ liegt: verschiedene Wege, kein Kabel, nur eingetragen in einem anderen
   *  Bereich, das VLAN am anderen Ende ist unbekannt, oder VLAN 1 endet an einer Firewall */
  reason: "" | "wege" | "kabel" | "bereich" | "firewall" | "stand";
  /** Wenn es eindeutig ist: 20 und „20 Clients“ */
  number: number | null;
  vlan: string;
  /** Hier untagged VLAN 1, am anderen Ende (`to`) ein anderes */
  ways: { port: string; to: string; vlan: string }[];
  /** Anschlüsse, an denen untagged VLAN 1 gelesen ist */
  ports: number[];
}

/** Marke in der Liste der Rack-Geräte */
export interface DefaultVlanMark {
  device_id: number;
  state: UplinkState;
  ports: number;
}

/** Ein Switch für seine eigene Seite */
export interface SwitchVlansDetail extends SwitchVlans {
  /** Auch die bewusst so gelassenen */
  deviations: Deviation[];
  /** Gelesen, an diesen Anschlüssen steht noch nichts */
  offers: Deviation[];
  /** So viel ließe sich übernehmen, im Stack an allen Mitgliedern; auch bei einem Vorschlag */
  hint: { ports: number; devices: number } | null;
  /** Anschlüsse, an denen das Gelesene zum Eintrag passt */
  matching: number[];
  /** Darf VLANs anlegen */
  can_create: boolean;
  origins: PortOrigin[];
  /** Anschlüsse, deren VLANs vom Switch kommen; an den übrigen trägt man sie von Hand ein */
  fed: number[];
  /** Wechseln so oft, dass dort vielleicht RADIUS das VLAN vergibt */
  asks_radius: number[];
  /** Gelesene Nummern, die es an mehreren Standorten gibt, während der Switch keinen hat */
  unclear: number[];
  /** Lässt sich darauf umstellen, dass Gelesenes von selbst übernommen wird */
  can_convert: boolean;
  /** null: An keinem Anschluss ist VLAN 1 gelesen, oder es ist wirklich VLAN 1 */
  uplink: DefaultVlan | null;
  /** Gehört zu keinem Stack, sieht aber so aus: Nummern der gemeldeten Mitglieder */
  stack_members: number[];
}

export interface VlanCheck {
  deviations: Deviation[];
  switches: SwitchVlans[];
  has_readings: boolean;
  can_edit: boolean;
  can_link: boolean;
  /** Darf VLANs anlegen */
  can_create: boolean;
}

/** Freie Quelle für einen Switch */
export interface Reading {
  id: number;
  kind: SourceKind;
  name: string;
  serial: string;
  ports: number;
  /** Warum sie passen könnte; leer: kein Vorschlag */
  reason: string;
}

export interface VlanDecision {
  at: string;
  action: "uebernommen" | "gelassen" | "geoeffnet" | "geloest";
  entered: string;
  found: string;
  reason: string;
  by: string;
  by_oid: string | null;
}

export type DecideAction = "uebernehmen" | "lassen" | "oeffnen" | "loslassen";

export interface DecideBulk {
  ids: number[];
  /** Je Anschluss der Stand, den die Person gesehen hat */
  values: string[];
  action: DecideAction;
  reason: string;
}

export type SourceChoice = "quelle" | "keine" | "automatisch";

export const KIND_NAMES: Record<SourceKind, string> = {
  zabbix: "Zabbix",
  fortigate: "FortiGate",
};

export const STATE_NAMES: Record<SourceState, string> = {
  aktuell: "aktuell",
  unvollstaendig: "unvollständig gelesen",
  veraltet: "keine aktuellen Daten",
  keine_daten: "noch keine Daten",
};

/** „switch-07 (FortiGate)“; ohne Recht auf die Quelle nur, woher es kommt */
export const sourceText = (source: { kind: SourceKind; name: string }) =>
  source.name ? `${source.name} (${KIND_NAMES[source.kind]})` : KIND_NAMES[source.kind];

export const fetchVlanCheck = (): Promise<VlanCheck> => getJson(BASE);

export const fetchSwitchVlans = (device: number): Promise<SwitchVlansDetail> =>
  getJson(`${BASE}/geraete/${device}`);

export const fetchVlanUplinks = (): Promise<DefaultVlanMark[]> => getJson(`${BASE}/uplinks`);

export const fetchVlanDecisions = (port: number): Promise<VlanDecision[]> =>
  getJson(`${BASE}/anschluesse/${port}/verlauf`);

export const decideVlan = (
  row: Deviation,
  action: DecideAction,
  reason = "",
): Promise<{ id: number }> =>
  postJson(`${BASE}/anschluesse/${row.id}`, { action, value: row.value, reason });

export const previewVlanDecision = (body: DecideBulk): Promise<BulkPreview> =>
  postJson(`${BASE}/bulk/preview`, body);

export const applyVlanDecision = (body: DecideBulk): Promise<BulkDone> =>
  postJson(`${BASE}/bulk/apply`, body);

/** Anschlüsse, die dasselbe bekämen */
export interface OfferGroup {
  found: VlanSide;
  ports: { device_id: number; count: number; names: string[] }[];
  /** VLANs, die sich gleich mit anlegen lassen */
  missing: number[];
  /** Warum es auch danach nicht geht; leer: geht */
  problem: string;
}

/** Alles Gelesene, das sich an einem Switch oder seinem Stack eintragen ließe */
export interface VlanOffer {
  kind: SourceKind;
  name: string;
  reading_id: number;
  linked: boolean;
  read_at: string | null;
  state: SourceState;
  stack: string;
  site: Ref | null;
  devices: {
    id: number;
    name: string;
    place: string;
    can_edit: boolean;
    ports: number;
    value: string;
  }[];
  groups: OfferGroup[];
  missing: { number: number; name: string }[];
  can_create: boolean;
  /** Mitglieder, deren eigene Quelle beim Verknüpfen des Stacks entfällt */
  replaces: string[];
}

export const fetchVlanOffer = (device: number, reading: number | null): Promise<VlanOffer> =>
  getJson(`${BASE}/geraete/${device}/angebot${reading === null ? "" : `?reading_id=${reading}`}`);

export const takeVlanOffer = (
  device: number,
  body: {
    reading_id: number;
    devices: { id: number; value: string }[];
    vlans: ({ items: { number: number; name: string }[] } & Placement) | null;
  },
): Promise<{ count: number; vlans: number; left: number }> =>
  postJson(`${BASE}/geraete/${device}/angebot`, body);

export const fetchReadings = (device: number): Promise<Reading[]> =>
  getJson(`${BASE}/geraete/${device}/quellen`);

export const saveVlanSource = (
  device: number,
  choice: SourceChoice,
  reading: number | null = null,
): Promise<{ id: number }> =>
  putJson(`${BASE}/geraete/${device}/quelle`, { choice, reading_id: reading });

export const savePortLink = (
  device: number,
  readPort: string,
  port: number | null,
): Promise<{ id: number }> =>
  putJson(`${BASE}/geraete/${device}/zuordnung`, { read_port: readPort, port_id: port });

export const exportVlanCheck = (ids: number[] | null): Promise<void> =>
  downloadFile(`${BASE}/export`, { ids }, "vlan-abgleich.xlsx");

// --- Gelesenes von selbst übernehmen ---------------------------------------------------------

export interface PortRef {
  id: number;
  name: string;
}

/** Ein Switch in der Vorschau zum Umstellen */
export interface ConvertSwitch {
  id: number;
  name: string;
  place: string;
  /** Leer ohne Quelle */
  kind: SourceKind | "";
  state: SourceState;
  read_at: string | null;
  ready: boolean;
  /** Einträge, die bleiben, weil unklar ist, wohin VLAN 1 führt; so lange geht es nicht */
  unclear: number;
  /** Stand, den die Person gesehen hat */
  value: string;
  same: number;
  /** Am Switch steht etwas, in der Werkbank noch nichts */
  blank: number;
  different: (PortRef & { entered: VlanSide; found: VlanSide; kept: string | null })[];
  /** Verbindungen zu Switches, Routern und Firewalls */
  uplinks: (PortRef & { to: string })[];
  ports: PortRef[];
  /** Von einer früheren Umstellung */
  held: number[];
  radius: number[];
}

export const fetchConvertPlan = (): Promise<ConvertSwitch[]> => getJson(`${BASE}/umstellen`);

export const convertSwitches = (
  switches: { id: number; value: string; held: number[]; radius: number[] }[],
): Promise<{ switches: number; count: number }> => postJson(`${BASE}/umstellen`, { switches });

/** „switch“: wieder vom Switch; „kein_radius“ beantwortet nur die Frage danach */
export type OriginMode = "switch" | "fest" | "radius" | "kein_radius";

export const savePortOrigin = (
  device: number,
  ports: readonly number[],
  mode: OriginMode,
  reason = "",
): Promise<{ count: number }> =>
  putJson(`${BASE}/geraete/${device}/herkunft`, { port_ids: ports, mode, reason });

/** Befehle, mit denen man einen Switch selbst auf das VLAN hinter seinem Uplink umstellt */
export interface VlanCommands {
  /** Warum es keine gibt; leer: es gibt welche */
  problem: string;
  commands: {
    family: "aos-cx" | "aos-s";
    model: string;
    /** „20 Clients“ */
    vlan: string;
    /** Der Switch ist Teil eines Stacks und nimmt die Änderung nicht von selbst zurück */
    stack: boolean;
    read_at: string;
    check: string[];
    /** Ohne die Minuten; leer: keine automatische Rücknahme */
    timer: string;
    change: string[];
    keep: string[];
    back: string[];
    bundle: string;
    bundle_ports: string[];
    /** Name in den Befehlen, und wohin er führt, z. B. „switch-02, SFP 2“ */
    uplink: string;
    uplink_to: string;
    /** Kabel zu weiteren Switches, an denen hier VLAN 1 steht */
    switches: string[];
    /** Hier kommt das neue VLAN bisher getaggt an */
    was_tagged: string[];
    /** Diese Anschlüsse geben VLAN 1 getaggt weiter */
    default_tagged: string[];
    /** VLANs, die am Uplink getaggt bleiben */
    tagged: string[];
    count: number;
    /** Anschlüsse mit einem anderen VLAN, z. B. „12 (VLAN 40)“ */
    others: string[];
  } | null;
}

export const fetchVlanCommands = (device: number): Promise<VlanCommands> =>
  getJson(`${BASE}/geraete/${device}/befehle`);
