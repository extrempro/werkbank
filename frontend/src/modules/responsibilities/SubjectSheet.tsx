import { EntrySheet } from "../../components/EntrySheet";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { ChoiceCards, Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { FormDialog } from "../../components/FormDialog";
import { MenuButton } from "../../components/MenuButton";
import { SUBJECT_LOOK } from "./subjectLook";
import type { SheetPaging } from "../../components/DetailSheet";
import { PersonPicker } from "../inventory/PersonPicker";
import type { Person } from "../inventory/api";
import {
  STATUS_LABELS as TICKET_STATUS_LABELS,
  ticketPath,
  type TicketStatus,
} from "../tickets/api";
import { PositionPicker, type PositionItem } from "./PositionPicker";
import { personText } from "./people";
import {
  addPerson,
  assignPosition,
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
  if (data && data.items.length + data.hidden === 0) {
    return null;
  }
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

function TeamForm({
  onCreated,
  onClose,
}: {
  onCreated: (created: SubjectDetail) => void;
  onClose: () => void;
}) {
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
    <FormDialog
      narrow
      title="Team eintragen"
      sub="Die Besitzer liest die Werkbank aus Entra und gleicht sie jeden Tag ab."
      dirty={team !== null}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Team eintragen
        </button>
      }
    >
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
    </FormDialog>
  );
}

/** Name und Pfad eines Laufwerks: eintragen oder ändern. */
function DriveForm({
  initial,
  submitLabel,
  title,
  onSubmit,
  onCancel,
}: {
  initial: DriveInput;
  submitLabel: string;
  title: string;
  onSubmit: (body: DriveInput) => Promise<unknown>;
  onCancel: () => void;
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
    <FormDialog
      narrow
      title={title}
      dirty={name !== initial.name || path !== initial.path || note !== initial.note}
      busy={busy}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {submitLabel}
        </button>
      }
    >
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
    </FormDialog>
  );
}

/** Person eintragen: aus Entra oder, wo die Rolle es erlaubt, ein Ansprechpartner von außen. */
function AddPerson({
  subject,
  roles,
  onAdded,
  onClose,
}: {
  subject: SubjectDetail;
  roles: ResponsibilityRole[];
  onClose: () => void;
  onAdded: (next: SubjectDetail, name: string) => void;
}) {
  const external = rolesFor(roles, subject.kind, true);
  const [kind, setKind] = useState<PersonKind>("stelle");
  const choices = rolesFor(roles, subject.kind, kind === "extern");
  const [roleId, setRoleId] = useState("");
  const [person, setPerson] = useState<Person | null>(null);
  const [contact, setContact] = useState<ContactItem | null>(null);
  const [position, setPosition] = useState<PositionItem | null>(null);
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
    if (kind === "stelle" && !position) {
      setError("Bitte wähle eine Stelle.");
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
    const name =
      kind === "stelle"
        ? `Stelle ${position?.label ?? ""}`
        : kind === "intern"
          ? (person?.name ?? "")
          : (contact?.label ?? "");
    addPerson(
      subject.id,
      kind === "stelle"
        ? { role_id: role.id, kind, position_id: position?.position.id }
        : kind === "intern"
          ? { role_id: role.id, kind, oid: person?.oid, name }
          : { role_id: role.id, kind, budget_contact_id: contact?.contact.id },
    )
      .then((next) => {
        setPerson(null);
        setContact(null);
        setPosition(null);
        onAdded(next, `${name} ist als „${role.name}“ eingetragen.`);
      })
      .catch((problem: unknown) => setError(errorText(problem, "Das ließ sich nicht eintragen.")))
      .finally(() => setBusy(false));
  };
  return (
    <FormDialog
      narrow
      title="Zuständige eintragen"
      sub={
        <>
          {subject.title} <InfoTip term="zustaendigkeiten.stelle" />
        </>
      }
      dirty={Boolean(person || contact || position || roleId)}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Eintragen
        </button>
      }
    >
      <ChoiceCards<PersonKind>
        legend="Wer?"
        value={kind}
        onChange={(next) => {
          setKind(next);
          setRoleId("");
          setError(null);
        }}
        options={[
          {
            value: "stelle",
            label: "Stelle",
            hint: "zuständig ist, wer die Stelle besetzt",
          },
          {
            value: "intern",
            label: "Person direkt",
            hint: "nur, wenn es keine passende Stelle gibt",
          },
          ...(external.length > 0
            ? [
                {
                  value: "extern" as const,
                  label: "Ansprechpartner von außen",
                  hint: "aus den Partnern im IT-Budget",
                },
              ]
            : []),
        ]}
      />
      {kind === "stelle" ? (
        <PositionPicker value={position} onChange={setPosition} />
      ) : kind === "intern" ? (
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
    </FormDialog>
  );
}

/** Person direkt aus dem Umzug: Stelle zuordnen oder bewusst als Person lassen. */
function AssignPosition({
  subject,
  person,
  onChanged,
  onFailed,
}: {
  subject: SubjectDetail;
  person: ResponsiblePerson;
  onChanged: (next: SubjectDetail, note: string) => void;
  onFailed: (note: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<PositionItem | null>(null);
  if (!open) {
    return (
      <span className="zk-assign">
        <span className="pill pill-todo">Stelle zuordnen</span>
        <button
          type="button"
          className="button button-secondary button-dense"
          onClick={() => setOpen(true)}
        >
          Stelle wählen
        </button>
        <ConfirmButton
          className="button button-ghost button-dense"
          confirm={{
            title: `${person.name} als Person lassen?`,
            text: `${person.name} bleibt direkt eingetragen, ohne Stelle. Der Hinweis „Stelle zuordnen“ verschwindet.`,
            action: "Als Person lassen",
          }}
          onConfirm={() =>
            assignPosition(subject.id, person.id, null).then(
              (next) => onChanged(next, `${person.name} bleibt als Person eingetragen.`),
              (problem: unknown) => onFailed(errorText(problem, "Das ließ sich nicht speichern.")),
            )
          }
        >
          Als Person lassen
        </ConfirmButton>
      </span>
    );
  }
  return (
    <div className="zk-assign-form">
      <PositionPicker
        label={`Stelle für ${person.name}`}
        value={position}
        onChange={setPosition}
        autoFocus
      />
      <div className="actions">
        <ConfirmButton
          className="button button-primary button-dense"
          disabled={!position}
          confirm={{
            title: "Stelle zuordnen?",
            text: `Statt ${person.name} ist danach die Stelle ${position?.label ?? ""} als „${person.role}“ eingetragen. Zuständig ist dann, wer die Stelle besetzt.`,
            action: "Zuordnen",
          }}
          onConfirm={() =>
            position
              ? assignPosition(subject.id, person.id, position.position.id).then(
                  (next) => onChanged(next, `Die Stelle ${position.label} ist zugeordnet.`),
                  (problem: unknown) =>
                    onFailed(errorText(problem, "Die Stelle ließ sich nicht zuordnen.")),
                )
              : Promise.resolve()
          }
        >
          Zuordnen
        </ConfirmButton>
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => {
            setOpen(false);
            setPosition(null);
          }}
        >
          Abbrechen
        </button>
      </div>
    </div>
  );
}

/** Stelle einer Zuständigkeit: mit Link in den Stellenplan, wenn erlaubt. */
export function PositionLine({ person }: { person: ResponsiblePerson }) {
  if (person.kind !== "stelle") {
    return null;
  }
  const label = `Stelle ${person.position_label ?? ""}`;
  return (
    <span className="small zk-position">
      {person.position_link ? <Link to={person.position_link}>{label}</Link> : label}
      {person.vacant && <span className="pill pill-todo zk-hint">unbesetzt</span>}
    </span>
  );
}

/** Wer zuständig ist, als Text: bei Stellen die Person (oder „unbesetzt“). */
function who(person: ResponsiblePerson): string {
  if (person.kind === "stelle") {
    return person.vacant ? `Stelle ${person.position_label ?? ""}` : person.name;
  }
  return person.name;
}

/** Eine Zuständigkeit: ansehen; Rolle ändern und austragen hinter „…“ */
function PersonRow({
  subject,
  person,
  onRole,
  onRemove,
  onChanged,
  onFailed,
}: {
  subject: SubjectDetail;
  person: ResponsiblePerson;
  onRole: () => void;
  onRemove: () => void;
  onChanged: (next: SubjectDetail, note: string) => void;
  onFailed: (note: string) => void;
}) {
  return (
    <li className="zk-person-row">
      <span className="zk-person-who">
        {person.kind === "stelle" && person.vacant ? (
          <span className="budget-muted">Niemand auf der Stelle</span>
        ) : (
          <PersonName
            oid={person.oid}
            name={person.name}
            label={person.kind === "stelle" ? person.name : personText(person)}
            external={person.kind === "extern"}
            size="small"
          />
        )}
        <PositionLine person={person} />
      </span>
      {subject.can_edit && (
        <MenuButton
          label={`Aktionen für ${who(person)}`}
          actions={[
            { label: "Rolle ändern", icon: "bearbeiten", run: onRole },
            { label: "Austragen", icon: "loeschen", run: onRemove },
          ]}
        />
      )}
      {subject.can_edit && person.needs_position && (
        <AssignPosition
          subject={subject}
          person={person}
          onChanged={onChanged}
          onFailed={onFailed}
        />
      )}
    </li>
  );
}
function RoleDialog({
  subject,
  person,
  roles,
  onClose,
  onChanged,
  onFailed,
}: {
  subject: SubjectDetail;
  person: ResponsiblePerson;
  roles: ResponsibilityRole[];
  onClose: () => void;
  onChanged: (next: SubjectDetail, note: string) => void;
  onFailed: (note: string) => void;
}) {
  const [role, setRole] = useState(String(person.role_id));
  return (
    <FormDialog
      narrow
      title={`Rolle von ${who(person)}`}
      sub={subject.title}
      dirty={role !== String(person.role_id)}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        changePersonRole(subject.id, person.id, Number(role))
          .then(
            (next) => onChanged(next, `Die Rolle von ${who(person)} ist geändert.`),
            (problem: unknown) => onFailed(errorText(problem, "Die Rolle ließ sich nicht ändern.")),
          )
          .finally(onClose);
      }}
      actions={
        <button type="submit" className="button button-primary">
          Speichern
        </button>
      }
    >
      <Field label="Rolle" required>
        {(control) => (
          <select {...control} value={role} onChange={(event) => setRole(event.target.value)}>
            {rolesFor(roles, subject.kind, person.kind === "extern").map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        )}
      </Field>
    </FormDialog>
  );
}

/** Wortlaut beim Löschen eines Laufwerks und beim Austragen eines Teams */
const REMOVAL = {
  team: {
    button: "Team austragen",
    verb: "austragen",
    action: "Austragen",
    done: "ausgetragen",
    failed: "Das Team ließ sich nicht austragen.",
    text: (people: number) =>
      `Das Team und seine ${people} Zuständigkeit(en) fallen aus der Werkbank. In Teams und Entra ändert sich nichts.`,
  },
  laufwerk: {
    button: "Laufwerk löschen",
    verb: "löschen",
    action: "Löschen",
    done: "gelöscht",
    failed: "Das Laufwerk ließ sich nicht löschen.",
    text: (people: number) => `Das Laufwerk und seine ${people} Zuständigkeit(en) werden gelöscht.`,
  },
};

/** Blatt eines Eintrags: Angaben, Hinweise, Zuständige; ohne ID ein neues Laufwerk. */
export function SubjectSheet({
  id,
  creating = "laufwerk",
  roles,
  paging,
  onClose,
  onChanged,
  onDeleted,
  onFailed,
}: {
  paging: SheetPaging;
  onClose: () => void;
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
  const [missing, setMissing] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [roleOf, setRoleOf] = useState<ResponsiblePerson | null>(null);
  const [ask, confirmDialog] = useConfirm();

  useEffect(() => {
    if (id === null) {
      return;
    }
    let active = true;
    fetchSubject(id)
      .then((result) => active && setSubject(result))
      .catch(() => active && setMissing(id));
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
      <TeamForm
        onClose={onClose}
        onCreated={(created) => onChanged(created, `${created.title} ist eingetragen.`)}
      />
    );
  }
  if (id === null) {
    return (
      <DriveForm
        title="Laufwerk eintragen"
        initial={{ name: "", path: "", note: "" }}
        submitLabel="Laufwerk eintragen"
        onCancel={onClose}
        onSubmit={(body) =>
          createDrive(body).then((created) =>
            onChanged(created, `${created.title} ist eingetragen.`),
          )
        }
      />
    );
  }
  // Beim Blättern bleibt der vorige Eintrag stehen, bis der nächste geladen ist
  if (missing === id || !subject) {
    return (
      <DetailSheet label="Zuständigkeiten" onClose={onClose} paging={paging}>
        <div className="detail-body">
          {missing === id ? (
            <p role="alert" className="hint-box hint-bad">
              Den Eintrag gibt es nicht mehr.
            </p>
          ) : (
            <Loading />
          )}
        </div>
      </DetailSheet>
    );
  }
  const byRole = new Map<string, ResponsiblePerson[]>();
  for (const person of subject.people) {
    byRole.set(person.role, [...(byRole.get(person.role) ?? []), person]);
  }
  const look = SUBJECT_LOOK[subject.kind];
  const removal = REMOVAL[subject.kind === "team" ? "team" : "laufwerk"];
  const missingRoles = roles.filter(
    (role) =>
      role.offered &&
      { software: role.required_software, laufwerk: role.required_drive, team: role.required_team }[
        subject.kind
      ] &&
      !subject.people.some((person) => person.role_id === role.id),
  );
  return (
    <>
      <EntrySheet
        id={subject.id}
        label={`Zuständigkeiten für ${subject.title}`}
        onClose={onClose}
        paging={paging}
        icon={look.icon}
        title={subject.title}
        sub={KIND_LABELS[subject.kind]}
        facts={{
          facts: [
            subject.kind === "laufwerk" && {
              label: "Pfad",
              value: (
                <>
                  <span className="mono dns-wrap">{subject.detail}</span>
                  <CopyButton value={subject.detail} label="Pfad kopieren" />
                </>
              ),
            },
            subject.kind === "software" && subject.detail
              ? { label: "Partner", value: subject.detail }
              : null,
            subject.link
              ? { label: "Software", value: <Link to={subject.link}>Zur Software</Link> }
              : null,
            subject.team && {
              label: "Abgeglichen",
              value: subject.team.synced_at ? formatDateTime(subject.team.synced_at) : "noch nicht",
            },
          ],
          note: subject.drive?.note,
        }}
        hints={subject.hints.map((hint) => ({
          key: hint,
          text: (
            <>
              {hint} <InfoTip term="zustaendigkeiten.pflichtrolle" />
            </>
          ),
        }))}
        foot={
          subject.can_edit && (
            <>
              <button
                type="button"
                className="button button-primary"
                onClick={() => setAdding(true)}
              >
                Zuständige eintragen
              </button>
              {subject.kind === "laufwerk" && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setEditing(true)}
                >
                  Bearbeiten
                </button>
              )}
              {subject.kind === "team" && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() =>
                    void refreshTeam(subject.id).then(
                      (next) => update(next, `Die Besitzer von ${next.title} sind abgeglichen.`),
                      (problem: unknown) =>
                        onFailed(errorText(problem, "Der Abgleich mit Entra ist fehlgeschlagen.")),
                    )
                  }
                >
                  Jetzt abgleichen
                </button>
              )}
              {subject.kind !== "software" && (
                <span className="detail-sheet-foot-end">
                  <ConfirmButton
                    className="button button-secondary button-danger"
                    confirm={{
                      title: `${subject.title} ${removal.verb}?`,
                      text: removal.text(subject.people.length),
                      action: removal.action,
                      danger: true,
                    }}
                    onConfirm={() =>
                      deleteDrive(subject.id).then(
                        () => onDeleted(`${subject.title} ist ${removal.done}.`),
                        (problem: unknown) => onFailed(errorText(problem, removal.failed)),
                      )
                    }
                  >
                    {removal.button}
                  </ConfirmButton>
                </span>
              )}
            </>
          )
        }
      >
        {subject.kind === "team" && (
          <section>
            <h3>
              Besitzer aus Entra <InfoTip term="zustaendigkeiten.besitzer" />
            </h3>
            {subject.owners.length === 0 ? (
              <p className="small budget-muted">Keine Besitzer gefunden.</p>
            ) : (
              <ul className="zk-person-list">
                {subject.owners.map((owner) => (
                  <li key={owner.oid}>
                    <PersonName oid={owner.oid} name={owner.name} size="small" />
                    {!owner.enabled && (
                      <span className="small budget-muted">Konto deaktiviert</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="small budget-muted">
              Ändern kannst du die Besitzer nur in Teams oder Entra.
            </p>
            {subject.team?.sync_error && (
              <p className="hint-box hint-bad small">{subject.team.sync_error}</p>
            )}
          </section>
        )}
        <section>
          <h3>Zuständig</h3>
          <dl className="zk-roles">
            {[...byRole.entries()].map(([role, people]) => (
              <div key={role}>
                <dt>{role}</dt>
                <dd>
                  <ul className="zk-role-people">
                    {people.map((person) => (
                      <PersonRow
                        key={person.id}
                        subject={subject}
                        person={person}
                        onRole={() => setRoleOf(person)}
                        onChanged={update}
                        onFailed={onFailed}
                        onRemove={() =>
                          ask(
                            {
                              title: `${who(person)} austragen?`,
                              text: `${who(person)} ist danach nicht mehr als „${person.role}“ für ${subject.title} eingetragen.`,
                              action: "Austragen",
                            },
                            () =>
                              removePerson(subject.id, person.id).then(
                                (next) => update(next, `${who(person)} ist ausgetragen.`),
                                (problem: unknown) =>
                                  onFailed(errorText(problem, "Das ließ sich nicht austragen.")),
                              ),
                          )
                        }
                      />
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
            {missingRoles.map((role) => (
              <div key={role.id} data-leer="">
                <dt>{role.name}</dt>
                <dd>
                  <span className="budget-muted">noch niemand</span>
                </dd>
              </div>
            ))}
          </dl>
          {subject.people.length === 0 && missingRoles.length === 0 && (
            <p className="small budget-muted">Noch niemand eingetragen.</p>
          )}
        </section>
        {subject.kind !== "software" && <SubjectTickets key={subject.id} subjectId={subject.id} />}
        {subject.kind !== "software" && (
          <DokuBacklinks key={`doku-${subject.id}`} kind={subject.kind} id={subject.id} />
        )}
      </EntrySheet>
      {adding && (
        <AddPerson
          subject={subject}
          roles={roles}
          onClose={() => setAdding(false)}
          onAdded={(next, note) => {
            setAdding(false);
            update(next, note);
          }}
        />
      )}
      {roleOf && (
        <RoleDialog
          subject={subject}
          person={roleOf}
          roles={roles}
          onClose={() => setRoleOf(null)}
          onChanged={update}
          onFailed={onFailed}
        />
      )}
      {editing && subject.drive && (
        <DriveForm
          title={`${subject.title} bearbeiten`}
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
      )}
      {confirmDialog}
    </>
  );
}
