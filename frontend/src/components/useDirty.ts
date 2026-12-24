import { useState } from "react";

/** Ob sich die Eingaben einer Maske seit dem Öffnen geändert haben (`dirty` am FormDialog). */
export function useDirty(content: unknown): boolean {
  const now = JSON.stringify(content);
  const [first] = useState(now);
  return now !== first;
}
