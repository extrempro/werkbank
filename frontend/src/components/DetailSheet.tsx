import { useRef, type ReactNode } from "react";
import { useModal } from "./nav/useModal";

/* Detail als Blatt von rechts über einer breiten Liste (design.md „Liste und Detail“, Ausnahme
   Blatt von rechts). Modal: Fokus im Blatt, Esc und Klick daneben schließen, danach kehrt der
   Fokus zurück. Am Handy volle Breite. Die Liste dahinter behält ihre ganze Breite. */

export function DetailSheet({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  return (
    <div
      className="fg-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="fg-drawer detail-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label}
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
      </div>
    </div>
  );
}
