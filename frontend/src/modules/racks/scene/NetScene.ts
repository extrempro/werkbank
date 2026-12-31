/** Netzplan in 3D: Etagen, Räume, Geräte und Leitungen. `NetStage.tsx` steuert die Ansicht. */
import {
  Box3,
  BoxGeometry,
  Color,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Raycaster,
  Vector3,
  type BufferGeometry,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { NetUnit } from "../topology";
import { shortName } from "../topologyLayout";
import type { Marks, Tone } from "../topologyMarks";
import {
  DEPTH,
  ROOM_DEPTH,
  type NetSpace,
  type Room3,
  type Site3,
  type Unit3,
  type Way3,
  type Zone3,
} from "../topologySpace";
import { BaseScene } from "./BaseScene";
import { release, type Theme } from "./build";
import { unitTexture } from "./netTextures";
import { curveOf, tubeOf } from "./tubes";

/** Dieselben Farben wie `--netz-…` in styles.css; three.js liest keine CSS-Variablen */
const TONES = {
  hell: {
    back: 0xeaeff7,
    edge: 0x8ea3c7,
    glass: 0x9fb8e2,
    body: 0x26324a,
    lanes: [0x2563eb, 0x0d8a6a, 0xb8437f],
    grey: 0x5b6b84,
    internet: 0x8a4fc9,
    vpn: 0x0e7490,
    ha: 0x1f2937,
    wrong: 0xb86a00,
    lost: 0xb42318,
    chosen: 0x2563eb,
  },
  dunkel: {
    back: 0x0c121e,
    edge: 0x5b76a8,
    glass: 0x5d7fb8,
    body: 0x3a4c70,
    lanes: [0x6ea3ff, 0x3fd0a4, 0xf08fc0],
    grey: 0x94a3b8,
    internet: 0xc39bf5,
    vpn: 0x67d5ea,
    ha: 0xf4f6fb,
    wrong: 0xfbbf24,
    lost: 0xff8f86,
    chosen: 0x8fb8ff,
  },
} satisfies Record<Theme, unknown>;

/**
 * Gebäude und Abschnitte. Die Töne sind graustichig, damit nichts nach Leitung oder Ausfall aussieht;
 * die Grenze zeigen Lücke, Umriss und Name, nicht der Ton.
 */
const BLOCKS = {
  hell: {
    base: 0xffffff,
    rim: 0x7d8797,
    plain: { fill: 0xc3cad5, line: 0x667085 },
    tones: [
      { fill: 0xd8cbb0, line: 0x857451 },
      { fill: 0xb4c0cf, line: 0x566579 },
      { fill: 0xbccbb4, line: 0x5f7356 },
      { fill: 0xcfbdca, line: 0x7a6474 },
    ],
  },
  dunkel: {
    base: 0x1b2433,
    rim: 0x8492a8,
    plain: { fill: 0x465266, line: 0xa3afc2 },
    tones: [
      { fill: 0x5c523c, line: 0xc9b88f },
      { fill: 0x3d4b5f, line: 0x9fb2cb },
      { fill: 0x44543f, line: 0xa9c09d },
      { fill: 0x574a55, line: 0xc4adbf },
    ],
  },
} satisfies Record<Theme, unknown>;
const blockOf = (theme: Theme, { tone }: Zone3) =>
  tone === null ? BLOCKS[theme].plain : BLOCKS[theme].tones[tone % BLOCKS[theme].tones.length]!;
/** Dicke der Umrisse */
const BEAM = 0.13;
const RIM = 0.16;
/** Dicke der Grundplatte */
const SLAB = 0.6;

/** Bis hierhin trifft ein Klick das einzelne Gerät, weiter weg seinen Raum */
const REACH = 48;

export interface NetState {
  space: NetSpace;
  marks: Marks;
  selected: number | null;
  /** Geräte mit Punkten zu klären */
  open: ReadonlySet<number>;
  /** gewählter Raum, Etage und Ort; null: alle */
  room: string | null;
  level: number | null;
  zone: string | null;
  /** gewähltes Gebäude */
  site: string | null;
  /** Jede neue Zahl stellt die Kamera auf alles zurück */
  round: number;
  /** Pixel, die eine Karte rechts oder unten verdeckt */
  covered: { right: number; bottom: number };
  theme: Theme;
}
export interface NetHit {
  unit?: NetUnit;
  room?: string;
  zone?: string;
  site?: string;
}

interface UnitMesh {
  spot: Unit3;
  mesh: Mesh<BufferGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>;
  frame: LineSegments<BufferGeometry, LineBasicMaterial>;
}
interface Pane {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  edge: LineSegments<BufferGeometry, LineBasicMaterial>;
}
type Solid = Mesh<BufferGeometry, MeshBasicMaterial>;
/** Umriss und Rückwand eines Abschnitts */
interface Hull {
  zone: Zone3;
  beams: Solid;
  wall: Solid;
  /** der ganze Block, zum Anklicken */
  box: Box3;
}
/** Grundplatte eines Gebäudes */
interface Base {
  site: Site3;
  mesh: Solid;
  rim: Solid;
}
interface Sign {
  element: HTMLElement;
  at: Vector3;
  /** kleiner gewinnt, wenn zwei übereinanderliegen */
  rank: number;
  hit: NetHit;
  hidden: boolean;
  size: { w: number; h: number } | null;
  /** gehört zu */
  zone?: string;
  site?: string;
  level?: number | null;
}

/** Längere Namen verdeckten die Schilder daneben */
const SIGN = 30;
/** Gebäude, das gewählt ist oder zu dem der gewählte Abschnitt gehört */
const homeOf = ({ zones }: NetSpace, zone: string | null, site: string | null) =>
  site ?? zones.find(({ key }) => key === zone)?.site ?? null;
const vector = ([x, y, z]: readonly [number, number, number]) => new Vector3(x, y, z);

/** Wohin ein Gebäudename ausweicht, in Schildhöhen, das Nächste zuerst */
const AROUND = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, 3, 3.6];

export class NetScene extends BaseScene {
  private readonly ray = new Raycaster();
  private readonly layer = document.createElement("div");
  private world = new Group();
  private state: NetState | null = null;
  private units: UnitMesh[] = [];
  private rooms: (Pane & { room: Room3 })[] = [];
  private plates: (Pane & { zone: Zone3; level: number | null })[] = [];
  private tubes: { way: Way3; mesh: Mesh<BufferGeometry, MeshBasicMaterial> }[] = [];
  private signs: Sign[] = [];
  private hulls: Hull[] = [];
  private bases: Base[] = [];
  /** worauf der Zeiger steht */
  private over: { zone?: string; site?: string } = {};

  constructor(box: HTMLElement) {
    super(box, {
      label:
        "Räume mit ihren Switches in 3D. Dieselben Angaben stehen in der Liste. Pfeiltasten drehen, Plus und Minus zoomen.",
      angle: 26,
      nearest: 6,
      farthest: 1500,
    });
    this.layer.className = "topo-signs";
    this.layer.setAttribute("aria-hidden", "true");
    box.append(this.layer);
    box.addEventListener("pointerleave", () => this.hover(null));
  }

  override destroy() {
    release(this.world);
    this.layer.remove();
    super.destroy();
  }

  protected ready() {
    return this.state !== null;
  }

  protected animate() {
    // Hier bewegt sich nichts von selbst
  }

  update(next: NetState) {
    const before = this.state;
    this.state = next;
    if (before?.space !== next.space || before.theme !== next.theme) {
      this.rebuild(next);
    }
    this.mark(next);
    if (!before) {
      this.measure();
    } else if (
      before.level !== next.level ||
      before.zone !== next.zone ||
      before.site !== next.site ||
      before.round !== next.round
    ) {
      this.overview();
    } else if (next.selected !== null && next.selected !== before.selected) {
      // Im Raum, vor dem man schon steht, bleibt die Kamera stehen
      if (next.room !== before.room) {
        this.toWay();
      }
    } else if (next.room !== null && next.room !== before.room) {
      this.toRoom(next.room);
    }
  }

  /** Hebt das Gebäude oder den Abschnitt unter dem Zeiger hervor */
  hover(hit: NetHit | null) {
    const next = { zone: hit?.zone, site: hit?.site };
    if (next.zone === this.over.zone && next.site === this.over.site) {
      return;
    }
    this.over = next;
    if (this.state) {
      this.markBuildings(this.state);
      this.dirty = true;
    }
  }

  /** Umriss aus zwölf Balken: Linien wären in WebGL nur ein Pixel breit */
  private beams(
    [w, h, d]: readonly [number, number, number],
    at: Vector3,
    color: number,
    thick: number,
  ) {
    const parts: BufferGeometry[] = [];
    for (const one of [-0.5, 0.5]) {
      for (const two of [-0.5, 0.5]) {
        parts.push(new BoxGeometry(w + thick, thick, thick).translate(0, one * h, two * d));
        parts.push(new BoxGeometry(thick, h + thick, thick).translate(one * w, 0, two * d));
        parts.push(new BoxGeometry(thick, thick, d + thick).translate(one * w, two * h, 0));
      }
    }
    const mesh = new Mesh<BufferGeometry, MeshBasicMaterial>(
      mergeGeometries(parts),
      new MeshBasicMaterial({ color, transparent: true }),
    );
    parts.forEach((part) => part.dispose());
    mesh.position.copy(at);
    this.world.add(mesh);
    return mesh;
  }

  private pane(
    [w, h, d]: readonly [number, number, number],
    at: Vector3,
    fill: { color: number; opacity: number },
    line: number,
  ): Pane {
    const geometry = new BoxGeometry(w, h, d);
    const mesh = new Mesh(
      geometry,
      new MeshBasicMaterial({ ...fill, transparent: true, depthWrite: false }),
    );
    const edge = new LineSegments(
      new EdgesGeometry(geometry),
      new LineBasicMaterial({ color: line, transparent: true }),
    );
    mesh.position.copy(at);
    edge.position.copy(at);
    this.world.add(mesh, edge);
    return { mesh, edge };
  }

  private sign(
    kind: "raum" | "ort" | "gebaeude" | "etage" | "internet",
    text: string,
    at: Vector3,
    more: Partial<Sign> = {},
    count = "",
  ) {
    const element = document.createElement("div");
    element.className = "topo-sign";
    element.dataset.art = kind;
    element.textContent = shortName(text, SIGN);
    if (count) {
      const number = document.createElement("span");
      number.textContent = count;
      element.append(number);
    }
    this.layer.append(element);
    const rank = kind === "raum" ? 3 : kind === "etage" ? 2 : kind === "ort" ? 1 : 0;
    this.signs.push({ element, at, rank, hit: {}, hidden: false, size: null, ...more });
  }

  private solid(
    [w, h, d]: readonly [number, number, number],
    at: Vector3,
    color: number,
    more: { depthWrite?: boolean; order: number },
  ): Solid {
    const { order, ...rest } = more;
    const mesh: Solid = new Mesh<BufferGeometry, MeshBasicMaterial>(
      new BoxGeometry(w, h, d),
      new MeshBasicMaterial({ color, transparent: true, ...rest }),
    );
    mesh.position.copy(at);
    mesh.renderOrder = order;
    this.world.add(mesh);
    return mesh;
  }

  /** Reicht bei allen Abschnitten bis zur Grundplatte, auch ohne Räume im Keller */
  private hullOf(zone: Zone3, { sites, storey }: NetSpace, theme: Theme): Hull {
    const block = blockOf(theme, zone);
    const low = sites.find(({ key }) => key === zone.site)?.y ?? zone.lowest * storey;
    const high = (zone.highest + 1) * storey - 0.4;
    const [w, h, d] = [zone.w + 0.3, high - low, zone.d + 0.3];
    const at = new Vector3(zone.x, (high + low) / 2, zone.z);
    const back = at.clone().setZ(zone.z - d / 2);
    if (zone.tone !== null) {
      this.sign("ort", zone.short, new Vector3(zone.x, high + 3.2, zone.z), {
        hit: { zone: zone.key },
        zone: zone.key,
        site: zone.site,
      });
    }
    return {
      zone,
      beams: this.beams([w, h, d], at, block.line, BEAM),
      wall: this.solid([w, h, 0.06], back, block.fill, { depthWrite: false, order: -2 }),
      box: new Box3().setFromCenterAndSize(at, new Vector3(w, h, d)),
    };
  }

  private baseOf(site: Site3, { storey }: NetSpace, theme: Theme): Base {
    const { key, x, y, z, w, d, zones } = site;
    const size = [w, SLAB, d] as const;
    const at = new Vector3(x, y - SLAB / 2, z);
    this.sign("gebaeude", site.name, new Vector3(x, y - SLAB / 2, z + d / 2), {
      hit: { site: key },
      site: key,
    });
    const [first] = zones;
    for (const { level, name } of first ? site.levels : []) {
      const beside = first!.x - first!.w / 2 - 0.9;
      const spot = new Vector3(beside, level * storey + 1.2, first!.z + first!.d / 2);
      this.sign("etage", name, spot, { level, site: key });
    }
    return {
      site,
      mesh: this.solid(size, at, BLOCKS[theme].base, { order: -3 }),
      rim: this.beams(size, at, BLOCKS[theme].rim, RIM),
    };
  }

  private rebuild({ space, theme }: NetState) {
    release(this.world);
    this.layer.textContent = "";
    this.signs = [];
    this.world = new Group();
    this.scene.add(this.world);
    const tone = TONES[theme];
    this.scene.background = new Color(tone.back);

    this.plates = space.zones.flatMap((zone) =>
      Array.from({ length: zone.highest - zone.lowest + 1 }, (_, index) => {
        const level = zone.lowest + index;
        const at = new Vector3(zone.x, level * space.storey - 0.1, zone.z);
        const block = blockOf(theme, zone);
        const fill = { color: block.fill, opacity: 0.5 };
        return {
          ...this.pane([zone.w, 0.2, zone.d], at, fill, block.line),
          zone,
          level: zone.loose ? null : level,
        };
      }),
    );
    this.hulls = space.zones.map((zone) => this.hullOf(zone, space, theme));
    this.bases = space.sites.map((site) => this.baseOf(site, space, theme));

    this.rooms = space.rooms.map((room) => {
      const at = vector(room.at).setY(room.at[1] + room.h / 2);
      const fill = { color: tone.glass, opacity: 0.16 };
      const top = new Vector3(room.at[0], room.at[1] + room.h + 0.4, room.at[2] - 1.2);
      this.sign(
        "raum",
        room.name,
        top,
        { hit: { room: room.key }, zone: room.zone.key, site: room.zone.site, level: room.level },
        String(room.units.length),
      );
      const pane = this.pane([room.w, room.h, ROOM_DEPTH], at, fill, tone.edge);
      if (room.loose) {
        // Wie im Netzplan: Ein Raum ohne Rack hat einen gestrichelten Rand
        pane.edge.material.dispose();
        const dashes = { dashSize: 0.4, gapSize: 0.26 };
        pane.edge.material = new LineDashedMaterial({
          color: tone.edge,
          transparent: true,
          ...dashes,
        });
        pane.edge.computeLineDistances();
      }
      return { ...pane, room };
    });

    this.units = [...space.units.values()].map((spot) => {
      const { unit, w, h } = spot;
      const body = new MeshStandardMaterial({ color: tone.body, roughness: 0.7 });
      const front = new MeshBasicMaterial({ map: unitTexture(unit, w, h) });
      const mesh = new Mesh<BufferGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>(
        new BoxGeometry(w, h, DEPTH),
        [body, body, body, body, front, body],
      );
      const frame = new LineSegments(
        new EdgesGeometry(new BoxGeometry(w + 0.1, h + 0.06, DEPTH + 0.1)),
        new LineBasicMaterial({ color: tone.chosen }),
      );
      mesh.position.copy(vector(spot.at));
      frame.position.copy(mesh.position);
      this.world.add(mesh, frame);
      return { spot, mesh, frame };
    });

    this.tubes = space.ways.map((way) => {
      const thick =
        way.gate || way.tunnel || way.ha ? 0.1 : Math.min(0.14, 0.04 + way.links.length * 0.008);
      const mesh = new Mesh(
        way.dashes
          ? mergeGeometries(way.dashes.map((dash) => tubeOf(curveOf(dash, 0.4), thick, 7)))
          : tubeOf(curveOf(way.route, 0.4), thick, 7),
        new MeshBasicMaterial({ transparent: true }),
      );
      this.world.add(mesh);
      return { way, mesh };
    });
    if (space.internet) {
      this.sign("internet", "Internet", vector(space.internet));
    }
  }

  /** Hebt gewählte Gebäude und Abschnitte hervor; die übrigen bleiben als blasser Umriss stehen */
  private markBuildings({
    space,
    level,
    zone,
    site,
    theme,
  }: Pick<NetState, "space" | "level" | "zone" | "site" | "theme">) {
    const { chosen } = TONES[theme];
    const { over } = this;
    const home = homeOf(space, zone, site);
    for (const { zone: entry, beams, wall } of this.hulls) {
      const here = zone === null ? home === null || entry.site === home : entry.key === zone;
      const lit = over.zone === entry.key || over.site === entry.site;
      beams.material.color.set(lit ? chosen : blockOf(theme, entry).line);
      beams.material.opacity = lit || (here && level === null) ? 1 : here ? 0.18 : 0.3;
      wall.material.opacity = here && level === null ? 0.42 : 0.1;
    }
    for (const { site: entry, mesh, rim } of this.bases) {
      const here = home === null || entry.key === home;
      const lit = over.site === entry.key;
      mesh.material.opacity = here ? 1 : 0.45;
      rim.material.color.set(lit ? chosen : BLOCKS[theme].rim);
      rim.material.opacity = here || lit ? 1 : 0.35;
    }
    for (const { element, hit } of this.signs) {
      const under = hit.zone === undefined ? hit.site : hit.zone;
      element.toggleAttribute(
        "data-zeiger",
        under !== undefined && under === (hit.zone === undefined ? over.site : over.zone),
      );
    }
  }

  /** `shown`: wie die Räume gerade aussehen */
  private markSigns(
    {
      space,
      open,
      selected,
      room,
      level,
      zone,
      site,
    }: Pick<NetState, "space" | "open" | "selected" | "room" | "level" | "zone" | "site">,
    shown: ReadonlyMap<string, Tone | "leer">,
  ) {
    const home = homeOf(space, zone, site);
    // In der Übersicht verdeckten die Namen der Räume Geräte und Leitungen
    const near =
      zone !== null ||
      level !== null ||
      space.sites.some(({ key, zones }) => key === site && zones.length === 1);
    const todo = new Set(
      space.rooms
        .filter(({ units }) => units.some(({ unit }) => open.has(unit.id)))
        .map(({ key }) => key),
    );
    for (const sign of this.signs) {
      const { element, hit } = sign;
      if (hit.room !== undefined) {
        const look = shown.get(hit.room);
        const chosen = hit.room === room;
        // Beim gewählten Gerät ist nur hell, was an seinem Weg liegt oder mit ihm ausfällt
        const told = look === "aus" || (look === "" && (near || selected !== null));
        sign.hidden = look === "leer" || !(chosen || told);
        // Das Schild des gewählten Raums geht allen vor
        sign.rank = chosen ? -1 : 3;
        element.dataset.ton = chosen ? "wahl" : (look ?? "");
        element.toggleAttribute("data-klaeren", todo.has(hit.room));
      } else if (hit.zone !== undefined || hit.site !== undefined) {
        // Auch die Namen der übrigen Gebäude und Abschnitte bleiben: Ein Klick wechselt dorthin
        sign.hidden =
          level !== null &&
          !space.rooms.some(
            (entry) =>
              entry.level === level &&
              (hit.zone === undefined ? entry.zone.site === hit.site : entry.zone.key === hit.zone),
          );
        const chosen = hit.zone === undefined ? hit.site === site : hit.zone === zone;
        const beside =
          (home !== null && sign.site !== home) ||
          (hit.zone !== undefined && zone !== null && hit.zone !== zone);
        element.dataset.ton = chosen ? "wahl" : beside ? "blass" : "";
      } else if (sign.level !== undefined) {
        // Etagen nur an einem Gebäude: am gewählten, sonst am größten
        sign.hidden = level !== null || sign.site !== (home ?? space.sites[0]?.key);
      } else {
        sign.hidden = home !== null;
      }
    }
  }

  /** Färbt nach Auswahl und VLAN und blendet andere Etagen und Orte aus */
  private mark({ space, marks, selected, open, room, level, zone, site, theme }: NetState) {
    const tone = TONES[theme];
    const inside = (at: { zone?: string; site?: string; level?: number | null }) =>
      (site === null || at.site === undefined || at.site === site) &&
      (zone === null || at.zone === undefined || at.zone === zone) &&
      (level === null || at.level === undefined || at.level === level);
    const marked = (unit: NetUnit) =>
      selected !== null && ["wahl", "weg", "aus"].includes(marks.unit(unit));
    const shown = new Map<string, Tone | "leer">();
    for (const { room: entry, mesh, edge } of this.rooms) {
      const tones = entry.units.map(({ unit }) => marks.unit(unit));
      const visible =
        inside({ zone: entry.zone.key, site: entry.zone.site, level: entry.level }) ||
        entry.units.some(({ unit }) => marked(unit));
      const lost = tones.includes("aus");
      const alive = tones.some((one) => one !== "blass");
      mesh.visible = edge.visible = visible;
      mesh.material.color.set(lost ? tone.lost : tone.glass);
      mesh.material.opacity = entry.key === room ? 0.03 : alive ? 0.16 : 0.05;
      // Punkte zu klären zeigt der Rand, auch wenn der Name des Raums fehlt
      const todo = alive && entry.units.some(({ unit }) => open.has(unit.id));
      edge.material.color.set(
        lost ? tone.lost : entry.key === room ? tone.chosen : todo ? tone.wrong : tone.edge,
      );
      edge.material.opacity = alive ? 0.9 : 0.25;
      shown.set(entry.key, visible ? (lost ? "aus" : alive ? "" : "blass") : "leer");
    }
    for (const { spot, mesh, frame } of this.units) {
      const mark = marks.unit(spot.unit);
      mesh.visible = shown.get(spot.room.key) !== "leer";
      frame.visible = mesh.visible && ["wahl", "weg", "aus"].includes(mark);
      frame.material.color.set(mark === "aus" ? tone.lost : tone.chosen);
      for (const material of mesh.material) {
        material.transparent = mark === "blass";
        material.opacity = mark === "blass" ? 0.14 : 1;
        material.needsUpdate = true;
      }
      const [body, , , , front] = mesh.material;
      body?.color.set(mark === "aus" ? tone.lost : tone.body);
      front?.color.set(mark === "aus" ? 0xffa39c : 0xffffff);
    }
    for (const { zone: entry, level: at, mesh, edge } of this.plates) {
      const visible = inside({ zone: entry.key, site: entry.site, level: at });
      mesh.material.opacity = visible ? 0.62 : 0.05;
      edge.material.opacity = visible ? 0.9 : 0.12;
    }
    this.markBuildings({ space, level, zone, site, theme });
    for (const { way, mesh } of this.tubes) {
      const tones = way.gate
        ? [marks.gate(way.gate)]
        : way.tunnel
          ? [marks.tunnel(way.tunnel)]
          : way.ha
            ? [marks.ha(way.ha)]
            : way.links.map((link) => marks.link(link));
      const best = (["weg", "aus", "", "blass"] as const).find((one) => tones.includes(one)) ?? "";
      // Internet und VPN bleiben auf jeder Etage zu sehen, sie liegen vor den Gebäuden
      const here =
        ((way.gate || way.tunnel) && zone === null && site === null) ||
        way.rooms.some((entry) =>
          inside({ zone: entry.zone.key, site: entry.zone.site, level: entry.level }),
        );
      mesh.visible = here || best === "weg" || best === "aus";
      const wrong = way.links.some((link) => link.status === "anders");
      const lane = way.lane === null ? tone.grey : (tone.lanes[way.lane] ?? tone.grey);
      mesh.material.color.set(
        best === "aus"
          ? tone.lost
          : way.gate
            ? tone.internet
            : way.tunnel
              ? tone.vpn
              : way.ha
                ? tone.ha
                : wrong
                  ? tone.wrong
                  : lane,
      );
      mesh.material.opacity = best === "blass" ? 0.07 : 1;
      mesh.material.depthWrite = best !== "blass";
      // Der gewählte Weg ist auch durch Etagen hindurch zu sehen
      mesh.material.depthTest = best !== "weg";
      mesh.renderOrder = best === "weg" ? 6 : best === "aus" ? 5 : 0;
    }
    this.markSigns({ space, open, selected, room, level, zone, site }, shown);
    this.dirty = true;
  }

  /** Schilder an ihre Stelle; liegt eines auf einem wichtigeren oder näheren, fehlt es */
  protected beforeDraw() {
    const { clientWidth: width, clientHeight: height } = this.box;
    this.camera.updateMatrixWorld();
    const eye = this.camera.position;
    this.signs.sort(
      (one, two) => one.rank - two.rank || eye.distanceTo(one.at) - eye.distanceTo(two.at),
    );
    const taken: { left: number; top: number; right: number; bottom: number }[] = [];
    for (const sign of this.signs) {
      const { x, y, z } = sign.at.clone().project(this.camera);
      let visible = !sign.hidden && z < 1 && Math.abs(x) < 0.98 && Math.abs(y) < 0.98;
      if (visible) {
        sign.size ??= { w: sign.element.offsetWidth, h: sign.element.offsetHeight };
        const { w, h } = sign.size;
        const { art } = sign.element.dataset;
        const building = art === "gebaeude" || art === "ort";
        const middle = ((x + 1) / 2) * width;
        // Namen der Etagen enden vor dem Gebäude; sie und die der Gebäude bleiben ganz im Bild
        const left = building
          ? Math.max(4, Math.min(width - w - 4, middle - w / 2))
          : art === "etage"
            ? Math.max(4, middle - w)
            : middle - w / 2;
        // Der Name eines Gebäudes steht unter der Kante seiner Platte, nicht darauf
        const top = ((1 - y) / 2) * height - h / 2 + (art === "gebaeude" ? 0.95 * h : 0);
        const own = { left, top, right: left + w, bottom: 0 };
        // Statt zu fehlen, weichen Gebäude abwechselnd nach unten und oben aus, Abschnitte nach oben
        const shifts = art === "gebaeude" ? AROUND : art === "ort" ? [0, -0.6, -1.2, -1.8] : [0];
        // Ein Etagenname, der weit über das Gebäude rutschen müsste, wäre dort nicht zu lesen
        const lost = art === "etage" && left > middle - w * 0.7;
        visible = false;
        for (const shift of lost ? [] : shifts) {
          if (visible) {
            break;
          }
          own.top = top + shift * h;
          own.bottom = own.top + h;
          visible = !taken.some(
            (other) =>
              own.left < other.right &&
              own.right > other.left &&
              own.top < other.bottom &&
              own.bottom > other.top,
          );
        }
        if (visible) {
          taken.push(own);
          sign.element.style.transform = `translate(${own.left.toFixed(1)}px, ${own.top.toFixed(1)}px)`;
        }
      }
      sign.element.style.visibility = visible ? "visible" : "hidden";
    }
  }

  /** Kamera so stellen, dass alle Kästen von `side` gesehen ins Bild passen */
  private fit(boxes: readonly Box3[], side: Vector3, now = false, fill = 0.9) {
    if (boxes.length === 0) {
      return;
    }
    const camera = this.camera.clone();
    const whole = boxes.reduce((sum, box) => sum.union(box), new Box3());
    const target = whole.getCenter(new Vector3());
    // Ecken der einzelnen Kästen: Die des gemeinsamen Kastens lägen oft weit im Leeren
    const corners = boxes.flatMap(({ min, max }) =>
      Array.from(
        { length: 8 },
        (_, index) =>
          new Vector3(
            index & 1 ? max.x : min.x,
            index & 2 ? max.y : min.y,
            index & 4 ? max.z : min.z,
          ),
      ),
    );
    side.normalize();
    const { right: beside = 0, bottom: below = 0 } = this.state?.covered ?? {};
    const clear = {
      x: Math.max(0.4, 1 - beside / this.box.clientWidth),
      y: Math.max(0.3, 1 - below / this.box.clientHeight),
    };
    let away = whole.getSize(new Vector3()).length();
    // Nähert sich an: verschieben, bis der Kasten mittig liegt, dann den Abstand anpassen
    for (let round = 0; round < 14; round += 1) {
      camera.position.copy(target).addScaledVector(side, away);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const seen = corners.map((corner) => corner.clone().project(camera));
      const [xs, ys] = [seen.map(({ x }) => x), seen.map(({ y }) => y)];
      const [left, right] = [Math.min(...xs), Math.max(...xs)];
      const [low, high] = [Math.min(...ys), Math.max(...ys)];
      const half = Math.tan((camera.fov * Math.PI) / 360) * away;
      target
        .addScaledVector(
          new Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
          ((left + right) / 2) * half * camera.aspect,
        )
        .addScaledVector(
          new Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
          ((low + high) / 2) * half,
        );
      away *= Math.max((right - left) / 2 / clear.x, (high - low) / 2 / clear.y) / fill;
    }
    // Neben die Karte rücken
    const half = Math.tan((camera.fov * Math.PI) / 360) * away;
    target
      .addScaledVector(
        new Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
        (1 - clear.x) * half * camera.aspect,
      )
      .addScaledVector(
        new Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
        -(1 - clear.y) * half,
      );
    const { nearest, farthest } = this.view;
    away = Math.min(farthest, Math.max(nearest, away));
    this.flyTo(target, target.clone().addScaledVector(side, away), now);
  }

  overview(now = false) {
    const state = this.state;
    if (!state) {
      return;
    }
    const { level, zone, site, space } = state;
    const boxes = this.plates
      .filter(
        (plate) =>
          (site === null || plate.zone.site === site) &&
          (zone === null || plate.zone.key === zone) &&
          (level === null || plate.level === level),
      )
      .map(({ mesh, zone: { highest }, level: at }) => {
        const box = new Box3().setFromObject(mesh);
        // Räume darauf, ganz oben auch das Schild des Orts
        box.max.y += at === highest || level !== null ? space.storey + 1.6 : 0;
        return box;
      });
    if (level === null && zone === null) {
      // Grundplatten mit den Namen der Gebäude und die Leitung davor gehören ins Bild
      boxes.push(
        ...this.bases
          .filter(({ site: entry }) => site === null || entry.key === site)
          .map(({ mesh }) => new Box3().setFromObject(mesh)),
      );
      if (site === null && space.internet) {
        boxes.push(new Box3().setFromPoints([vector(space.internet)]).expandByScalar(1.5));
      }
    }
    const [first] = boxes;
    if (first && (zone === null || zone === space.zones[0]?.key)) {
      // Platz für die Namen der Etagen
      first.min.x -= this.box.clientWidth < 600 ? 4 : 8;
    }
    const base = space.sites.find(({ key }) => zone !== null && key === homeOf(space, zone, site));
    if (first && base) {
      // Auch beim einzelnen Abschnitt steht der Name des Gebäudes unten
      first.min.y = Math.min(first.min.y, base.y - 1.6);
      first.max.z = Math.max(first.max.z, base.z + base.d / 2);
    }
    this.fit(boxes, level === null ? new Vector3(-0.2, 0.42, 1) : new Vector3(-0.12, 0.8, 1), now);
  }

  private boxOf(key: string): Box3[] {
    const found = this.rooms.find(({ room }) => room.key === key);
    return found ? [new Box3().setFromObject(found.mesh).expandByScalar(0.4)] : [];
  }

  toRoom(key: string) {
    this.fit(this.boxOf(key), new Vector3(-0.18, 0.16, 1), false, 0.74);
  }

  /** Das gewählte Gerät mit allen Räumen auf seinem Weg */
  private toWay() {
    if (!this.state) {
      return;
    }
    const { space, marks } = this.state;
    const keys = [...space.units.values()]
      .filter(({ unit }) => ["wahl", "weg"].includes(marks.unit(unit)))
      .map(({ room }) => room.key);
    const boxes = [...new Set(keys)].flatMap((key) => this.boxOf(key));
    this.fit(boxes, new Vector3(-0.2, 0.42, 1), false, 0.8);
  }

  /** Schrift geladen: Die Schilder sind jetzt anders breit */
  measureSigns() {
    for (const sign of this.signs) {
      sign.size = null;
    }
    this.dirty = true;
  }

  hitAt(clientX: number, clientY: number): NetHit | null {
    const sign = this.signs.find(({ element, hit }) => {
      if (element.style.visibility !== "visible" || !(hit.room ?? hit.zone ?? hit.site)) {
        return false;
      }
      const box = element.getBoundingClientRect();
      return (
        clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
      );
    });
    if (sign) {
      return sign.hit;
    }
    this.ray.setFromCamera(this.pointAt(clientX, clientY), this.camera);
    const [unit] = this.ray.intersectObjects(
      this.units.map(({ mesh }) => mesh).filter((mesh) => mesh.visible),
      false,
    );
    const spot = this.units.find(({ mesh }) => mesh === unit?.object)?.spot;
    if (spot && unit && (unit.distance < REACH || spot.room.key === this.state?.room)) {
      return { unit: spot.unit };
    }
    const [pane] = this.ray.intersectObjects(
      this.rooms.map(({ mesh }) => mesh).filter((mesh) => mesh.visible),
      false,
    );
    const room = this.rooms.find(({ mesh }) => mesh === pane?.object)?.room;
    if (room) {
      return { room: room.key };
    }
    const placeOf = ({ key, site, tone }: Zone3) => (tone === null ? { site } : { zone: key });
    // In einen Block: der vorderste gewinnt, ohne eigenen Namen steht er für das Gebäude
    const from = this.ray.ray.origin;
    const [block] = this.hulls
      .flatMap(({ zone, box }) => {
        const at = this.ray.ray.intersectBox(box, new Vector3());
        return at ? [{ zone, far: at.distanceTo(from) }] : [];
      })
      .sort((one, two) => one.far - two.far);
    if (block) {
      return placeOf(block.zone);
    }
    // Daneben: Rand einer Etage oder die Grundplatte
    const grounds = [...this.plates, ...this.bases];
    const [ground] = this.ray.intersectObjects(
      grounds.map(({ mesh }) => mesh),
      false,
    );
    const found = grounds.find(({ mesh }) => mesh === ground?.object);
    if (!found) {
      return null;
    }
    if ("site" in found) {
      return { site: found.site.key };
    }
    return placeOf(found.zone);
  }
}
