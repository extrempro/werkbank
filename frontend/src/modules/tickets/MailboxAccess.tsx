import { useEffect, useId, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { ScriptBlock } from "../../components/ScriptBlock";
import {
  areaMailboxScript,
  checkAreaMailbox,
  fetchMailboxSetup,
  saveMailboxSetup,
  type AreaSettings,
  type MailboxCheck,
  type MailboxScript,
  type MailboxSetup,
} from "./api";
import { CheckResult } from "./NewAreaWizard";

/** Postfach eines Bereichs freigeben: Befehle für Exchange Online (Ticket-Verwaltung) und
 *  „Verbindung prüfen“ (auch Bereichsverwaltung). */
export function MailboxAccess({ area, manager }: { area: AreaSettings; manager: boolean }) {
  const [script, setScript] = useState<MailboxScript | null>(null);
  const [scriptError, setScriptError] = useState("");
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<MailboxCheck | "laedt" | null>(null);
  const headingId = useId();

  const show = () => {
    setOpen((current) => !current);
    if (!script) {
      areaMailboxScript(area.id).then(setScript, (problem: unknown) =>
        setScriptError(errorText(problem, "Die Befehle konnten nicht erzeugt werden.")),
      );
    }
  };

  const runCheck = () => {
    setCheck("laedt");
    checkAreaMailbox(area.id).then(setCheck, (problem: unknown) =>
      setCheck({
        ok: false,
        error: errorText(problem, "Die Prüfung hat nicht geklappt."),
        checked_at: "",
      }),
    );
  };

  return (
    <div className="ticket-mailbox-access" role="group" aria-labelledby={headingId}>
      <h3 id={headingId}>
        Postfach für Tickets freigeben
        <InfoTip term="tickets.postfach_freigabe" />
      </h3>
      <div className="ticket-wizard-actions">
        {manager && (
          <button type="button" className="button with-icon" aria-expanded={open} onClick={show}>
            <Icon name={open ? "einklappen" : "ausklappen"} small />
            {open ? "Befehle ausblenden" : "Befehle anzeigen"}
          </button>
        )}
        <button
          type="button"
          className="button with-icon"
          disabled={check === "laedt"}
          onClick={runCheck}
        >
          <Icon name="aktualisieren" small />
          Verbindung prüfen
        </button>
      </div>
      <CheckResult check={check} />
      {open && (
        <div className="ticket-mailbox-script">
          {scriptError && (
            <p role="alert" className="hint-box hint-bad">
              {scriptError}
            </p>
          )}
          {!script && !scriptError && <p role="status">Befehle werden erzeugt …</p>}
          {script && (
            <>
              <p className="small">
                {script.previous
                  ? `Nimmt ${area.mailbox} in die Gruppe der Ticket-Postfächer auf und das bisherige Postfach ${script.previous} heraus.`
                  : `Nimmt ${area.mailbox} in die Gruppe der Ticket-Postfächer auf.`}{" "}
                Ausführen in PowerShell mit einem Konto, das in Exchange Online Gruppen ändern darf.
              </p>
              {script.group_missing && (
                <p className="hint-box hint-warn">
                  Der Name der Gruppe der Ticket-Postfächer fehlt; im Skript steht ein Platzhalter.
                  Trag ihn unter „Bereiche verwalten“ ein.
                </p>
              )}
              <ScriptBlock
                script={script.script}
                language="PowerShell"
                label="Befehle für Exchange Online"
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Name der Gruppe der Ticket-Postfächer in Exchange (nur Ticket-Verwaltung). */
export function MailboxGroupSection({
  onMessage,
}: {
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [setup, setSetup] = useState<MailboxSetup | null>(null);
  const [group, setGroup] = useState("");
  const [failed, setFailed] = useState("");
  const headingId = useId();

  useEffect(() => {
    let active = true;
    fetchMailboxSetup().then(
      (result) => {
        if (active) {
          setSetup(result);
          setGroup(result.group);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Einstellung konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const save = (event: FormEvent) => {
    event.preventDefault();
    saveMailboxSetup(group.trim())
      .then((result) => {
        setSetup(result);
        setGroup(result.group);
        onMessage({ kind: "status", text: "Die Gruppe wurde gespeichert." });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Die Gruppe konnte nicht gespeichert werden."),
        }),
      );
  };

  return (
    <section className="panel ticket-area" aria-labelledby={headingId}>
      <div className="panel-head">
        <h2 id={headingId}>Postfächer für Tickets</h2>
        <InfoTip term="tickets.postfach_freigabe" />
      </div>
      <div className="detail-body settings-form">
        {failed && (
          <p role="alert" className="hint-box hint-bad">
            {failed}
          </p>
        )}
        {setup && (
          <form onSubmit={save} className="form-grid">
            <Field
              label="Gruppe der Ticket-Postfächer in Exchange"
              hint="Die Verteilergruppe, auf die die Rechte der App beschränkt sind. Der Assistent nimmt neue Postfächer in diese Gruppe auf."
            >
              {(control) => (
                <input
                  {...control}
                  maxLength={256}
                  value={group}
                  onChange={(event) => setGroup(event.target.value)}
                />
              )}
            </Field>
            <p className="small">
              {setup.app_id
                ? "Die App für die Postfächer ist eingerichtet."
                : "Die App für die Postfächer ist nicht eingerichtet; die Befehle enthalten dann einen Platzhalter für ihre Anwendungs-ID."}
            </p>
            <div className="actions">
              <button
                type="submit"
                className="button button-primary"
                disabled={group.trim() === setup.group}
              >
                Gruppe speichern
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
