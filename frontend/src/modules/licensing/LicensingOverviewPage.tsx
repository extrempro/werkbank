import { Fragment, useEffect, useRef, useState } from "react";
import { formatDateTime } from "../../api";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { formatDay } from "../../components/LineChart";
import { Link } from "../../components/Link";
import {
  LICENSES_PATH,
  LICENSING_ACCOUNTS_PATH,
  LICENSING_DEVIATIONS_PATH,
  LICENSING_PACKAGES_PATH,
  LICENSING_POSITIONS_PATH,
} from "../../navigation";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { UsageBar } from "../software/parts";
import { fetchLicense, type LicenseDetail } from "../tenant/api";
import { fetchOverview, type LicensePackage, type LicenseSum, type Overview } from "./api";
import { LicensingHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";

const count = (value: number | null) => (value === null ? "–" : value.toLocaleString("de-DE"));

/** So weit zurück reicht der Verlauf im Blatt, und so viele Monate zeigt er. */
const HISTORY_DAYS = 365;
const HISTORY_MONTHS = 6;

function lifecycle(row: LicenseSum): string {
  return row.next_lifecycle ? formatDay(row.next_lifecycle.slice(0, 10)) : "–";
}

function FreeAfterPlan({ value }: { value: number | null }) {
  if (value === null) {
    return "–";
  }
  if (value < 0) {
    return <span className="pill pill-bad">{count(-value)} zu wenig</span>;
  }
  return value === 0 ? <span className="pill pill-todo">0</span> : count(value);
}

/** Die Pakete, die irgendwo geplant sind: Spalten der Tabelle je Abteilung. */
function plannedPackages(data: Overview): LicensePackage[] {
  return data.licenses
    .flatMap((row) => row.packages)
    .filter((pack) => data.departments.some((dept) => (dept.counts[pack.id] ?? 0) > 0));
}

/** M365 › Lizenzverwaltung › Übersicht: Reichen die gekauften Lizenzen für das Geplante? */
export function LicensingOverviewPage() {
  const canEdit = useCanEditLicensing();
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const selected = useSearchParam("auswahl");

  useEffect(() => {
    let active = true;
    fetchOverview()
      .then((result) => active && setData(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const open = (sku: string) => replaceParams({ auswahl: sku });
  const toggle = (sku: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(sku)) {
        next.add(sku);
      }
      return next;
    });
  const licenses = data?.licenses ?? [];
  const index = selected === "" ? -1 : licenses.findIndex((row) => row.sku_id === selected);
  const current = licenses[index];
  const step = (offset: number) => {
    const next = licenses[index + offset];
    return next ? () => open(next.sku_id) : null;
  };
  const columns = data ? plannedPackages(data) : [];

  return (
    <div className="page page-wide">
      <LicensingHead
        title="Übersicht"
        sub="Reichen die gekauften Lizenzen für das, was geplant ist?"
        actions={
          <Link to={LICENSES_PATH} className="button button-secondary">
            Alle gekauften Lizenzen
          </Link>
        }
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
              <dt>Zu klären</dt>
              <dd className="kpi-number">
                <Link to={LICENSING_DEVIATIONS_PATH}>{count(data.todo)}</Link>
              </dd>
            </div>
            <div className="kpi">
              <dt>Stellen besetzt</dt>
              <dd className="kpi-number">
                {count(data.filled)} von {count(data.positions)}
              </dd>
            </div>
            <div className="kpi">
              <dt>Ohne Lizenz geplant</dt>
              <dd className="kpi-number">{count(data.without_license)}</dd>
            </div>
          </dl>
          <p className="small">
            {data.fetched_at
              ? `Abgleich mit Entra: ${formatDateTime(data.fetched_at)}`
              : "Die Lizenzgruppen wurden noch nicht gelesen."}
          </p>

          <section className="panel" aria-labelledby="lz-arten">
            <div className="panel-head">
              <h2 id="lz-arten">Je Lizenz</h2>
            </div>
            {licenses.length === 0 ? (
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
                    {licenses.map((row) => {
                      const isOpen = expanded.has(row.sku_id);
                      const noPackage = row.packages.length === 0;
                      return (
                        <Fragment key={row.sku_id}>
                          <tr>
                            <th scope="row">
                              <span className="lz-license">
                                {noPackage ? (
                                  <span className="lz-expand" aria-hidden="true" />
                                ) : (
                                  <button
                                    type="button"
                                    className="lz-expand"
                                    aria-expanded={isOpen}
                                    aria-label={`Pakete von ${row.name}`}
                                    onClick={() => toggle(row.sku_id)}
                                  >
                                    <Icon name={isOpen ? "pfeil-unten" : "pfeil-rechts"} small />
                                  </button>
                                )}
                                <span>
                                  <button
                                    type="button"
                                    className="button-link link-title row-title"
                                    onClick={() => open(row.sku_id)}
                                  >
                                    {row.name}
                                  </button>
                                  {noPackage && (
                                    <span className="fg-sub">gekauft, aber noch kein Paket</span>
                                  )}
                                </span>
                              </span>
                            </th>
                            <td data-label="Geplant" className="number">
                              {noPackage ? "–" : count(row.planned)}
                            </td>
                            <td data-label="Gekauft" className="number">
                              {count(row.bought)}
                            </td>
                            <td data-label="Zugewiesen" className="number">
                              {count(row.assigned)}
                            </td>
                            <td data-label="Frei nach Plan" className="number">
                              {!noPackage ? (
                                <FreeAfterPlan value={row.free_after_plan} />
                              ) : canEdit ? (
                                <Link to={LICENSING_PACKAGES_PATH}>Paket anlegen</Link>
                              ) : (
                                "–"
                              )}
                            </td>
                            <td data-label="Stichtag">{lifecycle(row)}</td>
                          </tr>
                          {isOpen &&
                            row.packages.map((pack) => (
                              <tr key={pack.id} className="lz-package-row">
                                <th scope="row">
                                  {pack.name}
                                  <span className="fg-sub">Gruppe {pack.group_name || "–"}</span>
                                </th>
                                <td data-label="Geplant" className="number">
                                  {count(pack.planned)}
                                </td>
                                <td data-label="Gekauft" className="number">
                                  –
                                </td>
                                <td data-label="In der Gruppe" className="number">
                                  {count(pack.members)}
                                </td>
                                <td data-label="Frei nach Plan" className="number">
                                  –
                                </td>
                                <td data-label="Stichtag">–</td>
                              </tr>
                            ))}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {columns.length > 0 && (
            <details className="more panel lz-departments">
              <summary>Geplante Lizenzen je Abteilung</summary>
              <div
                className="table-wrap card-wrap"
                tabIndex={0}
                role="region"
                aria-label="Lizenzen je Abteilung"
              >
                <table className="table-cards">
                  <caption className="visually-hidden">Geplante Lizenzen je Abteilung</caption>
                  <thead>
                    <tr>
                      <th scope="col">Abteilung</th>
                      {columns.map((pack) => (
                        <th key={pack.id} scope="col" className="number">
                          {pack.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.departments.map((row) => (
                      <tr key={row.department || "konten"}>
                        <th scope="row">
                          {row.department || (
                            <Link to={LICENSING_ACCOUNTS_PATH}>Konten ohne Stelle</Link>
                          )}
                        </th>
                        {columns.map((pack) => (
                          <td key={pack.id} data-label={pack.name} className="number">
                            {row.counts[pack.id] ? count(row.counts[pack.id] ?? null) : "–"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
      {data && data.positions === 0 && (
        <p className="panel panel-empty">
          Es gibt noch keine Stellen. Leg sie unter{" "}
          <Link to={LICENSING_POSITIONS_PATH}>Stellen</Link> an.
        </p>
      )}
      {current && (
        <LicenseSheet
          key={current.sku_id}
          row={current}
          paging={{
            position: index + 1,
            total: licenses.length,
            onPrev: step(-1),
            onNext: step(1),
          }}
          onClose={() => open("")}
        />
      )}
    </div>
  );
}

interface MonthStand {
  month: string;
  total: number;
  consumed: number;
}

/** Letzter bekannter Stand je Monat, der jüngste Monat zuletzt. */
export function monthlyStands(samples: LicenseDetail["samples"]): MonthStand[] {
  const months = new Map<string, MonthStand>();
  for (const sample of samples) {
    const month = sample.day.slice(0, 7);
    months.set(month, { month, total: sample.total, consumed: sample.consumed });
  }
  return [...months.values()].slice(-HISTORY_MONTHS);
}

function monthLabel(month: string): string {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString("de-DE", {
    month: "short",
    year: "numeric",
  });
}

function LicenseHistory({ id }: { id: number }) {
  const [state, setState] = useState<MonthStand[] | "fehler" | null>(null);
  useEffect(() => {
    let active = true;
    fetchLicense(id, HISTORY_DAYS).then(
      (detail) => active && setState(monthlyStands(detail.samples)),
      () => active && setState("fehler"),
    );
    return () => {
      active = false;
    };
  }, [id]);
  if (state === null) {
    return <p role="status">Wird geladen …</p>;
  }
  if (state === "fehler") {
    return <p role="alert">Der Verlauf ließ sich nicht laden.</p>;
  }
  if (state.length === 0) {
    return <p className="small">Noch kein Verlauf vorhanden.</p>;
  }
  return (
    <>
      <ul className="lz-months">
        {state.map((stand) => (
          <li key={stand.month}>
            <span>{monthLabel(stand.month)}</span>
            <UsageBar assigned={stand.consumed} quantity={stand.total} />
            <span>
              {count(stand.consumed)} von {count(stand.total)}
            </span>
          </li>
        ))}
      </ul>
      <p className="small">
        <Link to={`${LICENSES_PATH}/${id}`}>Verlauf je Tag</Link>
      </p>
    </>
  );
}

/** Eine Lizenz als Blatt von rechts: gekauft, geplant und woraus sich das zusammensetzt. */
function LicenseSheet({
  row,
  paging,
  onClose,
}: {
  row: LicenseSum;
  paging: SheetPaging;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const split = row.planned_split;
  return (
    <DetailSheet label={`Lizenz ${row.name}`} onClose={onClose} paging={paging}>
      <div className="lz-sheet">
        <header>
          <h2 ref={heading} tabIndex={-1}>
            {row.name}
          </h2>
        </header>
        <dl className="lz-numbers">
          <div>
            <dt>Gekauft</dt>
            <dd className="kpi-number">{count(row.bought)}</dd>
          </div>
          <div>
            <dt>Zugewiesen</dt>
            <dd className="kpi-number">{count(row.assigned)}</dd>
          </div>
        </dl>
        <dl className="lz-lines">
          <dt>Geplant</dt>
          <dd>{row.packages.length === 0 ? "–" : count(row.planned)}</dd>
          <dt>Frei nach Plan</dt>
          <dd>{row.packages.length === 0 ? "–" : <FreeAfterPlan value={row.free_after_plan} />}</dd>
          <dt>Stichtag</dt>
          <dd>{lifecycle(row)}</dd>
        </dl>
        {row.packages.length === 0 ? (
          <p className="hint-box">
            Für diese Lizenz gibt es noch kein Paket. Erst mit einem Paket lässt sie sich an Stellen
            und in Kontingenten planen. <Link to={LICENSING_PACKAGES_PATH}>Zu den Paketen</Link>
          </p>
        ) : (
          <>
            <section aria-labelledby="lz-geplant-aus">
              <h3 id="lz-geplant-aus">Geplant setzt sich zusammen aus</h3>
              <dl className="lz-lines">
                <dt>Stellen</dt>
                <dd>{count(split.positions)}</dd>
                <dt className="lz-sub">davon frei, vorgehalten</dt>
                <dd>{count(split.free_positions)}</dd>
                <dt>Kontingente</dt>
                <dd>{count(split.quotas)}</dd>
                <dt>Konten ohne Stelle</dt>
                <dd>{count(split.accounts)}</dd>
              </dl>
            </section>
            <section aria-labelledby="lz-pakete-lizenz">
              <h3 id="lz-pakete-lizenz">Pakete mit dieser Lizenz</h3>
              <dl className="lz-lines">
                {row.packages.map((pack) => (
                  <Fragment key={pack.id}>
                    <dt>{pack.name}</dt>
                    <dd>
                      {count(pack.planned)} geplant,{" "}
                      {pack.members === null
                        ? "Gruppe noch nicht gelesen"
                        : `${count(pack.members)} in der Gruppe`}
                    </dd>
                  </Fragment>
                ))}
              </dl>
            </section>
          </>
        )}
        {row.license_id !== null && (
          <section aria-labelledby="lz-verlauf">
            <h3 id="lz-verlauf">Zugewiesen und gekauft, je Monat</h3>
            <LicenseHistory id={row.license_id} />
          </section>
        )}
      </div>
    </DetailSheet>
  );
}
