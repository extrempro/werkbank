import { useEffect, useState, type RefObject } from "react";

/** Überschrift des Kastens, in dem ein Formular steht (für „Noch nicht gespeichert: …“). */
function sectionTitle(form: HTMLFormElement): string {
  const section = form.closest("section");
  const heading = section?.querySelector("h2, h3");
  return heading?.textContent?.trim() || "Formular";
}

/**
 * Merkt sich auf einer Seite mit mehreren Formularen, welche Eingaben noch nicht gespeichert sind:
 * Eine Eingabe in einem Formular mit Speichern-Knopf macht es „geändert“, Absenden macht es wieder
 * sauber. Formulare ohne Knopf zum Absenden (speichern sofort) zählen nicht.
 * Gibt die Überschriften der Kästen mit ungespeicherten Änderungen zurück.
 */
export function useDirtyForms(container: RefObject<HTMLElement | null>): string[] {
  const [dirty, setDirty] = useState<ReadonlyMap<HTMLFormElement, string>>(new Map());
  useEffect(() => {
    const root = container.current;
    if (!root) {
      return;
    }
    const onEdit = (event: Event) => {
      const target = event.target as HTMLElement | null;
      const form = target?.closest("form");
      if (!form || !root.contains(form) || !form.querySelector('[type="submit"]')) {
        return;
      }
      // Erst nach dem Ereignis merken: Ein Neuzeichnen mitten im Ereignis setzte das Feld auf den
      // alten Wert zurück, bevor React die Eingabe sieht (die Eingabe ginge verloren).
      window.setTimeout(() =>
        setDirty((previous) => {
          if (previous.has(form)) {
            return previous;
          }
          const next = new Map(previous);
          next.set(form, sectionTitle(form));
          return next;
        }),
      );
    };
    const onSubmit = (event: Event) => {
      const form = event.target as HTMLFormElement;
      window.setTimeout(() =>
        setDirty((previous) => {
          if (!previous.has(form)) {
            return previous;
          }
          const next = new Map(previous);
          next.delete(form);
          return next;
        }),
      );
    };
    root.addEventListener("input", onEdit);
    root.addEventListener("change", onEdit);
    root.addEventListener("submit", onSubmit);
    return () => {
      root.removeEventListener("input", onEdit);
      root.removeEventListener("change", onEdit);
      root.removeEventListener("submit", onSubmit);
    };
  }, [container]);
  // Formulare, die nicht mehr auf der Seite stehen, zählen nicht
  return [...dirty.entries()].filter(([form]) => form.isConnected).map(([, title]) => title);
}
