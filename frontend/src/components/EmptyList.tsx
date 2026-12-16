import type { ReactNode } from "react";

interface EmptyListProps {
  /** Mehrzahl des Gegenstands, z. B. „Geräte“. */
  noun: string;
  /** Gesetzt, wenn etwas gefiltert ist: dann „für diese Auswahl“ und „Filter aufheben“. */
  onReset?: () => void;
  /** Nächster Schritt, wenn es noch gar nichts gibt, z. B. der Knopf „Gerät erfassen“. */
  action?: ReactNode;
  /** Text ohne Filter, Vorgabe „Noch keine {noun}.“ */
  emptyText?: string;
}

/**
 * Leere Liste mit nächstem Schritt: Mit Filter „Keine … für diese Auswahl“ und „Filter aufheben“,
 * ohne Filter „Noch keine …“ und, wo es passt, die Aktion zum Anlegen.
 */
export function EmptyList({ noun, onReset, action, emptyText }: EmptyListProps) {
  if (onReset) {
    return (
      <div className="empty-list" role="status">
        <p>Keine {noun} für diese Auswahl.</p>
        <button type="button" className="button button-secondary button-dense" onClick={onReset}>
          Filter aufheben
        </button>
      </div>
    );
  }
  return (
    <div className="empty-list" role="status">
      <p>{emptyText ?? `Noch keine ${noun}.`}</p>
      {action}
    </div>
  );
}
