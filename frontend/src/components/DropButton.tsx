import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * Knopf mit einer kleinen Fläche darunter, die über dem Inhalt liegt: Beim Öffnen verschiebt sich
 * nichts. Esc, ein Klick daneben oder ein zweiter Klick schließt sie.
 */
export function DropButton({
  label,
  name,
  className,
  children,
}: {
  /** sichtbarer Text */
  label: string;
  /** voller Name für Screenreader, beginnt mit dem sichtbaren Text */
  name: string;
  className?: string;
  /** Inhalt; `close` schließt und gibt den Fokus zurück */
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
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
    if (!open) {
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
  }, [open]);
  return (
    <div ref={wrap} className={className ? `drop-button ${className}` : "drop-button"}>
      <button
        id={buttonId}
        type="button"
        className="button button-secondary"
        aria-label={name}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div id={id} className="drop-button-panel" role="group" aria-label={name}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
