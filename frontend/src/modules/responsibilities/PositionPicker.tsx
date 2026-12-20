import { useCallback } from "react";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { PersonName } from "../../components/PersonName";
import { searchPositions, type PositionChoice } from "./api";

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
}: {
  value: PositionItem | null;
  onChange: (item: PositionItem | null) => void;
  label?: string;
  error?: string | null;
  autoFocus?: boolean;
}) {
  const find = useCallback(
    (query: string) =>
      searchPositions(query.trim()).then((found) => ({
        items: found.map(positionItem),
        total: found.length,
      })),
    [],
  );
  return (
    <ComboField<PositionItem>
      label={label}
      hint="Nummer, Bezeichnung oder Person"
      required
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
