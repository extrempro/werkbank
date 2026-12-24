import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../components/Icon";
import { useModal } from "../../components/nav/useModal";
import { usagePercent } from "./api";

/** Ab diesem Anteil gilt ein Kontingent als fast voll. */
export const NEARLY_FULL_PERCENT = 95;

/** Balken „vergeben von Menge“. Als SVG, weil die Breite ohne Inline-Style gesetzt wird. */
export function UsageBar({
  assigned,
  quantity,
  warnFrom = NEARLY_FULL_PERCENT,
}: {
  assigned: number;
  quantity: number | null;
  /** Ab wie viel Prozent der Balken warnt. */
  warnFrom?: number;
}) {
  const percent = usagePercent(assigned, quantity);
  if (percent === null) {
    return null;
  }
  const over = percent >= warnFrom;
  return (
    <svg
      className="budget-track software-track"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      role="img"
      aria-label={`${percent} % vergeben`}
    >
      <rect className="budget-track-bg" width="100" height="10" />
      <rect
        className={over ? "budget-fill-over" : "budget-fill"}
        width={Math.min(percent, 100)}
        height="10"
      />
    </svg>
  );
}

/** Fenster in der Mitte für eine Eingabe (wie „Ansprechpartner hinzufügen“). */
export function Dialog({
  id,
  title,
  onClose,
  children,
}: {
  id: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  return createPortal(
    <div className="confirm-backdrop" onClick={onClose}>
      <div
        ref={box}
        className="confirm-dialog project-contact-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="feedback-head">
          <h2 id={id}>{title}</h2>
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

/** Stichwörter als kleine Marken. */
export function KeywordPills({ words }: { words: readonly string[] }) {
  if (words.length === 0) {
    return <span className="small">–</span>;
  }
  return (
    <span className="software-keywords">
      {words.map((word) => (
        <span key={word} className="pill pill-neutral">
          {word}
        </span>
      ))}
    </span>
  );
}
