import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { ChoiceCards, Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { PersonPicker } from "../inventory/PersonPicker";
import type { Person } from "../inventory/api";
import {
  STATUS_LABELS as TICKET_STATUS_LABELS,
  ticketPath,
  type TicketStatus,
} from "../tickets/api";
import {
  addPerson,
  changePersonRole,
  createDrive,
  createTeam,
  deleteDrive,
  fetchSubject,
  fetchSubjectTickets,
  KIND_LABELS,
  refreshTeam,
  removePerson,
  rolesFor,
  searchContacts,
  searchPeople,
  searchTeams,
  updateDrive,
  type ContactChoice,
  type DriveInput,
  type PersonKind,
  type ResponsibilityRole,
  type ResponsiblePerson,
  type SubjectDetail,
  type SubjectTicket,
  type TeamChoice,
} from "./api";

interface ContactItem extends ComboItem {
  contact: ContactChoice;
}

function contactItem(contact: ContactChoice): ContactItem {
  return {
    id: contact.id,
    label: contact.name,
    detail: [contact.partner_name, contact.function].filter(Boolean).join(" · "),
    contact,
  };
}

interface TeamItem extends ComboItem {
  team: TeamChoice;
}

/** Team aus Entra suchen und eintragen; die Besitzer liest die Werkbank gleich mit. */
/** Verknüpfte Tickets eines Laufwerks oder Teams (eigene Bereiche einzeln, sonst die Zahl). */
function SubjectTickets({ subjectId }: { subjectId: number }) {
  const [data, setData] = useState<{ items: SubjectTicket[]; hidden: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchSubjectTickets(subjectId).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Tickets konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [subjectId]);
  return (
    <section aria-labelledby="zk-tickets">
      <h3 id="zk-tickets">Tickets</h3>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {data && data.items.length === 0 && data.hidden === 0 && (
        <p className="small budget-muted">
          Noch keine Tickets verknüpft. Verknüpfen kannst du im Ticket unter „Laufwerke und Teams“.
        </p>
      )}
      {data && data.items.length > 0 && (
        <ul className="zk-person-list">
          {data.items.map((ticket) => (
            <li key={ticket.number}>
              <Link to={ticketPath(ticket.number)}>
                #{ticket.number} {ticket.subject}
              </Link>{" "}
              <span className={ticket.open ? "pill pill-todo" : "pill"}>
                {TICKET_STATUS_LABELS[ticket.status as TicketStatus] ?? ticket.status}
              </span>{" "}
              <span className="small budget-muted">{formatDateTime(ticket.updated_at)}</span>
            </li>
          ))}
        </ul>
      )}
      {data && data.hidden > 0 && (
        <p className="small">
          {data.hidden === 1
            ? "Ein weiteres Ticket liegt in einem Bereich, den du nicht sehen darfst."
            : `${data.hidden} weitere Tickets liegen in Bereichen, die du nicht sehen darfst.`}
        </p>
      )}
    </section>
  );
}

function TeamForm({ onCreated }: { onCreated: (created: SubjectDetail) => void }) {
  const [team, setTeam] = useState<TeamItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const find = useCallback(
    (query: string) =>
      searchTeams(query.trim()).then((found) => ({
        items: found.map((hit) => ({
          id: hit.group_oid,
          label: hit.name,
          detail: hit.taken ? "schon eingetragen" : hit.description,
          team: hit,
        })),
        total: found.length,
      })),
    [],
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!team) {
      setError("Bitte wähle ein Team.");
      return;
    }
    if (team.team.taken) {
      setError("Dieses Team ist schon eingetragen.");
      return;
    }
    setBusy(true);
    setError(null);
    createTeam(team.team.group_oid)
      .then(onCreated)
      .catch((problem: unknown) =>
        setError(errorText(problem, "Das Team ließ sich nicht eintragen.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <form className="settings-form" onSubmit={submit} noValidate>
      <ComboField<TeamItem>
        label="Team"
        hint="Name des Teams in Microsoft Teams"
        required
        minLength={2}
        placeholder="Name des Teams"
        search={find}
        nothingFound={(query) => `Kein Team gefunden für „${query}“.`}
        value={team}
        onChange={setTeam}
        error={error}
      />
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Team eintragen
        </button>
      </div>
    </form>
  );
}

/** Name und Pfad eines Laufwerks: eintragen oder ändern. */
function DriveForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: DriveInput;
  submitLabel: string;
  onSubmit: (body: DriveInput) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [path, setPath] = useState(initial.path);
  const [note, setNote] = useState(initial.note);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Bitte gib einen Namen ein.");
      return;
    }
    setBusy(true);
    setError(null);
    onSubmit({ name: name.trim(), path: path.trim(), note: note.trim() })
      .catch((problem: unknown) =>
        setError(errorText(problem, "Das Laufwerk ließ sich nicht speichern.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <form className="settings-form" onSubmit={submit} noValidate>
      <Field label="Name" required error={error}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Pfad (freiwillig)" hint="z. B. \\nas-a\Planung">
        {(control) => (
          <input
            {...control}
            type="text"
            className="mono"
            value={path}
            maxLength={260}
            onChange={(event) => setPath(event.target.value)}
          />
        )}
      </Field>
      <Field label="Notiz (freiwillig)">
        {(control) => (
          <input
            {...control}
            type="text"
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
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

/** Person eintragen: aus Entra oder, wo die Rolle es erlaubt, ein Ansprechpartner von außen. */
function AddPerson({
  subject,
  roles,
  onAdded,
}: {
  subject: SubjectDetail;
  roles: ResponsibilityRole[];
  onAdded: (next: SubjectDetail, name: string) => void;
}) {
  const external = rolesFor(roles, subject.kind, true);
  const [kind, setKind] = useState<PersonKind>("intern");
  const choices = rolesFor(roles, subject.kind, kind === "extern");
  const [roleId, setRoleId] = useState("");
  const [person, setPerson] = useState<Person | null>(null);
  const [contact, setContact] = useState<ContactItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const findContacts = useCallback(
    (query: string) =>
      searchContacts(query.trim()).then((found) => ({
        items: found.map(contactItem),
        total: found.length,
      })),
    [],
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const role = choices.find((entry) => String(entry.id) === roleId);
    if (!role) {
      setError("Bitte wähle eine Rolle.");
      return;
    }
    if (kind === "intern" && !person) {
      setError("Bitte wähle eine Person aus Entra.");
      return;
    }
    if (kind === "extern" && !contact) {
      setError("Bitte wähle einen Ansprechpartner aus dem IT-Budget.");
      return;
    }
    setBusy(true);
    setError(null);
    const name = kind === "intern" ? (person?.name ?? "") : (contact?.label ?? "");
    addPerson(
      subject.id,
      kind === "intern"
        ? { role_id: role.id, kind, oid: person?.oid, name }
        : { role_id: role.id, kind, budget_contact_id: contact?.contact.id },
    )
      .then((next) => {
        setPerson(null);
        setContact(null);
        onAdded(next, `${name} ist als „${role.name}“ eingetragen.`);
      })
      .catch((problem: unknown) =>
        setError(errorText(problem, "Die Person ließ sich nicht eintragen.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <form className="settings-form zk-add" onSubmit={submit} noValidate>
      <h3>Person eintragen</h3>
      {external.length > 0 && (
        <ChoiceCards<PersonKind>
          legend="Wer?"
          value={kind}
          onChange={(next) => {
            setKind(next);
            setRoleId("");
          }}
          options={[
            { value: "intern", label: "Person aus Entra" },
            {
              value: "extern",
              label: "Ansprechpartner von außen",
              hint: "aus den Partnern im IT-Budget",
            },
          ]}
        />
      )}
      {kind === "intern" ? (
        <PersonPicker
          label="Person"
          hint="Person aus Entra"
          value={person}
          onChange={setPerson}
          find={searchPeople}
          required
        />
      ) : (
        <ComboField<ContactItem>
          label="Ansprechpartner"
          hint="Name oder Firma"
          required
          minLength={2}
          placeholder="Name oder Firma"
          search={findContacts}
          nothingFound={(query) => `Kein Ansprechpartner gefunden für „${query}“.`}
          value={contact}
          onChange={setContact}
        />
      )}
      <Field label="Rolle" required>
        {(control) => (
          <select {...control} value={roleId} onChange={(event) => setRoleId(event.target.value)}>
            <option value="">bitte wählen</option>
            {choices.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Eintragen
        </button>
      </div>
    </form>
  );
}

/** Eine Person mit Rolle: Rolle ändern und austragen (mit Bestätigung). */
function PersonRow({
  subject,
  person,
  roles,
  onChanged,
  onFailed,
}: {
  subject: SubjectDetail;
  person: ResponsiblePerson;
  roles: ResponsibilityRole[];
  onChanged: (next: SubjectDetail, note: string) => void;
  onFailed: (note: string) => void;
}) {
  const choices = rolesFor(roles, subject.kind, person.kind === "extern");
  const options = choices.some((role) => role.id === person.role_id)
    ? choices
    : [{ id: person.role_id, name: person.role } as ResponsibilityRole, ...choices];
  const label =
    person.kind === "extern" && person.partner_name
      ? `${person.name} · ${person.partner_name}`
      : person.name;
  return (
    <li className="zk-person">
      <PersonName
        oid={person.oid}
        name={person.name}
        label={label}
        external={person.kind === "extern"}
        size="small"
      />
      {subject.can_edit ? (
        <span className="zk-person-actions">
          <select
            className="field-control"
            aria-label={`Rolle von ${person.name}`}
            value={person.role_id}
            onChange={(event) =>
              changePersonRole(subject.id, person.id, Number(event.target.value)).then(
                (next) => onChanged(next, `Die Rolle von ${person.name} ist geändert.`),
                (problem: unknown) =>
                  onFailed(errorText(problem, "Die Rolle ließ sich nicht ändern.")),
              )
            }
          >
            {options.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
          <ConfirmButton
            className="button button-secondary button-dense"
            confirm={{
              title: `${person.name} austragen?`,
              text: `${person.name} ist danach nicht mehr als „${person.role}“ für ${subject.title} eingetragen.`,
              action: "Austragen",
            }}
            onConfirm={() =>
              removePerson(subject.id, person.id).then(
                (next) => onChanged(next, `${person.name} ist ausgetragen.`),
                (problem: unknown) =>
                  onFailed(errorText(problem, "Die Person ließ sich nicht austragen.")),
              )
            }
          >
            Austragen
          </ConfirmButton>
        </span>
      ) : (
        <span className="pill pill-neutral zk-role">{person.role}</span>
      )}
    </li>
  );
}

/** Blatt eines Eintrags: Angaben, Hinweise, Zuständige; ohne ID ein neues Laufwerk. */
export function SubjectSheet({
  id,
  creating = "laufwerk",
  roles,
  onChanged,
  onDeleted,
  onFailed,
}: {
  id: number | null;
  /** Ohne ID: was neu eingetragen wird */
  creating?: "laufwerk" | "team";
  roles: ResponsibilityRole[];
  onChanged: (subject: SubjectDetail | null, note: string) => void;
  /** Nach dem Löschen bzw. Austragen, mit der Rückmeldung */
  onDeleted: (note: string) => void;
  onFailed: (note: string) => void;
}) {
  const [subject, setSubject] = useState<SubjectDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (id === null) {
      return;
    }
    let active = true;
    fetchSubject(id)
      .then((result) => active && setSubject(result))
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id]);

  const update = (next: SubjectDetail, note: string) => {
    setSubject(next);
    onChanged(next, note);
  };

  if (id === null && creating === "team") {
    return (
      <div className="detail-body">
        <p className="module-label">Team</p>
        <h2>Team eintragen</h2>
        <p className="small">
          Ein Team aus Microsoft Teams. Seine Besitzer liest die Werkbank aus Entra und gleicht sie
          jeden Tag ab; weitere Rollen trägst du danach selbst ein.
        </p>
        <TeamForm
          onCreated={(created) => onChanged(created, `${created.title} ist eingetragen.`)}
        />
      </div>
    );
  }
  if (id === null) {
    return (
      <div className="detail-body">
        <p className="module-label">Laufwerk</p>
        <h2>Laufwerk eintragen</h2>
        <p className="small">
          Ein Laufwerk oder eine Freigabe, zum Beispiel auf einer NAS. Die Werkbank liest Laufwerke
          nicht aus; du trägst sie hier von Hand ein.
        </p>
        <DriveForm
          initial={{ name: "", path: "", note: "" }}
          submitLabel="Laufwerk eintragen"
          onSubmit={(body) =>
            createDrive(body).then((created) =>
              onChanged(created, `${created.title} ist eingetragen.`),
            )
          }
        />
      </div>
    );
  }
  if (missing) {
    return (
      <div className="detail-body">
        <p role="alert" className="hint-box hint-bad">
          Den Eintrag gibt es nicht mehr.
        </p>
      </div>
    );
  }
  if (!subject) {
    return (
      <div className="detail-body">
        <p role="status">Wird geladen …</p>
      </div>
    );
  }
  const byRole = new Map<string, ResponsiblePerson[]>();
  for (const person of subject.people) {
    byRole.set(person.role, [...(byRole.get(person.role) ?? []), person]);
  }
  return (
    <div className="detail-body">
      <p className="module-label">{KIND_LABELS[subject.kind]}</p>
      <h2>{subject.title}</h2>
      {subject.detail && (
        <p className={subject.kind === "laufwerk" ? "small zk-path" : "small"}>{subject.detail}</p>
      )}
      {subject.link && (
        <p>
          <Link to={subject.link}>Zur Software</Link>
        </p>
      )}
      {subject.drive?.note && <p className="small">{subject.drive.note}</p>}
      {subject.hints.length > 0 && (
        <p className="hint-box hint-warn">
          {subject.hints.join(", ")} <InfoTip term="zustaendigkeiten.pflichtrolle" />
        </p>
      )}

      {subject.kind === "team" && subject.team && (
        <section aria-labelledby="zk-besitzer">
          <h3 id="zk-besitzer">
            Besitzer aus Entra <InfoTip term="zustaendigkeiten.besitzer" />
          </h3>
          {subject.owners.length === 0 ? (
            <p className="small budget-muted">Keine Besitzer gefunden.</p>
          ) : (
            <ul className="zk-person-list">
              {subject.owners.map((owner) => (
                <li key={owner.oid} className="zk-person">
                  <PersonName oid={owner.oid} name={owner.name} size="small" />
                  <span className="zk-person-actions">
                    <span className="pill pill-info zk-role">Besitzer · Entra</span>
                    {!owner.enabled && (
                      <span className="small budget-muted">Konto deaktiviert</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="small budget-muted">
            {subject.team.synced_at
              ? `Stand ${formatDateTime(subject.team.synced_at)}. Ändern kannst du die Besitzer nur in Teams oder Entra.`
              : "Noch nicht abgeglichen."}
          </p>
          {subject.team.sync_error && (
            <p className="hint-box hint-bad small">{subject.team.sync_error}</p>
          )}
          {subject.can_edit && (
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  refreshTeam(subject.id).then(
                    (next) => update(next, `Die Besitzer von ${next.title} sind abgeglichen.`),
                    (problem: unknown) =>
                      onFailed(errorText(problem, "Der Abgleich mit Entra ist fehlgeschlagen.")),
                  )
                }
              >
                Jetzt abgleichen
              </button>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="zk-zustaendig">
        <h3 id="zk-zustaendig">Zuständig</h3>
        {subject.people.length === 0 ? (
          <p className="small budget-muted">Noch niemand eingetragen.</p>
        ) : (
          [...byRole.entries()].map(([role, people]) => (
            <div key={role} className="zk-role-group">
              <p className="small zk-role-title">{role}</p>
              <ul className="zk-person-list">
                {people.map((person) => (
                  <PersonRow
                    key={person.id}
                    subject={subject}
                    person={person}
                    roles={roles}
                    onChanged={update}
                    onFailed={onFailed}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      {subject.can_edit && <AddPerson subject={subject} roles={roles} onAdded={update} />}

      {subject.kind !== "software" && <SubjectTickets key={subject.id} subjectId={subject.id} />}
      {subject.kind !== "software" && (
        <DokuBacklinks key={`doku-${subject.id}`} kind={subject.kind} id={subject.id} />
      )}

      {subject.kind === "team" && subject.can_edit && (
        <section aria-labelledby="zk-team" className="zk-drive">
          <h3 id="zk-team">Team</h3>
          <div className="actions">
            <ConfirmButton
              className="button button-secondary button-danger"
              confirm={{
                title: `${subject.title} austragen?`,
                text: `Das Team und seine ${subject.people.length} Zuständigkeit(en) fallen aus der Werkbank. In Teams und Entra ändert sich nichts.`,
                action: "Austragen",
                danger: true,
              }}
              onConfirm={() =>
                deleteDrive(subject.id).then(
                  () => onDeleted(`${subject.title} ist ausgetragen.`),
                  (problem: unknown) =>
                    onFailed(errorText(problem, "Das Team ließ sich nicht austragen.")),
                )
              }
            >
              Team austragen
            </ConfirmButton>
          </div>
        </section>
      )}

      {subject.kind === "laufwerk" && subject.can_edit && subject.drive && (
        <section aria-labelledby="zk-angaben" className="zk-drive">
          <h3 id="zk-angaben">Angaben zum Laufwerk</h3>
          {editing ? (
            <DriveForm
              initial={subject.drive}
              submitLabel="Änderungen speichern"
              onCancel={() => setEditing(false)}
              onSubmit={(body) =>
                updateDrive(subject.id, body).then((next) => {
                  setEditing(false);
                  update(next, `${next.title} ist gespeichert.`);
                })
              }
            />
          ) : (
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setEditing(true)}
              >
                Name und Pfad ändern
              </button>
              <ConfirmButton
                className="button button-secondary button-danger"
                confirm={{
                  title: `${subject.title} löschen?`,
                  text: `Das Laufwerk und seine ${subject.people.length} Zuständigkeit(en) werden gelöscht.`,
                  action: "Löschen",
                  danger: true,
                }}
                onConfirm={() =>
                  deleteDrive(subject.id).then(
                    () => onDeleted(`${subject.title} ist gelöscht.`),
                    (problem: unknown) =>
                      onFailed(errorText(problem, "Das Laufwerk ließ sich nicht löschen.")),
                  )
                }
              >
                Laufwerk löschen
              </ConfirmButton>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
