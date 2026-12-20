import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MailLink } from "../../components/MailLink";
import { createPortal } from "react-dom";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { ChoiceCards, Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { useModal } from "../../components/nav/useModal";
import { PersonName } from "../../components/PersonName";
import { CONTACT_TOPICS } from "../budget/api";
import {
  addContacts,
  fetchPartnerChoices,
  removeContact,
  searchProjectPeople,
  type Contact,
  type NewContact,
  type PartnerChoice,
  type PersonHit,
} from "./api";
import { ProjectPeoplePicker } from "./ProjectTeam";
import { PositionPicker, type PositionItem } from "../responsibilities/PositionPicker";
import { Link } from "../../components/Link";

type Message = { kind: "status" | "alert"; text: string } | null;

export interface ContactAddBody {
  kind: "stelle" | "intern" | "extern";
  /** Stelle (nur Software) */
  position_id?: number;
  /** Freitext (Projekt) */
  role?: string;
  /** Rolle aus einer festen Liste (Software: Rollen der Zuständigkeiten) */
  role_id?: number;
  oid?: string;
  name?: string;
  budget_contact_ids?: number[];
  new_contact?: NewContact;
}

/** Wo die Ansprechpartner hängen (Projekt, Software): Schnittstelle und Texte. */
export interface ContactsSource {
  add: (body: ContactAddBody) => Promise<Contact[]>;
  remove: (contactId: number) => Promise<Contact[]>;
  partners: () => Promise<PartnerChoice[]>;
  people: (query: string) => Promise<PersonHit[]>;
  /** „dem Projekt“, „der Software“ */
  dative: string;
  /** Beschriftung der Rolle, z. B. „Rolle im Projekt (freiwillig)“ */
  roleLabel: string;
  rolePlaceholder: string;
  /** Hinweis zu neuen Partnern, z. B. „Solange ein Projekt sie nutzt, …“ */
  partnerNote: string;
  /** Statt Freitext: Rolle aus einer Liste (Pflicht), z. B. die Rollen der Zuständigkeiten */
  roleChoices?: () => Promise<RoleChoice[]>;
  /** Intern auch (und vorrangig) Stellen aus dem Stellenplan, z. B. bei Software */
  positions?: boolean;
}

/** Eine wählbare Rolle; `allow_external`: auch für Ansprechpartner von außen. */
export interface RoleChoice {
  id: number;
  name: string;
  allow_external: boolean;
}

export function projectContactsSource(projectId: number): ContactsSource {
  return {
    // Projekte kennen keine Stellen (die Auswahl bietet sie dort nicht an)
    add: (body) =>
      addContacts(projectId, {
        ...body,
        kind: body.kind === "extern" ? "extern" : "intern",
        role: body.role ?? "",
      }),
    remove: (contactId) => removeContact(projectId, contactId),
    partners: fetchPartnerChoices,
    people: searchProjectPeople,
    dative: "dem Projekt",
    roleLabel: "Rolle im Projekt (freiwillig)",
    rolePlaceholder: "z. B. Projektleitung Dienstleister",
    partnerNote: "Solange ein Projekt sie nutzt, lassen sie sich dort nicht löschen.",
  };
}

/** Ein externer Ansprechpartner als Karte: Funktion, Zuständigkeiten, Kontaktwege. */
function ContactCard({ contact, action }: { contact: Contact; action?: ReactNode }) {
  const topics = contact.topics.map(
    (topic) => (CONTACT_TOPICS as Record<string, string>)[topic] ?? topic,
  );
  return (
    <li className={contact.active ? "project-contact" : "project-contact project-contact-old"}>
      <div className="project-contact-head">
        <strong>{contact.name}</strong>
        {contact.is_primary && <span className="pill pill-info">Hauptkontakt</span>}
        {!contact.active && <span className="pill pill-neutral">früher</span>}
        {action}
      </div>
      {(contact.role || contact.function || topics.length > 0) && (
        <span className="small">
          {[contact.role, contact.function, topics.join(", ")].filter(Boolean).join(" · ")}
        </span>
      )}
      <span className="project-contact-ways">
        {contact.email && <MailLink address={contact.email} />}
        {contact.phone && (
          <a href={`tel:${contact.phone.replace(/[^0-9+]/g, "")}`}>{contact.phone}</a>
        )}
        {contact.mobile && (
          <a href={`tel:${contact.mobile.replace(/[^0-9+]/g, "")}`}>{contact.mobile}</a>
        )}
        {contact.url && (
          <a href={contact.url} target="_blank" rel="noopener noreferrer">
            Webseite oder Portal<span className="visually-hidden"> (neues Fenster)</span>
          </a>
        )}
        {contact.contact && <span>{contact.contact}</span>}
      </span>
    </li>
  );
}

/** Ansprechpartner des Projekts: intern mit Avatar, extern nach Partner gruppiert. */
export function ContactsPanel({
  projectId,
  source: given,
  contacts,
  canEdit,
  onChanged,
  headingId = "uebersicht-ansprechpartner",
  className = "panel project-full",
}: {
  projectId?: number;
  source?: ContactsSource;
  contacts: Contact[];
  canEdit: boolean;
  onChanged: (next: Contact[]) => void;
  headingId?: string;
  className?: string;
}) {
  const source = given ?? projectContactsSource(projectId ?? 0);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const internal = contacts.filter((contact) => contact.kind !== "extern");
  const external = contacts.filter((contact) => contact.kind === "extern");
  const partners = new Map<string, Contact[]>();
  for (const contact of external) {
    const key = contact.partner_name || "Ohne Partner (frühere Angabe)";
    partners.set(key, [...(partners.get(key) ?? []), contact]);
  }

  const remove = (contact: Contact) =>
    source
      .remove(contact.id)
      .then((next) => {
        onChanged(next);
        setMessage({ kind: "status", text: `${contact.name} ist aus ${source.dative} genommen.` });
      })
      .catch((error: unknown) =>
        setMessage({ kind: "alert", text: errorText(error, "Konnte nicht entfernt werden.") }),
      );
  const removeButton = (contact: Contact) =>
    canEdit ? (
      <ConfirmButton
        className="row-button project-contact-remove"
        aria-label={`${contact.name} aus ${source.dative} nehmen`}
        title={`Aus ${source.dative} nehmen`}
        confirm={{
          title: `Aus ${source.dative} nehmen?`,
          text:
            contact.kind === "extern"
              ? `${contact.name} steht danach nicht mehr als Ansprechpartner bei ${source.dative}. In der Partnerliste des IT-Budgets bleibt der Eintrag.`
              : `${contact.name} steht danach nicht mehr als Ansprechpartner bei ${source.dative}.`,
          action: `Aus ${source.dative} nehmen`,
        }}
        onConfirm={() => remove(contact)}
      >
        <Icon name="loeschen" />
      </ConfirmButton>
    ) : null;

  return (
    <section className={className} aria-labelledby={headingId}>
      <div className="panel-head">
        <h2 id={headingId}>Ansprechpartner</h2>
        {canEdit && (
          <button type="button" className="button button-secondary" onClick={() => setAdding(true)}>
            Hinzufügen
          </button>
        )}
      </div>
      <h3 className="project-subhead">Intern</h3>
      <div className="detail-body">
        {internal.length === 0 ? (
          <p className="small">Noch niemand eingetragen.</p>
        ) : (
          <ul className="project-people">
            {internal.map((contact) => (
              <li key={contact.id}>
                {contact.kind === "stelle" && contact.vacant ? (
                  <span className="budget-muted">Niemand auf der Stelle</span>
                ) : (
                  <PersonName oid={contact.oid} name={contact.name} size="small" />
                )}
                {contact.role && <span className="small">{contact.role}</span>}
                {contact.kind === "stelle" && (
                  <span className="small zk-position">
                    {contact.position_link ? (
                      <Link to={contact.position_link}>Stelle {contact.position_label}</Link>
                    ) : (
                      `Stelle ${contact.position_label ?? ""}`
                    )}
                    {contact.vacant && <span className="pill pill-todo zk-hint">unbesetzt</span>}
                  </span>
                )}
                {contact.needs_position && (
                  <span className="pill pill-todo zk-hint">Stelle zuordnen</span>
                )}
                {removeButton(contact)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <h3 className="project-subhead">Extern</h3>
      <div className="detail-body">
        {partners.size === 0 ? (
          <p className="small">Noch niemand eingetragen.</p>
        ) : (
          [...partners.entries()].map(([partner, list]) => (
            <div key={partner} className="project-partner">
              <p className="project-partner-name">
                <strong>{partner}</strong>
                {list[0]?.partner_id && <span className="small"> · Partner aus dem IT-Budget</span>}
              </p>
              <ul className="project-contacts">
                {list.map((contact) => (
                  <ContactCard key={contact.id} contact={contact} action={removeButton(contact)} />
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
      <Feedback message={message} onClose={() => setMessage(null)} />
      {adding && (
        <AddContactDialog
          source={source}
          onClose={() => setAdding(false)}
          onAdded={(next) => {
            onChanged(next);
            setAdding(false);
            setMessage({ kind: "status", text: "Die Ansprechpartner sind hinzugefügt." });
          }}
        />
      )}
    </section>
  );
}

/** Ansprechpartner hinzufügen: intern aus Entra oder extern aus der Partnerliste des Budgets. */
function AddContactDialog({
  source,
  onClose,
  onAdded,
}: {
  source: ContactsSource;
  onClose: () => void;
  onAdded: (next: Contact[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  const [kind, setKind] = useState<"stelle" | "intern" | "extern">(
    source.positions ? "stelle" : "extern",
  );
  const [person, setPerson] = useState<PersonHit | null>(null);
  const [position, setPosition] = useState<PositionItem | null>(null);
  const [partners, setPartners] = useState<PartnerChoice[] | null>(null);
  const [partnerId, setPartnerId] = useState<string>("");
  const [picked, setPicked] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);
  const [newPartner, setNewPartner] = useState("");
  const [newName, setNewName] = useState("");
  const [newFunction, setNewFunction] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [role, setRole] = useState("");
  const [roleChoices, setRoleChoices] = useState<RoleChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offeredRoles = (roleChoices ?? []).filter(
    (choice) => kind !== "extern" || choice.allow_external,
  );

  useEffect(() => {
    source
      .roleChoices?.()
      .then(setRoleChoices, (problem: unknown) =>
        setError(errorText(problem, "Die Rollen konnten nicht geladen werden.")),
      );
    source
      .partners()
      .then(setPartners, (problem: unknown) =>
        setError(errorText(problem, "Die Partner konnten nicht geladen werden.")),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- einmal beim Öffnen
  }, []);

  const partner = partners?.find((entry) => String(entry.id) === partnerId) ?? null;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    let request: ContactAddBody;
    const listed = source.roleChoices !== undefined;
    if (listed && !offeredRoles.some((choice) => String(choice.id) === role)) {
      setError("Bitte wähle eine Rolle.");
      return;
    }
    const roleField = listed ? { role_id: Number(role) } : { role: role.trim() };
    if (kind === "stelle") {
      if (!position) {
        setError("Bitte wähle eine Stelle.");
        return;
      }
      request = { kind, ...roleField, position_id: position.position.id };
    } else if (kind === "intern") {
      if (!person) {
        setError("Bitte wähle eine Person aus.");
        return;
      }
      request = { kind, ...roleField, oid: person.oid, name: person.name };
    } else {
      const newPartnerName = partnerId === "neu" ? newPartner.trim() : "";
      const wantsNew = creating || partnerId === "neu";
      if (wantsNew && !newName.trim()) {
        setError("Bitte trag den Namen des neuen Ansprechpartners ein.");
        return;
      }
      if (partnerId === "neu" && !newPartnerName) {
        setError("Bitte trag den Namen des neuen Partners ein.");
        return;
      }
      if (!wantsNew && picked.length === 0) {
        setError("Bitte wähle mindestens einen Ansprechpartner.");
        return;
      }
      request = {
        kind,
        ...roleField,
        budget_contact_ids: picked,
        ...(wantsNew
          ? {
              new_contact: {
                partner_id: partnerId === "neu" ? null : Number(partnerId),
                partner_name: newPartnerName,
                name: newName.trim(),
                function: newFunction.trim(),
                email: newEmail.trim(),
                phone: newPhone.trim(),
              },
            }
          : {}),
      };
    }
    setBusy(true);
    setError(null);
    source
      .add(request)
      .then(onAdded)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Ansprechpartner konnten nicht hinzugefügt werden."));
        setBusy(false);
      });
  };

  return createPortal(
    <div className="confirm-backdrop" onClick={onClose}>
      <div
        ref={box}
        className="confirm-dialog project-contact-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ansprechpartner-neu-titel"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="feedback-head">
          <h2 id="ansprechpartner-neu-titel">Ansprechpartner hinzufügen</h2>
          <button type="button" className="sheet-close" aria-label="Schließen" onClick={onClose}>
            <Icon name="schliessen" />
          </button>
        </div>
        <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
          <ChoiceCards<"stelle" | "intern" | "extern">
            legend="Art"
            value={kind}
            options={[
              ...(source.positions
                ? [
                    {
                      value: "stelle" as const,
                      label: "Stelle",
                      hint: "zuständig ist, wer die Stelle besetzt",
                    },
                    {
                      value: "intern" as const,
                      label: "Person direkt",
                      hint: "nur, wenn es keine passende Stelle gibt",
                    },
                  ]
                : [
                    {
                      value: "intern" as const,
                      label: "Intern",
                      hint: "Person aus der Werkbank",
                    },
                  ]),
              { value: "extern", label: "Extern", hint: "Partner aus dem IT-Budget" },
            ]}
            onChange={setKind}
          />
          {kind === "stelle" ? (
            <PositionPicker value={position} onChange={setPosition} />
          ) : kind === "intern" ? (
            person ? (
              <p className="project-picked">
                <PersonName oid={person.oid} name={person.name} />
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setPerson(null)}
                >
                  Andere Person
                </button>
              </p>
            ) : (
              <ProjectPeoplePicker
                label="Person"
                exclude={[]}
                onPick={setPerson}
                searchPeople={source.people}
              />
            )
          ) : (
            <>
              <Field label="Partner">
                {(control) => (
                  <select
                    {...control}
                    className="field-control"
                    value={partnerId}
                    onChange={(event) => {
                      setPartnerId(event.target.value);
                      setPicked([]);
                      setCreating(event.target.value === "neu");
                    }}
                  >
                    <option value="">
                      {partners === null ? "Wird geladen …" : "Bitte wählen"}
                    </option>
                    {(partners ?? []).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                    <option value="neu">Neuer Partner …</option>
                  </select>
                )}
              </Field>
              {partnerId === "neu" && (
                <Field label="Name des neuen Partners" required>
                  {(control) => (
                    <input
                      {...control}
                      type="text"
                      maxLength={160}
                      value={newPartner}
                      onChange={(event) => setNewPartner(event.target.value)}
                    />
                  )}
                </Field>
              )}
              {partner && (
                <fieldset className="project-pick-list">
                  <legend>Ansprechpartner bei {partner.name}</legend>
                  {partner.contacts.length === 0 && (
                    <p className="small">Bei diesem Partner ist noch niemand eingetragen.</p>
                  )}
                  {partner.contacts.map((entry) => (
                    <label key={entry.id} className="check-label project-pick">
                      <input
                        type="checkbox"
                        checked={picked.includes(entry.id)}
                        onChange={(event) =>
                          setPicked(
                            event.target.checked
                              ? [...picked, entry.id]
                              : picked.filter((id) => id !== entry.id),
                          )
                        }
                      />{" "}
                      <span>
                        <strong>{entry.name}</strong>
                        {entry.function && <span className="small"> · {entry.function}</span>}
                      </span>
                      {entry.is_primary && <span className="pill pill-info">Hauptkontakt</span>}
                    </label>
                  ))}
                  {!creating && (
                    <button
                      type="button"
                      className="button button-secondary with-icon"
                      onClick={() => setCreating(true)}
                    >
                      <Icon name="plus" small />
                      Neuen Ansprechpartner bei {partner.name} anlegen
                    </button>
                  )}
                </fieldset>
              )}
              {creating && (partner || partnerId === "neu") && (
                <fieldset className="project-pick-list">
                  <legend>Neuer Ansprechpartner</legend>
                  <div className="form-grid">
                    <Field label="Name" required>
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          maxLength={160}
                          value={newName}
                          onChange={(event) => setNewName(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Funktion">
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          maxLength={120}
                          value={newFunction}
                          onChange={(event) => setNewFunction(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="E-Mail">
                      {(control) => (
                        <input
                          {...control}
                          type="email"
                          maxLength={254}
                          value={newEmail}
                          onChange={(event) => setNewEmail(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Telefon">
                      {(control) => (
                        <input
                          {...control}
                          type="tel"
                          maxLength={40}
                          value={newPhone}
                          onChange={(event) => setNewPhone(event.target.value)}
                        />
                      )}
                    </Field>
                  </div>
                </fieldset>
              )}
              <p className="hint-box small">
                Neue Partner und Ansprechpartner landen in der Partnerliste des IT-Budgets.{" "}
                {source.partnerNote}
              </p>
            </>
          )}
          {source.roleChoices ? (
            <Field label={source.roleLabel} required>
              {(control) => (
                <select {...control} value={role} onChange={(event) => setRole(event.target.value)}>
                  <option value="">bitte wählen</option>
                  {offeredRoles.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : (
            <Field label={source.roleLabel}>
              {(control) => (
                <input
                  {...control}
                  type="text"
                  maxLength={120}
                  placeholder={source.rolePlaceholder}
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                />
              )}
            </Field>
          )}
          {error && (
            <p role="alert" className="hint-box hint-bad">
              {error}
            </p>
          )}
          <div className="confirm-actions">
            <button type="button" className="button button-secondary" onClick={onClose}>
              Abbrechen
            </button>
            <button type="submit" className="button button-primary" disabled={busy}>
              Hinzufügen
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
