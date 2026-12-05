import { useEffect, type ReactNode } from "react";
import { setLeaveGuard } from "../router";
import { useConfirm } from "./ConfirmDialog";

/**
 * Fragt vor dem Verlassen der Seite, solange `dirty` gilt (design.md, „Bestätigen“): beim
 * Wechsel innerhalb der Werkbank, bei Zurück und Vor mit dem Bestätigungsdialog, beim Schließen
 * oder Neuladen mit der Rückfrage des Browsers. Gibt den Dialog zurück, den die Seite rendert.
 */
export function useLeaveGuard(
  dirty: boolean,
  text = "Deine Änderungen sind noch nicht gespeichert und gehen verloren.",
): ReactNode {
  const [ask, dialog] = useConfirm();
  useEffect(() => {
    if (!dirty) return;
    setLeaveGuard((proceed) =>
      ask({ title: "Seite verlassen?", text, action: "Verlassen" }, () => {
        setLeaveGuard(null);
        proceed();
      }),
    );
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirty, text, ask]);
  return dialog;
}
