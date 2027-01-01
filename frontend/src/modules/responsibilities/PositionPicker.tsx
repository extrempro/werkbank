import { useCallback } from "react";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { PersonName } from "../../components/PersonName";
import { searchPositions, type PositionChoice, type PositionRef } from "./api";

export interface PositionItem extends ComboItem {
  position: PositionChoice;
}

export function positionItem(position: PositionChoice): PositionItem {
  return {
    id: position.id,
    label: `${position.number} ${position.name}`,
    detail: position.person || "unbesetzt",
    position,
  };
}

/** Schon eingetragene Stelle als gewählter Wert */
export function refItem(ref: PositionRef | null): PositionItem | null {
  return (
    ref && {
      id: ref.id,
      label: ref.label,
      detail: ref.person || "unbesetzt",
      position: { id: ref.id, number: "", name: ref.label, person: ref.person, oid: ref.oid },
    }
  );
}

/**
 * Stelle aus dem Stellenplan wählen (Suche nach Nummer, Bezeichnung und Person). Zuständig ist
 * dann, wer die Stelle gerade besetzt.
 */
export function PositionPicker({
  value,
  onChange,
  label = "Stelle",
  error = null,
  autoFocus = false,
  required = true,
  hint = "Nummer, Bezeichnung oder Person",
  search = searchPositions,
}: {
  value: PositionItem | null;
  onChange: (item: PositionItem | null) => void;
  label?: string;
  error?: string | null;
  autoFocus?: boolean;
  required?: boolean;
  hint?: string;
  /** Suche des Moduls; jedes prüft dort seine eigenen Rechte */
  search?: (query: string) => Promise<PositionChoice[]>;
}) {
  const find = useCallback(
    (query: string) =>
      search(query.trim()).then((found) => ({
        items: found.map(positionItem),
        total: found.length,
      })),
    [search],
  );
  return (
    <ComboField<PositionItem>
      label={label}
      hint={hint}
      required={required}
      minLength={2}
      placeholder="Nummer, Bezeichnung oder Person"
      search={find}
      error={error}
      autoFocus={autoFocus}
      nothingFound={(query) => `Keine Stelle gefunden für „${query}“.`}
      value={value}
      onChange={onChange}
      renderItem={(item) => (
        <span className="zk-position-item">
          <span>{item.label}</span>
          <span className="small budget-muted">
            {item.position.person ? (
              <PersonName
                oid={item.position.oid}
                name={item.position.person}
                link={false}
                size="small"
              />
            ) : (
              "unbesetzt"
            )}
          </span>
        </span>
      )}
    />
  );
}
