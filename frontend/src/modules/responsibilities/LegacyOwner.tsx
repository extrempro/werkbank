/**
 * Hinweis an der Auswahl der Stelle: Vor 0.486.0 stand hier eine Person oder ein freier Text. Das
 * bleibt stehen, bis jemand eine Stelle wählt oder es entfernt.
 */
export function LegacyOwner({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <div className="hint-box">
      <p>
        Bisher eingetragen: {name}. Das bleibt so, bis du oben eine Stelle wählst oder es entfernst.
      </p>
      <div className="actions">
        <button type="button" className="button button-secondary" onClick={onRemove}>
          Bisherigen Eintrag entfernen
        </button>
      </div>
    </div>
  );
}
