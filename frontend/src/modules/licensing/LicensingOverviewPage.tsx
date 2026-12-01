import { useEffect, useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { formatDay } from "../../components/LineChart";
import {
  LICENSING_DEVIATIONS_PATH,
  LICENSING_PACKAGES_PATH,
  LICENSING_POSITIONS_PATH,
} from "../../navigation";
import { fetchOverview, type Overview } from "./api";
import { LicensingHead, LicensingReadOnlyNote } from "./shared";

const count = (value: number | null) => (value === null ? "–" : value.toLocaleString("de-DE"));

/** M365 › Lizenzverwaltung › Übersicht: geplant gegen gekauft je Lizenzart. */
export function LicensingOverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchOverview()
      .then((result) => active && setData(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="page page-wide">
      <LicensingHead
        title="Übersicht"
        sub="Wie viele Lizenzen die Stellen planen, verglichen mit dem, was im Tenant gekauft und zugewiesen ist."
      />
      <LicensingReadOnlyNote />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Übersicht konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && (
        <>
          <dl className="kpis">
            <div className="kpi">
              <dt>Stellen</dt>
              <dd className="kpi-number">{count(data.positions)}</dd>
            </div>
            <div className="kpi">
              <dt>Besetzt</dt>
              <dd className="kpi-number">{count(data.filled)}</dd>
            </div>
            <div className="kpi">
              <dt>Ohne Lizenz geplant</dt>
              <dd className="kpi-number">{count(data.without_license)}</dd>
            </div>
            <div className="kpi">
              <dt>
                Abweichungen <InfoTip term="lizenzen.abgleich" />
              </dt>
              <dd className="kpi-number">
                <Link to={LICENSING_DEVIATIONS_PATH}>{count(data.warnings)}</Link>
              </dd>
              {data.hints > 0 && <dd className="small">dazu {count(data.hints)} Hinweise</dd>}
            </div>
          </dl>

          <section className="panel" aria-labelledby="lz-arten">
            <div className="panel-head">
              <h2 id="lz-arten">Je Lizenzart</h2>
            </div>
            {data.licenses.length === 0 ? (
              <p className="detail-body">
                Es gibt noch keine Pakete. Leg unter{" "}
                <Link to={LICENSING_PACKAGES_PATH}>Pakete</Link> die Lizenzgruppen aus Entra an.
              </p>
            ) : (
              <div
                className="table-wrap card-wrap"
                tabIndex={0}
                role="region"
                aria-label="Lizenzen je Art"
              >
                <table className="table-cards">
                  <caption className="visually-hidden">Geplante und gekaufte Lizenzen</caption>
                  <thead>
                    <tr>
                      <th scope="col">Lizenz</th>
                      <th scope="col">Pakete</th>
                      <th scope="col" className="number">
                        Geplant <InfoTip term="lizenzen.geplant" />
                      </th>
                      <th scope="col" className="number">
                        Gekauft
                      </th>
                      <th scope="col" className="number">
                        Zugewiesen
                      </th>
                      <th scope="col" className="number">
                        Frei nach Plan <InfoTip term="lizenzen.frei-nach-plan" />
                      </th>
                      <th scope="col">Stichtag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.licenses.map((row) => (
                      <tr key={row.sku_id}>
                        <th scope="row">{row.name}</th>
                        <td data-label="Pakete">{row.packages.join(", ")}</td>
                        <td data-label="Geplant" className="number">
                          {count(row.planned)}
                        </td>
                        <td data-label="Gekauft" className="number">
                          {count(row.bought)}
                        </td>
                        <td data-label="Zugewiesen" className="number">
                          {count(row.assigned)}
                        </td>
                        <td data-label="Frei nach Plan" className="number">
                          {row.free_after_plan !== null && row.free_after_plan < 0 ? (
                            <span className="pill pill-bad">
                              {count(row.free_after_plan)} überplant
                            </span>
                          ) : (
                            count(row.free_after_plan)
                          )}
                        </td>
                        <td data-label="Stichtag">
                          {row.next_lifecycle ? formatDay(row.next_lifecycle.slice(0, 10)) : "–"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {data.packages.length > 0 && (
            <section className="panel" aria-labelledby="lz-pakete">
              <div className="panel-head">
                <h2 id="lz-pakete">Je Paket</h2>
              </div>
              <div
                className="table-wrap card-wrap"
                tabIndex={0}
                role="region"
                aria-label="Lizenzen je Paket"
              >
                <table className="table-cards">
                  <caption className="visually-hidden">Geplant und in der Gruppe je Paket</caption>
                  <thead>
                    <tr>
                      <th scope="col">Paket</th>
                      <th scope="col">Lizenz</th>
                      <th scope="col" className="number">
                        Geplant
                      </th>
                      <th scope="col" className="number">
                        In der Gruppe
                      </th>
                      <th scope="col" className="number">
                        Unterschied
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.packages.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">{row.name}</th>
                        <td data-label="Lizenz">{row.sku_name || "–"}</td>
                        <td data-label="Geplant" className="number">
                          {count(row.planned)}
                        </td>
                        <td data-label="In der Gruppe" className="number">
                          {count(row.members)}
                        </td>
                        <td data-label="Unterschied" className="number">
                          {row.members === null
                            ? "–"
                            : row.members === row.planned
                              ? "passt"
                              : `${row.members > row.planned ? "+" : ""}${row.members - row.planned}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="panel" aria-labelledby="lz-kostenstellen">
            <div className="panel-head">
              <h2 id="lz-kostenstellen">Je Kostenstelle und Gruppe</h2>
            </div>
            {data.cost_centers.length === 0 ? (
              <p className="detail-body">
                Es gibt noch keine Stellen. Leg sie unter{" "}
                <Link to={LICENSING_POSITIONS_PATH}>Stellen</Link> an.
              </p>
            ) : (
              <div
                className="table-wrap card-wrap"
                tabIndex={0}
                role="region"
                aria-label="Lizenzen je Kostenstelle"
              >
                <table className="table-cards">
                  <caption className="visually-hidden">
                    Geplante Lizenzen je Kostenstelle und Gruppe
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Kostenstelle</th>
                      {data.groups.map((group) => (
                        <th key={group} scope="col">
                          {group === "-" ? "ohne Gruppe" : group}
                        </th>
                      ))}
                      <th scope="col" className="number">
                        Stellen
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.cost_centers.map((row) => (
                      <tr key={row.cost_center}>
                        <th scope="row">{row.cost_center}</th>
                        {data.groups.map((group) => {
                          const cell = row.counts[group] ?? {};
                          const parts = data.license_names
                            .filter((name) => cell[name])
                            .map((name) => `${cell[name]} × ${name}`);
                          return (
                            <td key={group} data-label={group === "-" ? "ohne Gruppe" : group}>
                              {parts.length ? parts.join(", ") : "–"}
                            </td>
                          );
                        })}
                        <td data-label="Stellen" className="number">
                          {count(row.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
