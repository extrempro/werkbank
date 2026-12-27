import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Plan } from "./cableLayout";

/** So klein, dass die Namen auf den Blenden gerade noch lesbar sind */
const NORMAL = 0.57;
/** Mit einem Ziel-Rack daneben darf es kleiner sein, dann stehen größere Namen darüber */
const TARGET = 0.31;
const MOST = 4;

interface Frame {
  width: number;
  height: number;
}

/**
 * Maßstäbe für einen Rahmen. `normal`: möglichst alle Racks, solange die Namen lesbar bleiben; mit
 * einem Ziel in einem anderen Raum kleiner, damit Anfang und Ziel zu sehen sind. `least`: alles in
 * Breite und Höhe, nie größer als normal.
 */
export function scalesOf(frame: Frame, plan: Plan, left: number | null) {
  if (frame.width === 0) {
    return { normal: 1, least: 1 };
  }
  const whole = frame.width / plan.width;
  const below = plan.dividers.some((divider) => divider.below);
  const normal = below
    ? Math.min(1, whole)
    : left === null
      ? Math.min(1, Math.max(NORMAL, whole))
      : Math.min(1, Math.max(TARGET, frame.width / (plan.width - left)));
  return { normal, least: Math.min(normal, whole, frame.height / plan.height) };
}

/** Punkt der Zeichnung (Anteile), der beim Zoomen an seiner Stelle am Bildschirm bleibt */
interface Anchor {
  u: number;
  v: number;
  x: number;
  y: number;
}
const isLeast = (scale: number, least: number) => scale <= least * 1.001;

/** Mit Strg oder Cmd und Mausrad zoomen, am Bildschirm mit zwei Fingern; `zoomBy` hält den Punkt. */
function useGestures(
  scroller: RefObject<HTMLDivElement | null>,
  zoomBy: (factor: number, at?: { x: number; y: number }) => void,
) {
  const onZoom = useEffectEvent(zoomBy);
  useEffect(() => {
    const box = scroller.current;
    if (!box) {
      return;
    }
    let before: number | null = null;
    const fingers = ({ touches }: TouchEvent) => {
      const [one, two] = touches;
      return one && two && touches.length === 2
        ? {
            apart: Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY),
            x: (one.clientX + two.clientX) / 2,
            y: (one.clientY + two.clientY) / 2,
          }
        : null;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const step = Math.max(-60, Math.min(60, event.deltaY));
        onZoom(Math.exp(-step * 0.005), { x: event.clientX, y: event.clientY });
      }
    };
    const onStart = (event: TouchEvent) => {
      before = fingers(event)?.apart ?? null;
    };
    const onTouch = (event: TouchEvent) => {
      const now = fingers(event);
      if (now && before) {
        event.preventDefault();
        onZoom(now.apart / before, now);
        before = now.apart;
      }
    };
    // Nicht passiv: Sonst zoomt der Browser zusätzlich die ganze Seite
    box.addEventListener("wheel", onWheel, { passive: false });
    box.addEventListener("touchmove", onTouch, { passive: false });
    box.addEventListener("touchstart", onStart, { passive: true });
    box.addEventListener("touchend", onStart, { passive: true });
    return () => {
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("touchmove", onTouch);
      box.removeEventListener("touchstart", onStart);
      box.removeEventListener("touchend", onStart);
    };
  }, [scroller]);
}

/** So weit (Pixel) bewegt sich die Maus auch bei einem Klick */
const STILL = 4;

/**
 * Mit gedrückter linker oder rechter Maustaste verschieben. Ohne Bewegung bleibt es ein Klick; mit
 * dem Finger schiebt der Browser selbst. Gibt es nichts zu verschieben, passiert nichts.
 */
function useDrag(scroller: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const box = scroller.current;
    if (!box) {
      return;
    }
    let from: { x: number; y: number } | null = null;
    let moved = false;
    const onDown = (event: PointerEvent) => {
      moved = false;
      const movable = box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight;
      // Rechts und unten neben dem Inhalt liegen die Bildlaufleisten
      const inside = event.target !== box;
      from =
        event.pointerType === "mouse" && [0, 2].includes(event.button) && movable && inside
          ? { x: event.clientX, y: event.clientY }
          : null;
    };
    const onMove = (event: PointerEvent) => {
      if (!from || event.buttons === 0) {
        return;
      }
      const [x, y] = [from.x - event.clientX, from.y - event.clientY];
      if (moved || Math.hypot(x, y) > STILL) {
        moved = true;
        box.toggleAttribute("data-zieht", true);
        box.scrollBy?.({ left: x, top: y });
        from = { x: event.clientX, y: event.clientY };
      }
    };
    const onUp = () => {
      from = null;
      box.toggleAttribute("data-zieht", false);
    };
    const onClick = (event: MouseEvent) => {
      if (moved) {
        moved = false;
        event.stopPropagation();
      }
    };
    // Unter Windows kommt das Menü beim Loslassen, sonst schon beim Drücken: Dann stünde es im Weg
    const onMenu = (event: MouseEvent) => {
      if (moved || from) {
        event.preventDefault();
      }
    };
    box.addEventListener("pointerdown", onDown);
    box.addEventListener("click", onClick, true);
    box.addEventListener("contextmenu", onMenu);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      box.removeEventListener("pointerdown", onDown);
      box.removeEventListener("click", onClick, true);
      box.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [scroller]);
}

/** Maßstab der Zeichnung und alles, was ihn ändert */
export function useZoom(
  scroller: RefObject<HTMLDivElement | null>,
  drawing: RefObject<SVGSVGElement | null>,
  plan: Plan,
  port: number | null,
) {
  const [frame, setFrame] = useState<Frame>({ width: 0, height: 0 });
  // „Alles zeigen“ bleibt an, auch wenn sich Auswahl oder Fenster ändern
  const [zoom, setZoom] = useState({ factor: 1, all: false });
  const anchor = useRef<Anchor | null>(null);
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() =>
      setFrame({ width: box.clientWidth, height: box.offsetHeight - 2 }),
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [scroller]);

  const divider = plan.dividers.find(({ below }) => !below);
  const start = divider && port !== null ? plan.ports.get(port)?.rack.x : undefined;
  const left = start === undefined ? null : Math.max(0, start - 76);
  const { normal, least } = scalesOf(frame, plan, left);
  const scale = zoom.all ? least : Math.min(MOST, Math.max(least, normal * zoom.factor));

  // Zum Anfang des Wegs schieben, sobald ein Ziel dazukommt
  useEffect(() => {
    const box = scroller.current;
    if (box && left !== null) {
      box.scrollTo?.({ left: left * (box.scrollWidth / plan.width) });
    }
  }, [scroller, left, plan.width, port]);

  // Nach dem Zoomen den Punkt unter dem Zeiger wieder unter den Zeiger schieben
  useLayoutEffect(() => {
    const point = anchor.current;
    const svg = drawing.current?.getBoundingClientRect();
    anchor.current = null;
    if (point && svg) {
      scroller.current?.scrollBy?.({
        left: svg.left + point.u * svg.width - point.x,
        top: svg.top + point.v * svg.height - point.y,
      });
    }
  }, [scale, scroller, drawing]);

  const atLeast = isLeast(scale, least);
  const zoomBy = (factor: number, at?: { x: number; y: number }) => {
    if (factor < 1 && atLeast) {
      return;
    }
    const box = scroller.current?.getBoundingClientRect();
    const svg = drawing.current?.getBoundingClientRect();
    if (box && svg?.width) {
      const x = at?.x ?? box.left + box.width / 2;
      const y = at?.y ?? box.top + box.height / 2;
      anchor.current = {
        u: (x - svg.left) / svg.width,
        v: (y - svg.top) / svg.height,
        x,
        y,
      };
    }
    setZoom((current) => {
      const now = current.all ? least : Math.max(least, normal * current.factor);
      const next = Math.min(MOST, Math.max(least, now * factor));
      return { factor: next / normal, all: isLeast(next, least) };
    });
  };
  useGestures(scroller, zoomBy);
  useDrag(scroller);

  return {
    scale,
    zoomBy,
    /** alles ist zu sehen, kleiner geht es nicht */
    all: atLeast,
    /** Schon in normaler Größe ist alles zu sehen */
    fits: isLeast(normal, least),
    toggleAll: () => setZoom((current) => ({ factor: 1, all: !current.all })),
  };
}
