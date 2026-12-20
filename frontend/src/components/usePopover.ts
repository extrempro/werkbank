import { useEffect, useId, useRef, useState } from "react";

/**
 * Fenster unter einem Knopf in der Kopfzeile (Glocke, Aufgaben): öffnen und schließen, Esc und
 * Klick daneben schließen, der Fokus geht mit Esc zurück auf den Knopf. Gestaltung über die
 * Klassen `bell-panel`, `bell-head`, `bell-foot` (docs/design.md, „Fenster in der Kopfzeile“).
 */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const headingId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return { open, setOpen, panelId, headingId, wrap, button };
}
