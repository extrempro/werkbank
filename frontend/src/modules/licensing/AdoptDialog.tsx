import { DeptTag } from "../../components/DeptTag";
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { applyAdopt, previewAdopt, type AdoptPreview } from "./api";

const stellen = (count: number) => (count === 1 ? "1 Stelle" : `${count} Stellen`);

/**
 * Gruppen aus Entra für mehrere Stellen in den Plan übernehmen. Das Fenster ist zugleich die
 * Vorschau des Servers: je Stelle vorher und nachher, abwählbar, dazu die Lizenzen danach und
 * was sich nicht übernehmen lässt.
 */
export function AdoptDialog({
  keys,
  onClose,
  onDone,
  onExport,
}: {
  /** Schlüssel der gewählten Abweichungen */
  keys: string[];
  onClose: () => void;
  onDone: (text: string) => void;
  onExport: () => void;
}) {
  const [preview, setPreview] = useState<AdoptPreview | null>(null);
  const [skip, setSkip] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Beim Öffnen gewählt: Lädt die Liste dahinter neu, bleibt das Fenster beim Gezeigten
  const [chosen] = useState(keys);
  const latest = useRef(0);

  useEffect(() => {
    latest.current += 1;
    const mine = latest.current;
    previewAdopt(chosen, [...skip]).then(
      (result) => {
        if (mine === latest.current) {
          setPreview(result);
          setError(null);
        }
      },
      (problem: unknown) => {
        if (mine === latest.current) {
          setError(errorText(problem, "Die Vorschau ist fehlgeschlagen."));
        }
      },
    );
    return () => {
      latest.current += 1;
    };
  }, [chosen, skip]);

  const lines = preview?.lines ?? [];
  const picked = lines.filter((line) => !skip.has(line.position.id));
  const toggle = (ids: number[], on: boolean) =>
    setSkip((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      return next;
    });

  return (
    <FormDialog
      title="Gruppen aus Entra übernehmen"
      sub="Der Plan der Stellen wird so, wie die Personen heute in den Lizenzgruppen sind."
      dirty={false}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (picked.length === 0) {
          return;
        }
        setBusy(true);
        applyAdopt(picked).then(
          (done) =>
            onDone(
              `${stellen(done.affected)} angepasst${
                done.skipped > 0
                  ? `, ${done.skipped} übersprungen, weil sich der Stand inzwischen geändert hat`
                  : ""
              }.`,
            ),
          (problem: unknown) => {
            setError(errorText(problem, "Der Plan ließ sich nicht anpassen."));
            setBusy(false);
          },
        );
      }}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || picked.length === 0}
        >
          {stellen(picked.length)} anpassen
        </button>
      }
      summary={
        preview && picked.length === 0
          ? lines.length === 0
            ? "Hier gibt es nichts zu übernehmen."
            : "Wähl mindestens eine Stelle."
          : undefined
      }
    >
      {!preview && !error && <Loading text="Wird berechnet …" />}
      {preview && lines.length > 0 && (
        <section className="adopt-part" aria-labelledby="adopt-lines">
          <h3 id="adopt-lines">Das ändert sich im Plan</h3>
          <div className="table-wrap card-wrap table-dept">
            <table className="table-cards fg-table" aria-label="Änderungen am Plan">
              <thead>
                <tr>
                  <th scope="col">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle Stellen übernehmen"
                      checked={picked.length === lines.length}
                      onChange={(event) =>
                        toggle(
                          lines.map((line) => line.position.id),
                          event.target.checked,
                        )
                      }
                    />
                  </th>
                  <th scope="col">Person</th>
                  <th scope="col">Stelle</th>
                  <th scope="col">Abteilung</th>
                  <th scope="col">Heute geplant</th>
                  <th scope="col">Danach geplant</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.position.id}>
                    <td data-label="Übernehmen">
                      <input
                        type="checkbox"
                        className="check"
                        aria-label={`${line.person_name} übernehmen`}
                        checked={!skip.has(line.position.id)}
                        onChange={(event) => toggle([line.position.id], event.target.checked)}
                      />
                    </td>
                    <th scope="row">
                      <PersonName oid={line.person_oid} name={line.person_name} link={false} />
                    </th>
                    <td data-label="Stelle">
                      {line.position.number} {line.position.title}
                    </td>
                    <td data-label="Abteilung">
                      <DeptTag
                        department={line.position.department_ref}
                        none="ohne Abteilung"
                        small
                      />
                    </td>
                    <td data-label="Heute geplant">{line.before}</td>
                    <td data-label="Danach geplant">
                      <strong>{line.after}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {preview && preview.licenses.length > 0 && (
        <section className="adopt-part" aria-labelledby="adopt-licenses">
          <h3 id="adopt-licenses">Lizenzen danach</h3>
          <ul className="review-list">
            {preview.licenses.map((item) => {
              const over = item.after > item.total;
              return (
                <li key={item.name}>
                  <strong>{item.name}</strong>: {item.after} geplant statt {item.before},{" "}
                  {item.total} vorhanden
                  {over && (
                    <>
                      {" "}
                      <span className="pill pill-bad">{item.after - item.total} zu wenig</span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {preview && preview.blocked.length > 0 && (
        <section className="adopt-part" aria-labelledby="adopt-blocked">
          <h3 id="adopt-blocked">Geht nicht zusammen ({preview.blocked.length})</h3>
          <p className="small">Diese Einträge bleiben offen, entscheide sie einzeln.</p>
          <ul className="review-list">
            {preview.blocked.map((item) => (
              <li key={`${item.subject}-${item.reason}`}>
                <strong>{item.subject}</strong>: {item.reason}
              </li>
            ))}
          </ul>
        </section>
      )}
      {preview && preview.gone > 0 && (
        <p className="small">
          {preview.gone === 1
            ? "Ein gewählter Eintrag hat sich inzwischen erledigt."
            : `${preview.gone} gewählte Einträge haben sich inzwischen erledigt.`}
        </p>
      )}
      {preview && (
        <>
          <p className="form-effect">
            Wirkt auf den Plan dieser Stellen und die geplanten Zahlen in der Übersicht. In Entra
            ändert sich nichts.
          </p>
          <div className="actions">
            <button type="button" className="button button-ghost with-icon" onClick={onExport}>
              <Icon name="herunterladen" small />
              Ganze Liste als Excel
            </button>
          </div>
        </>
      )}
    </FormDialog>
  );
}
