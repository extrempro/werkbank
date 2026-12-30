import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Point } from "./pixels";

/** Ein Punkt auf dem Bild zum Ziehen, auch mit den Pfeiltasten (Umschalttaste: größere Schritte).
 * Orte als Anteil von Breite und Höhe des Behälters. */
export function Handle({
  label,
  point: [x, y],
  low = false,
  step,
  onMove,
  onActive,
}: {
  label: string;
  point: Point;
  /** Griff unterhalb des Punkts, damit sich zwei bei flachen Geräten nicht verdecken */
  low?: boolean;
  /** Schrittweite der Pfeiltasten, waagerecht und senkrecht */
  step: Point;
  onMove: (point: Point) => void;
  onActive?: (active: boolean) => void;
}) {
  // Abstand zwischen Finger und Punkt beim Anfassen
  const held = useRef<Point | null>(null);
  const place = (event: PointerEvent<HTMLButtonElement>): Point => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
  };
  const move = (nextX: number, nextY: number) =>
    onMove([Math.min(1, Math.max(0, nextX)), Math.min(1, Math.max(0, nextY))]);
  const keys = (event: KeyboardEvent) => {
    const [right, down] = [
      step[0] * (event.shiftKey ? 10 : 1),
      step[1] * (event.shiftKey ? 10 : 1),
    ];
    const by: Point | undefined = {
      ArrowLeft: [-right, 0] as Point,
      ArrowRight: [right, 0] as Point,
      ArrowUp: [0, -down] as Point,
      ArrowDown: [0, down] as Point,
    }[event.key];
    if (by) {
      event.preventDefault();
      move(x + by[0], y + by[1]);
    }
  };
  const drop = () => {
    held.current = null;
  };
  return (
    <button
      type="button"
      className="photo-handle"
      data-low={low || undefined}
      aria-label={`${label}, mit den Pfeiltasten verschieben`}
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const [px, py] = place(event);
        held.current = [x - px, y - py];
      }}
      onPointerMove={(event) => {
        if (held.current) {
          const [px, py] = place(event);
          move(px + held.current[0], py + held.current[1]);
        }
      }}
      onPointerUp={drop}
      onPointerCancel={drop}
      onClick={(event) => event.stopPropagation()}
      onFocus={() => onActive?.(true)}
      onBlur={() => onActive?.(false)}
      onKeyDown={keys}
    />
  );
}

/** Ort eines Klicks auf dem Bild, als Anteil */
export function clickedAt(event: {
  currentTarget: Element;
  clientX: number;
  clientY: number;
}): Point {
  const box = event.currentTarget.getBoundingClientRect();
  return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
}
