import { downloadFile, getJson, postJson, putJson } from "../../api";
import { portTitle, roomName } from "./parts";
import type { TechRoom } from "./api";

const BASE = "/api/racks/topologie";

/**
 * eingetragen: nur Kabel; gelesen: nur vom Switch gemeldet; beide: passt zusammen;
 * unbestaetigt: Kabel, aber der Switch meldet dort niemanden; anders: er meldet etwas anderes
 */
export type LinkStatus = "eingetragen" | "gelesen" | "beide" | "unbestaetigt" | "anders";

export interface Plug {
  a: string;
  b: string;
  status: LinkStatus;
}

/** Verbindung zwischen zwei Geräten; `a` ist näher an der Firewall */
export interface NetLink {
  id: number;
  a: number;
  b: number;
  /** beide gleich weit von der Firewall */
  across: boolean;
  plugs: Plug[];
  status: LinkStatus;
  /** Nummern; leer ohne Recht „Netz“ */
  vlans: number[];
  all_vlans: boolean;
}

export interface NetIssue {
  /** Kennung; meldet oder steht dort etwas anderes, ist es ein neuer Punkt */
  key: string;
  /**
   * einseitig: Das gemeldete Gerät meldet die Verbindung selbst nicht; entfernt: Es steht an einem
   * anderen Standort, die Leitung steht erst nach einer Entscheidung im Plan
   */
  kind: "anders" | "unbekannt" | "einseitig" | "entfernt";
  unit_id: number;
  device_id: number;
  port: string;
  /** leer: nichts eingetragen */
  entered: string;
  /** leer: Der Name steht im IT-Monitoring, das diese Person nicht sieht */
  found: string;
  /** das gemeldete Gerät, wenn es im Plan steht */
  found_id: number | null;
  /** Heißt wie gemeldet, steht wegen seiner Art aber nicht im Plan; sonst null */
  namesake: { device_id: number; name: string; kind_text: string; can_edit: boolean } | null;
  /** zabbix oder fortigate */
  source: string;
  read_at: string | null;
  /** bewusst so gelassen; `direct`: als direkte Leitung zwischen zwei Standorten bestätigt */
  kept: { direct: boolean; reason: string; by: string; by_oid: string | null; at: string } | null;
  can_edit: boolean;
}

/** Leitung einer Firewall ins Internet */
export interface NetExit {
  interface: string;
  /** Bezeichnung aus der FortiGate; leer: keine */
  alias: string;
}
/** „DSL (wan1)“ */
export const exitName = ({ interface: name, alias }: NetExit) =>
  alias ? `${alias} (${name})` : name;
/** Leitungen, die der Plan zeichnet; `null`: angenommen, weil die Angaben fehlen */
export const exitsOf = ({ kind, depth, exits }: NetUnit): readonly (NetExit | null)[] =>
  exits ?? (kind === "firewall" && depth === 0 ? [null] : []);
/** Für Karte und Liste; leer: keine Firewall oder ohne jede Angabe */
export function exitText(unit: NetUnit): string {
  if (unit.exits === null) {
    return exitsOf(unit).length > 0 ? "Internet angenommen" : "";
  }
  return unit.exits.length > 0
    ? `Internet über ${unit.exits.map(exitName).join(", ")}`
    : "kein eigener Ausgang ins Internet";
}

/** Alle VPN-Tunnel zwischen zwei Firewalls */
export interface NetTunnel {
  a: number;
  b: number;
  /** Namen der Tunnel auf beiden Seiten */
  names_a: string[];
  names_b: string[];
  way: TunnelWay;
  /** Bezeichnung der eigenen Leitung; leer: keine */
  way_name: string;
}
/** Worüber ein Tunnel läuft; leer: nicht zu erkennen */
export type TunnelWay = "internet" | "eigen" | "";
/** „Internet“, „Metro“ oder leer */
export const wayName = ({ way, way_name }: Pick<NetTunnel, "way" | "way_name">) =>
  way === "internet" ? "Internet" : way === "eigen" ? way_name || "eigene Leitung" : "";

export interface TunnelRow {
  gate_id: number;
  unit_id: number;
  name: string;
  interface: string;
  /** leer: Einwahl */
  remote: string;
  /** fehlt: erkannt, aber nicht unter „Infrastruktur“ */
  state: "erkannt" | "zugeordnet" | "fehlt" | "fremd" | "offen";
  peer_id: number | null;
  peer: string;
  by: string;
  by_oid: string | null;
  at: string | null;
  can_edit: boolean;
  way: TunnelWay;
  way_name: string;
  /** Was die Adressen sagen */
  seen_way: TunnelWay;
  /** Wer den Weg von Hand festgelegt hat; leer: niemand */
  way_by: string;
  way_by_oid: string | null;
  way_at: string | null;
}

export interface PortLink {
  device_id: number;
  port_id: number;
  title: string;
}

export interface PointDecision {
  at: string;
  action: "uebernommen" | "gelassen" | "geoeffnet" | "direkt" | "firewall";
  entered: string;
  found: string;
  reason: string;
  by: string;
  by_oid: string | null;
}

export interface PointDetail {
  can_take: boolean;
  /** warum sich das Gelesene nicht als Kabel eintragen lässt */
  problem: string;
  cable: string;
  /** Kabel, die dafür getrennt werden */
  removes: string[];
  ends: PortLink[];
  /** Anderer Standort: freie Anschlüsse der Firewall im selben Raum */
  gates: { port_id: number; title: string }[];
  /** warum sich dort kein Kabel eintragen lässt */
  gate_problem: string;
  /** Welches Kabel einer direkten Leitung widerspricht */
  direct_problem: string;
  history: PointDecision[];
}

export type PointAction = "uebernehmen" | "lassen" | "oeffnen" | "direkt" | "firewall";

/** Gelesene Verbindung ohne Kabel */
export interface CableOffer {
  a: string;
  b: string;
  a_link: PortLink | null;
  b_link: PortLink | null;
  /** raum: verschiedene Räume, der Weg geht über Patchfelder */
  state: "geht" | "raum" | "nicht";
  problem: string;
  rooms: string[];
}

export type UnitKind = "switch" | "router" | "firewall";

/** Eine Firewall im HA-Verbund */
export interface HaMember {
  device_id: number;
  /** Gerät im Plan; im selben Raum für alle Mitglieder dasselbe */
  unit_id: number;
  name: string;
  room: string;
  /** beim letzten Abruf; ohne Leserecht für die FortiGates immer falsch */
  active: boolean;
  /** Mindestens eine Leitung ist bekannt */
  linked: boolean;
  /** Geräte ohne Netz, wenn nur dieses Mitglied ausfällt */
  lost: number[];
}

/** Firewalls, die sich gegenseitig ersetzen */
export interface HaCluster {
  /** Gerät, an dem die VPN-Tunnel hängen; ein Failover ändert es nicht */
  unit_id: number;
  name: string;
  members: HaMember[];
  /** Geräte ohne Netz, wenn alle zugleich ausfallen */
  lost: number[];
  /** Mitglieder hängen an verschiedenen Geräten: Es zählt, ob der Verbund umschaltet */
  uneven: boolean;
  /** von wann die Angaben sind; null: unbekannt oder nicht mehr abgerufen */
  read_at: string | null;
  /** so alt, dass der Verbund inzwischen anders laufen kann */
  old: boolean;
}

/** Was außerhalb eines Raums ohne Netz ist, wenn alle Geräte darin ausfallen */
export interface RoomLoss {
  id: number;
  lost: number[];
  /** Stacks, von denen nur ein Teil hier steht; gerechnet als ganz ausgefallen */
  parts: number[];
}

/** Switch, Router oder Firewall; ein Stack ist eins und trägt seine Nummer mit Minus */
export interface NetUnit {
  id: number;
  name: string;
  kind: UnitKind;
  model: string;
  device_id: number;
  /** Mitglieder eines Stacks, sonst 0 */
  members: number;
  room: TechRoom | null;
  /** Lage der Etage im Haus, z. B. -1 für den Keller; null: ohne Raum */
  level: number | null;
  /** Verteiler: Viele andere hängen daran */
  core: boolean;
  /** Schritte bis zur Firewall; null: keine Verbindung bekannt */
  depth: number | null;
  /** Verbindungen nach oben, wichtigste zuerst */
  up: number[];
  /** Geräte ohne Netz, wenn dieses ausfällt */
  lost: number[];
  access_points: number;
  devices: number;
  /** null: nicht gelesen */
  end_devices: number | null;
  read_at: string | null;
  /** von Hand verschoben, gegenüber der automatischen Anordnung; gilt für alle */
  x: number;
  y: number;
  can_move: boolean;
  /** Zahl der VPN-Tunnel dieser Firewall oder ihres Verbunds */
  tunnels: number;
  /** Leitungen dieser Firewall ins Internet; leer: keine eigene; null: nicht zu erkennen */
  exits: NetExit[] | null;
  /** im selben Raum ein Gerät für alle Mitglieder, sonst je Mitglied eins */
  ha: HaCluster | null;
}

export interface Topology {
  units: NetUnit[];
  links: NetLink[];
  issues: NetIssue[];
  rooms: RoomLoss[];
  vlans: { number: number; name: string }[];
  has_readings: boolean;
  /** Switches, die Nachbarn melden, aber zu keinem Rack-Gerät gehören */
  unplaced: number;
  /** Switches und Firewalls aus dem IT-Monitoring ohne Rack-Gerät; 0 ohne die Rechte dafür */
  missing: number;
  /** gelesene Verbindungen ohne eingetragenes Kabel */
  without_cable: number;
  /** nur mit Leserecht für die FortiGates */
  tunnels: NetTunnel[];
  /** Tunnel, deren Gegenseite niemand kennt */
  tunnels_open: number;
  /** pflegt unter „Racks & Kabel“ etwas */
  can_edit: boolean;
}

/** Büros tragen gleich „Raum 2.14“ als Namen: Im Plan steht er überall für sich */
const withRoomName = (unit: NetUnit): NetUnit =>
  unit.room ? { ...unit, room: { ...unit.room, name: roomName(unit.room) } } : unit;
export const fetchTopology = () =>
  getJson<Topology>(BASE).then((data) => ({ ...data, units: data.units.map(withRoomName) }));
export const exportTopology = (ids: number[] | null) =>
  downloadFile(`${BASE}/export`, { ids }, "netzplan.xlsx");

export const fetchPoint = (key: string) => getJson<PointDetail>(`${BASE}/klaeren/${key}`);
export const decidePoint = (
  key: string,
  body: {
    action: PointAction;
    reason: string;
    read_at: string | null;
    cable: string;
    removes: string[];
    gate_port_id?: number;
  },
) => postJson(`${BASE}/klaeren/${key}`, body);
/** So viele Kabel, die gehen, nennt der Server auf einmal */
export const OFFERS_MAX = 500;
/** `device`: nur, was an diesem Gerät steckt */
export const fetchOffers = (device?: number) =>
  getJson<CableOffer[]>(`${BASE}/kabel${device === undefined ? "" : `?device_id=${device}`}`);
export const takeOffers = (offers: readonly CableOffer[]) =>
  postJson<{ affected: number; skipped: number }>(`${BASE}/kabel`, {
    pairs: offers.map(({ a_link, b_link }) => [a_link?.port_id, b_link?.port_id]),
  });
export const offerKey = ({ a, b, a_link, b_link }: CableOffer) =>
  a_link && b_link ? `${a_link.port_id}-${b_link.port_id}` : `${a}-${b}`;
export const fetchTunnels = () => getJson<TunnelRow[]>(`${BASE}/tunnel`);
/** `peer`: Kennung der Gegenseite, „fremd“ oder leer für „unbekannt“ */
export const savePeer = ({ gate_id, name }: TunnelRow, peer: string) =>
  putJson(`${BASE}/tunnel`, {
    gate_id,
    tunnel: name,
    state: peer === "" ? "offen" : peer === "fremd" ? "fremd" : "zugeordnet",
    peer_id: peer === "" || peer === "fremd" ? null : Number(peer),
  });
/** Gilt für beide Enden; leer: wieder nach den Adressen */
export const saveWay = ({ gate_id, name }: TunnelRow, way: TunnelWay) =>
  putJson(`${BASE}/tunnel/weg`, { gate_id, tunnel: name, way });
export const moveUnit = (id: number, [x, y]: readonly [number, number]) =>
  putJson(`${BASE}/lage`, { id, x, y });
export const arrangeTopology = () => postJson(`${BASE}/lage/automatisch`, {});

const KIND_TEXT: Record<UnitKind, string> = {
  switch: "Switch",
  router: "Router",
  firewall: "Firewall",
};
/** Der ganze Verbund steht in einem Raum und ist im Plan ein Gerät */
export const isMerged = (unit: NetUnit) =>
  unit.ha !== null && unit.ha.members.every(({ unit_id }) => unit_id === unit.id);
/** Mitglieder, für die dieses Gerät im Plan steht */
export const membersIn = (unit: NetUnit) =>
  unit.ha?.members.filter(({ unit_id }) => unit_id === unit.id) ?? [];

export const kindText = (unit: NetUnit) =>
  unit.ha
    ? isMerged(unit)
      ? `HA-Verbund aus ${unit.ha.members.length} Firewalls`
      : "Firewall im HA-Verbund"
    : unit.members > 0
      ? `Stack aus ${unit.members} Switches`
      : unit.core
        ? "Core-Switch"
        : KIND_TEXT[unit.kind];

export const counted = (count: number, one: string, many: string) =>
  `${count.toLocaleString("de")} ${count === 1 ? one : many}`;

export const sectionText = (room: TechRoom) => [room.site, room.section].filter(Boolean).join(", ");
export const placeText = (room: TechRoom) => `${sectionText(room)}, ${room.floor}`;

/** Eine Verbindung, von einem ihrer Geräte aus gesehen */
export interface Seen {
  link: NetLink;
  other: NetUnit;
  ends: { own: string; far: string; status: LinkStatus }[];
}

/** Zwei Mitglieder eines Verbunds in verschiedenen Räumen */
export interface HaPair {
  a: number;
  b: number;
}

/** Ein Raum mit seinen Geräten und dem, was mit ihm ausfällt */
export interface NetRoom {
  id: number;
  room: TechRoom;
  units: NetUnit[];
  /** in anderen Räumen */
  lost: NetUnit[];
  /** Stacks, von denen nur ein Teil hier steht */
  parts: NetUnit[];
}

/** Der Plan mit allem, was sich daraus nachschlagen lässt */
export class Net {
  readonly units: ReadonlyMap<number, NetUnit>;
  readonly rooms: ReadonlyMap<number, NetRoom>;
  readonly pairs: readonly HaPair[];
  private readonly links: ReadonlyMap<number, NetLink>;

  constructor(readonly data: Topology) {
    this.units = new Map(data.units.map((unit) => [unit.id, unit]));
    this.links = new Map(data.links.map((link) => [link.id, link]));
    const lost = new Map(data.rooms.map((entry) => [entry.id, entry]));
    const rooms = new Map<number, NetRoom>();
    for (const unit of data.units) {
      if (unit.room) {
        const { id } = unit.room;
        const found = rooms.get(id) ?? { id, room: unit.room, units: [], lost: [], parts: [] };
        found.units.push(unit);
        rooms.set(id, found);
      }
    }
    for (const room of rooms.values()) {
      room.lost = this.named(lost.get(room.id)?.lost ?? []);
      room.parts = this.named(lost.get(room.id)?.parts ?? []);
    }
    this.rooms = rooms;
    this.pairs = data.units.flatMap((unit) => {
      const ids = unit.ha?.members.map(({ unit_id }) => unit_id) ?? [];
      const next = ids[ids.indexOf(unit.id) + 1];
      return next !== undefined && next !== unit.id ? [{ a: unit.id, b: next }] : [];
    });
  }

  named(ids: readonly number[]): NetUnit[] {
    return ids.flatMap((id) => this.units.get(id) ?? []);
  }

  /** Der Verbund, unter dem dieses Rack-Gerät im Plan steht */
  merged(device: number): NetUnit | undefined {
    return this.data.units.find(
      (unit) => isMerged(unit) && unit.ha?.members.some(({ device_id }) => device_id === device),
    );
  }

  /** Die übrigen Mitglieder des Verbunds, wenn sie in anderen Räumen stehen */
  partners(unit: NetUnit): NetUnit[] {
    return this.named(unit.ha?.members.map(({ unit_id }) => unit_id) ?? []).filter(
      ({ id }) => id !== unit.id,
    );
  }

  private seen(link: NetLink, unit: NetUnit): Seen | null {
    const down = link.b === unit.id;
    const other = this.units.get(down ? link.a : link.b);
    return other
      ? {
          link,
          other,
          ends: link.plugs.map((plug) => ({
            own: down ? plug.b : plug.a,
            far: down ? plug.a : plug.b,
            status: plug.status,
          })),
        }
      : null;
  }

  /** Wege nach oben, der wichtigste zuerst */
  up(unit: NetUnit): Seen[] {
    return unit.up.flatMap((id) => {
      const link = this.links.get(id);
      return (link && this.seen(link, unit)) ?? [];
    });
  }

  all(unit: NetUnit): Seen[] {
    return this.data.links
      .filter((link) => link.a === unit.id || link.b === unit.id)
      .flatMap((link) => this.seen(link, unit) ?? []);
  }

  /** Gleich weit oben und direkt verbunden, z. B. der zweite Core-Switch: auch darüber geht es */
  peers(unit: NetUnit): Seen[] {
    return this.all(unit).filter(({ link }) => link.across && !unit.up.includes(link.id));
  }

  /** Firewalls oben im Plan, die über Leitungen zum selben Netz gehören */
  private walls(unit: NetUnit): NetUnit[] {
    const seen = new Set([unit.id]);
    const open = [unit];
    for (let next = open.pop(); next; next = open.pop()) {
      for (const other of [...this.all(next).map((seen) => seen.other), ...this.partners(next)]) {
        if (!seen.has(other.id)) {
          seen.add(other.id);
          open.push(other);
        }
      }
    }
    return this.data.units.filter(
      (entry) => seen.has(entry.id) && entry.kind === "firewall" && entry.depth === 0,
    );
  }

  /** Ihre Namen; ein HA-Verbund zählt als eine */
  gates(unit: NetUnit): string[] {
    return [...new Set(this.walls(unit).map(({ name, ha }) => ha?.name ?? name))];
  }

  /** Verbünde im selben Netz, deren Mitglieder an verschiedenen Geräten hängen */
  uneven(unit: NetUnit): string[] {
    return [...new Set(this.walls(unit).flatMap(({ ha }) => (ha?.uneven ? ha.name : [])))];
  }

  /** VPN-Tunnel von diesem Gerät aus gesehen; bei HA gehören sie dem ganzen Verbund */
  tunnels(unit: NetUnit): {
    other: NetUnit;
    name: string;
    own: string[];
    far: string[];
    way: string;
    kind: TunnelWay;
  }[] {
    const id = anchorOf(unit);
    return this.data.tunnels.flatMap(({ a, b, names_a, names_b, ...rest }) => {
      const other = this.units.get(a === id ? b : b === id ? a : 0);
      const [own, far] = a === id ? [names_a, names_b] : [names_b, names_a];
      return other
        ? [
            {
              other,
              name: other.ha?.name ?? other.name,
              own,
              far,
              way: wayName(rest),
              kind: rest.way,
            },
          ]
        : [];
    });
  }

  /** Offen zu klären, ohne bewusst so Gelassenes */
  get open(): NetIssue[] {
    return this.data.issues.filter((issue) => !issue.kept);
  }

  issues(unit: NetUnit): NetIssue[] {
    return this.open.filter((issue) => issue.unit_id === unit.id);
  }

  /** Alles auf dem Weg nach oben: Geräte und Verbindungen */
  way(unit: NetUnit): { units: Set<number>; links: Set<number> } {
    const units = new Set([unit.id]);
    const links = new Set<number>();
    const open = [unit];
    for (let next = open.pop(); next; next = open.pop()) {
      for (const { link, other } of this.up(next)) {
        links.add(link.id);
        if (!units.has(other.id)) {
          units.add(other.id);
          open.push(other);
        }
      }
    }
    return { units, links };
  }

  /** Hängt hinter einem anderen Switch statt am Verteiler oder an der Firewall */
  inRow(unit: NetUnit): boolean {
    const [first] = this.up(unit);
    if (!first || unit.core || unit.kind !== "switch") {
      return false;
    }
    const { other } = first;
    const above = this.up(other)[0]?.other;
    return (
      other.kind === "switch" &&
      !other.core &&
      other.depth !== 0 &&
      !(above && above.kind !== "switch")
    );
  }
}

/** Gerät, an dem die Tunnel einer Firewall hängen */
export const anchorOf = (unit: NetUnit) => unit.ha?.unit_id ?? unit.id;

/** Liegt das VLAN auf der Verbindung? */
export const carries = (link: NetLink, vlan: number) => link.all_vlans || link.vlans.includes(vlan);

/** „Anschluss 49, dort 1/1/3“; mehrere Kabel nacheinander */
export const endsText = ({ ends }: Seen) =>
  ends
    .map(({ own, far }) => {
      const near = own ? `Anschluss ${own}` : "Anschluss unbekannt";
      return far ? `${near}, dort ${far}` : near;
    })
    .join("; ");

export function issueText(issue: NetIssue): string {
  const at = portTitle("", issue.port);
  if (issue.kind === "anders") {
    return `${at}: Eingetragen ist ${issue.entered}, der Switch meldet dort ${issue.found}.`;
  }
  if (issue.kind === "einseitig") {
    return `${at}: Hier meldet sich ${issue.found}, dort ist die Verbindung aber nicht bekannt.`;
  }
  if (issue.kind === "entfernt") {
    if (issue.kept?.direct) {
      return `${at}: Direkte Leitung zu ${issue.found}, von Hand bestätigt.`;
    }
    return `${at}: Hier meldet sich ${issue.found} von einem anderen Standort. Ob dazwischen eine direkte Leitung liegt, ist offen.`;
  }
  if (issue.namesake) {
    return `${at}: Hier meldet sich ${issue.found}. Ein Gerät mit diesem Namen gibt es, aber als „${issue.namesake.kind_text}“.`;
  }
  return issue.found
    ? `${at}: Hier meldet sich ${issue.found}. Dieses Gerät ist nicht eingetragen.`
    : `${at}: Hier meldet sich ein Gerät, das nicht eingetragen ist.`;
}

/** Was direkt daran hängt, z. B. „24 Endgeräte und 2 Access Points“; leer: nichts bekannt */
export function directText(unit: NetUnit): string {
  const parts = [
    unit.end_devices ? counted(unit.end_devices, "Endgerät", "Endgeräte") : "",
    unit.access_points ? counted(unit.access_points, "Access Point", "Access Points") : "",
    unit.devices
      ? counted(unit.devices, "weiteres Infrastruktur-Gerät", "weitere Infrastruktur-Geräte")
      : "",
  ].filter(Boolean);
  const last = parts.pop();
  return parts.length > 0 ? `${parts.join(", ")} und ${last}` : (last ?? "");
}

/** „EG.01, EG.02 und 3 weitere Räume“ */
function roomsText(units: readonly NetUnit[]): string {
  const rooms = [...new Set(units.flatMap(({ room }) => room?.name ?? []))];
  return rooms.length > 3
    ? `${rooms.slice(0, 3).join(", ")} und ${counted(rooms.length - 3, "weiterer Raum", "weitere Räume")}`
    : rooms.join(", ");
}

/** „sind 4 weitere Geräte ohne Netz (Verteiler 1)“ */
function withoutNet(units: readonly NetUnit[]): string {
  const where = roomsText(units);
  return `${units.length === 1 ? "ist" : "sind"} ${counted(units.length, "weiteres Gerät", "weitere Geräte")} ohne Netz${where && ` (${where})`}`;
}

const NAMES = 5;
const namesText = (units: readonly NetUnit[]) => {
  const names = units.slice(0, NAMES).map(({ name }) => name);
  const more = units.length - names.length;
  return more > 0 ? `${names.join(", ")} und ${more} weitere` : names.join(", ");
};

/** Ein Fall beim Ausfall, z. B. nur ein Mitglied des Verbunds */
export interface Outage {
  /** leer: Es gibt nur diesen einen Fall */
  title: string;
  /** ohne Netz */
  lost: NetUnit[];
  /** wenn sonst niemand das Netz verliert */
  calm: string;
  /** was direkt daran hängt und auf jeden Fall betroffen ist */
  direct: string;
  /** Ob wirklich eine andere übernimmt, steht nicht fest: keine Entwarnung */
  unsure?: boolean;
}

/** Was bei einem Ausfall passiert, je Fall ein Eintrag; bei HA erst je Mitglied, dann alle zusammen */
export function outagesOf(net: Net, unit: NetUnit): Outage[] {
  const { ha } = unit;
  const direct = directText(unit);
  const calm = direct ? "Kein anderer Switch betroffen" : "Kein anderes Gerät betroffen";
  if (!ha) {
    return [{ title: "", lost: net.named(unit.lost), calm, direct }];
  }
  const unsure = ha.old || ha.uneven;
  // Steht jede für sich im Plan, ist bekannt, was nur an ihr hängt
  const alone = isMerged(unit) ? "" : direct;
  const single = ha.members.map(({ name, lost, device_id, unit_id }) => {
    const others = ha.members.filter((other) => other.device_id !== device_id);
    return {
      title: `Nur ${name}`,
      lost: net.named(lost),
      calm: `${others.map((other) => other.name).join(" oder ")} übernimmt`,
      direct: unit_id === unit.id ? alone : "",
      unsure,
    };
  });
  // Übernimmt immer eine andere, genügt dafür eine Zeile
  const safe =
    single.every(({ lost, direct: own }) => lost.length === 0 && own === "") &&
    blindText(ha) === "";
  return [
    ...(safe
      ? [
          {
            title: "Nur eine Firewall",
            lost: [],
            calm: ha.members.length > 2 ? "Eine andere übernimmt" : "Die andere übernimmt",
            direct: "",
            unsure,
          },
        ]
      : single),
    { title: "Ganzer Verbund", lost: net.named(ha.lost), calm, direct },
  ];
}

/** Mitglieder ohne bekannte Leitung: Der Ausfall ist dann womöglich zu groß gerechnet */
export function blindText(ha: HaCluster): string {
  const blind = ha.members.filter(({ linked }) => !linked).map(({ name }) => name);
  return blind.length > 0
    ? `Für ${blind.join(" und ")} ist keine Leitung bekannt. Fehlt sie nur im Plan, sind weniger Geräte betroffen.`
    : "";
}

/** Der Verbund kann sich geändert haben, seit die FortiGate zuletzt geantwortet hat */
export const oldText = ({ read_at }: HaCluster) =>
  `${read_at ? `Die Angaben zum HA-Verbund sind vom ${new Date(read_at).toLocaleDateString("de")}.` : "Diese FortiGates werden nicht mehr abgerufen."} Ob sie sich noch gegenseitig ersetzen, ist offen; dann trifft ein Ausfall mehr Geräte.`;

/** Was passiert, wenn ein ganzer Raum ausfällt */
export function roomTexts(net: Net, { units, lost, parts }: NetRoom): string[] {
  const start = `Fällt der ganze Raum aus, ${units.length === 1 ? "fehlt sein Gerät" : `fehlen seine ${units.length} Geräte`}.`;
  const inside = new Set(units.map(({ id }) => id));
  const members = units.flatMap(({ ha }) => ha?.members ?? []);
  const outside = new Map(
    members.filter(({ unit_id }) => !inside.has(unit_id)).map((one) => [one.device_id, one]),
  );
  // Ohne bekannte Leitung gibt es keine Entwarnung
  const unknown = units.filter(({ depth }) => depth === null);
  const rest =
    lost.length > 0
      ? `Außerdem ${withoutNet(lost)}.`
      : unknown.length === 0
        ? "In anderen Räumen verliert kein Switch das Netz."
        : unknown.length < units.length
          ? "Von den bekannten Leitungen hängt in anderen Räumen kein Switch daran."
          : "";
  return [
    [start, rest].filter(Boolean).join(" "),
    ...(unknown.length > 0
      ? [
          `Für ${namesText(unknown)} ist keine Leitung bekannt. Was ohne ${unknown.length === 1 ? "dieses Gerät" : "diese Geräte"} fehlt, lässt sich nicht sagen.`,
        ]
      : []),
    ...parts.map(
      ({ name }) =>
        `Vom Stack ${name} steht nur ein Teil hier. Gerechnet ist, dass er ganz ausfällt.`,
    ),
    ...[...outside.values()].map(({ name, room: place }) =>
      place
        ? `${name} aus dem HA-Verbund steht in „${place}“ und läuft weiter.`
        : `${name} aus dem HA-Verbund steht in keinem Raum und zählt als weiter in Betrieb.`,
    ),
    ...new Set(units.map((unit) => assumedText(net, unit)).filter(Boolean)),
  ];
}

/** Was die Rechnung annimmt: Eine Firewall nur für innen gälte sonst still als zweiter Weg ins
 * Internet, ein wartendes Mitglied still als eins, das schon arbeitet */
export function assumedText(net: Net, unit: NetUnit): string {
  const gates = net.gates(unit);
  return [
    gates.length > 1 &&
      `Gerechnet ist mit ${gates.slice(0, -1).join(", ")} und ${gates.at(-1)} als Weg ins Internet; führt nicht jede dorthin, trifft es mehr Geräte.`,
    ...net
      .uneven(unit)
      .map(
        (name) =>
          `Die Mitglieder des HA-Verbunds ${name} hängen nicht an denselben Geräten. Gerechnet ist, dass er umschaltet, wenn das aktive keinen Weg mehr hat. Was nur am wartenden hängt, hat bis dahin womöglich kein Netz.`,
      ),
  ]
    .filter(Boolean)
    .join(" ");
}
