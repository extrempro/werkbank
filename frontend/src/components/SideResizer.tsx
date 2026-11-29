import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

/* Griff am rechten Rand des Seitenmenüs: ziehen, Pfeiltasten oder Doppelklick (zurück).
   Die Breite merkt sich der Browser und gilt für alle Bereiche mit Seitenmenü. */

export const SIDE_MIN = 200;
export const SIDE_MAX = 480;
export const SIDE_DEFAULT = 256;
const STEP = 16;
const KEY = "werkbank-seitenleiste-breite";

function clamp(value: number): number {
  return Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.round(value)));
}

/** Gemerkte Breite; ohne Eintrag (oder Speicher gesperrt) null = Vorgabe des Designs. */
export function useSideWidth(): [number | null, (width: number | null) => void] {
  const [width, setWidth] = useState<number | null>(() => {
    try {
      const stored = Number(window.localStorage.getItem(KEY));
      return stored ? clamp(stored) : null;
    } catch {
      return null;
    }
  });
  const save = useCallback((next: number | null) => {
    setWidth(next);
    try {
      if (next === null) {
        window.localStorage.removeItem(KEY);
      } else {
        window.localStorage.setItem(KEY, String(next));
      }
    } catch {
      // Speicher gesperrt: Die Breite gilt dann nur bis zum Neuladen.
    }
  }, []);
  return [width, save];
}

export function SideResizer({
  width,
  menuId,
  onChange,
}: {
  width: number | null;
  /** Seitenmenü, dessen tatsächliche Breite Startpunkt fürs Ziehen ist */
  menuId: string;
  onChange: (width: number | null) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | null>(null);
  const current = () =>
    width ?? document.getElementById(menuId)?.getBoundingClientRect().width ?? SIDE_DEFAULT;

  useEffect(() => {
    if (!dragging) {
      return undefined;
    }
    const move = (event: globalThis.PointerEvent) => {
      if (start.current) {
        onChange(clamp(start.current.width + event.clientX - start.current.x));
      }
    };
    const up = () => {
      start.current = null;
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    document.body.classList.add("is-resizing");
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("is-resizing");
    };
  }, [dragging, onChange]);

  const down = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    start.current = { x: event.clientX, width: current() };
    setDragging(true);
  };

  const key = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next: number;
    if (event.key === "ArrowLeft") {
      next = current() - STEP;
    } else if (event.key === "ArrowRight") {
      next = current() + STEP;
    } else if (event.key === "Home") {
      next = SIDE_MIN;
    } else if (event.key === "End") {
      next = SIDE_MAX;
    } else {
      return;
    }
    event.preventDefault();
    onChange(clamp(next));
  };

  const shown = Math.round(current());
  return (
    <div className={dragging ? "side-resizer is-dragging" : "side-resizer"}>
      <button
        type="button"
        className="side-resizer-grip"
        aria-label={`Breite des Seitenmenüs ändern, jetzt ${shown} Pixel. Pfeiltasten verstellen, Doppelklick setzt zurück.`}
        title="Ziehen zum Verstellen, Doppelklick setzt zurück"
        onPointerDown={down}
        onDoubleClick={() => onChange(null)}
        onKeyDown={key}
      >
        <span className="side-resizer-line" aria-hidden="true" />
        <span className="side-resizer-knob" aria-hidden="true">
          <svg width="6" height="16" viewBox="0 0 6 16" fill="currentColor">
            <circle cx="1.5" cy="3" r="1.2" />
            <circle cx="4.5" cy="3" r="1.2" />
            <circle cx="1.5" cy="8" r="1.2" />
            <circle cx="4.5" cy="8" r="1.2" />
            <circle cx="1.5" cy="13" r="1.2" />
            <circle cx="4.5" cy="13" r="1.2" />
          </svg>
        </span>
      </button>
      {dragging && (
        <span className="side-resizer-value" aria-hidden="true">
          {shown} px
        </span>
      )}
    </div>
  );
}
