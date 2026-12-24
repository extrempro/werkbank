import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { useModal } from "./nav/useModal";

/* Detail als Blatt von rechts über einer breiten Liste (design.md „Liste und Detail“, Ausnahme
   Blatt von rechts). Modal: Fokus im Blatt, Esc und Klick daneben schließen, danach kehrt der
   Fokus zurück. Am Handy volle Breite. Die Liste dahinter behält ihre ganze Breite. */

export interface SheetPaging {
  /** Stelle in der Liste, ab 1; 0: steht nicht in der gezeigten Liste, dann fehlt „N von M“ */
  position: number;
  total: number;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}

/** „Vorige“, „N von M“, „Nächste“ im Kopf eines Blatts. */
export function SheetPager({ position, total, onPrev, onNext }: SheetPaging) {
  return (
    <>
      <button
        type="button"
        className="button button-secondary with-icon"
        disabled={!onPrev}
        onClick={() => onPrev?.()}
      >
        <Icon name="pfeil-hoch" small />
        <span className="sheet-pager-word">Vorige</span>
      </button>
      {position > 0 && (
        <span className="small">
          {position} von {total}
        </span>
      )}
      <button
        type="button"
        className="button button-secondary with-icon"
        disabled={!onNext}
        onClick={() => onNext?.()}
      >
        <span className="sheet-pager-word">Nächste</span>
        <Icon name="pfeil-runter" small />
      </button>
    </>
  );
}

/** ↑↓ blättern, solange der Fokus nicht in einem Eingabefeld, einer Vorschau zum Scrollen oder
    einem Dialog über dem Blatt steht. */
export function pageWithArrows(
  event: KeyboardEvent<HTMLElement>,
  { onPrev, onNext }: Pick<SheetPaging, "onPrev" | "onNext">,
): void {
  const target = event.target as HTMLElement;
  if (
    !event.currentTarget.contains(target) ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest(".pdf-preview-page")
  ) {
    return;
  }
  const go = event.key === "ArrowDown" ? onNext : event.key === "ArrowUp" ? onPrev : null;
  if (go) {
    event.preventDefault();
    go();
  }
}

export function DetailSheet({
  label,
  onClose,
  paging,
  tools,
  foot,
  wide = false,
  children,
}: {
  label: string;
  onClose: () => void;
  /** Feste Kopfzeile mit Blättern; ↑↓ blättern dann auch. */
  paging?: SheetPaging;
  /** Weiteres in der festen Kopfzeile, z. B. „Link kopieren“ (nur mit `paging`) */
  tools?: ReactNode;
  /** Feste Leiste unten mit den Aktionen (nur mit `paging`) */
  foot?: ReactNode;
  /** Breites Blatt, z. B. mit einem Beleg neben den Angaben */
  wide?: boolean;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  const close = (
    <IconButton
      icon="schliessen"
      className={paging ? undefined : "detail-pane-close"}
      label="Detail schließen"
      title="Detail schließen (Esc)"
      onClick={onClose}
    />
  );
  return (
    <div
      className="fg-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className={[
          "fg-drawer detail-sheet",
          paging ? "detail-sheet-fixed" : "",
          wide ? "detail-sheet-wide" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={paging ? (event) => pageWithArrows(event, paging) : undefined}
      >
        {paging ? (
          <>
            <div className="detail-sheet-head">
              <nav className="detail-sheet-paging" aria-label="Blättern">
                <SheetPager {...paging} />
              </nav>
              <div className="detail-sheet-tools">
                {tools}
                {close}
              </div>
            </div>
            <div className="detail-sheet-scroll">{children}</div>
            {foot && (
              <div className="detail-sheet-foot" data-leiste-unten>
                {foot}
              </div>
            )}
          </>
        ) : (
          <>
            {close}
            {children}
          </>
        )}
      </div>
    </div>
  );
}
