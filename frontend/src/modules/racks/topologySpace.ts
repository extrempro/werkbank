/**
 * Lage der Geräte für die 3D-Ansicht: Etagen übereinander, darauf die Räume mit ihren Switches.
 * Gerechnet ohne three.js. Die Lage auf der Etage ist schematisch, der Grundriss zählt nicht.
 */
import { isTech } from "../inventory/roomKinds";
import type { TechRoom } from "./api";
import type { P3 } from "./scene/space";
import type { HaPair, Net, NetLink, NetTunnel, NetUnit, Topology } from "./topology";
import { isGate } from "./topologyLayout";

/** Gerät in 3D; `at` ist seine Mitte */
export interface Unit3 {
  unit: NetUnit;
  at: P3;
  w: number;
  h: number;
  room: Room3;
}
export interface Room3 {
  key: string;
  name: string;
  zone: Zone3;
  /** null: ohne Raum, gehört zu keiner Etage */
  level: number | null;
  /** Raum ohne Rack, gestrichelt */
  loose: boolean;
  units: Unit3[];
  /** Mitte, am Boden */
  at: P3;
  w: number;
  h: number;
}
/** Gebäudeabschnitt mit seinen Etagen; ohne Abschnitte der ganze Standort */
export interface Zone3 {
  key: string;
  title: string;
  /** für das Schild: nur der Abschnitt, wenn der Standort mehrere hat */
  short: string;
  /** Mitte */
  x: number;
  z: number;
  w: number;
  d: number;
  lowest: number;
  highest: number;
  /** Geräte ohne Raum */
  loose: boolean;
  /** Gebäude, zu dem der Abschnitt gehört */
  site: string;
  /** Stelle im Gebäude, bestimmt den Ton; null: Gebäude ohne Abschnitte */
  tone: number | null;
  /** tiefste Etage des ganzen Gebäudes, bis dahin reicht der Umriss */
  foot: number;
}
/** Gebäude mit seiner Grundplatte */
export interface Site3 {
  key: string;
  name: string;
  zones: Zone3[];
  units: number;
  x: number;
  z: number;
  w: number;
  d: number;
  /** Oberkante der Grundplatte */
  y: number;
  levels: { level: number; name: string }[];
}
/** Leitung oder Bündel von Leitungen, die denselben Weg nehmen */
export interface Way3 {
  key: string;
  route: P3[];
  links: NetLink[];
  /** Farbe wie im Netzplan; null: grau */
  lane: number | null;
  /** Räume an beiden Enden */
  rooms: Room3[];
  /** Weg dieser Firewall ins Internet */
  gate?: NetUnit;
  /** Verlauf dieses VPN-Tunnels, gezeichnet als `dashes` */
  tunnel?: NetTunnel;
  dashes?: P3[][];
  /** Linie zwischen zwei Mitgliedern eines HA-Verbunds */
  ha?: HaPair;
}
export interface NetSpace {
  sites: Site3[];
  zones: Zone3[];
  rooms: Room3[];
  units: ReadonlyMap<number, Unit3>;
  ways: Way3[];
  internet: P3 | null;
  /** Höhe einer Etage */
  storey: number;
  /** Etagen von oben nach unten, mit ihrem häufigsten Namen */
  levels: { level: number; name: string }[];
  /** Geräte, von denen die farbigen Leitungen ausgehen */
  leaders: NetUnit[];
}

export const DEPTH = 1.5;
export const ROOM_DEPTH = 4.4;
const SWITCH = { w: 3.1, h: 0.3 };
const BIG = { w: 3.6, h: 0.62 };
const GAP = 0.06;
const BIG_GAP = 0.23;
/** Geräte übereinander; mehr stehen in einer zweiten Spalte */
const STACK = 10;
const COLUMN = 5;
/** Mindestens so viele Räume nebeneinander; sehr viele bilden ein Quadrat */
const IN_ROW = 3;
const ROOM_GAP = 1;
const ROW = 6.4;
/** Platz links auf jeder Etage, dort steigen die Leitungen auf */
const SHAFT = 2;
const SITE_GAP = 13;
const BEHIND = 26;
/** Lücke zwischen zwei Abschnitten eines Gebäudes */
const SECTION_GAP = 3.4;
/** Rand der Grundplatte */
const RIM = { side: 3, front: 3.4, back: 2 };
/** So tief unter der tiefsten Etage liegt die Grundplatte */
const UNDER = 1.3;
/** So weit liegen Leitungen verschiedener Farben auseinander */
const LANE = 0.3;

const isBig = (unit: NetUnit) => unit.kind !== "switch" || unit.core;
const sizeOf = (unit: NetUnit) => (isBig(unit) ? BIG : SWITCH);
const stepOf = (unit: NetUnit) => sizeOf(unit).h + (isBig(unit) ? BIG_GAP : GAP);

/** Gruppen in der Reihenfolge ihres ersten Eintrags */
function groups<T>(list: readonly T[], keyOf: (entry: T) => string): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const entry of list) {
    const key = keyOf(entry);
    const group = found.get(key);
    if (group) {
      group.push(entry);
    } else {
      found.set(key, [entry]);
    }
  }
  return found;
}

/** Firewalls und Core-Switches oben, dann in der Reihenfolge der Liste, je Spalte ein Stapel */
function columnsOf(units: readonly NetUnit[]): NetUnit[][] {
  const rank = (unit: NetUnit) => (unit.kind !== "switch" ? 0 : unit.core ? 1 : 2);
  const sorted = [...units].sort((one, two) => rank(one) - rank(two));
  return Array.from({ length: Math.ceil(sorted.length / STACK) }, (_, index) =>
    sorted.slice(index * STACK, (index + 1) * STACK),
  );
}
const heightOf = (column: readonly NetUnit[]) =>
  column.reduce((sum, unit) => sum + stepOf(unit), 0);

interface Draft {
  key: string;
  room: TechRoom | null;
  level: number;
  columns: NetUnit[][];
  w: number;
}

const NO_ROOM = "ohne";

/** Räume eines Abschnitts auf seine Etagen stellen; `left` und `front` sind seine Kanten */
function placeZone(
  names: Pick<Zone3, "key" | "title" | "short" | "site" | "tone">,
  drafts: readonly Draft[],
  left: number,
  front: number,
  storey: number,
): { zone: Zone3; rooms: Room3[] } {
  const byLevel = [...groups(drafts, ({ level }) => String(level)).values()];
  const inRow = Math.max(IN_ROW, ...byLevel.map(({ length }) => Math.ceil(Math.sqrt(length))));
  const rowsOf = (list: readonly Draft[]) =>
    Array.from({ length: Math.ceil(list.length / inRow) }, (_, index) =>
      list.slice(index * inRow, (index + 1) * inRow),
    );
  const widthOf = (row: readonly Draft[]) => row.reduce((sum, { w }) => sum + w + ROOM_GAP, 0);
  const w = SHAFT + Math.max(...byLevel.flatMap(rowsOf).map(widthOf));
  const rows = Math.max(...byLevel.map((list) => rowsOf(list).length));
  const d = rows * ROW + 2.6;
  const levels = drafts.map(({ level }) => level);
  const zone: Zone3 = {
    ...names,
    x: left + w / 2,
    z: front - d / 2,
    w,
    d,
    lowest: Math.min(...levels),
    highest: Math.max(...levels),
    loose: drafts.every(({ room }) => !room),
    foot: Math.min(...levels),
  };
  const first = front - 0.5 - ROOM_DEPTH / 2;
  const rooms = byLevel.flatMap((list) =>
    rowsOf(list).flatMap((row, index) => {
      let x = left + SHAFT;
      return row.map((draft) => {
        const at: P3 = [x + draft.w / 2, draft.level * storey, first - index * ROW];
        x += draft.w + ROOM_GAP;
        const room: Room3 = {
          key: draft.key,
          name: draft.room?.name ?? "Ohne Raum",
          zone,
          level: draft.room ? draft.level : null,
          loose: draft.room != null && !isTech(draft.room.kind),
          units: [],
          at,
          w: draft.w,
          h: storey - 1.5,
        };
        room.units = draft.columns.flatMap((column, place) => {
          const middle = at[0] + (place - (draft.columns.length - 1) / 2) * COLUMN;
          let y = at[1] + 0.3 + heightOf(column);
          return column.map((unit): Unit3 => {
            const { w: width, h } = sizeOf(unit);
            y -= stepOf(unit);
            return { unit, at: [middle, y + h / 2, at[2] + 0.4], w: width, h, room };
          });
        });
        return room;
      });
    }),
  );
  return { zone, rooms };
}

const near = (one: P3, two: P3) =>
  Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]) < 0.01;

/** Im selben Raum: rechts neben den Geräten, zwischen zwei Spalten hinten herum */
function insideWay(a: Unit3, b: Unit3, link: NetLink, lane: number | null): Way3 {
  const out = 0.35 + (link.id % 4) * 0.1;
  const start = ({ at, w }: Unit3): P3 => [at[0] + w / 2, at[1], at[2]];
  const [from, to] = [start(a), start(b)];
  const between = (): P3[] => {
    if (a.at[0] === b.at[0]) {
      const x = Math.max(from[0], to[0]) + out;
      return [
        [x, from[1], from[2]],
        [x, to[1], to[2]],
      ];
    }
    const back = a.at[2] - DEPTH / 2 - 0.3;
    return [
      [from[0] + out, from[1], from[2]],
      [from[0] + out, from[1], back],
      [to[0] + out, from[1], back],
      [to[0] + out, to[1], back],
      [to[0] + out, to[1], to[2]],
    ];
  };
  return {
    key: `leitung-${link.id}`,
    route: [from, ...between(), to],
    links: [link],
    lane,
    rooms: [a.room],
  };
}

const isSwitch = (unit: NetUnit) => unit.kind === "switch";

/**
 * Farben der Leitungen: je Standort die Core-Switches, sonst der Switch, an dem die meisten hängen.
 * Eigens gerechnet und nicht aus dem Netzplan, damit eine andere Anordnung dort 3D nicht umfärbt.
 */
function lanesOf({ units, links }: Topology) {
  const site = (unit: NetUnit) => unit.room?.site_id ?? 0;
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const above = new Map(links.map((link) => [link.id, link]));
  const below = new Map<number, number>();
  for (const unit of units) {
    const link = above.get(unit.up[0] ?? 0);
    const parent = link && byId.get(link.a === unit.id ? link.b : link.a);
    if (parent && site(parent) === site(unit)) {
      below.set(parent.id, (below.get(parent.id) ?? 0) + 1);
    }
  }
  const under = (unit: NetUnit) => below.get(unit.id) ?? 0;
  const sites = [...new Set(units.map(site))]
    .map((id) => units.filter((unit) => site(unit) === id))
    .sort((a, b) => b.length - a.length);
  const leads = sites.map((own) => {
    const cores = own.filter((unit) => unit.core && isSwitch(unit));
    return cores.length > 0
      ? cores
      : own
          .filter((unit) => isSwitch(unit) && under(unit) > 1)
          .sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99) || under(b) - under(a))
          .slice(0, 1);
  });
  const lanes = new Map(leads.flatMap((own) => own.map((unit, index) => [unit.id, index % 3])));
  const laneOf = (link: NetLink): number | null => {
    const [a, b] = [byId.get(link.a), byId.get(link.b)];
    return link.across || !a || !b || site(a) !== site(b)
      ? null
      : (lanes.get(link.a) ?? lanes.get(link.b) ?? null);
  };
  return { laneOf, leaders: leads[0] ?? [] };
}

/** Leitungen im selben Raum laufen rechts neben den Geräten, sonst durch den Schacht */
function waysOf(net: Net, units: ReadonlyMap<number, Unit3>, storey: number) {
  const { laneOf, leaders } = lanesOf(net.data);
  const ways: Way3[] = [];
  const bundles = new Map<string, Way3>();
  /** Linke Seite des Geräts, der Weg daneben hinab und hinaus zum Schacht seines Abschnitts */
  const leave = ({ at, w, room }: Unit3, aside: number): { side: P3; foot: P3; shaft: P3 } => {
    const { zone } = room;
    const x = at[0] - w / 2 - 0.4 - aside * 0.5;
    const y = room.at[1] + 0.12 + aside * 0.4;
    return {
      side: [at[0] - w / 2, at[1], at[2]],
      foot: [x, y, at[2]],
      shaft: [zone.x - zone.w / 2 + 0.5 + aside, y, zone.z - zone.d / 2 + 0.4 + aside],
    };
  };
  for (const link of net.data.links) {
    const [a, b] = [units.get(link.a), units.get(link.b)];
    if (!a || !b) {
      continue;
    }
    const lane = laneOf(link);
    if (a.room === b.room) {
      ways.push(insideWay(a, b, link, lane));
      continue;
    }
    const aside = (lane ?? 3) * LANE;
    const [start, end] = [leave(a, aside), leave(b, aside)];
    const rooms = [a.room, b.room];
    const key = `buendel-${a.unit.id}-${b.room.key}-${end.foot[0]}-${lane}`;
    const bundle = bundles.get(key);
    if (bundle) {
      bundle.links.push(link);
    } else {
      const low = Math.min(a.room.zone.foot, b.room.zone.foot) * storey - 0.45 - aside * 0.4;
      const between: P3[] =
        a.room.zone === b.room.zone
          ? []
          : [
              [start.shaft[0], low, start.shaft[2]],
              [end.shaft[0], low, start.shaft[2]],
              [end.shaft[0], low, end.shaft[2]],
            ];
      const route: P3[] = [
        start.side,
        [start.foot[0], start.side[1], start.side[2]],
        start.foot,
        [start.foot[0], start.foot[1], start.shaft[2]],
        start.shaft,
        ...between,
        end.shaft,
        [end.foot[0], end.foot[1], end.shaft[2]],
        end.foot,
      ];
      const made: Way3 = {
        key,
        route: route.filter((point, index) => index === 0 || !near(point, route[index - 1]!)),
        links: [link],
        lane,
        rooms,
      };
      bundles.set(key, made);
      ways.push(made);
    }
    ways.push({
      key: `leitung-${link.id}`,
      route: [end.foot, [end.foot[0], end.side[1], end.side[2]], end.side],
      links: [link],
      lane,
      rooms,
    });
  }
  return { ways, leaders };
}

/** Abstand der gemeinsamen Leitung „Internet“ vor den Gebäuden */
const STREET = 5;
const DASH = { on: 1.5, off: 1.1 };

/** Teilt einen Weg in Striche; gleicher Anfang ergibt gleiche Striche, Bündel liegen also genau übereinander */
function dashesOf(route: readonly P3[]): P3[][] {
  const out: P3[][] = [];
  let open: P3[] = [route[0]!];
  let left = DASH.on;
  let on = true;
  route.slice(1).forEach((to, index) => {
    let from = route[index]!;
    let rest = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    while (rest > left) {
      const share = left / rest;
      from = [0, 1, 2].map(
        (axis) => from[axis]! + (to[axis]! - from[axis]!) * share,
      ) as unknown as P3;
      rest -= left;
      if (on) {
        out.push([...open, from]);
      }
      on = !on;
      open = [from];
      left = on ? DASH.on : DASH.off;
    }
    left -= rest;
    open.push(to);
  });
  return out;
}

/** Aus dem Gebäude nach vorn und davor hinab auf seine Grundplatte; `aside`: so weit daneben */
function leaveFront({ at, w, room }: Unit3, site: Site3, aside: number): P3[] {
  const x = at[0] + w / 2 - 0.5 - aside;
  const front = room.zone.z + room.zone.d / 2 + 1 + aside;
  return [
    [x, at[1], at[2] + DEPTH / 2],
    [x, at[1], front],
    [x, site.y + 0.25, front],
  ];
}

/**
 * Verbindungen der Firewalls nach draußen. Alle Gebäude hängen vorn am Boden an einer gemeinsamen
 * Leitung „Internet“, damit nichts durch ein Gebäude läuft. VPN-Tunnel liegen gestrichelt daneben,
 * denn sie gehen durch dieses Internet. Die Linie eines HA-Verbunds bleibt auf der Grundplatte.
 */
function outsideOf(net: Net, units: ReadonlyMap<number, Unit3>, sites: readonly Site3[]) {
  const [main] = sites;
  if (!main) {
    return { internet: null, ways: [] };
  }
  const street = Math.max(...sites.map(({ z, d }) => z + d / 2)) + STREET;
  const low = Math.min(...sites.map(({ y }) => y));
  const siteOf = ({ room }: Unit3) => sites.find(({ key }) => key === room.zone.site) ?? main;
  const toStreet = (spot: Unit3, aside: number): P3[] => {
    const site = siteOf(spot);
    const start = leaveFront(spot, site, aside);
    const [x, floor, front] = start.at(-1)!;
    // Vor dem ersten Gebäude ist der Weg frei, bei den übrigen steht vielleicht noch eines davor:
    // Dort geht es links in der Lücke vorbei
    const lane = site === main ? x : site.x - site.w / 2 - 1.6 - aside;
    return [
      ...start,
      ...(lane === x ? [] : [[lane, floor, front] as const]),
      [lane, floor, street + aside],
      [lane, low, street + aside],
    ];
  };
  const between = (a: Unit3, b: Unit3, aside: number): P3[] =>
    siteOf(a) === siteOf(b)
      ? [...leaveFront(a, siteOf(a), aside), ...leaveFront(b, siteOf(b), aside).reverse()]
      : [...toStreet(a, aside), ...toStreet(b, aside).reverse()];
  const base = { links: [], lane: null };
  const middle: P3 = [main.x + main.w / 2, low, street];
  const gates = net.data.units.filter(isGate).flatMap((unit) => units.get(unit.id) ?? []);
  // Eine Linie je Firewall, auch bei mehreren Leitungen; gestrichelt ist, was nur angenommen ist
  const ways = gates.map((spot): Way3 => {
    const route = [...toStreet(spot, 0), middle];
    return {
      ...base,
      ...{ key: `internet-${spot.unit.id}`, route, rooms: [spot.room], gate: spot.unit },
      ...(spot.unit.exits === null ? { dashes: dashesOf(route) } : {}),
    };
  });
  // Zwei Wege zwischen denselben Firewalls liegen hier übereinander, also genügt eine Linie
  const drawn = new Set<string>();
  for (const tunnel of net.data.tunnels) {
    const [a, b] = [units.get(tunnel.a), units.get(tunnel.b)];
    const key = `vpn-${tunnel.a}-${tunnel.b}`;
    if (a && b && !drawn.has(key)) {
      drawn.add(key);
      const route = between(a, b, 0.7);
      ways.push({ ...base, key, route, dashes: dashesOf(route), rooms: [a.room, b.room], tunnel });
    }
  }
  for (const pair of net.pairs) {
    const [a, b] = [units.get(pair.a), units.get(pair.b)];
    if (a && b) {
      const key = `ha-${pair.a}-${pair.b}`;
      ways.push({ ...base, key, route: between(a, b, 1.4), rooms: [a.room, b.room], ha: pair });
    }
  }
  return { internet: gates.length > 0 ? middle : null, ways };
}

/** Etagen mit dem Namen, der dort am häufigsten steht */
function levelsOf(units: readonly NetUnit[]): NetSpace["levels"] {
  const byLevel = groups(
    units.filter(({ room }) => room),
    ({ level }) => String(level ?? 0),
  );
  return [...byLevel.values()]
    .map((list) => {
      const names = [...groups(list, ({ room }) => room?.floor ?? "").entries()];
      const [name] = names.sort((one, two) => two[1].length - one[1].length)[0]!;
      return { level: list[0]!.level ?? 0, name };
    })
    .sort((one, two) => two.level - one.level);
}

/** Bleibt zusammen: Jeder Schritt braucht den Platz, den der vorige belegt hat */
export function netSpaceOf(net: Net): NetSpace {
  const { units: all } = net.data;
  const drafts = [...groups(all, ({ room }) => (room ? String(room.id) : NO_ROOM))].map(
    ([key, units]): Draft => {
      const columns = columnsOf(units);
      return {
        key,
        room: units[0]!.room,
        level: units[0]!.level ?? 0,
        columns,
        w: columns.length * COLUMN + 0.8,
      };
    },
  );
  const storey = Math.max(
    5,
    ...drafts.flatMap(({ columns }) => columns.map((column) => heightOf(column) + 2.2)),
  );
  // Der größte Standort zuerst, die übrigen zu zweit hintereinander daneben
  const sites = [...groups(drafts, ({ room }) => (room ? String(room.site_id) : NO_ROOM)).values()];
  const size = (list: readonly Draft[]) =>
    list[0]?.room ? list.reduce((sum, { columns }) => sum + columns.flat().length, 0) : 0;
  sites.sort((one, two) => size(two) - size(one));

  const zones: Zone3[] = [];
  const rooms: Room3[] = [];
  const built: Site3[] = [];
  const build = (site: readonly Draft[], from: number, front: number) => {
    let left = from;
    let depth = 0;
    // Nach Namen, nicht nach dem ersten Gerät: A steht neben B
    const sections = [...groups(site, ({ room }) => room?.section ?? "").entries()].sort(
      ([one], [two]) => one.localeCompare(two, "de", { numeric: true }),
    );
    const several = sections.length > 1;
    const own: Zone3[] = [];
    const siteKey = String(site[0]?.room?.site_id ?? NO_ROOM);
    for (const [section, list] of sections) {
      const room = list[0]?.room;
      const name = room?.site ?? "Ohne Raum";
      const made = placeZone(
        {
          key: `${room?.site_id ?? NO_ROOM}-${section}`,
          title: several && section ? `${name}, ${section}` : name,
          short: several ? section || "Ohne Abschnitt" : name,
          site: siteKey,
          tone: several ? own.length : null,
        },
        list,
        left,
        front,
        storey,
      );
      zones.push(made.zone);
      own.push(made.zone);
      rooms.push(...made.rooms);
      left += made.zone.w + SECTION_GAP;
      depth = Math.max(depth, made.zone.d);
    }
    left -= SECTION_GAP;
    const foot = Math.min(...own.map(({ lowest }) => lowest));
    own.forEach((zone) => (zone.foot = foot));
    built.push({
      key: siteKey,
      name: site[0]?.room?.site ?? "Ohne Raum",
      zones: own,
      units: size(site) || site.flatMap(({ columns }) => columns.flat()).length,
      x: (from + left) / 2,
      z: front + (RIM.front - RIM.back - depth) / 2,
      w: left - from + 2 * RIM.side,
      d: depth + RIM.front + RIM.back,
      y: foot * storey - UNDER,
      levels: levelsOf(site.flatMap(({ columns }) => columns.flat())),
    });
    return { right: left, depth };
  };
  const [first, ...others] = sites;
  const right = first ? build(first, 0, 0).right : 0;
  let left = right + SITE_GAP;
  for (let index = 0; index < others.length; index += 2) {
    const [near, far] = others.slice(index, index + 2);
    const one = build(near!, left, 0);
    const two = far && build(far, left, -one.depth - BEHIND);
    left = Math.max(one.right, two?.right ?? 0) + SITE_GAP;
  }
  const units = new Map(
    rooms.flatMap((room) => room.units.map((entry) => [entry.unit.id, entry] as const)),
  );
  if (units.size === 0) {
    return {
      sites: built,
      zones,
      rooms,
      units,
      ways: [],
      internet: null,
      storey,
      levels: [],
      leaders: [],
    };
  }
  const { ways, leaders } = waysOf(net, units, storey);
  const gates = outsideOf(net, units, built);
  return {
    sites: built,
    zones,
    rooms,
    units,
    ways: [...ways, ...gates.ways],
    internet: gates.internet,
    storey,
    levels: levelsOf(all),
    leaders,
  };
}
