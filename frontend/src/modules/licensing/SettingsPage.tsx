/**
 * Lizenzverwaltung › Kontoarten: die Arten für „Konten ohne Stelle“ mit ihren Namensmustern.
 * Pflegen dürfen Lizenz-Verwalter und IT-Admins.
 */
import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { LICENSING_ACCOUNTS_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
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

/** Eine Art anlegen oder bearbeiten, im Dialog. */
function KindForm({
  kind,
  nextSort,
  onSaved,
  onCancel,
}: {
  /** null: neue Art */
  kind: AccountKind | null;
  nextSort: number;
  onSaved: (rows: AccountKind[], text: string) => void;
  onCancel: () => void;
}) {
  const initial: KindBody = kind ?? { name: "", patterns: [], sort: nextSort };
  const [name, setName] = useState(initial.name);
  const [patterns, setPatterns] = useState(initial.patterns.join(", "));
  const [sort, setSort] = useState(String(initial.sort));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2) {
      setProblems([{ id: "lz-art-name", label: "Name", text: "Trag einen Namen ein." }]);
      return;
    }
    const body = { name: name.trim(), patterns: patternsOf(patterns), sort: Number(sort) || 0 };
    setProblems([]);
    setBusy(true);
    setError(null);
    (kind ? updateAccountKind(kind.id, body) : createAccountKind(body)).then(
      (rows) => {
        setLeaveGuard(null);
        onSaved(rows, `Die Art „${body.name}“ ist ${kind ? "gespeichert" : "angelegt"}.`);
      },
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Das ließ sich nicht speichern."));
      },
    );
  };

  return (
    <FormDialog
      narrow
      title={kind ? `${kind.name} bearbeiten` : "Art anlegen"}
      sub="Passt ein Name zum Muster, schlägt die Werkbank die Art vor."
      dirty={
        name !== initial.name ||
        patterns !== initial.patterns.join(", ") ||
        sort !== String(initial.sort)
      }
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onCancel}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {kind ? "Änderungen speichern" : "Art anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field label="Name" id="lz-art-name" required error={problemFor(problems, "lz-art-name")}>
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
      <Field label="Reihenfolge" hint="Kleinere Zahl steht weiter oben und gewinnt beim Vorschlag.">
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
      <p className="form-effect">
        <strong>Wirkt auf:</strong> die Vorschläge für offene Konten
        {kind && kind.used > 0
          ? ` und den Namen der Art bei ${kind.used === 1 ? "1 Konto" : `${kind.used} Konten`}`
          : ""}
        . Schon eingeordnete Konten bleiben, wie sie sind.
      </p>
    </FormDialog>
  );
}

export function LicensingSettingsPage() {
  const [kinds, setKinds] = useState<AccountKind[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<AccountKind | "neu" | null>(null);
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
        title="Kontoarten"
        sub="Arten für Konten ohne Stelle. Passt der Anmeldename (vor dem @) oder der Anzeigename zu einem Muster, schlägt die Werkbank die Art vor; die erste passende Art in der Reihenfolge gewinnt."
        actions={
          kinds ? (
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                setMessage(null);
                setEditing("neu");
              }}
            >
              Art anlegen
            </button>
          ) : undefined
        }
      />
      <Feedback message={message} onClose={() => setMessage(null)} />
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          Die Arten ließen sich nicht laden.
        </p>
      )}
      {!failed && !kinds && <Loading page />}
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
                {kinds.map((kind) => (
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
                          onClick={() => setEditing(kind)}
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
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {editing !== null && (
        <KindForm
          key={editing === "neu" ? "neu" : editing.id}
          kind={editing === "neu" ? null : editing}
          nextSort={nextSort}
          onSaved={saved}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}
