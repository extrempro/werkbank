/**
 * Gemeinsame Teile der Abgleiche mit der Personalliste (Lizenzverwaltung und IT-Bestand):
 * Schritte oben, Zuordnung der Spalten eines Blatts, gemerkte Zuordnungen von Namen.
 */
import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { deleteNameLink, fetchNameLinks, type ColumnRole, type NameLink } from "./api";

export const ROLE_LABELS: Record<ColumnRole, string> = {
  cost_center: "Bezeichnung der Kostenstelle",
  given_name: "Vorname",
  name_prefix: "Vorsatzwort (von, van …)",
  surname: "Nachname",
  staff_group: "Beschäftigungsgruppe",
  ignore: "nicht übernehmen",
};

export interface ImportStep {
  step: number;
  label: string;
}

/** Schritte oben: erledigte lassen sich wieder öffnen, der aktuelle ist markiert. */
export function ImportSteps({
  steps,
  current,
  reached,
  onGo,
}: {
  steps: ImportStep[];
  current: number;
  reached: number;
  onGo: (step: number) => void;
}) {
  const last = steps[steps.length - 1]?.step ?? 0;
  return (
    <ol className="lz-import-steps" aria-label="Schritte des Imports">
      {steps.map(({ step, label }) => {
        const done = step < current;
        const text = `${step} ${label}`;
        return (
          <li
            key={step}
            className={step === current ? "is-current" : done ? "is-done" : undefined}
            aria-current={step === current ? "step" : undefined}
          >
            {done && step <= reached && current !== last ? (
              <button type="button" className="button-link link-title" onClick={() => onGo(step)}>
                <span aria-hidden="true">✓ </span>
                {text}
              </button>
            ) : (
              <span>
                {done && <span aria-hidden="true">✓ </span>}
                {text}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Spalten eines Blatts mit Beispiel und „Übernehmen als“. */
export function ColumnTable({
  sheet,
  roles,
  onChange,
}: {
  sheet: { name: string; columns: { header: string }[]; rows: string[][] };
  roles: ColumnRole[];
  onChange: (roles: ColumnRole[]) => void;
}) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={`Spalten von ${sheet.name}`}>
      <table className="table-cards">
        <thead>
          <tr>
            <th scope="col">Spalte</th>
            <th scope="col">Beispiel</th>
            <th scope="col">Übernehmen als</th>
          </tr>
        </thead>
        <tbody>
          {sheet.columns.map((column, col) => (
            <tr key={`${col}-${column.header}`}>
              <th scope="row">{column.header || `Spalte ${col + 1}`}</th>
              <td data-label="Beispiel">
                {sheet.rows.find((values) => values[col])?.[col] ?? "–"}
              </td>
              <td data-label="Übernehmen als">
                <select
                  className="field-control"
                  aria-label={`Spalte ${column.header || col + 1} übernehmen als`}
                  value={roles[col] ?? "ignore"}
                  onChange={(event) =>
                    onChange(
                      roles.map((role, position) =>
                        position === col ? (event.target.value as ColumnRole) : role,
                      ),
                    )
                  }
                >
                  {(Object.keys(ROLE_LABELS) as ColumnRole[]).map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Gemerkte Zuordnungen: Name aus der Liste → Person in Entra, mit „Vergessen“. */
export function NameLinks({ onMessage }: { onMessage: (message: FeedbackMessage) => void }) {
  const [links, setLinks] = useState<NameLink[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchNameLinks().then(setLinks, () =>
      onMessage({ kind: "alert", text: "Die gemerkten Zuordnungen ließen sich nicht laden." }),
    );
  }, [onMessage]);

  const forget = (link: NameLink) => {
    setBusy(true);
    deleteNameLink(link.id)
      .then(() => {
        setLinks((current) => (current ?? []).filter((item) => item.id !== link.id));
        onMessage({ kind: "status", text: `Zuordnung für „${link.list_name}“ vergessen.` });
      })
      .catch((problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Das hat nicht geklappt.") }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel lz-name-links" aria-labelledby="lz-name-links-title">
      <h2 id="lz-name-links-title">
        Gemerkte Zuordnungen{links ? ` (${links.length})` : ""}{" "}
        <InfoTip term="lizenzen.gemerkte-zuordnung" />
      </h2>
      <p className="small">
        Wählst du eine Person von Hand, merkt sich die Werkbank den Namen aus der Liste. Beim
        nächsten Abgleich ist er dann eindeutig, auch wenn er in Entra anders geschrieben ist. Die
        Zuordnungen gelten für die Lizenzverwaltung und den IT-Bestand.
      </p>
      {links === null ? (
        <Loading />
      ) : links.length === 0 ? (
        <p>Noch keine Zuordnungen gemerkt.</p>
      ) : (
        <ul className="lz-name-links-list">
          {links.map((link) => (
            <li key={link.id}>
              <span className="lz-name-link-text">
                <strong>{link.list_name}</strong>
                <span aria-hidden="true"> → </span>
                <span className="visually-hidden"> gehört zu </span>
                <PersonName oid={link.person_oid} name={link.person_name || link.person_upn} />
                <span className="fg-sub">
                  {[
                    link.person_upn,
                    `gemerkt am ${formatDateTime(link.created_at)}`,
                    link.created_by && `von ${link.created_by}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <ConfirmButton
                className="button button-secondary"
                disabled={busy}
                confirm={{
                  title: "Zuordnung vergessen?",
                  text: `Beim nächsten Abgleich sucht die Werkbank „${link.list_name}“ wieder über den Namen. An bestehenden Stellen ändert sich nichts.`,
                  action: "Vergessen",
                }}
                onConfirm={() => forget(link)}
              >
                Vergessen
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
