import { navigate } from "../../router";
import type { AccessPoint } from "../racks/accessPoints";
import { AccessPointPins } from "./AccessPointPins";
import { pointToView, type Floor } from "./api";
import { PlanView } from "./PlanView";

/** Höhe zu Breite des Ausschnitts, wie `aspect-ratio` von `.plan-cutout` */
const SHAPE = 7 / 16;
/** So viel breiter als der Ausschnitt ist der ganze Grundriss */
const ZOOM = 1.8;

/** Größe und Lage des Grundrisses im Ausschnitt, in Prozent; die Stelle möglichst in der Mitte */
export function cutoutAt(tall: number, at: { x: number; y: number }) {
  // Flache Grundrisse werden so groß, dass sie den Ausschnitt in der Höhe füllen
  const width = Math.max(ZOOM, SHAPE / tall);
  const height = (width * tall) / SHAPE;
  const shift = (size: number, share: number) =>
    Math.min(0, Math.max(1 - size, 0.5 - (share / 100) * size)) * 100;
  return { width: width * 100, left: shift(width, at.x), top: shift(height, at.y) };
}

/**
 * Kleiner Ausschnitt des Grundrisses um einen Access Point, nur zum Ansehen. Ein Klick öffnet den
 * ganzen Grundriss; für Tastatur und Screenreader steht derselbe Weg als Knopf daneben.
 */
export function PlanCutout({ floor, point, to }: { floor: Floor; point: AccessPoint; to: string }) {
  if (!floor.plan || point.x === null || point.y === null) {
    return null;
  }
  const { width, height, rotation } = floor.plan;
  const tall = rotation % 180 ? width / height : height / width;
  const box = cutoutAt(tall, pointToView({ x: point.x, y: point.y }, rotation));
  return (
    <div className="plan-cutout" aria-hidden="true" onClick={() => navigate(to)}>
      <div
        inert
        className="plan-cutout-plan"
        style={{ width: `${box.width}%`, left: `${box.left}%`, top: `${box.top}%` }}
      >
        <PlanView floor={floor} selectedId={point.room?.id ?? null} byKind label="">
          <AccessPointPins
            floor={floor}
            points={[point]}
            selectedId={point.id}
            moving={null}
            catching={false}
            onSelect={() => undefined}
            onPoint={() => undefined}
          />
        </PlanView>
      </div>
    </div>
  );
}
