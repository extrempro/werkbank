import { useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import type { CameraControl } from "./cableCamera";

/** So weit (Pixel) bewegt sich der Zeiger auch bei einem Klick oder Tipp */
const STILL = { mouse: 4, touch: 8 };
/** Eine Pfeiltaste verschiebt um so viele Pixel */
const KEY_STEP = 80;

type GetCamera = () => CameraControl | null;
interface Spot {
  x: number;
  y: number;
}
const middleOf = (fingers: ReadonlyMap<number, Spot>) => {
  const [one, two] = [...fingers.values()];
  return one && two
    ? {
        x: (one.x + two.x) / 2,
        y: (one.y + two.y) / 2,
        apart: Math.hypot(one.x - two.x, one.y - two.y),
      }
    : { x: one?.x ?? 0, y: one?.y ?? 0, apart: 0 };
};

/**
 * Ziehen mit linker, mittlerer oder rechter Maustaste oder dem Finger, zwei Finger zoomen dabei.
 * Ohne Bewegung bleibt es ein Klick. Außerhalb des Vollbilds gehört senkrechtes Wischen mit einem
 * Finger der Seite (`touch-action` in styles.css), damit man am Handy nicht gefangen ist.
 */
function useDrag(
  frame: RefObject<HTMLDivElement | null>,
  camera: GetCamera,
  onStart: () => void,
  full: boolean,
) {
  const started = useEffectEvent(onStart);
  const isFull = useEffectEvent(() => full);
  useLayoutEffect(() => {
    const box = frame.current;
    if (!box) {
      return;
    }
    const down = new Map<number, Spot>();
    let last = middleOf(down);
    let moved = false;
    let trail: (Spot & { time: number })[] = [];
    const onDown = (event: PointerEvent) => {
      camera()?.stop();
      if (down.size === 0) {
        moved = false;
      }
      down.set(event.pointerId, { x: event.clientX, y: event.clientY });
      last = middleOf(down);
      trail = [];
    };
    const onEnd = (event: PointerEvent) => {
      if (!down.delete(event.pointerId)) {
        return;
      }
      if (down.size > 0) {
        last = middleOf(down);
        trail = [];
        return;
      }
      box.toggleAttribute("data-zieht", false);
      const [first] = trail;
      const end = trail.at(-1);
      const time = first && end ? end.time - first.time : 0;
      // Nur mit Schwung: Wer vor dem Loslassen anhält, will genau dort bleiben
      if (moved && first && end && event.type === "pointerup" && time >= 15) {
        if (event.timeStamp - end.time <= 60) {
          camera()?.glide((end.x - first.x) / time, (end.y - first.y) / time);
        }
      }
    };
    const onMove = (event: PointerEvent) => {
      if (!down.has(event.pointerId)) {
        return;
      }
      if (event.pointerType === "mouse" && event.buttons === 0) {
        onEnd(event);
        return;
      }
      down.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const now = middleOf(down);
      const still = event.pointerType === "mouse" ? STILL.mouse : STILL.touch;
      if (!moved && down.size < 2 && Math.hypot(now.x - last.x, now.y - last.y) <= still) {
        return;
      }
      if (!moved) {
        moved = true;
        box.toggleAttribute("data-zieht", true);
        started();
      }
      if (now.apart && last.apart) {
        camera()?.zoomBy(now.apart / last.apart, last);
      }
      camera()?.moveBy(now.x - last.x, now.y - last.y);
      last = now;
      trail = [...trail, { x: now.x, y: now.y, time: event.timeStamp }].filter(
        ({ time }) => event.timeStamp - time < 90,
      );
    };
    const onClick = (event: MouseEvent) => {
      if (moved) {
        moved = false;
        event.stopPropagation();
      }
    };
    // Rechts ziehen verschiebt: Je nach System käme das Menü beim Drücken oder beim Loslassen
    const onMenu = (event: MouseEvent) => event.preventDefault();
    const onTouch = (event: TouchEvent) => {
      if (event.touches.length > 1 || isFull()) {
        event.preventDefault();
      }
    };
    box.addEventListener("pointerdown", onDown);
    box.addEventListener("click", onClick, true);
    box.addEventListener("contextmenu", onMenu);
    box.addEventListener("touchmove", onTouch, { passive: false });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    return () => {
      box.removeEventListener("pointerdown", onDown);
      box.removeEventListener("click", onClick, true);
      box.removeEventListener("contextmenu", onMenu);
      box.removeEventListener("touchmove", onTouch);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [frame, camera]);
}

/**
 * Mausrad: mit Strg oder Cmd immer, ohne erst nach einem Klick in die Fläche oder im Vollbild.
 * Sonst bliebe man beim Scrollen der Seite an der Zeichnung hängen; `onLocked` erklärt es.
 */
function useWheel(
  frame: RefObject<HTMLDivElement | null>,
  camera: GetCamera,
  full: boolean,
  onStart: () => void,
  onLocked: () => void,
) {
  const active = useRef(false);
  const onWheel = useEffectEvent((event: WheelEvent) => {
    const zoomKey = event.ctrlKey || event.metaKey;
    if (!zoomKey && !active.current && !full) {
      onLocked();
      return;
    }
    event.preventDefault();
    onStart();
    const unit = event.deltaMode === 1 ? 20 : 1;
    if (!zoomKey && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      // Seitliches Wischen am Touchpad verschiebt
      camera()?.moveBy(-event.deltaX * unit, -event.deltaY * unit);
      return;
    }
    const by = Math.max(-80, Math.min(80, event.deltaY * unit));
    // Zwei Finger am Touchpad kommen als kleine Schritte mit Strg an
    const factor = Math.exp(-by * (event.ctrlKey ? 0.006 : 0.0025));
    camera()?.zoomBy(factor, { x: event.clientX, y: event.clientY });
  });
  useLayoutEffect(() => {
    const box = frame.current;
    if (!box) {
      return;
    }
    const wheel = (event: WheelEvent) => onWheel(event);
    const onDown = (event: PointerEvent) => {
      active.current = event.pointerType === "mouse";
    };
    const onLeave = (event: PointerEvent) => {
      active.current &&= event.buttons !== 0;
    };
    // Nicht passiv: Sonst zoomt der Browser zusätzlich die ganze Seite
    box.addEventListener("wheel", wheel, { passive: false });
    box.addEventListener("pointerdown", onDown);
    box.addEventListener("pointerleave", onLeave);
    return () => {
      box.removeEventListener("wheel", wheel);
      box.removeEventListener("pointerdown", onDown);
      box.removeEventListener("pointerleave", onLeave);
    };
  }, [frame]);
}

/** Alles, womit man die Ansicht bewegt; gibt den Tastendruck für die Fläche zurück. */
export function useGestures(
  frame: RefObject<HTMLDivElement | null>,
  camera: GetCamera,
  full: boolean,
  { onStart, onLocked }: { onStart: () => void; onLocked: () => void },
) {
  useDrag(frame, camera, onStart, full);
  useWheel(frame, camera, full, onStart, onLocked);
  return (event: KeyboardEvent) => {
    const { key } = event;
    if (event.ctrlKey || event.metaKey || event.altKey || event.target !== event.currentTarget) {
      return;
    }
    const by = {
      ArrowLeft: [KEY_STEP, 0],
      ArrowRight: [-KEY_STEP, 0],
      ArrowUp: [0, KEY_STEP],
      ArrowDown: [0, -KEY_STEP],
    }[key];
    if (by) {
      camera()?.moveBy(by[0] ?? 0, by[1] ?? 0, true);
    } else if (key === "+" || key === "-") {
      camera()?.zoomBy(key === "+" ? 1.3 : 1 / 1.3, undefined, true);
    } else if (key === "0") {
      camera()?.showAll();
    } else {
      return;
    }
    event.preventDefault();
    onStart();
  };
}
