import { useEffect, useState } from "react";
import { formatDateTime } from "../../api";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import type { NetHistory } from "./subnetsApi";

const ACTIONS: Record<string, string> = {
  angelegt: "angelegt",
  eingetragen: "vergeben",
  geaendert: "geändert",
  freigegeben: "freigegeben",
};

/** Verlauf eines Netzes, einer Adresse, eines Racks oder Geräts. */
export function HistoryList({ load, id }: { load: () => Promise<NetHistory[]>; id: string }) {
  const [rows, setRows] = useState<NetHistory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [start] = useState(() => load);
  useEffect(() => {
    let active = true;
    start().then(
      (found) => active && setRows(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [start]);
  return (
    <section className="ip-history" aria-labelledby={id}>
      <h3 id={id}>Verlauf</h3>
      {failed && <p className="small">Der Verlauf konnte nicht geladen werden.</p>}
      {!failed && rows === null && <Loading />}
      {rows !== null && rows.length === 0 && <p className="small">Noch kein Eintrag.</p>}
      {rows !== null && rows.length > 0 && (
        <ol className="ip-history-list">
          {rows.map((row, index) => (
            <li key={`${row.at}-${index}`}>
              <div>
                <strong>{ACTIONS[row.action] ?? row.action}</strong>{" "}
                <span className="small budget-muted">{formatDateTime(row.at)}</span>
              </div>
              {row.by && <PersonName name={row.by} oid={row.by_oid} />}
              {row.action === "geaendert" &&
                row.changes.map((change) => (
                  <div key={change.feld} className="small">
                    {change.feld}: {change.vorher || "leer"}, jetzt {change.nachher || "leer"}
                  </div>
                ))}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
