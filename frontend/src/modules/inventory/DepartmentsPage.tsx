import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { DeptTag } from "../../components/DeptTag";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import { INVENTORY_MASTER_PATH, INVENTORY_POSITIONS_PATH } from "../../navigation";
import { KindList } from "./DeviceRows";
import { INVENTORY_EDITOR_ROLE } from "./api";
import {
  departmentPath,
  dutyList,
  dutyText,
  fetchDepartments,
  filteredList,
  type DepartmentList,
  type DepartmentRow,
} from "./departmentsApi";

function Row({ row }: { row: DepartmentRow }) {
  return (
    <tr {...rowLink({ href: departmentPath(row.id) })}>
      <th scope="row">
        <Link className="dept-link" to={departmentPath(row.id)}>
          <DeptTag department={row} />
        </Link>
      </th>
      <td data-label="Stellen">
        {row.positions}
        {row.vacant > 0 && <span className="fg-sub">{row.vacant} unbesetzt</span>}
      </td>
      <td data-label="Arbeitsplätze">
        {row.workplaces}
        {row.pool > 0 && <span className="fg-sub">dazu {row.pool} im Pool</span>}
      </td>
      <td data-label="Nutzt diese Geräte">
        <KindList kinds={row.kinds} />
      </td>
      <td data-label="Zuständig für">
        {row.duties.length > 0 ? (
          <span className="dept-duties">
            {row.duties.map((duty) => (
              <span key={duty.key}>{dutyText(duty)}</span>
            ))}
          </span>
        ) : (
          <span className="fg-sub">nichts eingetragen</span>
        )}
      </td>
    </tr>
  );
}

/** Was keiner Abteilung zugeordnet ist, mit dem Weg in die passende Liste */
function Without({ data }: { data: DepartmentList }) {
  const { positions_without: positions, duties_without: duties } = data;
  if (positions === 0 && duties.length === 0) {
    return null;
  }
  return (
    <div className="dept-without">
      <DeptTag department={null} none="ohne Abteilung" />
      <span className="dept-duties">
        {positions > 0 && (
          <Link to={filteredList(INVENTORY_POSITIONS_PATH, "ohne")}>
            {positions === 1 ? "1 Stelle" : `${positions} Stellen`}
          </Link>
        )}
        {duties.map((duty) => {
          const list = dutyList(duty.key, "ohne");
          return list ? (
            <Link key={duty.key} to={list}>
              {dutyText(duty)}
            </Link>
          ) : (
            <span key={duty.key}>{dutyText(duty)}</span>
          );
        })}
      </span>
      <span className="fg-sub">Das zählt in keiner Zeile mit.</span>
    </div>
  );
}

/** IT-Bestand › Abteilungen: je Abteilung, was sie nutzt und wofür sie zuständig ist. */
export function DepartmentsPage({ roles }: { roles: readonly string[] }) {
  const [data, setData] = useState<DepartmentList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchDepartments().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Abteilungen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Abteilungen</h1>
          <p className="page-sub">
            Was eine Abteilung nutzt und wofür sie zuständig ist{" "}
            <InfoTip term="bestand.abteilungen" />
          </p>
        </div>
        {roles.includes(INVENTORY_EDITOR_ROLE) && (
          <Link to={INVENTORY_MASTER_PATH} className="button button-secondary">
            In den Stammdaten verwalten
          </Link>
        )}
      </header>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && (
        <section aria-label="Alle Abteilungen">
          {data.items.length > 0 && (
            <div className="list-head">
              <p className="small">
                {data.items.length === 1 ? "1 Abteilung" : `${data.items.length} Abteilungen`}
              </p>
            </div>
          )}
          {data.items.length === 0 ? (
            <p className="empty">
              Noch keine Abteilung. Abteilungen legst du unter{" "}
              <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> an.
            </p>
          ) : (
            <div
              className="table-wrap card-wrap table-sticky"
              role="region"
              aria-label="Liste der Abteilungen"
              tabIndex={0}
            >
              <table className="table-cards dept-table">
                <caption className="visually-hidden">Abteilungen im IT-Bestand</caption>
                <thead>
                  <tr>
                    <th scope="col">Abteilung</th>
                    <th scope="col">Stellen</th>
                    <th scope="col">Arbeitsplätze</th>
                    <th scope="col">Nutzt diese Geräte</th>
                    <th scope="col">Zuständig für</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <Row key={row.id} row={row} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Without data={data} />
        </section>
      )}
    </div>
  );
}
