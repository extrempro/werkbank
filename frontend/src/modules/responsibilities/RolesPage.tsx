import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { RESPONSIBILITIES_PATH } from "../../navigation";
import {
  createRole,
  deleteRole,
  fetchRoles,
  mergeRole,
  orderRoles,
  updateRole,
  type ResponsibilityRole,
  type RoleInput,
} from "./api";

/** Wer Rollen pflegen darf (wie der Server: IT-Bestand bearbeiten oder Software verwalten). */
export const ROLE_EDIT_ROLES = ["Bestand.Editor", "Software.Manager"];

const EMPTY: RoleInput = {
  name: "",
  description: "",
  for_software: true,
  for_drive: true,
  for_team: true,
  required_software: false,
  required_drive: false,
  required_team: false,
  allow_external: false,
  offered: true,
};

function kinds(role: ResponsibilityRole, field: "for" | "required"): string {
  const parts = [
    role[`${field}_software`] ? "Software" : "",
    role[`${field}_drive`] ? "Laufwerk" : "",
    role[`${field}_team`] ? "Team" : "",
  ].filter(Boolean);
  return parts.join(", ") || "–";
}

function RoleForm({
  role,
  onSaved,
  onCancel,
}: {
  role: ResponsibilityRole | null;
  onSaved: (roles: ResponsibilityRole[], name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState<RoleInput>(role ? { ...role } : EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const dirty = useDirty(value);
  const all: Problem[] = [];
  if (!value.name.trim()) {
    all.push({ id: "rolle-name", label: "Name", text: "Trag einen Namen ein." });
  }
  if (!value.for_software && !value.for_drive && !value.for_team) {
    all.push({
      id: "rolle-gilt",
      label: "Gilt für",
      text: "Wähl mindestens eins: Software, Laufwerke oder Teams.",
    });
  }
  const problems = tried ? all : [];
  const scopeProblem = problemFor(problems, "rolle-gilt");
  const set = <K extends keyof RoleInput>(key: K, next: RoleInput[K]) =>
    setValue((current) => {
      const changed = { ...current, [key]: next };
      // Pflicht nur, wo die Rolle gilt
      if (!changed.for_software) {
        changed.required_software = false;
      }
      if (!changed.for_drive) {
        changed.required_drive = false;
      }
      if (!changed.for_team) {
        changed.required_team = false;
      }
      return changed;
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    const body = { ...value, name: value.name.trim(), description: value.description.trim() };
    setBusy(true);
    setError(null);
    (role ? updateRole(role.id, body) : createRole(body))
      .then((roles) => {
        setLeaveGuard(null);
        onSaved(roles, body.name);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Rolle ließ sich nicht speichern."));
        setBusy(false);
      });
  };
  const check = (key: keyof RoleInput, label: string, disabled = false, id?: string) => (
    <label className="check-label">
      <input
        id={id}
        type="checkbox"
        className="check"
        checked={Boolean(value[key])}
        disabled={disabled}
        onChange={(event) => set(key, event.target.checked)}
      />
      {label}
    </label>
  );
  return (
    <FormDialog
      title={role ? `Rolle „${role.name}“ bearbeiten` : "Rolle anlegen"}
      narrow
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {role ? "Änderungen speichern" : "Rolle anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field label="Name" id="rolle-name" required error={problemFor(problems, "rolle-name")}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={value.name}
            maxLength={80}
            onChange={(event) => set("name", event.target.value)}
          />
        )}
      </Field>
      <Field label="Erklärung (freiwillig)" hint="Steht beim Eintragen unter der Rolle.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={value.description}
            maxLength={200}
            onChange={(event) => set("description", event.target.value)}
          />
        )}
      </Field>
      <fieldset className="zk-checks">
        <legend className="field-label">Gilt für</legend>
        {check("for_software", "Software", false, "rolle-gilt")}
        {check("for_drive", "Laufwerke")}
        {check("for_team", "Teams")}
        {scopeProblem && <p className="field-error">{scopeProblem}</p>}
      </fieldset>
      <fieldset className="zk-checks">
        <legend className="field-label">
          Pflicht bei <InfoTip term="zustaendigkeiten.pflichtrolle" />
        </legend>
        {check("required_software", "Software", !value.for_software)}
        {check("required_drive", "Laufwerken", !value.for_drive)}
        {check("required_team", "Teams", !value.for_team)}
      </fieldset>
      <fieldset className="zk-checks">
        <legend className="field-label">Weiteres</legend>
        {check("allow_external", "Auch Ansprechpartner von außen (aus dem IT-Budget)")}
        {check("offered", "Wird beim Eintragen angeboten")}
      </fieldset>
      {role && (
        <p className="form-effect">
          <strong>Wirkt auf:</strong>{" "}
          {role.used === 0
            ? "noch keinen Eintrag, die Rolle ist nicht vergeben."
            : role.used === 1
              ? "den einen Eintrag mit dieser Rolle."
              : `alle ${role.used} Einträge mit dieser Rolle.`}
        </p>
      )}
    </FormDialog>
  );
}

/** Eine Rolle mit einer anderen zusammenlegen (im Fenster): Ziel wählen, dann bestätigen. */
function MergeForm({
  role,
  roles,
  onDone,
  onCancel,
}: {
  role: ResponsibilityRole;
  roles: ResponsibilityRole[];
  onDone: (roles: ResponsibilityRole[], note: string) => void;
  onCancel: () => void;
}) {
  const [target, setTarget] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const chosen = roles.find((entry) => String(entry.id) === target);
  const problems: Problem[] =
    tried && !chosen
      ? [{ id: "rolle-ziel", label: "Neue Rolle", text: "Wähl die Rolle, die bleiben soll." }]
      : [];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!chosen) {
      return;
    }
    ask(
      {
        title: `„${role.name}“ zusammenlegen?`,
        text: `Alle ${role.used} Einträge mit „${role.name}“ bekommen die Rolle „${chosen.name}“. Wer beide Rollen hatte, steht danach nur einmal da. „${role.name}“ fällt weg.`,
        action: "Zusammenlegen",
        danger: true,
      },
      () => {
        setBusy(true);
        setError(null);
        return mergeRole(role.id, chosen.id).then(
          (next) => {
            setLeaveGuard(null);
            onDone(next, `„${role.name}“ ist in „${chosen.name}“ aufgegangen.`);
          },
          (problem: unknown) => {
            setError(errorText(problem, "Die Rollen ließen sich nicht zusammenlegen."));
            setBusy(false);
          },
        );
      },
    );
  };
  return (
    <>
      <FormDialog
        title={`„${role.name}“ zusammenlegen`}
        narrow
        dirty={target !== ""}
        busy={busy}
        error={error}
        onClose={onCancel}
        onSubmit={submit}
        actions={
          <button type="submit" className="button button-primary" disabled={busy}>
            Zusammenlegen
          </button>
        }
      >
        <ErrorSummary problems={problems} />
        <Field
          label="Mit welcher Rolle?"
          id="rolle-ziel"
          hint={`Die ${role.used} Einträge bekommen diese Rolle, „${role.name}“ fällt danach weg.`}
          error={problemFor(problems, "rolle-ziel")}
        >
          {(control) => (
            <select {...control} value={target} onChange={(event) => setTarget(event.target.value)}>
              <option value="">bitte wählen</option>
              {roles
                .filter((entry) => entry.id !== role.id)
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
            </select>
          )}
        </Field>
      </FormDialog>
      {confirmDialog}
    </>
  );
}

/** IT-Bestand › Zuständigkeiten › Rollen: welche Rollen es gibt, wofür und ob Pflicht. */
export function RolesPage({ roles: userRoles }: { roles: readonly string[] }) {
  const canEdit = ROLE_EDIT_ROLES.some((role) => userRoles.includes(role));
  const [roles, setRoles] = useState<ResponsibilityRole[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<ResponsibilityRole | "neu" | null>(null);
  const [merging, setMerging] = useState<ResponsibilityRole | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchRoles()
      .then((result) => active && setRoles(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const done = (next: ResponsibilityRole[], note: string) => {
    setRoles(next);
    setEditing(null);
    setMerging(null);
    setMessage({ kind: "status", text: note });
  };
  const fail = (note: string) => setMessage({ kind: "alert", text: note });
  const move = (index: number, step: number) => {
    if (!roles) {
      return;
    }
    const ids = roles.map((role) => role.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) {
      return;
    }
    ids.splice(index + step, 0, moved);
    orderRoles(ids).then(
      (next) => {
        setRoles(next);
        setMessage({ kind: "status", text: "Die Reihenfolge ist gespeichert." });
      },
      (problem: unknown) => fail(errorText(problem, "Die Reihenfolge ließ sich nicht ändern.")),
    );
  };

  return (
    <div className="page page-wide">
      <BackLink to={RESPONSIBILITIES_PATH}>Zuständigkeiten</BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Rollen für Zuständigkeiten</h1>
          <p className="page-sub">
            Diese Rollen stehen beim Eintragen zur Auswahl, in dieser Reihenfolge. Fehlt eine
            Pflichtrolle, zeigt die Liste einen Hinweis. Eine vergebene Rolle löschst du nicht, du
            stellst sie auf „nicht angeboten“ oder legst sie mit einer anderen zusammen.
          </p>
        </div>
        {canEdit && roles && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              setMerging(null);
              setEditing("neu");
            }}
          >
            Rolle anlegen
          </button>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Rollen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !roles && <Loading page />}
      {roles && (
        <>
          <p className="small budget-muted" role="status">
            {roles.length} Rollen
          </p>
          <div
            className="table-wrap card-wrap table-adapt"
            tabIndex={0}
            role="region"
            aria-label="Rollen"
          >
            <table className="table-cards">
              <caption className="visually-hidden">Rollen für Zuständigkeiten</caption>
              <thead>
                <tr>
                  <th scope="col">Rolle</th>
                  <th scope="col">Gilt für</th>
                  <th scope="col">Pflicht bei</th>
                  <th scope="col" className="col-wide">
                    Externe
                  </th>
                  <th scope="col">Vergeben</th>
                  {canEdit && (
                    <th scope="col">
                      <span className="visually-hidden">Aktionen</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {roles.map((role, index) => (
                  <tr key={role.id}>
                    <th scope="row">
                      {role.name}
                      {!role.offered && (
                        <span className="pill pill-neutral zk-role">nicht angeboten</span>
                      )}
                      {role.description && <div className="cell-sub">{role.description}</div>}
                      <div className="cell-sub when-narrow">
                        Externe: {role.allow_external ? "ja" : "nein"}
                      </div>
                    </th>
                    <td data-label="Gilt für">{kinds(role, "for")}</td>
                    <td data-label="Pflicht bei">{kinds(role, "required")}</td>
                    <td data-label="Externe" className="col-wide">
                      {role.allow_external ? "ja" : "nein"}
                    </td>
                    <td data-label="Vergeben">{role.used}</td>
                    {canEdit && (
                      <td data-label="Aktionen">
                        <span className="zk-role-actions">
                          <IconButton
                            icon="pfeil-hoch"
                            small
                            label={`${role.name} nach oben`}
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                          />
                          <IconButton
                            icon="pfeil-runter"
                            small
                            label={`${role.name} nach unten`}
                            disabled={index === roles.length - 1}
                            onClick={() => move(index, 1)}
                          />
                          <button
                            type="button"
                            className="button button-secondary button-dense"
                            onClick={() => {
                              setMerging(null);
                              setEditing(role);
                            }}
                          >
                            Bearbeiten
                          </button>
                          {role.used > 0 ? (
                            <button
                              type="button"
                              className="button button-secondary button-dense"
                              onClick={() => {
                                setEditing(null);
                                setMerging(role);
                              }}
                            >
                              Zusammenlegen
                            </button>
                          ) : (
                            <ConfirmButton
                              className="button button-secondary button-danger button-dense"
                              confirm={{
                                title: `„${role.name}“ löschen?`,
                                text: "Die Rolle ist nirgends vergeben und fällt ganz weg.",
                                action: "Löschen",
                                danger: true,
                              }}
                              onConfirm={() =>
                                deleteRole(role.id).then(
                                  (next) => done(next, `„${role.name}“ ist gelöscht.`),
                                  (problem: unknown) =>
                                    fail(errorText(problem, "Die Rolle ließ sich nicht löschen.")),
                                )
                              }
                            >
                              Löschen
                            </ConfirmButton>
                          )}
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {canEdit && editing && (
        <RoleForm
          key={editing === "neu" ? "neu" : editing.id}
          role={editing === "neu" ? null : editing}
          onSaved={(next, name) => done(next, `„${name}“ ist gespeichert.`)}
          onCancel={() => setEditing(null)}
        />
      )}
      {canEdit && merging && roles && (
        <MergeForm
          key={merging.id}
          role={merging}
          roles={roles}
          onDone={done}
          onCancel={() => setMerging(null)}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
