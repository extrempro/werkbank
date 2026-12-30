import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { moved, sameOrder } from "./rackOrder";

/** So weit bewegt sich der Zeiger, bis aus dem Drücken ein Ziehen wird */
const THRESHOLD = 5;
/** So nah am oberen oder unteren Rand rollt die Liste beim Ziehen mit */
const EDGE = 56;

/** Eintrag unter dem Zeiger */
const entryAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-ordnen]") ?? null;

/** Der Kasten um die Liste, der rollt, z. B. das Fenster */
function scrollerOf(start: Element): Element | null {
  let found = start.parentElement;
  while (found && !/auto|scroll/.test(getComputedStyle(found).overflowY)) {
    found = found.parentElement;
  }
  return found;
}

/**
 * Einträge mit `data-ordnen` ziehen, am Griff `.rack-grip`. Kacheln lassen sich mit der Maus
 * überall anfassen, Zeilen mit Eingabefeldern (`lines`) nur am Griff. Die übrigen rücken schon beim
 * Ziehen nach; Esc stellt den Stand davor her.
 */
export function useOrderDrag(
  ids: readonly number[],
  onOrder: (ids: number[]) => void,
  onDrop: (id: number, ids: readonly number[]) => void,
  { lines = false } = {},
) {
  const [dragged, setDragged] = useState<number | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const latest = useRef({ onOrder, onDrop });
  useEffect(() => {
    latest.current = { onOrder, onDrop };
  });
  useEffect(() => () => cancel.current?.(), []);

  // Über 80 Zeilen: Alle Teile teilen sich den Stand eines einzigen Ziehens
  const start = (event: ReactPointerEvent<HTMLElement>, id: number) => {
    const target = event.target instanceof Element ? event.target : null;
    const allowed = (event.pointerType === "mouse" && !lines) || target?.closest(".rack-grip");
    if (event.button !== 0 || !event.isPrimary || !allowed || target?.closest("button")) {
      return;
    }
    cancel.current?.();
    const { pointerId, clientX, clientY } = event;
    const before = [...ids];
    const scroller = lines && target ? scrollerOf(target) : null;
    let at = { x: clientX, y: clientY };
    let current = before;
    let active = false;
    let frame = 0;

    const place = () => {
      const entry = entryAt(at.x, at.y);
      const over = Number(entry?.dataset.ordnen);
      if (!entry || over === id || !current.includes(over)) {
        return;
      }
      const from = current.indexOf(id);
      let to = current.indexOf(over);
      if (lines) {
        // Zeilen sind verschieden hoch: Erst ab der Mitte tauschen, sonst springen sie hin und her
        const { top, height } = entry.getBoundingClientRect();
        const down = to > from;
        if (down !== at.y > top + height / 2) {
          to += down ? -1 : 1;
        }
        if (to === from) {
          return;
        }
      }
      current = moved(current, id, to);
      latest.current.onOrder(current);
    };
    const roll = () => {
      frame = requestAnimationFrame(roll);
      if (scroller) {
        const { top, bottom } = scroller.getBoundingClientRect();
        const by = at.y < top + EDGE ? -8 : at.y > bottom - EDGE ? 8 : 0;
        if (by !== 0) {
          scroller.scrollTop += by;
          place();
        }
      }
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) {
        return;
      }
      at = { x: next.clientX, y: next.clientY };
      if (!active) {
        if (Math.hypot(at.x - clientX, at.y - clientY) < THRESHOLD) {
          return;
        }
        active = true;
        document.body.classList.add("rack-zieht");
        setDragged(id);
        if (scroller) {
          roll();
        }
      }
      place();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("blur", abort);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("rack-zieht");
      cancel.current = null;
      setDragged(null);
    };
    const up = (released: PointerEvent) => {
      if (released.pointerId === pointerId) {
        stop();
        if (!sameOrder(current, before)) {
          latest.current.onDrop(id, current);
        }
      }
    };
    const abort = () => {
      stop();
      latest.current.onOrder(before);
    };
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key === "Escape" && active) {
        // Nur das Ziehen abbrechen, nicht den Dialog schließen
        pressed.preventDefault();
        pressed.stopPropagation();
        abort();
      }
    };
    cancel.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("blur", abort);
    window.addEventListener("keydown", key, true);
  };
  return { dragged, start };
}
