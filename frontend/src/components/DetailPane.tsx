import type { ReactNode, Ref } from "react";

/* Detail neben einer Liste (z. B. FortiGate › Objekte, NetBird › Peers).

   Es erscheint nur mit einer Auswahl und schließt mit „×“ oder Esc; ohne Detail nutzt die
   Liste die ganze Breite (Klasse `fg-layout-ohne-detail` am Layout, siehe detailLayout). Beim
   Schließen geht der Fokus zurück auf den Titel der gewählten Zeile (closeDetail). */

export function DetailPane({
  ref,
  label,
  onClose,
  children,
}: {
  ref?: Ref<HTMLElement>;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      ref={ref}
      className="panel fg-detail detail-pane"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <button
        type="button"
        className="button button-secondary detail-pane-close"
        aria-label="Detail schließen"
        title="Detail schließen (Esc)"
        onClick={onClose}
      >
        ×
      </button>
      {children}
    </aside>
  );
}

/** Klassen des Layouts aus Liste und Detail: ohne Detail volle Breite für die Liste */
export function detailLayout(open: boolean): string {
  return open ? "fg-layout" : "fg-layout fg-layout-ohne-detail";
}

/** Schließt das Detail und setzt den Fokus auf den Titel der gewählten Zeile in `list`. */
export function closeDetail(list: HTMLElement | null, clear: () => void): void {
  const title = list?.querySelector<HTMLElement>("tr.is-selected button");
  clear();
  title?.focus();
}
