import type { PlanRotation } from "./api";
import { PLAN_WIDTH, type Pt } from "./planGeometry";

/** Breite und Höhe der Lupe in Pixeln */
const SIZE = 148;
const HALF = SIZE / 2;

/** Fläche eines Raums; Technikräume sind wie in der Ansicht zusätzlich schraffiert. */
export function RoomArea({ points, hatch }: { points: string; hatch: string | null }) {
  return (
    <>
      <polygon points={points} />
      {hatch && (
        <polygon points={points} className="plan-hatched" style={{ fill: `url(#${hatch})` }} />
      )}
    </>
  );
}

/**
 * Lupe beim Ziehen mit dem Finger, der die Stelle sonst verdeckt: vergrößerter Ausschnitt um die
 * gezogene Ecke, oben auf der Seite, auf der der Finger nicht ist.
 */
export function PlanLens({
  finger,
  stageWidth,
  point,
  scale,
  rotation,
  height,
  image,
  rooms,
  outline,
  hatch,
}: {
  finger: Pt;
  stageWidth: number;
  /** Mitte des Ausschnitts in der Zeichenfläche */
  point: Pt;
  scale: number;
  rotation: PlanRotation;
  height: number;
  image: { width: number; height: number; url: string } | null;
  rooms: { id: number; points: Pt[]; tech: boolean; on: boolean }[];
  /** neuer Raum */
  outline: Pt[];
  /** Kennung der Schraffur im Editor */
  hatch: string;
}) {
  const points = (shape: Pt[]) =>
    shape
      .map((at) => [HALF + (at[0] - point[0]) * scale, HALF + (at[1] - point[1]) * scale].join())
      .join(" ");
  return (
    <svg
      className="plan-lens"
      data-side={finger[0] > stageWidth / 2 ? "links" : "rechts"}
      width={SIZE}
      height={SIZE}
      aria-hidden="true"
    >
      <g
        transform={`translate(${HALF - point[0] * scale} ${HALF - point[1] * scale}) scale(${scale})`}
      >
        <rect className="plan-paper" width={PLAN_WIDTH} height={height} />
        {image && (
          <image
            href={image.url}
            width={image.width}
            height={image.height}
            preserveAspectRatio="none"
            transform={`translate(${PLAN_WIDTH / 2} ${height / 2}) rotate(${rotation}) translate(${-image.width / 2} ${-image.height / 2})`}
          />
        )}
      </g>
      {rooms.map((room) => (
        <g
          key={room.id}
          className={[
            "plan-outline",
            room.tech ? "plan-outline-tech" : "",
            room.on ? "plan-outline-on" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <RoomArea points={points(room.points)} hatch={room.tech ? hatch : null} />
        </g>
      ))}
      {outline.length > 1 && (
        <g className="plan-outline plan-outline-on">
          <RoomArea points={points(outline)} hatch={null} />
        </g>
      )}
      <path className="plan-guide" d={`M${HALF} ${HALF - 12}v24M${HALF - 12} ${HALF}h24`} />
    </svg>
  );
}
