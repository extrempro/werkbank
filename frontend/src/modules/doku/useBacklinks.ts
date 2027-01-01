import { useEffect, useState } from "react";
import { fetchBacklinks, type Backlink, type RefKind } from "./api";

/** Doku-Seiten, die auf ein Objekt verweisen; `null`: wird geladen oder kein Zugang zur Doku. */
export function useBacklinks(kind: RefKind, id: string): readonly Backlink[] | null {
  const [state, setState] = useState<{ key: string; pages: Backlink[] } | null>(null);
  const key = `${kind}:${id}`;
  useEffect(() => {
    let active = true;
    fetchBacklinks(kind, id).then(
      // Nur eine Liste ist eine Antwort; alles andere wie „kein Zugang“ behandeln
      (pages) => active && setState(Array.isArray(pages) ? { key, pages } : null),
      () => active && setState(null),
    );
    return () => {
      active = false;
    };
  }, [kind, id, key]);
  return state?.key === key ? state.pages : null;
}
