import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useMediaQuery } from "../../../components/FilterBar";
import { IconButton } from "../../../components/IconButton";
import type { BaseScene } from "./BaseScene";

/**
 * Rahmen jeder 3D-Ansicht: Fläche mit Zeiger, Tastatur und Mausrad, darunter Hinweis und Knöpfe.
 * Bleibt trotz der Länge zusammen: Zeiger, Mausrad und Finger teilen denselben Stand.
 * Was die Ansicht zeigt, sagt ihr der Aufrufer über `sceneRef`.
 */
export function SceneFrame<T extends BaseScene>({
  sceneRef,
  make,
  label,
  what,
  full,
  onFull,
  onFailed,
  onHit,
  textAt,
  buttons,
  legend,
  children,
}: {
  sceneRef: RefObject<T | null>;
  make: (box: HTMLElement) => T;
  label: string;
  /** Was ein Klick zeigt, z. B. „einen Weg“ */
  what: string;
  full: boolean;
  onFull: () => void;
  /** Ohne WebGL (abgeschaltet, alte Grafik) */
  onFailed: () => void;
  onHit: (clientX: number, clientY: number) => void;
  /** Text neben dem Zeiger; leer: nichts Wählbares */
  textAt: (clientX: number, clientY: number) => string;
  /** weitere Knöpfe vor „Vollbild“ */
  buttons: ReactNode;
  /** unter der Fläche */
  legend?: ReactNode;
  /** über der Fläche, z. B. eine Karte */
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const active = useRef(false);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [hint, setHint] = useState(false);
  const touchOnly = useMediaQuery("(pointer: coarse)");

  useEffect(() => {
    if (!hint) {
      return;
    }
    const timer = window.setTimeout(() => setHint(false), 1600);
    return () => window.clearTimeout(timer);
  }, [hint]);

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const allowed = event.ctrlKey || event.metaKey || active.current || full;
    sceneRef.current?.allowWheel(allowed);
    setHint(!allowed);
    setTip(null);
  });
  const onTouch = useEffectEvent((event: TouchEvent) => {
    if (event.touches.length > 1 || full) {
      event.preventDefault();
    }
  });
  const create = useEffectEvent(make);
  const fail = useEffectEvent(onFailed);
  useEffect(() => {
    const frame = box.current;
    if (!frame) {
      return;
    }
    let made: T | null = null;
    try {
      made = create(frame);
    } catch {
      const timer = window.setTimeout(() => fail());
      return () => window.clearTimeout(timer);
    }
    sceneRef.current = made;
    const wheel = (event: WheelEvent) => onWheel(event);
    const touch = (event: TouchEvent) => onTouch(event);
    // Vor der Steuerung von three.js, sonst käme die Erlaubnis zu spät
    frame.addEventListener("wheel", wheel, { capture: true, passive: true });
    frame.addEventListener("touchmove", touch, { passive: false });
    return () => {
      frame.removeEventListener("wheel", wheel, { capture: true });
      frame.removeEventListener("touchmove", touch);
      made.destroy();
      sceneRef.current = null;
    };
  }, [sceneRef]);
  useEffect(() => {
    // Wie in der flachen Ansicht: Senkrechtes Wischen gehört außerhalb des Vollbilds der Seite
    sceneRef.current?.allowTouch(full);
  }, [sceneRef, full]);

  const onUp = (event: PointerEvent) => {
    const from = pressed.current;
    pressed.current = null;
    if (!from || event.button !== 0) {
      return;
    }
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) <= 6) {
      onHit(event.clientX, event.clientY);
    }
  };
  const onMove = (event: PointerEvent) => {
    const frame = box.current?.getBoundingClientRect();
    if (event.pointerType !== "mouse" || event.buttons !== 0 || !frame) {
      setTip(null);
      return;
    }
    const text = textAt(event.clientX, event.clientY);
    setTip(
      text
        ? {
            x: Math.max(0, Math.min(event.clientX - frame.left, frame.width - 300)),
            y: event.clientY - frame.top,
            text,
          }
        : null,
    );
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target !== event.currentTarget) {
      return;
    }
    const turn = {
      ArrowLeft: [-0.15, 0],
      ArrowRight: [0.15, 0],
      ArrowUp: [0, -0.1],
      ArrowDown: [0, 0.1],
    }[event.key];
    if (turn) {
      sceneRef.current?.turnBy(turn[0] ?? 0, turn[1] ?? 0);
    } else if (event.key === "+" || event.key === "-") {
      sceneRef.current?.zoomBy(event.key === "+" ? 1.25 : 0.8);
    } else if (event.key === "0") {
      sceneRef.current?.home();
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <>
      <div className="scene-field">
        <div
          ref={box}
          className="cable-scene"
          data-zeigt={tip ? "" : undefined}
          tabIndex={0}
          role="region"
          aria-label={label}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            pressed.current = { x: event.clientX, y: event.clientY };
            active.current = event.pointerType === "mouse";
            setHint(false);
            setTip(null);
          }}
          onPointerUp={onUp}
          onPointerCancel={() => (pressed.current = null)}
          onPointerMove={onMove}
          onPointerLeave={(event) => {
            active.current &&= event.buttons !== 0;
            setTip(null);
          }}
          onContextMenu={(event) => event.preventDefault()}
        />
        {children}
        {hint && (
          <span className="cable-hint" aria-hidden="true">
            Erst in die Ansicht klicken, dann zoomt das Mausrad
          </span>
        )}
        {tip && (
          <span
            className="cable-tip"
            aria-hidden="true"
            style={{ left: tip.x + 14, top: tip.y + 18 }}
          >
            {tip.text}
          </span>
        )}
      </div>
      {legend}
      <div className="cable-foot">
        <p className="small">
          {touchOnly
            ? `Antippen zeigt ${what}. Seitlich wischen dreht, zwei Finger zoomen und verschieben.`
            : `Klick zeigt ${what}, Ziehen dreht, rechts ziehen verschiebt. Nach einem Klick zoomt das Mausrad.`}
        </p>
        <div className="actions">
          {buttons}
          <button type="button" className="chip chip-filter" aria-pressed={full} onClick={onFull}>
            Vollbild
          </button>
          <div className="cable-zoom">
            <IconButton
              icon="minus"
              label="Verkleinern"
              onClick={() => sceneRef.current?.zoomBy(0.75)}
            />
            <IconButton
              icon="plus"
              label="Vergrößern"
              onClick={() => sceneRef.current?.zoomBy(1.33)}
            />
          </div>
        </div>
      </div>
    </>
  );
}
