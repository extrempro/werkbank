import { Icon } from "../../components/Icon";

/** Was der Block zeigt: den ganzen Stack, nur Treffer oder nur, was zur Gruppe gehört */
export type StackPart = "ganz" | "treffer" | "gruppe";

const partText = (part: StackPart, here: number, count: number) =>
  part === "ganz"
    ? `${count} ${count === 1 ? "Switch" : "Switches"}`
    : part === "gruppe"
      ? `${here} von ${count} hier`
      : `${here} von ${count} ${here === 1 ? "passt" : "passen"}`;

/** Kopf eines Stacks in der Liste der Rack-Geräte: Name, Umfang und Master, zuklappbar */
export function StackHead({
  name,
  part,
  here,
  count,
  facts,
  span,
  open,
  onToggle,
  pick,
  whole,
}: {
  name: string;
  part: StackPart;
  here: number;
  count: number;
  facts: string;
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
              aria-label={`Stack ${name} auswählen`}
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
            <span className="small">
              {["Stack", partText(part, here, count), facts].filter(Boolean).join(" · ")}
            </span>
          </button>
          {whole && (
            <button
              type="button"
              className="button button-ghost button-dense"
              aria-label={`${whole.on ? "Nur Treffer zeigen" : "Ganzen Stack zeigen"}: ${name}`}
              onClick={() => whole.set(!whole.on)}
            >
              {whole.on ? "Nur Treffer zeigen" : "Ganzen Stack zeigen"}
            </button>
          )}
        </div>
      </th>
    </tr>
  );
}
