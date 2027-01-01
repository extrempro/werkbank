import { DeptTag } from "../../components/DeptTag";
import { useEffect, useState } from "react";
import { downloadFile, errorText } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { formatEuro } from "../budget/api";
import { costsExportUrl, fetchCosts, type Costs, type Software } from "./api";

/** Kosten je Abteilung: Preis je Lizenz des Kontingents mal Personen der Abteilung. */
export function CostsPanel({ software }: { software: Software }) {
  const [costs, setCosts] = useState<Costs | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchCosts(software.id).then(
      (result) => active && setCosts(result),
      (problem: unknown) =>
        active && setError(errorText(problem, "Die Kosten konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [software.id, software.updated_at, software.quotas]);

  const several = (costs?.quotas.length ?? 0) > 1;
  const rows = costs ? [...costs.rows, ...(costs.free ? [costs.free] : [])] : [];
  return (
    <section className="panel project-wide" aria-labelledby="sw-kosten">
      <div className="panel-head">
        <h2 id="sw-kosten">
          Kosten je Abteilung <InfoTip term="software.kosten" />
        </h2>
        {costs && rows.length > 0 && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() =>
              downloadFile(costsExportUrl(software.id), {}, "kosten-je-abteilung.xlsx").catch(
                (problem: unknown) =>
                  setError(errorText(problem, "Der Export ist fehlgeschlagen.")),
              )
            }
          >
            Excel-Export
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="detail-body hint-box hint-bad">
          {error}
        </p>
      )}
      {costs && rows.length === 0 && (
        <p className="detail-body small">
          Noch niemand in den Nutzerlisten und nichts in Benutzung eingetragen. Die Kosten verteilt
          die Werkbank nach den Stellen der Personen.
        </p>
      )}
      {costs && rows.length > 0 && (
        <div
          className="table-wrap card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Kosten je Abteilung (Tabelle)"
        >
          <table className="table-cards">
            <thead>
              <tr>
                <th scope="col">Abteilung</th>
                {several ? (
                  costs.quotas.map((quota) => (
                    <th key={quota.id} scope="col" className="betrag">
                      {quota.name}
                    </th>
                  ))
                ) : (
                  <th scope="col" className="betrag">
                    {software.quotas[0]?.by_number ? "Lizenzen" : "Personen"}
                  </th>
                )}
                <th scope="col" className="betrag">
                  netto im Jahr
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.department}>
                  <th scope="row">
                    {row.department_ref ? (
                      <DeptTag department={row.department_ref} />
                    ) : (
                      row.department
                    )}
                  </th>
                  {row.counts.map((count, index) => (
                    <td
                      key={costs.quotas[index]?.id ?? index}
                      className="betrag"
                      data-label={costs.quotas[index]?.name ?? "Personen"}
                    >
                      {count}
                    </td>
                  ))}
                  <td className="betrag" data-label="netto im Jahr">
                    {formatEuro(row.cents)}
                  </td>
                </tr>
              ))}
              <tr>
                <th scope="row">Summe</th>
                {costs.quotas.map((quota) => (
                  <td key={quota.id} className="betrag" data-label={quota.name}>
                    {rows.reduce(
                      (sum, row) => sum + (row.counts[costs.quotas.indexOf(quota)] ?? 0),
                      0,
                    )}
                  </td>
                ))}
                <td className="betrag" data-label="netto im Jahr">
                  <strong>{formatEuro(costs.total_cents)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {costs && (
        <p className="detail-body small">
          Abteilung aus der Stelle der Person im IT-Bestand. Rein rechnerisch, nichts wird verbucht.
          {costs.missing_price.length > 0 &&
            ` Ohne Preis und daher nicht mitgezählt: ${costs.missing_price.join(", ")}.`}
        </p>
      )}
    </section>
  );
}
