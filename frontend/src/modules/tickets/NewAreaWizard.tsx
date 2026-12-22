import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { errorText, formatDateTime } from "../../api";
import { ColorChoice } from "../../components/ColorChoice";
import { Field, RequiredNote } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { ScriptBlock } from "../../components/ScriptBlock";
import { WizardSteps } from "../../components/WizardSteps";
import type { FeedbackMessage } from "../../components/Feedback";
import {
  addGrant,
  checkAreaMailbox,
  createArea,
  lookupMailbox,
  newMailboxScript,
  type AreaSettings,
  type Found,
  type MailboxCheck,
  type MailboxLookup,
  type MailboxScript,
} from "./api";
import { AREA_COLOR_LABELS, AREA_COLORS, areaColorClass, type AreaColor } from "./areaColors";
import { EntraPicker } from "./EntraPicker";

/* Assistent „Neuen Bereich anlegen“ (spec.md 8e): Bereich, Postfach (mit Prüfung in Entra),
   Rollen, Befehle für Exchange Online zum Freigeben des Postfachs, Anlegen und Verbindung
   prüfen. Nur für die Ticket-Verwaltung. Die Werkbank führt die Befehle nicht selbst aus. */

const STEPS = ["Bereich", "Postfach", "Rollen", "Befehle", "Anlegen"] as const;
const MAILBOX = /^[^@\s/?#]{1,64}@[A-Za-z0-9.-]{1,253}$/;

interface Pick {
  kind: "group" | "person";
  found: Found;
}

/** Am wenigsten genutzte Farbe, bei Gleichstand die erste. */
function freeColor(areas: AreaSettings[]): AreaColor {
  const used = (color: AreaColor) => areas.filter((area) => area.color === color).length;
  return AREA_COLORS.reduce((best, color) => (used(color) < used(best) ? color : best));
}

function RolePick({
  title,
  value,
  onChange,
  optional,
}: {
  title: string;
  value: Pick | null;
  onChange: (value: Pick | null) => void;
  optional?: boolean;
}) {
  const [kind, setKind] = useState<"group" | "person">(value?.kind ?? "group");
  const name = useId();
  return (
    <fieldset className="ticket-kind">
      <legend className="field-label">
        {title}
        {optional ? (
          " (freiwillig)"
        ) : (
          <span className="field-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </legend>
      {value ? (
        <p>
          Gewählt: <strong>{value.found.name}</strong>{" "}
          <span className="small">{value.kind === "group" ? "Gruppe" : value.found.mail}</span>{" "}
          <button
            type="button"
            className="button button-ghost button-dense"
            onClick={() => onChange(null)}
          >
            Ändern
          </button>
        </p>
      ) : (
        <>
          <label className="check-label">
            <input
              type="radio"
              name={name}
              checked={kind === "group"}
              onChange={() => setKind("group")}
            />
            Gruppe aus Entra
          </label>
          <label className="check-label">
            <input
              type="radio"
              name={name}
              checked={kind === "person"}
              onChange={() => setKind("person")}
            />
            Einzelne Person
          </label>
          <EntraPicker key={kind} kind={kind} onPick={(found) => onChange({ kind, found })} />
        </>
      )}
    </fieldset>
  );
}

function LookupResult({ lookup }: { lookup: MailboxLookup | "laedt" | null }) {
  if (lookup === null) {
    return null;
  }
  if (lookup === "laedt") {
    return (
      <p className="small ticket-mailbox-status" role="status">
        Suche das Postfach in Entra …
      </p>
    );
  }
  return (
    <div className="ticket-mailbox-status" role="status">
      {lookup.status === "vorhanden" && (
        <p className="hint-box hint-ok">
          Postfach gefunden{lookup.name ? `: ${lookup.name}` : ""}.
        </p>
      )}
      {lookup.status === "fehlt" && (
        <p className="hint-box hint-warn">
          Dieses Postfach gibt es in Entra nicht. Lege es zuerst in Exchange als freigegebenes
          Postfach an. Du kannst trotzdem weitermachen.
        </p>
      )}
      {lookup.status === "unbekannt" && (
        <p className="hint-box">
          Ob es das Postfach gibt, ließ sich gerade nicht prüfen. Du kannst trotzdem weitermachen.
        </p>
      )}
      {lookup.used_by && (
        <p className="hint-box hint-warn">
          Der Bereich „{lookup.used_by}“ nutzt dieses Postfach schon. Mails gehen dann nur in einen
          der beiden Bereiche.
        </p>
      )}
    </div>
  );
}

function count(value: number): string {
  return value === 1 ? "1 Mail" : `${value.toLocaleString("de-DE")} Mails`;
}

/** Was im Posteingang liegt und was davon übernommen wird. */
export function inboxText(check: MailboxCheck): string {
  const total = check.inbox_total;
  if (total === null || total === undefined) {
    return "";
  }
  if (total === 0) {
    return "Der Posteingang ist leer.";
  }
  if (!check.mail_since) {
    return `Im Posteingang liegen ${count(total)}. Ohne „Mails ab“ wird jede davon zu einem Ticket.`;
  }
  const since = formatDateTime(check.mail_since);
  const older = check.inbox_older;
  if (older === null || older === undefined) {
    return `Im Posteingang liegen ${count(total)}. Übernommen werden nur Mails ab ${since}.`;
  }
  return `Im Posteingang liegen ${count(total)}, davon ${count(older)} vor ${since}. Diese bleiben unberührt; übernommen werden ${count(Math.max(total - older, 0))}.`;
}

/** Ergebnis von „Verbindung prüfen“. */
export function CheckResult({ check }: { check: MailboxCheck | "laedt" | null }) {
  if (check === null) {
    return null;
  }
  if (check === "laedt") {
    return (
      <p className="small ticket-mailbox-status" role="status">
        Prüfe den Zugriff auf das Postfach …
      </p>
    );
  }
  return (
    <p
      className={`hint-box ticket-mailbox-status ${check.ok ? "hint-ok" : "hint-warn"}`}
      role="status"
    >
      {check.ok
        ? "Bereit: Die Werkbank erreicht das Postfach und ruft es ab jetzt alle 5 Minuten ab."
        : `Noch nicht freigegeben: ${check.error} Exchange übernimmt neue Mitglieder der Gruppe erst nach einer Weile; prüf es später noch einmal.`}
      {check.ok && inboxText(check) && (
        <>
          <br />
          {inboxText(check)}
        </>
      )}
    </p>
  );
}

export function NewAreaWizard({
  areas,
  onCreated,
  onClose,
  onMessage,
}: {
  areas: AreaSettings[];
  onCreated: (area: AreaSettings) => void;
  onClose: () => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [color, setColor] = useState<AreaColor>(() => freeColor(areas));
  const [mailbox, setMailbox] = useState("");
  const [lookup, setLookup] = useState<MailboxLookup | "laedt" | null>(null);
  const [admin, setAdmin] = useState<Pick | null>(null);
  const [editor, setEditor] = useState<Pick | null>(null);
  const [script, setScript] = useState<MailboxScript | null>(null);
  const [scriptError, setScriptError] = useState("");
  const [error, setError] = useState<{ field: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<AreaSettings | null>(null);
  const [check, setCheck] = useState<MailboxCheck | "laedt" | null>(null);
  const headingId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const address = mailbox.trim();

  // Postfach in Entra nachschlagen, sobald die Adresse gültig aussieht
  useEffect(() => {
    if (!MAILBOX.test(address)) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setLookup("laedt");
      lookupMailbox(address).then(
        (result) => active && setLookup(result),
        () => active && setLookup({ status: "unbekannt", name: "", used_by: "" }),
      );
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [address]);

  // Befehle laden, wenn der Schritt erreicht ist
  useEffect(() => {
    if (step !== 3 || !address) {
      return;
    }
    let active = true;
    newMailboxScript(address, name.trim()).then(
      (result) => active && setScript(result),
      (problem: unknown) =>
        active && setScriptError(errorText(problem, "Die Befehle konnten nicht erzeugt werden.")),
    );
    return () => {
      active = false;
    };
  }, [step, address, name]);

  // Beim Wechsel des Schritts den Fokus an den Anfang setzen
  useEffect(() => {
    bodyRef.current?.focus();
  }, [step, created]);

  const next = () => {
    setError(null);
    if (step === 0 && !name.trim()) {
      setError({ field: "name", text: "Gib dem Bereich einen Namen." });
      return;
    }
    if (step === 0 && areas.some((a) => a.name.toLowerCase() === name.trim().toLowerCase())) {
      setError({ field: "name", text: "Einen Bereich mit diesem Namen gibt es schon." });
      return;
    }
    if (step === 1 && address && !MAILBOX.test(address)) {
      setError({ field: "mailbox", text: "Das ist keine gültige Mailadresse." });
      return;
    }
    if (step === 2 && !admin) {
      setError({ field: "admin", text: "Wähle, wer den Bereich verwaltet." });
      return;
    }
    if (step === 1) {
      setScript(null);
      setScriptError("");
    }
    setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };

  const create = () => {
    if (!admin) {
      return;
    }
    setBusy(true);
    createArea({
      name: name.trim(),
      mailbox: address,
      color,
      admin: {
        role: "admin",
        kind: admin.kind,
        oid: admin.found.oid,
        name: admin.found.name,
        mail: admin.kind === "person" ? admin.found.mail : "",
      },
    })
      .then((area) =>
        editor
          ? addGrant(area.id, {
              role: "edit",
              kind: editor.kind,
              oid: editor.found.oid,
              name: editor.found.name,
              mail: editor.kind === "person" ? editor.found.mail : "",
            })
          : area,
      )
      .then((area) => {
        setCreated(area);
        onCreated(area);
        onMessage({ kind: "status", text: `Der Bereich „${area.name}“ wurde angelegt.` });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Der Bereich konnte nicht angelegt werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  const runCheck = (area: AreaSettings) => {
    setCheck("laedt");
    checkAreaMailbox(area.id).then(setCheck, (problem: unknown) =>
      setCheck({
        ok: false,
        error: errorText(problem, "Die Prüfung hat nicht geklappt."),
        checked_at: "",
      }),
    );
  };

  let body: ReactNode;
  if (created) {
    body = (
      <>
        <p>
          Der Bereich <strong>{created.name}</strong> ist angelegt.
          {created.mailbox
            ? " Sobald die Befehle ausgeführt sind, kannst du die Verbindung zum Postfach prüfen."
            : " Ohne Postfach legst du Tickets von Hand an."}
        </p>
        {created.mailbox && <CheckResult check={check} />}
        <div className="ticket-wizard-actions">
          {created.mailbox && (
            <button
              type="button"
              className="button with-icon"
              disabled={check === "laedt"}
              onClick={() => runCheck(created)}
            >
              <Icon name="aktualisieren" small />
              Verbindung prüfen
            </button>
          )}
          <button type="button" className="button button-primary" onClick={onClose}>
            Fertig
          </button>
        </div>
      </>
    );
  } else if (step === 0) {
    body = (
      <div className="form-grid">
        <Field label="Name" required error={error?.field === "name" ? error.text : null}>
          {(control) => (
            <input
              {...control}
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <ColorChoice
          legend="Farbe in Listen"
          value={color}
          options={AREA_COLORS.map((c) => ({
            value: c,
            label: AREA_COLOR_LABELS[c],
            className: areaColorClass(c),
          }))}
          onChange={setColor}
          hint={
            <>
              Vorgeschlagen ist die Farbe, die am wenigsten genutzt wird.
              <InfoTip term="tickets.bereichsfarbe" />
            </>
          }
        />
      </div>
    );
  } else if (step === 1) {
    body = (
      <>
        <div className="form-grid">
          <Field
            label="Postfach des Bereichs (freiwillig)"
            error={error?.field === "mailbox" ? error.text : null}
            hint="Ein freigegebenes Postfach, z. B. bereich@example.com. Mails dorthin werden Tickets. Ohne Postfach legst du Tickets nur von Hand an."
            info={<InfoTip term="tickets.postfach_freigabe" />}
          >
            {(control) => (
              <input
                {...control}
                type="email"
                maxLength={320}
                placeholder="bereich@example.com"
                value={mailbox}
                onChange={(event) => {
                  setMailbox(event.target.value);
                  setLookup(null);
                }}
              />
            )}
          </Field>
        </div>
        {address && <LookupResult lookup={lookup} />}
      </>
    );
  } else if (step === 2) {
    body = (
      <>
        <RolePick title="Bereichsverwaltung" value={admin} onChange={setAdmin} />
        {error?.field === "admin" && (
          <p className="field-error" role="alert">
            {error.text}
          </p>
        )}
        <RolePick title="Bearbeiten" value={editor} onChange={setEditor} optional />
        <p className="small">Weitere Rollen vergibst du später unter „Allgemein“ im Bereich.</p>
      </>
    );
  } else if (step === 3) {
    body = !address ? (
      <p>Ohne Postfach gibt es nichts freizugeben. Weiter zum Anlegen.</p>
    ) : (
      <>
        <p>
          Damit die Werkbank das Postfach <span className="mono">{address}</span> lesen und daraus
          antworten darf, muss es in die Gruppe der Ticket-Postfächer. Führe diese Befehle in
          PowerShell mit einem Konto aus, das in Exchange Online Gruppen ändern darf. Die Werkbank
          führt sie nicht selbst aus.
        </p>
        {scriptError && (
          <p role="alert" className="hint-box hint-bad">
            {scriptError}
          </p>
        )}
        {!script && !scriptError && <p role="status">Befehle werden erzeugt …</p>}
        {script?.group_missing && (
          <p className="hint-box hint-warn">
            Der Name der Gruppe der Ticket-Postfächer fehlt noch; im Skript steht ein Platzhalter.
            Trag ihn unter „Bereiche verwalten“ bei „Postfächer für Tickets“ ein.
          </p>
        )}
        {script?.app_missing && (
          <p className="hint-box hint-warn">
            Die App für die Postfächer ist nicht eingerichtet; im Prüfbefehl steht ein Platzhalter.
          </p>
        )}
        {script && (
          <ScriptBlock
            script={script.script}
            language="PowerShell"
            label="Befehle für Exchange Online"
          />
        )}
      </>
    );
  } else {
    body = (
      <>
        <dl className="facts">
          <div>
            <dt>Name</dt>
            <dd>{name.trim()}</dd>
          </div>
          <div>
            <dt>Farbe</dt>
            <dd>{AREA_COLOR_LABELS[color]}</dd>
          </div>
          <div>
            <dt>Postfach</dt>
            <dd>{address || "ohne Postfach"}</dd>
          </div>
          <div>
            <dt>Bereichsverwaltung</dt>
            <dd>{admin?.found.name}</dd>
          </div>
          <div>
            <dt>Bearbeiten</dt>
            <dd>{editor?.found.name ?? "niemand"}</dd>
          </div>
        </dl>
        <p className="small">
          Die Bereichsverwaltung bekommt ihre Rolle sofort; das Anlegen braucht eine frische
          Anmeldung.
        </p>
      </>
    );
  }

  return (
    <section className="panel ticket-wizard" aria-labelledby={headingId}>
      <div className="panel-head">
        <h2 id={headingId}>Neuen Bereich anlegen</h2>
      </div>
      <div className="detail-body settings-form">
        <WizardSteps steps={STEPS} current={created ? STEPS.length : step} />
        <div ref={bodyRef} tabIndex={-1} aria-label={created ? "Fertig" : STEPS[step]}>
          {!created && step < 3 && <RequiredNote />}
          {body}
        </div>
        {!created && (
          <div className="ticket-wizard-actions">
            {step > 0 && (
              <button
                type="button"
                className="button with-icon"
                onClick={() => {
                  setError(null);
                  setStep((current) => current - 1);
                }}
              >
                <Icon name="zurueck" small />
                Zurück
              </button>
            )}
            {step < STEPS.length - 1 ? (
              <button type="button" className="button button-primary" onClick={next}>
                Weiter
              </button>
            ) : (
              <button
                type="button"
                className="button button-primary"
                disabled={busy}
                onClick={create}
              >
                Bereich anlegen
              </button>
            )}
            <button type="button" className="button" onClick={onClose}>
              Abbrechen
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
