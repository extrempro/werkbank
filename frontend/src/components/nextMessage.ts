import { useEffect, useState } from "react";
import type { FeedbackMessage } from "./Feedback";

/** Rückmeldung für die nächste Seite, z. B. „ist gelöscht“ nach dem Sprung zur Liste. */
let pending: FeedbackMessage | null = null;

export function leaveMessage(text: string, kind: FeedbackMessage["kind"] = "status") {
  pending = { kind, text };
}

/** Meldung der Seite; beginnt mit der hinterlassenen, falls es eine gibt. */
export function usePageMessage() {
  const state = useState<FeedbackMessage | null>(() => pending);
  useEffect(() => {
    pending = null;
  }, []);
  return state;
}
