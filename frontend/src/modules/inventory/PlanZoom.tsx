import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../../components/IconButton";

const MAX_ZOOM = 12;
/** Gewählter Raum: ab dieser Größe auf dem Bildschirm bleibt die Ansicht, wie sie ist */
const READABLE = 72;
const SHARE = 0.32;
const STEP = 1.5;

/**
 * Vergrößert den Grundriss an Ort und Stelle: mit Knöpfen, zwei Fingern oder Strg und Mausrad, wie
 * in „Räume bearbeiten“. Vergrößert lässt er sich in seinem Rahmen verschieben (Finger, Rad,
 * Bildlaufleiste). Schilder und Symbole behalten ihre Größe, nur der Grundriss wächst.
 */
export function PlanZoom({
  ratio,
  focus,
  bar,
  children,
}: {
  ratio: string;
  /** Bedienung links in derselben Zeile */
  bar?: ReactNode;
  /**
   * Gewählter Raum in Prozent der Anzeige: Ist er zu klein, fährt der Grundriss heran. ``null``:
   * keiner, zurück zum ganzen Grundriss; ohne Angabe bleibt die Ansicht, wie sie ist.
   */
  focus?: { id: number; x: number; y: number; w: number; h: number } | null;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const current = useRef(1);
  // Stelle des Grundrisses, die beim Vergrößern unter dem Zeiger bleibt
  const anchor = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // Vor der Auswahl war der ganze Grundriss zu sehen: Beim Schließen des Raums geht es dorthin zurück
  const home = useRef(true);
  const target = useRef(focus);
  useEffect(() => {
    target.current = focus;
  });
  // Zoomstand für die Anzeige, erst nach der Fahrt, damit er nicht dutzendfach vorgelesen wird
  const [settled, setSettled] = useState(1);
  const running = useRef(0);
  const zoomTo = useCallback((next: number, clientX?: number, clientY?: number) => {
    const box = frame.current;
    const value = Math.min(MAX_ZOOM, Math.max(1, next));
    if (!box || value === current.current) {
      return;
    }
    window.cancelAnimationFrame(running.current);
    if (!target.current) {
      home.current = value === 1;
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
    setSettled(value);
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

  const ride = useCallback((to: { x: number; y: number; zoom: number }) => {
    const box = frame.current;
    if (!box) {
      return;
    }
    const [width, height] = [box.clientWidth, box.clientHeight];
    const from = {
      share: 1 / current.current,
      x: box.scrollLeft / current.current / width,
      y: box.scrollTop / current.current / height,
    };
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    window.cancelAnimationFrame(running.current);
    const step = (now: number) => {
      const t = still ? 1 : Math.min(1, Math.max(0, (now - start) / 320));
      const eased = 1 - (1 - t) ** 3;
      const go = (a: number, b: number) => a + (b - a) * eased;
      const next = t === 1 ? to.zoom : 1 / go(from.share, 1 / to.zoom);
      const at = { x: go(from.x, to.x) * width, y: go(from.y, to.y) * height, left: 0, top: 0 };
      if (next === current.current) {
        box.scrollLeft = at.x * next;
        box.scrollTop = at.y * next;
      } else {
        anchor.current = at;
        current.current = next;
        setZoom(next);
      }
      if (t < 1) {
        running.current = window.requestAnimationFrame(step);
      } else {
        setSettled(to.zoom);
      }
    };
    running.current = window.requestAnimationFrame(step);
  }, []);
  const focusId = focus === undefined ? undefined : (focus?.id ?? null);
  useEffect(() => {
    const box = frame.current;
    const room = target.current;
    if (!box || box.clientWidth === 0 || room === undefined) {
      return;
    }
    if (!room) {
      if (home.current && current.current > 1) {
        ride({ x: 0, y: 0, zoom: 1 });
      }
      return;
    }
    const [w, h] = [(room.w / 100) * box.clientWidth, (room.h / 100) * box.clientHeight];
    const now = current.current;
    const left = (room.x / 100) * box.clientWidth * now - box.scrollLeft;
    const top = (room.y / 100) * box.clientHeight * now - box.scrollTop;
    const inside =
      left >= 0 &&
      top >= 0 &&
      left + w * now <= box.clientWidth &&
      top + h * now <= box.clientHeight;
    const readable = Math.min(w, h) * now >= READABLE;
    if (readable && inside) {
      // Eine Fahrt zum vorigen Raum nicht zu Ende führen
      window.cancelAnimationFrame(running.current);
      setSettled(now);
      return;
    }
    const fit = Math.min((box.clientWidth * SHARE) / w, (box.clientHeight * SHARE) / h);
    // Groß genug: Zoom behalten oder so weit heraus, dass der ganze Raum zu sehen ist
    const zoomTarget = readable
      ? w * now <= box.clientWidth && h * now <= box.clientHeight
        ? now
        : Math.max(1, Math.min(now, fit))
      : Math.min(MAX_ZOOM, Math.max(1, fit, READABLE / Math.min(w, h)));
    const keep = (middle: number) =>
      Math.min(1 - 1 / zoomTarget, Math.max(0, middle / 100 - 0.5 / zoomTarget));
    ride({ x: keep(room.x + room.w / 2), y: keep(room.y + room.h / 2), zoom: zoomTarget });
  }, [focusId, ride]);
  useEffect(() => () => window.cancelAnimationFrame(running.current), []);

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
      <div className="plan-bar">
        {bar}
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
              {Math.round(settled * 100)} %
            </span>
          )}
        </div>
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
