import { useId, useState, type ReactNode } from "react";
import { PHONE_QUERY, useMediaQuery } from "./FilterBar";
import { Icon } from "./Icon";

export interface TodoGroupItem {
  /** Schlüssel des Grundes, steht als Filter in der Adresse */
  reason: string;
  /** z. B. „Rückgabe überfällig“ */
  label: string;
  /** Eine Zeile dazu, z. B. seit wann der älteste Fall offen ist */
  note?: ReactNode;
  count: number;
  /** Nur ein Fall: Der Knopf führt gleich dorthin, statt die Liste zu filtern */
  open?: () => void;
}

const SHOWN = 5;
const SHOWN_PHONE = 2;

/**
 * „N Geräte zu klären“ über langen Listen (design.md, „Zu klären über der Liste“): gleiche Gründe
 * stehen in einer Zeile, der Knopf filtert die Liste darunter. Für einzelne Punkte mit eigener
 * Beschreibung gibt es `TodoPanel`. Ohne offene Punkte steht hier nichts.
 */
export function TodoGroups({
  total,
  noun,
  groups,
  reason,
  onReason,
  listId,
  hint,
}: {
  total: number;
  /** Einzahl und Mehrzahl, z. B. ["Gerät", "Geräte"] */
  noun: readonly [string, string];
  groups: readonly TodoGroupItem[];
  /** Gewählter Grund, leer = keiner */
  reason: string;
  onReason: (next: string) => void;
  /** Kennung der Überschrift oder des Kopfs der Liste; am Handy springt die Seite dorthin */
  listId: string;
  /** Steht darunter, wenn ein Eintrag aus mehreren Gründen zählt */
  hint?: string;
}) {
  const [all, setAll] = useState(false);
  const id = useId();
  const phone = useMediaQuery(PHONE_QUERY);
  const limit = phone ? SHOWN_PHONE : SHOWN;
  if (total === 0 || groups.length === 0) {
    return null;
  }
  const choose = (next: string) => {
    onReason(next);
    if (phone && next) {
      const head = document.getElementById(listId);
      (head?.closest("section") ?? head)?.scrollIntoView({ block: "start" });
    }
  };
  const several = groups.reduce((sum, group) => sum + group.count, 0) > total;
  return (
    <section className="todo-panel" aria-labelledby={id}>
      <h2 id={id}>
        <Icon name="warnung" />
        {total.toLocaleString("de")} {noun[total === 1 ? 0 : 1]} zu klären
      </h2>
      <ul>
        {(all ? groups : groups.slice(0, limit)).map((group) => {
          const on = reason === group.reason;
          return (
            <li key={group.reason} className="todo-group">
              <span>
                <strong>{group.label}</strong>
                {group.note && <span className="todo-group-note">{group.note}</span>}
              </span>
              {group.open ? (
                <button
                  type="button"
                  className="button button-secondary button-dense"
                  aria-label={`Ansehen, ${group.label}`}
                  onClick={group.open}
                >
                  Ansehen
                </button>
              ) : (
                <button
                  type="button"
                  className="button button-secondary button-dense"
                  aria-pressed={on}
                  aria-label={
                    on
                      ? `Wieder alle zeigen, ${group.label}`
                      : `${group.count} zeigen, ${group.label}`
                  }
                  onClick={() => choose(on ? "" : group.reason)}
                >
                  {on ? "Alle zeigen" : `${group.count.toLocaleString("de")} zeigen`}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {several && hint && <p className="small">{hint}</p>}
      {groups.length > limit && (
        <button
          type="button"
          className="button button-ghost button-dense"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Weniger zeigen" : `Alle ${groups.length} Gründe zeigen`}
        </button>
      )}
    </section>
  );
}

/** Über der gefilterten Liste: warum hier weniger steht, und wie man es aufhebt. */
export function ReasonNote({
  groups,
  reason,
  onClear,
}: {
  groups: readonly TodoGroupItem[];
  reason: string;
  onClear: () => void;
}) {
  // Am PC steht „Filter aufheben“ schon in der Filterzeile direkt darüber
  const phone = useMediaQuery(PHONE_QUERY);
  if (!reason) {
    return null;
  }
  const group = groups.find((entry) => entry.reason === reason);
  return (
    <div className="reason-note">
      <Icon name="suche" />
      <p role="status">
        {group ? (
          <>
            Gefiltert: <strong>{group.label}</strong>
          </>
        ) : (
          "Hier ist alles geklärt."
        )}
      </p>
      {phone && (
        <button type="button" className="button button-secondary button-dense" onClick={onClear}>
          Filter aufheben
        </button>
      )}
    </div>
  );
}
