import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../../components/IconButton";

const MAX_ZOOM = 6;
const STEP = 1.5;

/**
 * Vergrößert den Grundriss an Ort und Stelle: mit Knöpfen, zwei Fingern oder Strg und Mausrad, wie
 * in „Räume bearbeiten“. Vergrößert lässt er sich in seinem Rahmen verschieben (Finger, Rad,
 * Bildlaufleiste). Schilder und Symbole behalten ihre Größe, nur der Grundriss wächst.
 */
export function PlanZoom({ ratio, children }: { ratio: string; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const current = useRef(1);
  // Stelle des Grundrisses, die beim Vergrößern unter dem Zeiger bleibt
  const anchor = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const zoomTo = useCallback((next: number, clientX?: number, clientY?: number) => {
    const box = frame.current;
    const value = Math.min(MAX_ZOOM, Math.max(1, next));
    if (!box || value === current.current) {
      return;
    }
    const bounds = box.getBoundingClientRect();
    const left = clientX === undefined ? bounds.width / 2 : clientX - bounds.left;
    const top = clientY === undefined ? bounds.height / 2 : clientY - bounds.top;
    anchor.current = {
      left,
      top,
      x: (box.scrollLeft + left) / current.current,
      y: (box.scrollTop + top) / current.current,
    };
    current.current = value;
    setZoom(value);
  }, []);

  useLayoutEffect(() => {
    const box = frame.current;
    const at = anchor.current;
    if (box && at) {
      box.scrollLeft = at.x * zoom - at.left;
      box.scrollTop = at.y * zoom - at.top;
      anchor.current = null;
    }
  }, [zoom]);

  // Von Hand angemeldet, weil React Rad und Finger passiv anmeldet und sonst die Seite mitzoomt
  useEffect(() => {
    const box = frame.current;
    if (!box) {
      return;
    }
    let apart = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const by = Math.max(-60, Math.min(60, event.deltaY * (event.deltaMode ? 20 : 1)));
      zoomTo(current.current * Math.exp(-by * 0.01), event.clientX, event.clientY);
    };
    const onTouch = (event: TouchEvent) => {
      const [a, b] = event.touches;
      if (!a || !b) {
        apart = 0;
        return;
      }
      event.preventDefault();
      const now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (apart > 0) {
        zoomTo(
          (current.current * now) / apart,
          (a.clientX + b.clientX) / 2,
          (a.clientY + b.clientY) / 2,
        );
      }
      apart = now;
    };
    const stop = (event: Event) => event.preventDefault();
    box.addEventListener("wheel", onWheel, { passive: false });
    box.addEventListener("touchstart", onTouch, { passive: false });
    box.addEventListener("touchmove", onTouch, { passive: false });
    box.addEventListener("touchend", onTouch);
    box.addEventListener("gesturestart", stop);
    return () => {
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("touchstart", onTouch);
      box.removeEventListener("touchmove", onTouch);
      box.removeEventListener("touchend", onTouch);
      box.removeEventListener("gesturestart", stop);
    };
  }, [zoomTo]);

  const large = zoom > 1;
  return (
    <>
      <div className="plan-zoom-tools">
        <IconButton
          icon="plus"
          label="Grundriss vergrößern"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => zoomTo(zoom * STEP)}
        />
        <IconButton
          icon="minus"
          label="Grundriss verkleinern"
          disabled={!large}
          onClick={() => zoomTo(zoom / STEP)}
        />
        <IconButton
          icon="breite"
          label="Ganzen Grundriss zeigen"
          disabled={!large}
          onClick={() => zoomTo(1)}
        />
        {large && (
          <span className="small" role="status">
            {Math.round(zoom * 100)} %
          </span>
        )}
      </div>
      <div
        ref={frame}
        className={large ? "plan-zoom-frame plan-zoom-large" : "plan-zoom-frame"}
        style={{ aspectRatio: ratio }}
        {...(large && { tabIndex: 0, role: "region", "aria-label": "Vergrößerter Grundriss" })}
      >
        <div style={{ width: `${zoom * 100}%` }}>{children}</div>
      </div>
    </>
  );
}
