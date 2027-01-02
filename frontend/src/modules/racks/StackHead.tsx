import { Icon } from "../../components/Icon";

/** Kopf eines Stacks oder Clusters in der Liste der Rack-Geräte: Name, Umfang und Master, zuklappbar */
export function StackHead({
  word = "Stack",
  name,
  facts,
  span,
  open,
  onToggle,
  pick,
  whole,
}: {
  word?: "Stack" | "Cluster";
  name: string;
  /** z. B. Umfang, Master und Racks; Leeres fällt weg */
  facts: readonly (string | undefined)[];
  span: number;
  open: boolean;
  onToggle: () => void;
  /** ohne Angabe hat die Liste keine Auswahl */
  pick?: { can: boolean; on: boolean; set: (on: boolean) => void };
  /** Suche oder Filter lassen Mitglieder weg: doch alle zeigen */
  whole?: { on: boolean; set: (on: boolean) => void };
}) {
  return (
    <tr className="stack-head">
      {pick && (
        <td className="col-pick">
          {pick.can && (
            <input
              type="checkbox"
              className="check"
              aria-label={`${word} ${name} auswählen`}
              checked={pick.on}
              onChange={(event) => pick.set(event.target.checked)}
            />
          )}
        </td>
      )}
      <th scope="rowgroup" colSpan={span}>
        <div className="stack-head-line">
          <button type="button" className="group-toggle" aria-expanded={open} onClick={onToggle}>
            <Icon name="stapel" />
            <span className="group-toggle-name">{name}</span>
            <span className="small">{[word, ...facts].filter(Boolean).join(" · ")}</span>
          </button>
          {whole && (
            <button
              type="button"
              className="button button-ghost button-dense"
              aria-label={`${whole.on ? "Nur Treffer zeigen" : `Ganzen ${word} zeigen`}: ${name}`}
              onClick={() => whole.set(!whole.on)}
            >
              {whole.on ? "Nur Treffer zeigen" : `Ganzen ${word} zeigen`}
            </button>
          )}
        </div>
      </th>
    </tr>
  );
}
