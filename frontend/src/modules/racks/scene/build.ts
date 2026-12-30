/** Baut aus der Lage der Racks (space.ts) die Gegenstände der 3D-Ansicht. */
import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Color,
  type Material,
  type Object3D,
  type Sprite,
  type WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { roomLabel } from "../parts";
import { bodyOf } from "../deviceFace";
import { BASE, U, type Device3, type Space } from "./space";
import { mediaOf } from "../layout";
import { type FaceLook, faceTexture, numbersTexture, signOf } from "./textures";

export const ACCENT = 0xf2a33a;
const SIGN = "#1f57c3";
/** Dieselben Töne wie `--farbe-grund` und Umgebung, hell und dunkel */
const TONES = {
  hell: { back: 0xdfe4ec, floor: 0xc3cad6, joint: 0xaab3c2, wall: 0xe9edf3 },
  dunkel: { back: 0x0e131d, floor: 0x1d2533, joint: 0x2d3748, wall: 0x161d29 },
};
export type Theme = keyof typeof TONES;
export const backOf = (theme: Theme) => TONES[theme].back;

/** Was ein Klick auf ein Schild tut */
export type SignTarget = { rack: number } | { room: number };

export interface DeviceMesh {
  mesh: Mesh<BufferGeometry, MeshStandardMaterial[]>;
  frame: LineSegments;
  spot: Device3;
}

type Box = readonly [w: number, h: number, d: number, x: number, y: number, z: number];

/** Viele gleiche Teile als ein Netz: ein Zeichenaufruf statt Hunderter */
function boxes(list: readonly Box[], material: Material): Mesh {
  const parts = list.map(([w, h, d, x, y, z]) => new BoxGeometry(w, h, d).translate(x, y, z));
  const mesh = new Mesh(mergeGeometries(parts), material);
  parts.forEach((part) => part.dispose());
  return mesh;
}

/** Boden mit Fugen und Wände um alle Racks */
export function roomShell(space: Space, theme: Theme): Object3D[] {
  const tone = TONES[theme];
  const width = space.right - space.left + 3;
  const middle = (space.left + space.right) / 2;
  const depth = 5.2;
  const height = Math.max(space.height + 0.75, 2.6);
  const wall = new MeshLambertMaterial({ color: tone.wall, side: BackSide });
  // Die Decke bekommt kein Licht ab und läge sonst als dunkler Balken über den Racks
  const ceiling = new MeshBasicMaterial({ color: tone.wall, side: BackSide });
  const walls = new Mesh(new BoxGeometry(width, height, depth), [
    wall,
    wall,
    ceiling,
    wall,
    wall,
    wall,
  ]);
  walls.position.set(middle, height / 2 - 0.005, 0);
  const floor = new Mesh(
    new PlaneGeometry(width, depth),
    new MeshLambertMaterial({ color: tone.floor }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.x = middle;
  const joints: number[] = [];
  for (let x = 0; x <= width; x += 0.6) {
    joints.push(x - width / 2, 0.002, -depth / 2, x - width / 2, 0.002, depth / 2);
  }
  for (let z = 0; z <= depth; z += 0.6) {
    joints.push(-width / 2, 0.002, z - depth / 2, width / 2, 0.002, z - depth / 2);
  }
  const lines = new BufferGeometry();
  lines.setAttribute("position", new Float32BufferAttribute(joints, 3));
  const grid = new LineSegments(lines, new LineBasicMaterial({ color: tone.joint }));
  grid.position.x = middle;
  return [walls, floor, grid];
}

/** Gestelle aller Racks und die Kabeltrasse darüber */
export function racksAndTray(space: Space, renderer: WebGLRenderer): Object3D[] {
  const steel: Box[] = [];
  const numbers = space.racks.map(({ rack, x, height }) => {
    for (const side of [-1, 1]) {
      for (const z of [-0.44, 0.44]) {
        steel.push([0.03, height - 0.02, 0.035, x + side * 0.287, height / 2, z]);
      }
      steel.push([0.6, 0.03, 0.035, x, height - 0.015, side * 0.44]);
      steel.push([0.03, 0.03, 0.88, x + side * 0.287, height - 0.015, 0]);
    }
    steel.push([0.6, 0.03, 0.92, x, 0.035, 0]);
    const scale = new Mesh(
      new PlaneGeometry(0.03, rack.units * U),
      new MeshBasicMaterial({ map: numbersTexture(rack.units, renderer) }),
    );
    scale.position.set(x - 0.287, BASE + (rack.units * U) / 2, 0.4585);
    return scale;
  });
  const end = space.exits.length > 0 ? space.right + 0.75 : space.right;
  const length = end - space.left;
  const rails: Box[] = [-0.16, 0.16].map((z) => [
    length,
    0.035,
    0.012,
    space.left + length / 2,
    space.tray - 0.02,
    z,
  ]);
  for (let x = space.left; x < end; x += 0.2) {
    rails.push([0.018, 0.01, 0.32, x, space.tray - 0.035, 0]);
  }
  return [
    ...(steel.length > 0
      ? [
          boxes(
            steel,
            new MeshStandardMaterial({ color: 0x2b3446, roughness: 0.55, metalness: 0.35 }),
          ),
        ]
      : []),
    boxes(rails, new MeshStandardMaterial({ color: 0x8d97a8, roughness: 0.5, metalness: 0.5 })),
    ...numbers,
  ];
}

export function deviceMesh(
  spot: Device3,
  look: FaceLook,
  renderer: WebGLRenderer,
  sharp: number,
): DeviceMesh {
  const geometry = new BoxGeometry(spot.width, spot.height - 0.002, spot.depth);
  // Vier Seiten mit einer Farbe, dazu vorn und hinten je ein Bild: drei Aufrufe statt sechs
  geometry.clearGroups();
  geometry.addGroup(0, 24, 0);
  geometry.addGroup(24, 6, 1);
  geometry.addGroup(30, 6, 2);
  const material = (options: ConstructorParameters<typeof MeshStandardMaterial>[0]) =>
    new MeshStandardMaterial({ roughness: 0.6, metalness: 0.1, ...options });
  const side = material({ color: bodyOf(spot.device.kind, mediaOf(spot.device)) });
  (side.color as Color).multiplyScalar(0.75);
  const front = spot.device.side === "vorn";
  const mesh = new Mesh<BufferGeometry, MeshStandardMaterial[]>(geometry, [
    side,
    material({ map: faceTexture(spot, front, look, renderer, sharp) }),
    material({ map: faceTexture(spot, !front, look, renderer, sharp) }),
  ]);
  mesh.position.set(...spot.at);
  const frame = new LineSegments(
    new EdgesGeometry(geometry),
    new LineBasicMaterial({ color: ACCENT }),
  );
  frame.scale.setScalar(1.004);
  frame.visible = false;
  mesh.add(frame);
  return { mesh, frame, spot };
}

/** Halb durchsichtige Wand vor jedem weiteren Raum, damit man sieht, wo er anfängt */
export function wallsBetween(space: Space, theme: Theme): Object3D[] {
  return space.walls.map(({ x }) => {
    const height = Math.max(space.height + 0.65, 2.5);
    const geometry = new PlaneGeometry(2.4, height);
    const wall = new Mesh(
      geometry,
      new MeshBasicMaterial({
        color: 0x1f57c3,
        transparent: true,
        opacity: theme === "dunkel" ? 0.3 : 0.2,
        side: DoubleSide,
        depthWrite: false,
      }),
    );
    wall.add(
      new LineSegments(
        new EdgesGeometry(geometry),
        new LineBasicMaterial({ color: theme === "dunkel" ? 0x8fb4ff : 0x1f57c3 }),
      ),
    );
    wall.rotation.y = Math.PI / 2;
    wall.position.set(x, height / 2 + 0.004, 0);
    wall.renderOrder = 4;
    return wall;
  });
}

/** Schilder an Racks und Räumen; `whole` sind die Räume, die schon ganz zu sehen sind. */
export function signsOf(space: Space, whole: ReadonlySet<number>) {
  const signs: { sprite: Sprite; target: SignTarget | null }[] = [];
  const add = (
    sprite: Sprite,
    at: readonly [number, number, number],
    target: SignTarget | null,
  ) => {
    sprite.position.set(...at);
    signs.push({ sprite, target });
  };
  for (const { rack, x, height } of space.racks) {
    add(signOf(rack.name, 0.1), [x, height + 0.06, 0.5], { rack: rack.id });
  }
  if (space.walls.length > 0) {
    const y = space.tray + 0.3;
    add(signOf(roomLabel(space.first.room), 0.15), [space.left + 0.4, y, 0], null);
    for (const { room, x } of space.walls) {
      const here = whole.has(room.id);
      add(
        signOf(roomLabel(room), 0.15, here ? undefined : SIGN, !here),
        [x + 0.5, y, 0],
        here ? null : { room: room.id },
      );
    }
  }
  for (const { id, name, at } of space.exits) {
    const sprite = signOf(name, 0.13, id === null ? "#4f5765" : SIGN, true);
    sprite.center.set(0, 0.5);
    add(sprite, at, id === null ? null : { room: id });
  }
  return signs;
}

/** Gibt alles frei, was die Grafikkarte hält; das macht der Browser nicht von selbst. */
export function release(group: Group) {
  group.traverse((item) => {
    const { geometry, material } = item as Partial<Mesh>;
    geometry?.dispose();
    for (const entry of [material ?? []].flat()) {
      (entry as MeshBasicMaterial).map?.dispose();
      entry.dispose();
    }
  });
  group.removeFromParent();
}
