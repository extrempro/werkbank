/**
 * Pool-Arbeitsplätze an Stelle und Arbeitsplatz (nur Anzeige, keine feste Zuordnung).
 *
 * Eine Stelle kann die Pool-Arbeitsplätze ihrer Abteilung nutzen; der Pool-Arbeitsplatz nennt
 * umgekehrt die Stellen seiner Abteilung. Beides ergibt sich allein aus der Abteilung.
 */
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { positionPath, workplacePath, type PoolWorkplace, type PositionBrief } from "./api";

const STEP = 20;

function equipmentText(entry: PoolWorkplace): string {
  if (entry.complete === null) {
    return "ohne Vorlage";
  }
  if (entry.complete) {
    return "vollständig";
  }
  return `${entry.missing} ${entry.missing === 1 ? "Teil fehlt" : "Teile fehlen"}`;
}

/** Stelle › Arbeitsplätze: die Pool-Arbeitsplätze der Abteilung. */
export function PositionPoolPanel({
  department,
  pool,
  positions,
}: {
  department: string;
  pool: PoolWorkplace[];
  positions: number;
}) {
  if (pool.length === 0) {
    return null;
  }
  return (
    <section className="panel" aria-labelledby="stelle-pool">
      <div className="panel-head">
        <h2 id="stelle-pool">
          Pool der Abteilung ({pool.length}) <InfoTip term="bestand.pool-stelle" />
        </h2>
        <p className="small">
          {positions} {positions === 1 ? "Stelle" : "Stellen"} der Abteilung {department} teilen
          sich {pool.length} {pool.length === 1 ? "Pool-Arbeitsplatz" : "Pool-Arbeitsplätze"}
        </p>
      </div>
      <div className="detail-body">
        <p className="small">
          Diese Arbeitsplätze gehören keiner Stelle fest. Die Stelle kann sie nutzen, etwa an Tagen
          ohne eigenen Platz.
        </p>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Arbeitsplatz</th>
                <th scope="col">Zweck</th>
                <th scope="col">Ort</th>
                <th scope="col">Ausstattung</th>
              </tr>
            </thead>
            <tbody>
              {pool.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <Link to={workplacePath(entry.id)}>{entry.number}</Link>
                  </th>
                  <td data-label="Zweck">{entry.purpose ?? "–"}</td>
                  <td data-label="Ort">{entry.place ?? "ohne Raum"}</td>
                  <td data-label="Ausstattung">
                    <span
                      className={
                        entry.complete === false
                          ? "pill pill-todo"
                          : entry.complete
                            ? "pill pill-ok"
                            : "pill pill-neutral"
                      }
                    >
                      {equipmentText(entry)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** Pool-Arbeitsplatz: die Stellen seiner Abteilung, die ihn nutzen können. */
export function WorkplacePoolPositions({
  department,
  positions,
}: {
  department: string | null;
  positions: PositionBrief[];
}) {
  const paging = useShowMore(STEP, String(positions.length));
  return (
    <section className="panel" aria-labelledby="platz-pool">
      <div className="panel-head">
        <h2 id="platz-pool">
          Wer ihn nutzen kann ({positions.length}) <InfoTip term="bestand.pool-stelle" />
        </h2>
        {department && <p className="small">alle Stellen der Abteilung {department}</p>}
      </div>
      <div className="detail-body">
        {!department ? (
          <p className="empty">
            Ohne Abteilung steht der Pool-Arbeitsplatz bei keiner Stelle als möglicher Platz.
          </p>
        ) : positions.length === 0 ? (
          <p className="empty">Die Abteilung hat noch keine Stellen.</p>
        ) : (
          <ul className="link-list">
            {positions.slice(0, paging.limit).map((entry) => (
              <li key={entry.id}>
                <Link to={positionPath(entry.id)}>{entry.name}</Link>
                <span className="small">
                  {entry.number} · {entry.person_name || "frei"}
                </span>
              </li>
            ))}
          </ul>
        )}
        <ShowMore
          shown={Math.min(paging.limit, positions.length)}
          total={positions.length}
          onMore={paging.more}
          onAll={paging.all}
        />
      </div>
    </section>
  );
}
