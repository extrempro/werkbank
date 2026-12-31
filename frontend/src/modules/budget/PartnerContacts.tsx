import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Loading } from "../../components/Loading";
import { MailLink } from "../../components/MailLink";
import { createPortal } from "react-dom";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import {
  CheckChips,
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { useModal } from "../../components/nav/useModal";
import { BUDGET_PARTNERS_PATH } from "../../navigation";
import {
  CONTACT_TOPICS,
  createContact,
  deleteContact,
  fetchContacts,
  updateContact,
  type Contact,
  type ContactTopic,
  type ContactUpdate,
} from "./api";

/* IT-Budget › Partner › Ansprechpartner: Personen oder Teams mit Kontaktwegen, ein Hauptkontakt
   je Partner. Nur für Budget-Bearbeiter und -Verwaltung (personenbezogene Daten). */

const TOPIC_OPTIONS = (Object.keys(CONTACT_TOPICS) as ContactTopic[]).map((value) => ({
  value,
  label: CONTACT_TOPICS[value],
}));

const EMPTY: ContactUpdate = {
  name: "",
  function: "",
  topics: [],
  email: "",
  phone: "",
  mobile: "",
  hours: "",
  url: "",
  note: "",
  is_primary: false,
  active: true,
  contract_ids: [],
};

const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}$/;
const PHONE = /^[0-9+()/ .-]{3,40}$/;

export interface ContractRef {
  id: number;
  title: string;
}

function telHref(value: string): string {
  return `tel:${value.replace(/[^0-9+]/g, "")}`;
}

function update(contact: Contact): ContactUpdate {
  return {
    name: contact.name,
    function: contact.function,
    topics: contact.topics,
    email: contact.email,
    phone: contact.phone,
    mobile: contact.mobile,
    hours: contact.hours,
    url: contact.url,
    note: contact.note,
    is_primary: contact.is_primary,
    active: contact.active,
    contract_ids: contact.contract_ids,
  };
}

export function PartnerContacts({
  partnerId,
  contracts,
  canEdit,
  usage = {},
  onMessage,
}: {
  partnerId: number;
  contracts: readonly ContractRef[];
  canEdit: boolean;
  /** Je Ansprechpartner: in wie vielen IT-Projekten er steht */
  usage?: Readonly<Record<string, number>>;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Contact | "neu" | null>(null);
  const [showOld, setShowOld] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

  const reload = () =>
    fetchContacts(partnerId).then(
      (rows) => {
        setContacts(rows);
        setFailed(false);
      },
      () => setFailed(true),
    );

  useEffect(() => {
    let active = true;
    fetchContacts(partnerId).then(
      (rows) => active && setContacts(rows),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [partnerId]);

  const open = (target: Contact | "neu") => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditing(target);
  };
  const closeDialog = () => {
    setEditing(null);
    opener.current?.focus();
  };

  const current = (contacts ?? []).filter((contact) => contact.active);
  const old = (contacts ?? []).filter((contact) => !contact.active);
  const titles = new Map(contracts.map((contract) => [contract.id, contract.title]));

  const makePrimary = (contact: Contact) =>
    updateContact(contact.id, { ...update(contact), is_primary: true }).then(
      () => {
        onMessage({ kind: "status", text: `${contact.name} ist jetzt Hauptkontakt.` });
        return reload();
      },
      (problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Der Hauptkontakt konnte nicht geändert werden."),
        }),
    );

  const card = (contact: Contact) => (
    <article
      key={contact.id}
      className={[
        "contact-card",
        contact.is_primary ? "contact-card-primary" : "",
        contact.active ? "" : "contact-card-old",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label={contact.name}
    >
      <div className="contact-head">
        <div>
          <h3>{contact.name}</h3>
          {contact.function && <span className="small">{contact.function}</span>}
        </div>
        {contact.is_primary && <span className="pill pill-info">Hauptkontakt</span>}
        {!contact.active && <span className="pill pill-neutral">früher</span>}
      </div>
      {contact.topics.length > 0 && (
        <div className="contact-topics">
          {contact.topics.map((topic) => (
            <span key={topic} className="pill pill-neutral">
              {CONTACT_TOPICS[topic]}
            </span>
          ))}
        </div>
      )}
      {(contact.email || contact.phone || contact.mobile || contact.hours || contact.url) && (
        <dl className="contact-ways">
          {contact.email && (
            <>
              <dt>E-Mail</dt>
              <dd>
                <MailLink address={contact.email} />
              </dd>
            </>
          )}
          {contact.phone && (
            <>
              <dt>Telefon</dt>
              <dd>
                <a href={telHref(contact.phone)}>{contact.phone}</a>
              </dd>
            </>
          )}
          {contact.mobile && (
            <>
              <dt>Mobil</dt>
              <dd>
                <a href={telHref(contact.mobile)}>{contact.mobile}</a>
              </dd>
            </>
          )}
          {contact.hours && (
            <>
              <dt>Erreichbar</dt>
              <dd>{contact.hours}</dd>
            </>
          )}
          {contact.url && (
            <>
              <dt>Web</dt>
              <dd>
                <a href={contact.url} target="_blank" rel="noopener noreferrer">
                  {contact.url.replace(/^https:\/\//, "")}
                </a>
              </dd>
            </>
          )}
        </dl>
      )}
      {contact.contract_ids.length > 0 && (
        <span className="small">
          Zuständig für:{" "}
          {contact.contract_ids.map((id) => titles.get(id) ?? `Vertrag ${id}`).join(", ")}
        </span>
      )}
      {contact.note && <span className="small">{contact.note}</span>}
      {(usage[String(contact.id)] ?? 0) > 0 && (
        <span className="small">
          In {usage[String(contact.id)]}{" "}
          {usage[String(contact.id)] === 1 ? "IT-Projekt" : "IT-Projekten"} eingetragen
        </span>
      )}
      {canEdit && (
        <div className="contact-actions">
          <button type="button" className="button button-secondary" onClick={() => open(contact)}>
            Bearbeiten
          </button>
          {contact.active && !contact.is_primary && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void makePrimary(contact)}
            >
              Als Hauptkontakt
            </button>
          )}
          {(usage[String(contact.id)] ?? 0) === 0 && (
            <ConfirmButton
              className="button button-secondary"
              confirm={{
                title: `${contact.name} löschen?`,
                text: "Die Angaben werden endgültig entfernt. Verträge, für die dieser Kontakt eingetragen ist, zeigen danach den Hauptkontakt. Ist jemand nur ausgeschieden, kannst du ihn stattdessen als „früher“ markieren.",
                action: "Löschen",
                danger: true,
              }}
              onConfirm={() =>
                deleteContact(contact.id).then(
                  () => {
                    onMessage({ kind: "status", text: `${contact.name} ist gelöscht.` });
                    return reload();
                  },
                  (problem: unknown) =>
                    onMessage({
                      kind: "alert",
                      text: errorText(problem, "Der Ansprechpartner konnte nicht gelöscht werden."),
                    }),
                )
              }
            >
              Löschen
            </ConfirmButton>
          )}
        </div>
      )}
    </article>
  );

  return (
    <section className="panel budget-section" aria-labelledby="partner-ansprechpartner">
      <div className="budget-section-head">
        <h2 id="partner-ansprechpartner">
          Ansprechpartner ({current.length})
          <InfoTip term="budget.ansprechpartner" />
        </h2>
        {canEdit && (
          <button type="button" className="button" onClick={() => open("neu")}>
            Ansprechpartner hinzufügen
          </button>
        )}
      </div>
      {failed && (
        <p role="alert" className="small">
          Die Ansprechpartner konnten nicht geladen werden.
        </p>
      )}
      {contacts === null && !failed && <Loading />}
      {contacts && current.length === 0 && (
        <p className="small">
          Noch keine Ansprechpartner. Trag ein, wen du bei diesem Partner wofür erreichst.
        </p>
      )}
      {current.length > 0 && <div className="contact-grid">{current.map(card)}</div>}
      {old.length > 0 && (
        <>
          <button
            type="button"
            className="button button-secondary"
            aria-expanded={showOld}
            onClick={() => setShowOld(!showOld)}
          >
            {showOld
              ? "Frühere Ansprechpartner ausblenden"
              : `${old.length} ${old.length === 1 ? "früheren Ansprechpartner" : "frühere Ansprechpartner"} anzeigen`}
          </button>
          {showOld && <div className="contact-grid">{old.map(card)}</div>}
        </>
      )}
      {editing && (
        <ContactDialog
          partnerId={partnerId}
          contact={editing === "neu" ? null : editing}
          contracts={contracts}
          first={current.length === 0}
          onClose={closeDialog}
          onSaved={(saved, created) => {
            closeDialog();
            onMessage({
              kind: "status",
              text: created ? `${saved.name} ist angelegt.` : `${saved.name} ist gespeichert.`,
            });
            void reload();
          }}
        />
      )}
    </section>
  );
}

function ContactDialog({
  partnerId,
  contact,
  contracts,
  first,
  onClose,
  onSaved,
}: {
  partnerId: number;
  contact: Contact | null;
  contracts: readonly ContractRef[];
  /** Erster Ansprechpartner: gleich Hauptkontakt */
  first: boolean;
  onClose: () => void;
  onSaved: (contact: Contact, created: boolean) => void;
}) {
  const box = useRef<HTMLFormElement>(null);
  const titleId = useId();
  const [form, setForm] = useState<ContactUpdate>(
    contact ? update(contact) : { ...EMPTY, is_primary: first },
  );
  const [problems, setProblems] = useState<Problem[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useModal(box, true, onClose);

  const check = (values: ContactUpdate): Problem[] => {
    const found: Problem[] = [];
    if (!values.name.trim()) {
      found.push({
        id: "ap-name",
        label: "Name",
        text: "Trag einen Namen oder eine Bezeichnung ein.",
      });
    }
    if (values.email && !EMAIL.test(values.email.trim())) {
      found.push({
        id: "ap-email",
        label: "E-Mail",
        text: "Das ist keine gültige E-Mail-Adresse.",
      });
    }
    if (values.phone && !PHONE.test(values.phone.trim())) {
      found.push({
        id: "ap-telefon",
        label: "Telefon",
        text: "Nur Ziffern, Leerzeichen und + ( ) / - .",
      });
    }
    if (values.mobile && !PHONE.test(values.mobile.trim())) {
      found.push({
        id: "ap-mobil",
        label: "Mobil",
        text: "Nur Ziffern, Leerzeichen und + ( ) / - .",
      });
    }
    if (values.url && !/^https:\/\/\S{3,}$/.test(values.url.trim())) {
      found.push({
        id: "ap-web",
        label: "Web oder Portal",
        text: "Die Adresse muss mit https:// beginnen.",
      });
    }
    return found;
  };
  const set = <K extends keyof ContactUpdate>(key: K, value: ContactUpdate[K]) => {
    const next = { ...form, [key]: value };
    // Früher und Hauptkontakt schließen sich aus
    if (key === "active" && value === false) {
      next.is_primary = false;
    }
    setForm(next);
    if (tried) {
      setProblems(check(next));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const found = check(form);
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const body: ContactUpdate = {
      ...form,
      name: form.name.trim(),
      function: form.function.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      mobile: form.mobile.trim(),
      hours: form.hours.trim(),
      url: form.url.trim(),
      note: form.note.trim(),
    };
    setBusy(true);
    setError(null);
    (contact ? updateContact(contact.id, body) : createContact(partnerId, body)).then(
      (saved) => onSaved(saved, contact === null),
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Der Ansprechpartner konnte nicht gespeichert werden."));
      },
    );
  };

  const text = (
    key: "name" | "function" | "email" | "phone" | "mobile" | "hours" | "url" | "note",
    label: string,
    id: string,
    extra: { required?: boolean; type?: string; max: number; hint?: string; wide?: boolean },
  ) => (
    <Field
      label={label}
      id={id}
      required={extra.required}
      hint={extra.hint}
      error={problemFor(problems, id)}
      wide={extra.wide}
    >
      {(control) => (
        <input
          {...control}
          type={extra.type ?? "text"}
          value={form[key]}
          maxLength={extra.max}
          onChange={(event) => set(key, event.target.value)}
        />
      )}
    </Field>
  );

  return createPortal(
    <div className="confirm-backdrop" onClick={onClose}>
      <form
        ref={box}
        className="confirm-dialog contact-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
        noValidate
      >
        <h2 id={titleId}>
          {contact ? "Ansprechpartner bearbeiten" : "Ansprechpartner hinzufügen"}
        </h2>
        <RequiredNote />
        <ErrorSummary problems={problems} />
        <div className="contact-form">
          {text("name", "Name oder Bezeichnung", "ap-name", {
            required: true,
            max: 160,
            hint: "Eine Person oder ein Team, z. B. „Support-Team“.",
            wide: true,
          })}
          {text("function", "Funktion", "ap-funktion", { max: 120, wide: true })}
          <CheckChips
            legend="Zuständig für"
            value={form.topics}
            options={TOPIC_OPTIONS}
            onChange={(value) => set("topics", value)}
          />
          {text("email", "E-Mail", "ap-email", { type: "email", max: 254, wide: true })}
          {text("phone", "Telefon", "ap-telefon", { type: "tel", max: 40 })}
          {text("mobile", "Mobil", "ap-mobil", { type: "tel", max: 40 })}
          {text("hours", "Erreichbar", "ap-erreichbar", {
            max: 80,
            hint: "z. B. „Mo bis Fr 8 bis 17 Uhr“ oder „rund um die Uhr“",
            wide: true,
          })}
          {text("url", "Web oder Portal", "ap-web", {
            type: "url",
            max: 300,
            hint: "Beginnt mit https://",
            wide: true,
          })}
          {contracts.length > 0 && (
            <CheckChips
              legend="Für Verträge"
              value={form.contract_ids}
              options={contracts.map((entry) => ({ value: entry.id, label: entry.title }))}
              onChange={(value) => set("contract_ids", value)}
              hint="Optional. Verträge ohne eigenen Ansprechpartner zeigen den Hauptkontakt."
            />
          )}
          {text("note", "Notiz", "ap-notiz", {
            max: 500,
            hint: "z. B. „spricht nur Englisch“",
            wide: true,
          })}
          <label className="check-label field-wide">
            <input
              type="checkbox"
              className="check"
              checked={form.is_primary}
              disabled={!form.active}
              onChange={() => set("is_primary", !form.is_primary)}
            />
            <span>Hauptkontakt dieses Partners</span>
          </label>
          <label className="check-label field-wide">
            <input
              type="checkbox"
              className="check"
              checked={!form.active}
              onChange={() => set("active", !form.active)}
            />
            <span>Früherer Ansprechpartner (z. B. ausgeschieden)</span>
          </label>
        </div>
        {error && (
          <p className="hint-box hint-bad" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button" disabled={busy}>
            {contact ? "Ansprechpartner speichern" : "Ansprechpartner anlegen"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/** Beim Vertrag: sein eigener Ansprechpartner, sonst der Hauptkontakt des Partners. */
export function ContractContact({
  partnerId,
  partnerName,
  contactId,
  deadlineSoon = false,
}: {
  partnerId: number;
  partnerName: string;
  contactId: number | null | undefined;
  /** Kündigungstermin steht an: Hinweis, wen du anschreibst */
  deadlineSoon?: boolean;
}) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  useEffect(() => {
    let active = true;
    fetchContacts(partnerId).then(
      (rows) => active && setContacts(rows),
      () => active && setContacts([]),
    );
    return () => {
      active = false;
    };
  }, [partnerId]);
  if (contacts === null) {
    return null;
  }
  const own = contacts.find((contact) => contact.id === contactId);
  const shown = own ?? contacts.find((contact) => contact.is_primary && contact.active);
  const others = contacts.filter((contact) => contact.active && contact.id !== shown?.id);
  return (
    <section className="contact-card" aria-labelledby={`vertrag-ap-${partnerId}`}>
      <h3 id={`vertrag-ap-${partnerId}`} className="small">
        Ansprechpartner <InfoTip term="budget.ansprechpartner" />
      </h3>
      {shown ? (
        <>
          <strong>
            {shown.name}
            {shown.function && <span className="budget-muted"> · {shown.function}</span>}
          </strong>
          <span>
            {shown.email && <MailLink address={shown.email} />}
            {shown.email && shown.phone && " · "}
            {shown.phone && <a href={telHref(shown.phone)}>{shown.phone}</a>}
          </span>
          {shown.hours && <span>Erreichbar: {shown.hours}</span>}
          <span className="small">
            {own ? "Für diesen Vertrag eingetragen." : "Hauptkontakt des Partners."}
          </span>
          {deadlineSoon && (
            <p className="hint-box hint-warn">
              Der Kündigungstermin steht an. Zum Kündigen oder Verhandeln wendest du dich an{" "}
              {shown.name}; die Erinnerung in der Glocke nennt den Kontakt ebenfalls.
            </p>
          )}
        </>
      ) : (
        <span className="small">Noch kein Ansprechpartner eingetragen.</span>
      )}
      <span className="small">
        {others.length > 0
          ? `Weitere bei ${partnerName}: ${others.map((c) => c.name).join(", ")}. `
          : ""}
        <Link to={`${BUDGET_PARTNERS_PATH}/${partnerId}`}>Ansprechpartner von {partnerName}</Link>
      </span>
    </section>
  );
}
