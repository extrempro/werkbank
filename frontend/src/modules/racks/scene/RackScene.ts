/** 3D-Ansicht der Racks: Bild, Kamera, Zeiger. Kennt React nicht; `SceneStage.tsx` steuert sie. */
import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  Spherical,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type CurvePath,
  type Sprite,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  DEVICE_WIDTH,
  faceOf,
  STRIP_WIDTH,
  stripFaceOf,
  UNIT,
  type Trace,
  type Wire,
} from "../cableLayout";
import { isUpright } from "../layout";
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
import { routeIn, U, type Space } from "./space";
import { sharpFor, WIRE_COLORS } from "./textures";
import { curveOf, tubeOf } from "./tubes";

export type Look = "schraeg" | "vorn" | "hinten";
/** Was unter dem Zeiger liegt */
export interface Hit3 {
  device?: number;
  port?: number;
  wire?: string;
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
}
interface Cable {
  wire: Wire;
  path: CurvePath<Vector3>;
  /** dicker als gezeichnet, nur zum Treffen */
  target: Mesh;
}
interface Flight {
  part: number;
  from: readonly [Vector3, Vector3];
  to: readonly [Vector3, Vector3];
}

const NEAREST = 0.45;
const FARTHEST = 40;
/** Näher heran blendet ein Schild aus, in Metern */
const SIGN_NEAR = 1.4;
const thin = (art: string) => (art === "strom" ? 0.0036 : 0.0024);
const sameWires = (one: readonly Wire[], two: readonly Wire[]) =>
  one.length === two.length && one.every((wire, index) => wire === two[index]);
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export class RackScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(42, 1, 0.05, 90);
  private readonly controls: OrbitControls;
  private readonly ray = new Raycaster();
  private readonly observer: ResizeObserver;
  private group = new Group();
  private marks = new Group();
  private state: SceneState | null = null;
  private devices: DeviceMesh[] = [];
  private cables: Cable[] = [];
  private pale: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  private signs: { sprite: Sprite; target: SignTarget | null }[] = [];
  private runners: { dot: Mesh; path: CurvePath<Vector3>; length: number }[] = [];
  private flight: Flight | null = null;
  private dirty = true;
  private last = 0;
  private placed = false;

  constructor(
    private readonly box: HTMLElement,
    private readonly artOf: (kind: string) => string,
  ) {
    this.canvas = this.renderer.domElement;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute(
      "aria-label",
      "Racks in 3D mit ihren Kabeln. Dieselben Wege findest du über die Auswahl „Gerät“. Pfeiltasten drehen, Plus und Minus zoomen.",
    );
    box.append(this.canvas);
    this.controls = new OrbitControls(this.camera, this.canvas);
    Object.assign(this.controls, {
      enableDamping: !calm(),
      dampingFactor: 0.12,
      minDistance: NEAREST,
      maxDistance: FARTHEST,
      minPolarAngle: 0.25,
      maxPolarAngle: 1.62,
      zoomToCursor: true,
    });
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.controls.addEventListener("start", () => (this.flight = null));
    this.scene.add(new HemisphereLight(0xffffff, 0x8c96a8, 2.1));
    for (const [strength, x, y, z] of [
      [1.5, 2, 5, 5],
      [0.9, -3, 4, -5],
    ] as const) {
      const light = new DirectionalLight(0xffffff, strength);
      light.position.set(x, y, z);
      this.scene.add(light);
    }
    this.observer = new ResizeObserver(() => this.measure());
    this.observer.observe(box);
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  destroy() {
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.controls.dispose();
    release(this.marks);
    release(this.group);
    this.renderer.dispose();
    // Browser erlauben nur wenige gleichzeitig; ohne das zählte jede geöffnete Ansicht weiter
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  /** Mausrad: nur wenn erlaubt, sonst scrollt die Seite */
  allowWheel(allowed: boolean) {
    this.controls.enableZoom = allowed;
  }

  private measure() {
    const { clientWidth: width, clientHeight: height } = this.box;
    if (width === 0 || height === 0) {
      return;
    }
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    if (!this.placed && this.state) {
      this.placed = true;
      this.overview(true);
    }
  }

  update(next: SceneState) {
    const before = this.state;
    this.state = next;
    if (
      before?.space !== next.space ||
      before.theme !== next.theme ||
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

  private rebuild({ space, wires, whole, theme }: SceneState) {
    release(this.group);
    this.group = new Group();
    this.scene.add(this.group);
    this.scene.background = new Color(backOf(theme));
    const sharp = sharpFor(space.devices.length);
    this.devices = space.devices.map((spot) => deviceMesh(spot, this.artOf, this.renderer, sharp));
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
    this.pale = [...new Set(this.cables.map(({ wire }) => this.artOf(wire.kind)))].flatMap(
      (art) => {
        const parts = this.cables
          .filter(({ wire }) => this.artOf(wire.kind) === art)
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
      },
    );
  }

  /** Hebt Auswahl und Weg hervor, der Rest tritt zurück */
  private mark({ trace, device, space }: SceneState) {
    release(this.marks);
    this.marks = new Group();
    this.scene.add(this.marks);
    this.runners = [];
    const way = trace && trace.wires.size > 0 ? trace : null;
    const near = new Set(way ? [...way.ports].map((id) => space.ports.get(id)?.device.id) : []);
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
      const color = WIRE_COLORS[this.artOf(wire.kind)] ?? WIRE_COLORS.eigene;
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

  private frame(time: number) {
    const passed = Math.min(0.05, (time - this.last) / 1000);
    this.last = time;
    if (this.flight) {
      const { from, to } = this.flight;
      this.flight.part = Math.min(1, this.flight.part + passed / 0.7);
      const eased = 1 - (1 - this.flight.part) ** 3;
      this.controls.target.lerpVectors(from[0], to[0], eased);
      this.camera.position.lerpVectors(from[1], to[1], eased);
      if (this.flight.part === 1) {
        this.flight = null;
      }
      this.dirty = true;
    }
    this.controls.update();
    for (const { dot, path, length } of this.runners) {
      dot.position.copy(path.getPointAt((((time / 1000) * 0.45) / length) % 1));
      this.dirty = true;
    }
    // Nur zeichnen, wenn sich etwas bewegt: schont Akku und Lüfter
    if (this.dirty && this.state) {
      this.dirty = false;
      // Aus der Nähe verdeckt ein Schild nur noch, was man ansehen will
      for (const { sprite } of this.signs) {
        sprite.visible = sprite.position.distanceTo(this.camera.position) > SIGN_NEAR;
      }
      this.renderer.render(this.scene, this.camera);
    }
  }

  private flyTo(target: Vector3, eye: Vector3, now = false) {
    if (now || calm()) {
      this.flight = null;
      this.controls.target.copy(target);
      this.camera.position.copy(eye);
      this.dirty = true;
    } else {
      const from = [this.controls.target.clone(), this.camera.position.clone()] as const;
      this.flight = { part: 0, from, to: [target, eye] };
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

  zoomBy(factor: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.setLength(Math.min(FARTHEST, Math.max(NEAREST, offset.length() / factor)));
    this.flyTo(this.controls.target.clone(), this.controls.target.clone().add(offset));
  }

  turnBy(around: number, up: number) {
    this.flight = null;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const angle = new Spherical().setFromVector3(offset);
    angle.theta += around;
    angle.phi = Math.min(1.6, Math.max(0.3, angle.phi + up));
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(angle));
    this.dirty = true;
  }

  /** Was liegt an dieser Stelle des Fensters? Ein Anschluss zählt vor den Kabeln davor. */
  hitAt(clientX: number, clientY: number): Hit3 | null {
    const frame = this.canvas.getBoundingClientRect();
    const at = new Vector2(
      ((clientX - frame.left) / frame.width) * 2 - 1,
      1 - ((clientY - frame.top) / frame.height) * 2,
    );
    this.ray.setFromCamera(at, this.camera);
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
