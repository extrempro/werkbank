import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PHONE_QUERY, useMediaQuery } from "./FilterBar";
import { Icon } from "./Icon";
import { useModal } from "./nav/useModal";

/** Dieselbe Fläche am Handy: ein Blatt von unten, außerhalb der Seite, damit nichts sie abschneidet */
function DropSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModal(sheet, true, onClose);
  return createPortal(
    <div
      className="sheet-backdrop drop-button-sheet"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div ref={sheet} className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-head">
          <h2 id={titleId} className="sheet-title">
            {title}
          </h2>
          <button type="button" className="sheet-close" aria-label="Schließen" onClick={onClose}>
            <Icon name="schliessen" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Freier Rand neben der Fläche */
const EDGE = 16;

/**
 * Hält die Fläche im Inhalt: Neben dem Menü ist am Tablet wenig Platz, dort wird sie schmaler und
 * rückt nach links. Im Vollbild gilt der ganze Bildschirm.
 */
function useWithinContent(open: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    // Der Kasten um eine Filterleiste schneidet ab, was über ihn hinausragt
    const frame = () =>
      (document.fullscreenElement ? null : panel.current?.closest(".filter-bar, main")) ??
      document.documentElement;
    const place = () => {
      const box = panel.current;
      if (!box) {
        return;
      }
      box.style.left = "";
      box.style.maxWidth = "";
      const area = frame().getBoundingClientRect();
      if (box.offsetWidth > area.width - 2 * EDGE) {
        box.style.maxWidth = `${area.width - 2 * EDGE}px`;
      }
      const { left, right } = box.getBoundingClientRect();
      const move = Math.min(0, area.right - EDGE - right) || Math.max(0, area.left + EDGE - left);
      if (move !== 0) {
        box.style.left = `${box.offsetLeft + move}px`;
      }
    };
    place();
    window.addEventListener("resize", place);
    // Rückt der Knopf bei offener Fläche in eine andere Zeile, etwa wenn Zahlen nachladen
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    watch?.observe(frame());
    return () => {
      window.removeEventListener("resize", place);
      watch?.disconnect();
    };
  }, [open]);
  return panel;
}

/**
 * Knopf mit einer kleinen Fläche darunter, die über dem Inhalt liegt: Beim Öffnen verschiebt sich
 * nichts. Esc, ein Klick daneben oder ein zweiter Klick schließt sie.
 */
export function DropButton({
  label,
  name,
  className,
  sheet,
  heading = false,
  children,
}: {
  /** sichtbarer Inhalt */
  label: ReactNode;
  /** voller Name für Screenreader, beginnt mit dem sichtbaren Text */
  name: string;
  className?: string;
  /** Überschrift: Mit ihr öffnet die Fläche am Handy als Blatt von unten (für lange Listen) */
  sheet?: string;
  /** Der Knopf ist zugleich die Überschrift der Seite */
  heading?: boolean;
  /** Inhalt; `close` schließt und gibt den Fokus zurück */
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const phone = useMediaQuery(PHONE_QUERY);
  const asSheet = phone && sheet !== undefined;
  const wrap = useRef<HTMLDivElement>(null);
  const panel = useWithinContent(open && !asSheet);
  const id = useId();
  const buttonId = useId();
  const close = () => {
    setOpen(false);
    document.getElementById(buttonId)?.focus();
  };
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    // Das Blatt regelt Fokus, Esc und Klick daneben selbst
    if (!open || asSheet) {
      return;
    }
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrap.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    // Vor allen anderen: Esc schließt zuerst die Fläche, nicht das Vollbild dahinter
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        latest.current();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, asSheet]);
  const button = (
    <button
      id={buttonId}
      type="button"
      className="button button-secondary"
      aria-label={name}
      aria-expanded={open}
      aria-haspopup={asSheet ? "dialog" : undefined}
      aria-controls={open && !asSheet ? id : undefined}
      onClick={() => setOpen(!open)}
    >
      {label}
    </button>
  );
  return (
    <div ref={wrap} className={className ? `drop-button ${className}` : "drop-button"}>
      {heading ? <h1>{button}</h1> : button}
      {open && asSheet && (
        <DropSheet title={sheet} onClose={() => setOpen(false)}>
          {children(() => setOpen(false))}
        </DropSheet>
      )}
      {open && !asSheet && (
        <div ref={panel} id={id} className="drop-button-panel" role="group" aria-label={name}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
