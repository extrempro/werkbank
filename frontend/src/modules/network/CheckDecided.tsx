import { formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { PersonName } from "../../components/PersonName";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { changeText, type DnsDecided } from "./checkApi";

/* DNS-Abgleich: was in den letzten 24 Stunden entschieden wurde und ob es danach stimmt. */

const STATES: Record<string, [string, string]> = {
  wartet: ["pill pill-info", "wird geprüft"],
  stimmt: ["pill pill-ok", "geprüft, stimmt"],
  weicht_ab: ["pill pill-bad", "weicht wieder ab"],
  gelassen: ["pill pill-neutral", "bewusst so gelassen"],
};
const STEP = 20;

const stateOf = (item: DnsDecided) => (item.kind === "gelassen" ? "gelassen" : item.state);

export function CheckDecided({
  items,
  canEdit,
  busy,
  onReopen,
}: {
  items: DnsDecided[];
  canEdit: boolean;
  busy: boolean;
  onReopen: (item: DnsDecided) => void;
}) {
  const more = useShowMore(STEP, "");
  if (items.length === 0) {
    return null;
  }
  const count = (state: string) => items.filter((item) => stateOf(item) === state).length;
  const [waiting, fine, off, kept] = [
    count("wartet"),
    count("stimmt"),
    count("weicht_ab"),
    count("gelassen"),
  ];
  const summary = [
    waiting > 0 && `${waiting} ${waiting === 1 ? "wird" : "werden"} geprüft`,
    fine > 0 && `${fine} geprüft, ${fine === 1 ? "stimmt" : "stimmen"}`,
    off > 0 && `${off} ${off === 1 ? "weicht" : "weichen"} wieder ab`,
    kept > 0 && `${kept} bewusst so gelassen`,
  ].filter(Boolean);
  return (
    <details className="budget-more dns-more dns-panel">
      <summary>
        <span role="status">
          {items.length} {items.length === 1 ? "Eintrag" : "Einträge"} in den letzten 24 Stunden
          entschieden: {summary.join(", ")}
        </span>
      </summary>
      <div className="budget-more-body">
        <ul className="dns-decided">
          {items.slice(0, more.limit).map((item) => {
            const [pill, text] = STATES[stateOf(item) ?? "wartet"] ?? ["pill pill-neutral", ""];
            return (
              <li key={`${item.kind}-${item.key}`}>
                <span>
                  <code>{item.fqdn}</code> {item.type}
                </span>
                <span>
                  {item.kind === "gelassen"
                    ? `Grund: ${item.reason}`
                    : item.result
                      ? changeText(item.result)
                      : "Übernommen."}
                </span>
                <span className="small">
                  <PersonName oid={item.by_oid} name={item.by} /> · {formatDateTime(item.at)}
                </span>
                <span className="row-actions">
                  <span className={pill}>{text}</span>
                  {canEdit && item.kind === "gelassen" && (
                    <ConfirmButton
                      className="button button-secondary button-dense"
                      disabled={busy}
                      confirm={{
                        title: "Wieder als offen führen?",
                        text: "Der Eintrag zählt dann wieder als Abweichung.",
                        action: "Wieder öffnen",
                      }}
                      onConfirm={() => onReopen(item)}
                    >
                      Wieder öffnen
                    </ConfirmButton>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <ShowMore
          shown={Math.min(more.limit, items.length)}
          total={items.length}
          onMore={more.more}
        />
      </div>
    </details>
  );
}
