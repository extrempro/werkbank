import { useState } from "react";
import { errorText } from "../../api";
import { setLeaveGuard } from "../../router";

/** Speichern im Fenster: Fehler bleiben darin stehen, danach schließt es ohne Rückfrage. */
export function useSave<T>(onSaved: (result: T) => void, failText: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = (action: Promise<T>) => {
    setBusy(true);
    setError(null);
    action.then(
      (result) => {
        setLeaveGuard(null);
        onSaved(result);
      },
      (problem: unknown) => {
        setError(errorText(problem, failText));
        setBusy(false);
      },
    );
  };
  return { busy, error, save };
}
