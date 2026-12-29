/** Netzplan in 3D: Etagen, Räume, Geräte und Leitungen. `NetStage.tsx` steuert die Ansicht. */
import {
  Box3,
  BoxGeometry,
  Color,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Raycaster,
  Vector3,
  type BufferGeometry,
} from "three";
import type { NetUnit } from "../topology";
import { shortName } from "../topologyLayout";
import type { Marks, Tone } from "../topologyMarks";
import {
  DEPTH,
  ROOM_DEPTH,
  type NetSpace,
  type Room3,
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
    plate: 0xc9d5ea,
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
    plate: 0x31456b,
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
  level?: number | null;
}

/** Längere Namen verdeckten die Schilder daneben */
const SIGN = 30;
const vector = ([x, y, z]: readonly [number, number, number]) => new Vector3(x, y, z);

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
    kind: "raum" | "ort" | "etage" | "internet",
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
    const rank = kind === "raum" ? 2 : kind === "etage" ? 1 : 0;
    this.signs.push({ element, at, rank, hit: {}, hidden: false, size: null, ...more });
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
        const fill = { color: tone.plate, opacity: 0.5 };
        return {
          ...this.pane([zone.w, 0.2, zone.d], at, fill, tone.edge),
          zone,
          level: zone.loose ? null : level,
        };
      }),
    );
    for (const zone of space.zones) {
      const at = new Vector3(zone.x, (zone.highest + 1) * space.storey + 1.6, zone.z);
      this.sign("ort", zone.short, at, { hit: { zone: zone.key }, zone: zone.key });
    }
    const [first] = space.zones;
    for (const { level, name } of first ? space.levels : []) {
      const at = new Vector3(-3.4, level * space.storey + 1.2, first!.z + first!.d / 2);
      this.sign("etage", name, at, { level });
    }

    this.rooms = space.rooms.map((room) => {
      const at = vector(room.at).setY(room.at[1] + room.h / 2);
      const fill = { color: tone.glass, opacity: 0.16 };
      const top = new Vector3(room.at[0], room.at[1] + room.h + 0.4, room.at[2] - 1.2);
      this.sign(
        "raum",
        room.name,
        top,
        { hit: { room: room.key }, zone: room.zone.key, level: room.level },
        String(room.units.length),
      );
      return { ...this.pane([room.w, room.h, ROOM_DEPTH], at, fill, tone.edge), room };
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
        tubeOf(curveOf(way.route, 0.4), thick, 7),
        new MeshBasicMaterial({ transparent: true }),
      );
      this.world.add(mesh);
      return { way, mesh };
    });
    if (space.internet) {
      this.sign("internet", "Internet", vector(space.internet));
    }
  }

  /** Färbt nach Auswahl und VLAN und blendet andere Etagen und Orte aus */
  private mark({ space, marks, selected, open, room, level, zone, theme }: NetState) {
    const tone = TONES[theme];
    const whole = level === null && zone === null;
    const inside = (at: { zone?: string; level?: number | null }) =>
      (zone === null || at.zone === undefined || at.zone === zone) &&
      (level === null || at.level === undefined || at.level === level);
    const marked = (unit: NetUnit) =>
      selected !== null && ["wahl", "weg", "aus"].includes(marks.unit(unit));
    const shown = new Map<string, Tone | "leer">();
    for (const { room: entry, mesh, edge } of this.rooms) {
      const tones = entry.units.map(({ unit }) => marks.unit(unit));
      const visible =
        inside({ zone: entry.zone.key, level: entry.level }) ||
        entry.units.some(({ unit }) => marked(unit));
      const lost = tones.includes("aus");
      const alive = tones.some((one) => one !== "blass");
      mesh.visible = edge.visible = visible;
      mesh.material.color.set(lost ? tone.lost : tone.glass);
      mesh.material.opacity = entry.key === room ? 0.03 : alive ? 0.16 : 0.05;
      edge.material.color.set(lost ? tone.lost : entry.key === room ? tone.chosen : tone.edge);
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
      const visible = inside({ zone: entry.key, level: at });
      mesh.material.opacity = visible ? 0.5 : 0.06;
      edge.material.opacity = visible ? 0.8 : 0.12;
    }
    for (const { way, mesh } of this.tubes) {
      const tones = way.gate
        ? [marks.gate(way.gate)]
        : way.tunnel
          ? [marks.tunnel(way.tunnel)]
          : way.ha
            ? [marks.ha(way.ha)]
            : way.links.map((link) => marks.link(link));
      const best = (["weg", "aus", "", "blass"] as const).find((one) => tones.includes(one)) ?? "";
      const here = way.gate
        ? whole
        : way.rooms.some((entry) => inside({ zone: entry.zone.key, level: entry.level }));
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
    const todo = new Set(
      space.rooms
        .filter(({ units }) => units.some(({ unit }) => open.has(unit.id)))
        .map((r) => r.key),
    );
    for (const sign of this.signs) {
      const key = sign.hit.room;
      const look = key === undefined ? "" : shown.get(key);
      const away =
        sign.hit.zone !== undefined &&
        level !== null &&
        !space.rooms.some((entry) => entry.zone.key === sign.zone && entry.level === level);
      sign.hidden = key === undefined ? away || !inside(sign) : look === "leer";
      if (key !== undefined) {
        // Das Schild des gewählten Raums geht allen vor
        sign.rank = key === room ? -1 : 2;
        sign.element.dataset.ton = key === room ? "wahl" : (look ?? "");
        sign.element.toggleAttribute("data-klaeren", todo.has(key));
      }
    }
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
        const left = ((x + 1) / 2) * width - w / 2;
        const top = ((1 - y) / 2) * height - h / 2;
        const own = { left, top, right: left + w, bottom: top + h };
        visible = !taken.some(
          (other) =>
            own.left < other.right &&
            own.right > other.left &&
            own.top < other.bottom &&
            own.bottom > other.top,
        );
        if (visible) {
          taken.push(own);
          sign.element.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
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
    const { level, zone, space } = state;
    const boxes = this.plates
      .filter(
        (plate) =>
          (zone === null || plate.zone.key === zone) && (level === null || plate.level === level),
      )
      .map(({ mesh, zone: { highest }, level: at }) => {
        const box = new Box3().setFromObject(mesh);
        // Räume darauf, ganz oben auch das Schild des Orts
        box.max.y += at === highest || level !== null ? space.storey + 1.6 : 0;
        return box;
      });
    const [first] = boxes;
    if (first && (zone === null || zone === space.zones[0]?.key)) {
      // Platz für die Namen der Etagen
      first.min.x -= 7;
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
      if (element.style.visibility !== "visible" || !(hit.room ?? hit.zone)) {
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
    return room ? { room: room.key } : null;
  }
}
