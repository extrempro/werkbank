import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/* Breite eines Bilds ziehen, in Prozent der Textbreite: So passt es auch am Handy, in Mails und
   Dateien. Die Höhe folgt immer der Breite. */

export const PERCENT_MIN = 10;
export const PERCENT_MAX = 100;
/** Stufen in der Leiste am Bild und im Fenster „Bild ändern“; beim Ziehen rastet die Breite hier ein */
export const STEPS: readonly { percent: number; label: string }[] = [
  { percent: 30, label: "Klein" },
  { percent: 60, label: "Mittel" },
  { percent: 100, label: "Volle Breite" },
];
/** So nah an einer Stufe rastet das Ziehen ein (Prozentpunkte) */
const SNAP = 2;
const KEY_STEP = 5;
/** Schmaler zeigt die Seite kein Bild (min-width in styles.css) */
const PIXELS_MIN = 120;

const clamp = (value: number, min: number) =>
  Math.min(PERCENT_MAX, Math.max(PERCENT_MIN, min, Math.round(value)));

/** Breite in Prozent zu einer gezogenen Breite in Pixeln, mit Einrasten */
export function percentAt(width: number, room: number): number {
  if (room <= 0) {
    return PERCENT_MAX;
  }
  const raw = (width / room) * 100;
  const step = STEPS.find((item) => Math.abs(item.percent - raw) <= SNAP);
  return clamp(step?.percent ?? raw, Math.ceil((PIXELS_MIN / room) * 100));
}

export function percentText(percent: number): string {
  const step = STEPS.find((item) => item.percent === percent);
  return step ? `${percent} % · ${step.label}` : `${percent} %`;
}

/**
 * Punkte an den rechten Ecken: ziehen mit Maus oder Finger, Pfeiltasten in Schritten. Links gibt
 * es keine, denn das Bild steht links fest, ein Punkt dort bliebe hinter dem Zeiger zurück.
 */
export function ImageGrips({
  percent,
  onPreview,
  onCommit,
}: {
  /** Gerade gezeigte Breite, auch während des Ziehens */
  percent: number;
  /** Breite während des Ziehens; `null`, wenn es abgebrochen wurde */
  onPreview: (percent: number | null) => void;
  onCommit: (percent: number) => void;
}) {
  const drag = useRef<{ left: number; room: number; offset: number; percent: number } | null>(null);
  const [active, setActive] = useState(false);
  // Verschwinden die Punkte mitten im Ziehen (Esc im Text), gilt wieder die gespeicherte Breite
  useEffect(() => () => onPreview(null), [onPreview]);

  const start = (event: PointerEvent<HTMLElement>) => {
    const figure = event.currentTarget.closest("figure");
    const room = figure?.parentElement?.clientWidth ?? 0;
    if (!figure || room === 0 || event.button !== 0) {
      return;
    }
    const box = figure.getBoundingClientRect();
    // Abstand zum Rand mitnehmen, damit das Bild beim Anfassen nicht springt
    drag.current = { left: box.left, room, offset: box.right - event.clientX, percent };
    event.currentTarget.setPointerCapture(event.pointerId);
    setActive(true);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (current) {
      current.percent = percentAt(event.clientX + current.offset - current.left, current.room);
      onPreview(current.percent);
    }
  };
  const end = (keep: boolean) => {
    const current = drag.current;
    drag.current = null;
    setActive(false);
    if (current && keep) {
      onCommit(current.percent);
    } else if (current) {
      onPreview(null);
    }
  };
  const key = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape" && drag.current) {
      // Nur das Ziehen abbrechen, das Bild bleibt gewählt
      event.preventDefault();
      event.stopPropagation();
      end(false);
      return;
    }
    const next = {
      ArrowLeft: percent - KEY_STEP,
      ArrowDown: percent - KEY_STEP,
      ArrowRight: percent + KEY_STEP,
      ArrowUp: percent + KEY_STEP,
      Home: PERCENT_MIN,
      End: PERCENT_MAX,
    }[event.key];
    if (next === undefined) {
      return;
    }
    // Sonst wandert die Schreibmarke im Text oder die Seite scrollt
    event.preventDefault();
    event.stopPropagation();
    const room = event.currentTarget.closest("figure")?.parentElement?.clientWidth ?? 0;
    onCommit(clamp(next, room > 0 ? Math.ceil((PIXELS_MIN / room) * 100) : PERCENT_MIN));
  };
  const pull = {
    draggable: false,
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
  };
  return (
    <>
      {/* Der obere Punkt ist nur für Maus und Finger, Tastatur und Screenreader nutzen den unteren */}
      <span
        {...pull}
        className="doku-image-grip doku-image-grip-top"
        aria-hidden="true"
        onMouseDown={(event) => event.preventDefault()}
      />
      <button
        {...pull}
        type="button"
        role="slider"
        className="doku-image-grip"
        aria-label="Breite des Bilds"
        aria-valuemin={PERCENT_MIN}
        aria-valuemax={PERCENT_MAX}
        aria-valuenow={percent}
        aria-valuetext={percentText(percent)}
        title="Größe ziehen"
        // Sonst zieht der Browser das ganze Bild an eine andere Stelle im Text
        onMouseDown={(event) => {
          event.preventDefault();
          event.currentTarget.focus();
        }}
        onKeyDown={key}
      />
      {active && (
        <>
          {STEPS.map((step) => (
            <span
              key={step.percent}
              className="doku-image-mark"
              data-an={step.percent === percent || undefined}
              style={{ left: `${(step.percent / percent) * 100}%` }}
              aria-hidden="true"
            />
          ))}
          <span className="doku-image-percent" aria-hidden="true">
            {percentText(percent)}
          </span>
        </>
      )}
    </>
  );
}
