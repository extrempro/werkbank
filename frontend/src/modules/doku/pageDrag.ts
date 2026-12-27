import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { Place, TreePage, TreeSpace } from "./api";
import { PageOrder, type DropTarget, type RowPart } from "./treeOrder";

export interface PageDrag {
  page: TreePage;
  x: number;
  y: number;
  target: DropTarget;
  /** Linie zwischen zwei Zeilen, gemessen in der Fläche des Baums */
  line: { top: number; left: number } | null;
}

/** So weit bewegt sich die Maus, bis aus einem Klick ein Ziehen wird */
const THRESHOLD = 5;
/** Am Rand des Menüs rollt der Baum mit */
const EDGE = 48;
/** So weit nach links oder rechts zählt als eine Ebene */
const LEVEL = 20;
/** Einzug einer Ebene, wie `.doku-tree-list .doku-tree-list` */
const INDENT = 14;
/** So lange über einer zugeklappten Seite, bis sie aufgeht */
const OPEN_MS = 700;

type Spot = Pick<PageDrag, "target" | "line">;

const nowhere = (reason: string): Spot => ({ target: { kind: "none", reason }, line: null });

/** Nächste Fläche, die den Baum rollt: die Seitenleiste oder am Handy das Blatt */
function scrollBox(tree: HTMLElement): HTMLElement {
  for (let box = tree.parentElement; box; box = box.parentElement) {
    if (/(auto|scroll)/.test(window.getComputedStyle(box).overflowY)) {
      return box;
    }
  }
  return document.documentElement;
}

/** Platz unter dem Zeiger: Rand einer Zeile heißt davor oder danach, die Mitte als Unterseite. */
function spotAt(
  tree: HTMLElement,
  order: PageOrder,
  page: TreePage,
  point: { x: number; y: number; levels: number },
  isOpen: (id: string) => boolean,
): Spot {
  const { x, y } = point;
  const box = tree.getBoundingClientRect();
  if (x < box.left - 20 || x > box.right + 60) {
    return nowhere("Hier geht es nicht");
  }
  const section = [...tree.querySelectorAll<HTMLElement>("[data-doku-raum]")].find((entry) => {
    const area = entry.getBoundingClientRect();
    return y >= area.top && y < area.bottom;
  });
  if (!section) {
    return nowhere("Hier geht es nicht");
  }
  if (section.dataset.dokuRaum !== String(order.space.id)) {
    return nowhere("Nur im selben Arbeitsbereich");
  }
  const rows = [...section.querySelectorAll<HTMLElement>("[data-doku-zeile]")].filter(
    (row) => row.getClientRects().length > 0,
  );
  const first = rows[0]?.getBoundingClientRect();
  const row = rows.find((entry) => y < entry.getBoundingClientRect().bottom) ?? rows.at(-1);
  const over = order.page(row?.dataset.dokuZeile ?? null);
  if (!first || !row || !over) {
    return nowhere("Hier geht es nicht");
  }
  if (y < first.top) {
    const target = order.first(page);
    const line = { top: first.top - box.top, left: first.left - box.left };
    return { target, line: target.kind === "between" ? line : null };
  }
  const area = row.getBoundingClientRect();
  const share = (y - area.top) / area.height;
  const part: RowPart = share < 0.3 ? "before" : share > 0.7 ? "after" : "inside";
  const target = order.target(page, over, part, point.levels, isOpen);
  if (target.kind !== "between") {
    return { target, line: null };
  }
  const left = area.left - box.left + (target.depth - order.depth(over)) * INDENT;
  return { target, line: { top: (part === "before" ? area.top : area.bottom) - box.top, left } };
}

/** Der Klick nach dem Loslassen soll nichts öffnen. */
function swallowClick() {
  const swallow = (click: MouseEvent) => {
    click.preventDefault();
    click.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
}

/** Nach Esc ist die Taste noch unten: Auch das Loslassen danach ist kein Klick. */
function swallowRelease() {
  const waiting = new AbortController();
  const { signal } = waiting;
  const release = () => {
    waiting.abort();
    swallowClick();
  };
  window.addEventListener("pointerup", release, { signal });
  for (const end of ["pointercancel", "pointerdown", "blur"]) {
    window.addEventListener(end, () => waiting.abort(), { signal, capture: true });
  }
}

/**
 * Seiten im Seitenbaum ziehen: mit der Maus an der ganzen Zeile, mit Finger und Stift am Griff
 * (sonst ließe sich der Baum nicht mehr rollen). Esc bricht ab. Ohne Ziehen geht dasselbe über
 * einen Klick auf den Griff (WCAG 2.5.7).
 *
 * Bleibt trotz der Länge zusammen: Die Lauscher teilen sich den Zustand eines Zugs und melden sich
 * alle an einer Stelle an und ab.
 */
export function usePageDrag(
  tree: RefObject<HTMLElement | null>,
  options: {
    isOpen: (id: string) => boolean;
    onExpand: (id: string) => void;
    /** Der Zug beginnt, z. B. um eine Meldung über dem Baum wegzunehmen */
    onBegin: () => void;
    onDrop: (space: TreeSpace, page: TreePage, place: Place) => void;
  },
) {
  const [drag, setDrag] = useState<PageDrag | null>(null);
  const latest = useRef(options);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => () => cancel.current?.(), []);

  const start = useCallback(
    (event: ReactPointerEvent<HTMLElement>, space: TreeSpace, page: TreePage) => {
      const on = event.target instanceof Element ? event.target : null;
      const grip = on?.closest("[data-doku-griff]");
      if (event.button !== 0 || !event.isPrimary || on?.closest(".doku-tree-toggle")) {
        return;
      }
      if (event.pointerType !== "mouse" && !grip) {
        return;
      }
      cancel.current?.();
      const { pointerId, clientX, clientY } = event;
      const order = new PageOrder(space);
      let current: PageDrag | null = null;
      let frame = 0;
      let waiting: string | null = null;
      let timer = 0;

      const update = (x: number, y: number) => {
        if (!tree.current) {
          return;
        }
        const levels = Math.round((x - clientX) / LEVEL);
        const point = { x, y, levels };
        current = {
          page,
          x,
          y,
          ...spotAt(tree.current, order, page, point, latest.current.isOpen),
        };
        setDrag(current);
        const over = current.target.kind === "inside" ? current.target.place.parent_id : null;
        if (over !== waiting) {
          window.clearTimeout(timer);
          waiting = over;
          if (over && !latest.current.isOpen(over) && order.children(over).length > 0) {
            timer = window.setTimeout(() => latest.current.onExpand(over), OPEN_MS);
          }
        }
      };
      const roll = () => {
        frame = window.requestAnimationFrame(roll);
        if (!current || !tree.current) {
          return;
        }
        const box = scrollBox(tree.current);
        const area = box.getBoundingClientRect();
        const top = Math.max(0, area.top) + EDGE;
        const bottom = Math.min(window.innerHeight, area.bottom) - EDGE;
        const step = current.y < top ? -7 : current.y > bottom ? 7 : 0;
        const before = box.scrollTop;
        if (step !== 0) {
          box.scrollTop += step;
        }
        if (box.scrollTop !== before) {
          update(current.x, current.y);
        }
      };
      const stop = () => {
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("blur", stop);
        window.removeEventListener("keydown", key, true);
        document.body.classList.remove("doku-zieht");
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
          document.body.classList.add("doku-zieht");
          latest.current.onBegin();
          frame = window.requestAnimationFrame(roll);
        }
        update(x, y);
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
        if (target && target.kind !== "none") {
          latest.current.onDrop(space, page, target.place);
        }
      };
      const key = (pressed: KeyboardEvent) => {
        if (pressed.key === "Escape" && current) {
          pressed.preventDefault();
          pressed.stopImmediatePropagation();
          swallowRelease();
          stop();
        }
      };
      cancel.current = stop;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("blur", stop);
      window.addEventListener("keydown", key, true);
    },
    [tree],
  );
  return { drag, start };
}
