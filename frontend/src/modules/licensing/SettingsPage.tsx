/**
 * Lizenzverwaltung › Einstellungen: die Arten für „Konten ohne Stelle“ mit ihren Namensmustern.
 * Pflegen dürfen Lizenz-Verwalter und IT-Admins.
 */
import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { LICENSING_ACCOUNTS_PATH } from "../../navigation";
import {
  createAccountKind,
  deleteAccountKind,
  fetchAccountKinds,
  updateAccountKind,
  type AccountKind,
  type KindBody,
} from "./accountsApi";
import { LicensingHead } from "./shared";

function patternsOf(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Formular für eine neue oder eine vorhandene Art. */
function KindForm({
  initial,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial: KindBody;
  submitLabel: string;
  onSave: (body: KindBody) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [patterns, setPatterns] = useState(initial.patterns.join(", "));
  const [sort, setSort] = useState(String(initial.sort));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2) {
      setError("Bitte trag einen Namen ein.");
      return;
    }
    setBusy(true);
    setError(null);
    onSave({ name: name.trim(), patterns: patternsOf(patterns), sort: Number(sort) || 0 })
      .then(() => {
        if (!onCancel) {
          setName("");
          setPatterns("");
          setSort(String(initial.sort));
        }
      })
      .catch((problem: unknown) => setError(errorText(problem, "Das ließ sich nicht speichern.")))
      .finally(() => setBusy(false));
  };

  return (
    <form className="settings-form" onSubmit={onSubmit} noValidate>
      <div className="tool-row">
        <Field label="Name" required className="narrow" error={error}>
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Namensmuster"
          hint="Durch Komma getrennt, * steht für beliebig viele Zeichen, z. B. svc-*, *-test."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={patterns}
              maxLength={600}
              onChange={(event) => setPatterns(event.target.value)}
            />
          )}
        </Field>
        <Field label="Reihenfolge" className="narrow" hint="Kleinere Zahl steht weiter oben.">
          {(control) => (
            <input
              {...control}
              type="number"
              min={0}
              max={100000}
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            />
          )}
        </Field>
      </div>
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        )}
      </div>
    </form>
  );
}

export function LicensingSettingsPage() {
  const [kinds, setKinds] = useState<AccountKind[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchAccountKinds().then(
      (rows) => active && setKinds(rows),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  const saved = (rows: AccountKind[], text: string) => {
    setKinds(rows);
    setEditing(null);
    setMessage({ kind: "status", text });
  };
  const nextSort = Math.max(0, ...(kinds ?? []).map((kind) => kind.sort)) + 10;

  return (
    <div className="page">
      <BackLink to={LICENSING_ACCOUNTS_PATH}>Konten ohne Stelle</BackLink>
      <LicensingHead
        title="Einstellungen"
        sub="Arten für Konten ohne Stelle. Passt der Anmeldename (vor dem @) oder der Anzeigename zu einem Muster, schlägt die Werkbank die Art vor; die erste passende Art in der Reihenfolge gewinnt."
      />
      <Feedback message={message} onClose={() => setMessage(null)} />
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          Die Arten ließen sich nicht laden.
        </p>
      )}
      {!failed && !kinds && <p role="status">Wird geladen …</p>}
      {kinds && (
        <section className="panel" aria-labelledby="lz-arten-titel">
          <div className="panel-head">
            <h2 id="lz-arten-titel">
              Arten <InfoTip term="lizenzen.kontoart" />
            </h2>
            <span className="small">{kinds.length} Arten</span>
          </div>
          <div className="table-wrap card-wrap" role="region" aria-label="Arten" tabIndex={0}>
            <table className="table-cards" aria-label="Arten für Konten ohne Stelle">
              <thead>
                <tr>
                  <th scope="col">Art</th>
                  <th scope="col">Namensmuster</th>
                  <th scope="col">Konten</th>
                  <th scope="col">
                    <span className="visually-hidden">Aktionen</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {kinds.map((kind) =>
                  editing === kind.id ? (
                    <tr key={kind.id}>
                      <td colSpan={4}>
                        <KindForm
                          initial={kind}
                          submitLabel="Speichern"
                          onCancel={() => setEditing(null)}
                          onSave={(body) =>
                            updateAccountKind(kind.id, body).then((rows) =>
                              saved(rows, `Die Art „${body.name}“ ist gespeichert.`),
                            )
                          }
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={kind.id}>
                      <th scope="row">{kind.name}</th>
                      <td data-label="Namensmuster">{kind.patterns.join(", ") || "–"}</td>
                      <td data-label="Konten">{kind.used}</td>
                      <td data-label="Aktionen">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="button button-secondary"
                            aria-label={`Art ${kind.name} bearbeiten`}
                            onClick={() => setEditing(kind.id)}
                          >
                            Bearbeiten
                          </button>
                          <ConfirmButton
                            className="button button-secondary"
                            aria-label={`Art ${kind.name} löschen`}
                            disabled={kind.used > 0}
                            title={
                              kind.used > 0
                                ? "Die Art ist vergeben. Ordne die Konten zuerst anders ein."
                                : undefined
                            }
                            confirm={{
                              title: `Art „${kind.name}“ löschen?`,
                              text: "Die Art steht danach nicht mehr zur Wahl.",
                              action: "Löschen",
                              danger: true,
                            }}
                            onConfirm={() =>
                              deleteAccountKind(kind.id).then(
                                (rows) => saved(rows, `Die Art „${kind.name}“ ist gelöscht.`),
                                (problem: unknown) =>
                                  setMessage({
                                    kind: "alert",
                                    text: errorText(problem, "Die Art ließ sich nicht löschen."),
                                  }),
                              )
                            }
                          >
                            Löschen
                          </ConfirmButton>
                        </div>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          <div className="detail-body">
            <h3>Neue Art</h3>
            <KindForm
              key={nextSort}
              initial={{ name: "", patterns: [], sort: nextSort }}
              submitLabel="Art anlegen"
              onSave={(body) =>
                createAccountKind(body).then((rows) =>
                  saved(rows, `Die Art „${body.name}“ ist angelegt.`),
                )
              }
            />
          </div>
        </section>
      )}
    </div>
  );
}
