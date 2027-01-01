import { useEffect, useState } from "react";
import { formatDateTime } from "../../api";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { fetchIpHistory, type IpHistory } from "./ipsApi";

const ACTIONS: Record<IpHistory["action"], string> = {
  eingetragen: "Eingetragen",
  geaendert: "Geändert",
  freigegeben: "Freigegeben",
};
/** Die neuesten sofort, der Rest auf Knopfdruck */
const RECENT = 3;

/** Verlauf einer Adresse, auch über Freigeben und neues Eintragen hinweg. Neu laden über `key`. */
export function AddressHistory({ address }: { address: string }) {
  const [rows, setRows] = useState<IpHistory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let active = true;
    fetchIpHistory(address).then(
      (found) => active && setRows(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [address]);
  const rest = all ? 0 : Math.max((rows?.length ?? 0) - RECENT, 0);
  return (
    <section aria-labelledby="adresse-verlauf">
      <h3 id="adresse-verlauf">Verlauf</h3>
      {failed && <p className="small">Der Verlauf konnte nicht geladen werden.</p>}
      {!failed && rows === null && <Loading />}
      {rows?.length === 0 && <p className="small budget-muted">Noch kein Eintrag.</p>}
      {rows !== null && rows.length > 0 && (
        <ol className="addr-history">
          {(all ? rows : rows.slice(0, RECENT)).map((row, index) => (
            <li key={`${row.at}-${index}`}>
              <div className="addr-way-line">
                <strong>{ACTIONS[row.action]}</strong>
                {row.by && <PersonName name={row.by} oid={row.by_oid} />}
                <span className="small budget-muted">{formatDateTime(row.at)}</span>
              </div>
              {row.action === "geaendert" &&
                row.changes.map((change) => (
                  <div key={change.feld} className="small addr-way-line">
                    <span className="budget-muted">{change.feld}</span>
                    <span className="dns-wrap">{change.vorher || "leer"}</span>
                    <Icon name="pfeil-rechts" small />
                    <span className="visually-hidden">jetzt</span>
                    <span className="dns-wrap">{change.nachher || "leer"}</span>
                  </div>
                ))}
            </li>
          ))}
        </ol>
      )}
      {rest > 0 && (
        <div>
          <button
            type="button"
            className="button button-ghost button-dense"
            onClick={() => setAll(true)}
          >
            Weitere {rest} zeigen
          </button>
        </div>
      )}
    </section>
  );
}
