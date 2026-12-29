/** Kabel als Schläuche mit runden Ecken */
import {
  BufferGeometry,
  CurvePath,
  Float32BufferAttribute,
  LineCurve3,
  QuadraticBezierCurve3,
  Vector3,
} from "three";
import type { P3 } from "./space";

const ROUND = 0.035;

/** `round`: so weit vor einer Ecke beginnt die Rundung */
export function curveOf(route: readonly P3[], round = ROUND): CurvePath<Vector3> {
  const points = route
    .map(([x, y, z]) => new Vector3(x, y, z))
    .filter((point, index, all) => index === 0 || point.distanceTo(all[index - 1]!) > 0.002);
  const path = new CurvePath<Vector3>();
  let from = points[0]!;
  for (let index = 1; index < points.length - 1; index += 1) {
    const corner = points[index]!;
    const next = points[index + 1]!;
    const [before, after] = [from.distanceTo(corner), corner.distanceTo(next)];
    const cut = Math.min(round, before / 2, after / 2);
    const enter = corner.clone().lerp(from, cut / before);
    const leave = corner.clone().lerp(next, cut / after);
    if (enter.distanceTo(from) > 1e-4) {
      path.add(new LineCurve3(from, enter));
    }
    path.add(new QuadraticBezierCurve3(enter, corner, leave));
    from = leave;
  }
  path.add(new LineCurve3(from, points.at(-1)!));
  return path;
}

/** Stützpunkte passend zur Kurve: Ecken dicht, Geraden nur mit ihren Enden. Spart viele Dreiecke. */
const samplesOf = (path: CurvePath<Vector3>) =>
  path.curves.flatMap((curve, index) => {
    const steps = curve instanceof LineCurve3 ? 1 : 5;
    return Array.from({ length: steps + 1 }, (_, step) => curve.getPoint(step / steps)).slice(
      index === 0 ? 0 : 1,
    );
  });

export function tubeOf(path: CurvePath<Vector3>, radius: number, sides: number): BufferGeometry {
  const points = samplesOf(path);
  const positions: number[] = [];
  const normals: number[] = [];
  const faces: number[] = [];
  const along = new Vector3();
  const across = new Vector3();
  const normal = new Vector3();
  points.forEach((point, index) => {
    along
      .copy(points[Math.min(index + 1, points.length - 1)]!)
      .sub(points[Math.max(index - 1, 0)]!)
      .normalize();
    if (index === 0) {
      // Schräge Hilfsrichtung, die nie genau in Richtung eines Kabels zeigt
      normal.crossVectors(new Vector3(0.13, 0.97, 0.21), along).normalize();
    } else {
      normal.addScaledVector(along, -normal.dot(along)).normalize();
    }
    across.crossVectors(along, normal);
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2;
      const out = new Vector3()
        .addScaledVector(normal, Math.cos(angle))
        .addScaledVector(across, Math.sin(angle));
      normals.push(out.x, out.y, out.z);
      positions.push(point.x + out.x * radius, point.y + out.y * radius, point.z + out.z * radius);
      if (index < points.length - 1) {
        const here = index * sides + side;
        const beside = index * sides + ((side + 1) % sides);
        faces.push(here, here + sides, beside, beside, here + sides, beside + sides);
      }
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setIndex(faces);
  return geometry;
}
