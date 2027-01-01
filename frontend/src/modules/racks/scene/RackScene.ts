/** 3D-Ansicht der Racks: Bild, Kamera, Zeiger. Kennt React nicht; `SceneStage.tsx` steuert sie. */
import {
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Raycaster,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type CurvePath,
  type Sprite,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  DEVICE_WIDTH,
  faceOf,
  SLOT_WIDTH,
  slotX,
  STRIP_WIDTH,
  stripFaceOf,
  UNIT,
  type Trace,
  type Wire,
} from "../cableLayout";
import { spokenSeat } from "../cassettes";
import { isUpright } from "../layout";
import { BaseScene, calm } from "./BaseScene";
import {
  ACCENT,
  backOf,
  deviceMesh,
  racksAndTray,
  release,
  roomShell,
  signsOf,
  wallsBetween,
  type DeviceMesh,
  type SignTarget,
  type Theme,
} from "./build";
import { routeIn, U, type Device3, type Space } from "./space";
import { sharpFor, WIRE_COLORS } from "./textures";
import { curveOf, tubeOf } from "./tubes";

export type Look = "schraeg" | "vorn" | "hinten";
/** Was unter dem Zeiger liegt */
export interface Hit3 {
  device?: number;
  port?: number;
  wire?: string;
  /** Freie Kassette, für den Text am Zeiger */
  cassette?: string;
  sign?: SignTarget;
}
export interface SceneState {
  space: Space;
  wires: readonly Wire[];
  /** ganz gezeigte Räume; die anderen führen beim Klick auf ihr Schild dorthin */
  whole: ReadonlySet<number>;
  trace: Trace | null;
  device: number | null;
  theme: Theme;
  /** Gerätenamen auf den Blenden */
  names: boolean;
}
interface Cable {
  wire: Wire;
  path: CurvePath<Vector3>;
  /** dicker als gezeichnet, nur zum Treffen */
  target: Mesh;
}
/** Näher heran blendet ein Schild aus, in Metern */
const SIGN_NEAR = 1.4;
const thin = (art: string) => (art === "strom" ? 0.0036 : 0.0024);
const cassetteHit = ({ cassettes }: Device3, x: number) =>
  cassettes?.find(({ slot }) => Math.abs(slotX(slot) - x) <= SLOT_WIDTH / 2 + 0.6);
const sameWires = (one: readonly Wire[], two: readonly Wire[]) =>
  one.length === two.length && one.every((wire, index) => wire === two[index]);

export class RackScene extends BaseScene {
  private readonly ray = new Raycaster();
  private group = new Group();
  private marks = new Group();
  private state: SceneState | null = null;
  private devices: DeviceMesh[] = [];
  private cables: Cable[] = [];
  private pale: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  private signs: { sprite: Sprite; target: SignTarget | null }[] = [];
  private runners: { dot: Mesh; path: CurvePath<Vector3>; length: number }[] = [];

  constructor(
    box: HTMLElement,
    private readonly artOf: (kind: string, fiber: string) => string,
  ) {
    super(box, {
      label:
        "Racks in 3D mit ihren Kabeln. Dieselben Wege findest du über die Auswahl „Gerät“. Pfeiltasten drehen, Plus und Minus zoomen.",
      angle: 42,
      nearest: 0.45,
      farthest: 40,
    });
  }

  override destroy() {
    release(this.marks);
    release(this.group);
    super.destroy();
  }

  protected ready() {
    return this.state !== null;
  }

  update(next: SceneState) {
    const before = this.state;
    this.state = next;
    if (
      before?.space !== next.space ||
      before.theme !== next.theme ||
      before.names !== next.names ||
      !sameWires(before.wires, next.wires)
    ) {
      this.rebuild(next);
    }
    this.mark(next);
    const room = (state: SceneState | null) => state?.space.first.room.id;
    if (!before || room(before) !== room(next)) {
      this.placed = false;
      this.measure();
    } else if (before.space !== next.space && before.space.right !== next.space.right) {
      this.overview();
    }
  }

  private rebuild({ space, wires, whole, theme, names }: SceneState) {
    release(this.group);
    this.group = new Group();
    this.scene.add(this.group);
    this.scene.background = new Color(backOf(theme));
    const sharp = sharpFor(space.devices.length);
    this.devices = space.devices.map((spot) =>
      deviceMesh(spot, { artOf: this.artOf, names }, this.renderer, sharp),
    );
    this.signs = signsOf(space, whole);
    this.group.add(
      ...roomShell(space, theme),
      ...racksAndTray(space, this.renderer),
      ...wallsBetween(space, theme),
      ...this.devices.map(({ mesh }) => mesh),
      ...this.signs.map(({ sprite }) => sprite),
    );
    this.cables = wires.flatMap((wire) => {
      const route = routeIn(wire, space);
      if (route.length < 2) {
        return [];
      }
      const path = curveOf(route);
      const target = new Mesh(tubeOf(path, 0.006, 3));
      // Unsichtbar, aber zu treffen: Gezeichnet werden alle Kabel einer Art als ein Netz
      target.visible = false;
      this.group.add(target);
      return [{ wire, path, target }];
    });
    this.pale = [
      ...new Set(this.cables.map(({ wire }) => this.artOf(wire.kind, wire.fiber))),
    ].flatMap((art) => {
      const parts = this.cables
        .filter(({ wire }) => this.artOf(wire.kind, wire.fiber) === art)
        .map(({ path }) => tubeOf(path, thin(art), 5));
      const mesh = new Mesh(
        mergeGeometries(parts),
        new MeshStandardMaterial({
          color: WIRE_COLORS[art] ?? WIRE_COLORS.eigene,
          roughness: 0.6,
          transparent: true,
          depthWrite: false,
        }),
      );
      parts.forEach((part) => part.dispose());
      mesh.renderOrder = 5;
      this.group.add(mesh);
      return [mesh];
    });
  }

  /** Hebt Auswahl und Weg hervor, der Rest tritt zurück */
  private mark({ trace, device, space }: SceneState) {
    release(this.marks);
    this.marks = new Group();
    this.scene.add(this.marks);
    this.runners = [];
    const way = trace && trace.wires.size > 0 ? trace : null;
    const near = new Set(
      way ? [...way.frames, ...[...way.ports].map((id) => space.ports.get(id)?.device.id)] : [],
    );
    for (const { mesh, frame, spot } of this.devices) {
      const { id } = spot.device;
      const clear = !way || near.has(id) || id === device;
      frame.visible = id === device;
      for (const material of mesh.material) {
        material.transparent = !clear;
        material.opacity = clear ? 1 : 0.16;
        material.depthWrite = clear;
        material.needsUpdate = true;
      }
    }
    for (const mesh of this.pale) {
      mesh.material.opacity = way ? 0.07 : 0.5;
    }
    if (way) {
      this.brighten(way, space.walls.length > 0 ? 0.0095 : 0.0062);
    }
    this.dirty = true;
  }

  private brighten(way: Trace, radius: number) {
    const shown = this.cables.filter(({ wire }) => way.wires.has(wire.key));
    // Bei vielen Kabeln wären wandernde Punkte nur unruhig
    const moving = !calm() && shown.length <= 16;
    const dot = (size: number, at: Vector3) => {
      const mesh = new Mesh(
        new SphereGeometry(size, 12, 10),
        new MeshBasicMaterial({ color: ACCENT }),
      );
      mesh.position.copy(at);
      this.marks.add(mesh);
      return mesh;
    };
    for (const { wire, path } of shown) {
      const color = WIRE_COLORS[this.artOf(wire.kind, wire.fiber)] ?? WIRE_COLORS.eigene;
      this.marks.add(
        new Mesh(
          tubeOf(path, radius, 8),
          new MeshStandardMaterial({
            color,
            roughness: 0.6,
            emissive: color,
            emissiveIntensity: 0.45,
          }),
        ),
      );
      dot(0.009, path.getPointAt(0));
      dot(0.009, path.getPointAt(1));
      if (moving) {
        const mesh = dot(radius * 1.35, path.getPointAt(0));
        this.runners.push({ dot: mesh, path, length: Math.max(path.getLength(), 0.3) });
      }
    }
  }

  protected animate(time: number) {
    for (const { dot, path, length } of this.runners) {
      dot.position.copy(path.getPointAt((((time / 1000) * 0.45) / length) % 1));
      this.dirty = true;
    }
  }

  protected beforeDraw() {
    // Aus der Nähe verdeckt ein Schild nur noch, was man ansehen will
    for (const { sprite } of this.signs) {
      sprite.visible = sprite.position.distanceTo(this.camera.position) > SIGN_NEAR;
    }
  }

  /** Abstand, aus dem Breite und Höhe ganz ins Bild passen */
  private distance(width: number, height: number) {
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    return Math.max(height / 2 / half, width / 2 / half / this.camera.aspect);
  }

  /** Anfang und Ende eines Wegs zusammen, sonst alle Racks */
  overview(now = false) {
    const state = this.state;
    if (!state) {
      return;
    }
    const ports = [...(state.trace?.ports ?? [])].flatMap((id) => state.space.ports.get(id) ?? []);
    if (state.space.walls.length === 0 || ports.length === 0) {
      this.look("schraeg", now);
      return;
    }
    const xs = ports.map(({ rackX }) => rackX);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const away = this.distance(right - left + 1.5, state.space.height * 0.8) + 0.55;
    const target = new Vector3((left + right) / 2, state.space.height * 0.66, 0);
    this.flyTo(target, target.clone().add(new Vector3(-away * 0.3, away * 0.16, away * 0.94)), now);
  }

  override home() {
    this.look("schraeg");
  }

  look(look: Look, now = false) {
    const space = this.state?.space;
    if (!space) {
      return;
    }
    const slanted = look === "schraeg";
    const exits = space.exits.length > 0 ? 1.4 : 0;
    const width = space.right - space.left + exits + (slanted ? 1 : 0.4);
    const away = this.distance(width, space.height + 0.55) + 0.5;
    const target = new Vector3(
      (space.left + space.right + exits) / 2,
      space.height * 0.52 + (slanted ? 0 : 0.08),
      0,
    );
    const eye = {
      vorn: new Vector3(0, 0.15, away),
      hinten: new Vector3(0, 0.15, -away),
      schraeg: new Vector3(-away * 0.46, away * 0.24, away * 0.92),
    }[look];
    this.flyTo(target, eye.add(target), now);
  }

  toDevice(id: number) {
    const spot = this.state?.space.devices.find(({ device }) => device.id === id);
    if (!spot) {
      return;
    }
    // Von der Seite, auf der seine belegten Anschlüsse sitzen
    const used = spot.ports.find((port) => port.cable_id !== null);
    const facing = (used && this.state?.space.ports.get(used.id)?.facing) ?? 1;
    const [x, y] = spot.at;
    const eye = facing * (0.4 + this.distance(0.72, 0.5));
    this.flyTo(new Vector3(x, y, facing * 0.4), new Vector3(x - facing * 0.18, y + 0.12, eye));
  }

  toRack(id: number) {
    const found = this.state?.space.racks.find(({ rack }) => rack.id === id);
    if (!found) {
      return;
    }
    const side = this.camera.position.z < 0 ? -1 : 1;
    const { x, height } = found;
    const away = side * (this.distance(0.85, height + 0.2) + 0.45);
    this.flyTo(
      new Vector3(x, height / 2, 0),
      new Vector3(x - 0.25 * side, height / 2 + 0.15, away),
    );
  }

  /** Was liegt an dieser Stelle des Fensters? Ein Anschluss zählt vor den Kabeln davor. */
  hitAt(clientX: number, clientY: number): Hit3 | null {
    this.ray.setFromCamera(this.pointAt(clientX, clientY), this.camera);
    const [sign] = this.ray.intersectObjects(
      this.signs.map(({ sprite }) => sprite).filter((sprite) => sprite.visible),
    );
    if (sign) {
      const target = this.signs.find(({ sprite }) => sprite === sign.object)?.target;
      return target ? { sign: target } : null;
    }
    const [device] = this.ray.intersectObjects(
      this.devices.map(({ mesh }) => mesh),
      false,
    );
    const spot = this.devices.find(({ mesh }) => mesh === device?.object)?.spot;
    const face = device?.face?.materialIndex ?? 0;
    if (spot && face > 0 && device?.uv) {
      const strip = isUpright(spot.device);
      const height = (spot.height / U) * UNIT;
      const x = device.uv.x * (strip ? STRIP_WIDTH : DEVICE_WIDTH);
      const y = (1 - device.uv.y) * height;
      const front = (face === 1) === (spot.device.side === "vorn");
      if (front && spot.cassettes) {
        const found = cassetteHit(spot, x);
        if (found) {
          const wire = this.cables.find(({ wire: { cable } }) => cable === found.cable_id)?.wire;
          return wire && found.cable_id !== null
            ? { wire: wire.key }
            : { device: spot.device.id, cassette: spokenSeat(spot.device.name, found) };
        }
      }
      const own = spot.ports.filter((port) => strip || (port.side === "vorn") === front);
      const spots = strip ? (front ? stripFaceOf(own, height) : []) : faceOf(own, height);
      for (const [id, port] of spots) {
        if (Math.abs(port.x - x) <= port.w / 2 + 1 && Math.abs(port.y - y) <= port.h / 2 + 1) {
          return { port: id, device: spot.device.id };
        }
      }
    }
    const [cable] = this.ray.intersectObjects(
      this.cables.map(({ target }) => target),
      false,
    );
    if (cable && (!device || cable.distance < device.distance)) {
      return { wire: this.cables.find(({ target }) => target === cable.object)?.wire.key };
    }
    return spot ? { device: spot.device.id } : null;
  }
}
