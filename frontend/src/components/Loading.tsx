import { useEffect, useId, useState } from "react";

/** Nach dieser Zeit steht auf ganzen Seiten dabei, dass es länger dauert */
export const LATE_MS = 8_000;

interface LoadingProps {
  /** Groß in der Mitte: ganze Seite, Reiter, Hauptliste oder lange Abfrage. Sonst eine Zeile. */
  page?: boolean;
  /** Was lädt, z. B. „Geräte werden geladen …“ */
  text?: string;
  /** Ohne Ansage, wenn eine andere Ladeanzeige auf der Seite das Laden schon meldet */
  silent?: boolean;
  /** Nur für die Lage im Raster, z. B. „field-wide“ */
  className?: string;
}

/**
 * Die eine Ladeanzeige der Werkbank (design.md, „Ladeanzeige“): Einschübe fallen ins Rack.
 * Sichtbar wird sie erst nach einem Moment (CSS), damit kurzes Laden nicht flackert.
 */
export function Loading({
  page = false,
  text = "Wird geladen …",
  silent = false,
  className,
}: LoadingProps) {
  return (
    <div
      className={["loading", page ? "loading-page" : "", className ?? ""].filter(Boolean).join(" ")}
      role={silent ? undefined : "status"}
    >
      <RackTetris />
      <p>{text}</p>
      {page && <LateNote />}
    </div>
  );
}

/** Erst nach der Wartezeit im Dokument, sonst läse ein Screenreader den Satz sofort vor. */
function LateNote() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), LATE_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return late ? (
    <p className="loading-late">Das dauert länger als sonst, läuft aber noch.</p>
  ) : null;
}

const HOLES = [10, 22, 34, 46, 58, 70, 82];

function Unit({
  x,
  y,
  width,
  height,
  tone,
}: Record<"x" | "y" | "width" | "height", number> & { tone: string }) {
  return (
    <>
      <rect
        className={`loading-unit loading-unit-${tone}`}
        x={x + 1}
        y={y + 1}
        width={width - 2}
        height={height - 2}
        rx="2"
      />
      <circle className="loading-led" cx={x + 7} cy={y + 6} r="2" />
      <path className="loading-slots" d={`M${x + 13} ${y + 6}H${x + width - 6}`} />
    </>
  );
}

/** Rein dekorativ; bei „Bewegung reduzieren“ steht das volle Rack still (CSS). */
function RackTetris() {
  const clip = useId();
  return (
    <svg className="loading-art" viewBox="0 0 80 96" aria-hidden="true" focusable="false">
      <clipPath id={clip}>
        <rect x="11" y="3" width="58" height="90" />
      </clipPath>
      <rect className="loading-rack" x="2" y="2" width="76" height="92" rx="4" />
      <g className="loading-holes">
        {HOLES.flatMap((y) => [
          <circle key={`l${y}`} cx="7" cy={y} r="1.6" />,
          <circle key={`r${y}`} cx="73" cy={y} r="1.6" />,
        ])}
      </g>
      <g clipPath={`url(#${clip})`}>
        <g className="loading-all">
          <g className="loading-drop-1">
            <Unit x={12} y={78} width={56} height={14} tone="blau" />
          </g>
          <g className="loading-drop-2">
            <g className="loading-turn">
              <Unit x={12} y={50} width={28} height={28} tone="orange" />
              <path className="loading-slots" d="M18 64H34M18 70H34" />
            </g>
          </g>
          <g className="loading-drop-3">
            <Unit x={40} y={64} width={28} height={14} tone="violett" />
          </g>
          <g className="loading-drop-4">
            <Unit x={40} y={50} width={28} height={14} tone="petrol" />
          </g>
        </g>
      </g>
    </svg>
  );
}
