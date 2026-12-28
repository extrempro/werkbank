import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Mounted, RackView } from "./api";
import { freeUnits, nearest } from "./layout";

/** Platz unter dem Zeiger */
export interface Target {
  rack: number;
  unit: number;
}

export interface Drag {
  device: Mounted;
  x: number;
  y: number;
  /** null: hier ist kein Platz */
  target: Target | null;
}

/** So weit bewegt sich die Maus, bis aus einem Klick ein Ziehen wird */
const THRESHOLD = 5;
/** Am Rand des Fensters rollt die Seite mit */
const EDGE = 64;

/** Plätze zum Ablegen: ganze Höheneinheiten; halbe trägt man unter „Umsetzen“ ein. */
export const dropUnits = (view: RackView, device: Mounted) =>
  freeUnits(view.rack.units, view.devices, device, device.side, device.id).filter((unit) =>
    Number.isInteger(unit),
  );

const inside = (value: number, from: number, to: number, slack = 0) =>
  value >= from - slack && value <= to + slack;

/** Rack und Höheneinheit unter dem Zeiger; `grab` ist der Abstand zur Oberkante des Geräts. */
function targetAt(
  racks: readonly RackView[],
  device: Mounted,
  x: number,
  y: number,
  grab: number,
): Target | null {
  for (const view of racks) {
    const frame = document.querySelector(`[data-rack-rahmen="${view.rack.id}"]`);
    const box = frame?.getBoundingClientRect();
    if (!frame || !box || !inside(x, box.left, box.right) || !inside(y, box.top, box.bottom, 24)) {
      continue;
    }
    let top = 0;
    let best = Infinity;
    for (const mark of frame.querySelectorAll<HTMLElement>("[data-he]")) {
      const distance = Math.abs(mark.getBoundingClientRect().top - (y - grab));
      if (distance < best) {
        best = distance;
        top = Number(mark.dataset.he);
      }
    }
    const unit = nearest(dropUnits(view, device), top + 1 - device.units);
    return unit === null ? null : { rack: view.rack.id, unit };
  }
  return null;
}

/** Am Rand der Fläche mit den Racks rollt sie mit, auch zur Seite; false, wenn es nicht weitergeht */
function rollField(field: HTMLElement, x: number, y: number): boolean {
  const { left, right, top, bottom } = field.getBoundingClientRect();
  const { scrollLeft, scrollTop } = field;
  const step = (at: number, from: number, to: number) =>
    at < from + EDGE ? -10 : at > to - EDGE ? 10 : 0;
  field.scrollBy?.(step(x, left, right), step(y, top, bottom));
  return field.scrollLeft !== scrollLeft || field.scrollTop !== scrollTop;
}

/**
 * Geräte in der Rackansicht ziehen: mit der Maus überall am Gerät, mit Finger und Stift am Griff
 * (sonst ließe sich die Seite nicht mehr rollen). Esc bricht ab. Ohne Ziehen geht dasselbe über
 * „Umsetzen“ am Gerät (WCAG 2.5.7).
 *
 * Bleibt trotz der Länge zusammen: Die Lauscher teilen sich den Zustand eines Zugs und melden sich
 * alle an einer Stelle an und ab.
 */
export function useRackDrag(
  racks: readonly RackView[],
  onDrop: (device: Mounted, from: Target, to: Target) => void,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const latest = useRef({ racks, onDrop });
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = { racks, onDrop };
  });
  useEffect(() => () => cancel.current?.(), []);

  const start = useCallback(
    (event: ReactPointerEvent<HTMLElement>, device: Mounted, rack: number) => {
      const grip = event.target instanceof Element && event.target.closest(".rack-grip");
      if (event.button !== 0 || !event.isPrimary || (event.pointerType !== "mouse" && !grip)) {
        return;
      }
      cancel.current?.();
      const { pointerId, clientX, clientY } = event;
      const box = event.currentTarget.getBoundingClientRect();
      const grab = clientY - box.top;
      let current: Drag | null = null;
      let frame = 0;
      const field = event.currentTarget.closest<HTMLElement>(".rack-row");

      const update = (x: number, y: number) => {
        const target = targetAt(latest.current.racks, device, x, y, grab);
        current = { device, x, y, target };
        setDrag(current);
      };
      const roll = () => {
        frame = window.requestAnimationFrame(roll);
        if (!current) {
          return;
        }
        const { x, y } = current;
        if (field && rollField(field, x, y)) {
          update(x, y);
          return;
        }
        const step = y < EDGE ? -10 : y > window.innerHeight - EDGE ? 10 : 0;
        const before = window.scrollY;
        if (step !== 0) {
          window.scrollBy(0, step);
        }
        if (window.scrollY !== before) {
          update(x, y);
        }
      };
      const stop = () => {
        window.cancelAnimationFrame(frame);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", abort);
        window.removeEventListener("blur", abort);
        window.removeEventListener("keydown", key, true);
        document.body.classList.remove("rack-zieht");
        cancel.current = null;
        setDrag(null);
      };
      const move = (moved: PointerEvent) => {
        if (moved.pointerId !== pointerId) {
          return;
        }
        const { clientX: x, clientY: y } = moved;
        if (!current) {
          if (Math.hypot(x - clientX, y - clientY) < THRESHOLD) {
            return;
          }
          document.body.classList.add("rack-zieht");
          frame = window.requestAnimationFrame(roll);
        }
        update(x, y);
      };
      /** Der Klick nach dem Loslassen soll das Gerät nicht öffnen. */
      const swallowClick = () => {
        const swallow = (click: MouseEvent) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      };
      const up = (released: PointerEvent) => {
        if (released.pointerId !== pointerId) {
          return;
        }
        const target = current?.target;
        if (current) {
          swallowClick();
        }
        stop();
        if (target && (target.rack !== rack || target.unit !== device.unit)) {
          latest.current.onDrop(device, { rack, unit: device.unit }, target);
        }
      };
      const abort = () => stop();
      const key = (pressed: KeyboardEvent) => {
        if (pressed.key === "Escape" && current) {
          pressed.preventDefault();
          pressed.stopPropagation();
          // Die Maustaste ist noch unten; ihr Loslassen ist auch jetzt kein Klick
          window.addEventListener("pointerup", swallowClick, { once: true });
          stop();
        }
      };
      cancel.current = stop;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", abort);
      window.addEventListener("blur", abort);
      window.addEventListener("keydown", key, true);
    },
    [],
  );
  return { drag, start };
}
