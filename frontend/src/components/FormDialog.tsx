import { useCallback, useId, useRef, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { setLeaveGuard } from "../router";
import { useConfirm } from "./ConfirmDialog";
import { IconButton } from "./IconButton";
import { useLeaveGuard } from "./LeaveGuard";
import { useModal } from "./nav/useModal";

/**
 * Maske im Dialog (design.md, „Masken im Dialog“): am PC und Tablet ein Fenster in der Mitte,
 * am Handy über den ganzen Bildschirm. Kopf und Knöpfe stehen fest, dazwischen scrollt die Maske.
 * Der Fokus startet auf der Überschrift. Esc, „Schließen“, „Abbrechen“ und Klick daneben
 * schließen; mit Eingaben (`dirty`) fragt der Dialog vorher nach, auch beim Wechsel der Seite.
 *
 * Vor dem Schließen nach dem Speichern `setLeaveGuard(null)` aufrufen, sonst fragt der Wächter.
 */
export function FormDialog({
  title,
  sub,
  wide = false,
  narrow = false,
  dirty,
  guard = false,
  busy = false,
  actions,
  summary,
  error = null,
  closeLabel = "Abbrechen",
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  /** Eine Zeile unter der Überschrift */
  sub?: ReactNode;
  /** Breites Fenster, z. B. mit einem Beleg neben den Feldern */
  wide?: boolean;
  /** Schmales Fenster für kurze Masken mit wenigen Feldern untereinander */
  narrow?: boolean;
  /** Etwas eingetragen oder geändert, noch nicht gespeichert */
  dirty: boolean;
  /** Beim Wechsel der Seite auch ohne eigene Eingaben fragen, z. B. für die Maske dahinter */
  guard?: boolean;
  /** Speichern läuft: Der Dialog bleibt offen. */
  busy?: boolean;
  /** Hauptaktion und weitere Knöpfe; „Abbrechen“ steht immer dahinter. */
  actions: ReactNode;
  /** Ergebnis in Worten in der Knopfleiste, z. B. eine Summe */
  summary?: ReactNode;
  /** Fehler beim Speichern: steht über den Knöpfen und damit immer im sichtbaren Bereich */
  error?: string | null;
  /** Letzter Knopf, wenn es nichts abzubrechen gibt, z. B. „Später“ */
  closeLabel?: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const [ask, confirmDialog] = useConfirm();
  const leaveDialog = useLeaveGuard(dirty || guard);

  const close = useCallback(() => {
    // Esc schließt zuerst eine offene Erklärung (InfoTip), nicht gleich die ganze Maske.
    if (busy || box.current?.querySelector(".info-bubble")) {
      return;
    }
    if (!dirty) {
      onClose();
      return;
    }
    ask(
      {
        title: "Eingaben verwerfen?",
        text: "Deine Eingaben sind noch nicht gespeichert und gehen verloren.",
        action: "Verwerfen",
        danger: true,
      },
      () => {
        setLeaveGuard(null);
        onClose();
      },
    );
  }, [ask, busy, dirty, onClose]);
  useModal(box, true, close, heading);

  const showProblems = () =>
    window.setTimeout(() =>
      box.current?.querySelector(".error-summary")?.scrollIntoView?.({ block: "center" }),
    );

  return (
    <>
      {createPortal(
        <div
          className="form-dialog-backdrop"
          onMouseDown={(event) => event.target === event.currentTarget && close()}
        >
          <div
            ref={box}
            className={[
              "form-dialog",
              wide ? "form-dialog-wide" : "",
              narrow ? "form-dialog-narrow" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <div className="form-dialog-head">
              <div>
                <h2 id={titleId} ref={heading} tabIndex={-1}>
                  {title}
                </h2>
                {sub && <p className="small">{sub}</p>}
              </div>
              <IconButton
                icon="schliessen"
                label="Maske schließen"
                title="Maske schließen (Esc)"
                onClick={close}
              />
            </div>
            <form className="form-dialog-form settings-form" onSubmit={onSubmit} noValidate>
              <div className="form-dialog-body">{children}</div>
              {/* Fehlt nach dem Absenden etwas, kommt die Übersicht oben in den sichtbaren Bereich */}
              <div className="form-dialog-foot" onClick={showProblems}>
                {error && (
                  <p role="alert" className="hint-box hint-bad form-dialog-error">
                    {error}
                  </p>
                )}
                {summary && <div className="form-dialog-summary">{summary}</div>}
                <div className="actions">
                  {actions}
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={close}
                  >
                    {closeLabel}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}
      {confirmDialog}
      {leaveDialog}
    </>
  );
}
