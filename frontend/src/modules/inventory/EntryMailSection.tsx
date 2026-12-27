import { useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { InfoTip } from "../../components/InfoTip";
import { formatDate } from "./api";
import { fetchEntry, type Entry, type EntryMailState } from "./entriesApi";
import { fetchEntryMail, fetchLeadMail, sendEntryMail, sendLeadMail } from "./entryMailsApi";
import type { MailPreview } from "./entryMailsApi";
import { MailView, MailWindow } from "./MailView";

type Run = (action: () => Promise<Entry>, text: string) => Promise<void>;
type Shown =
  | { kind: "mail"; sent: string; preview: MailPreview | null }
  | { kind: "info"; preview: MailPreview };

const PILLS: Record<EntryMailState["state"], { label: string; pill: string }> = {
  ohne: { label: "keine Mail", pill: "pill-neutral" },
  wartet: { label: "wartet auf das Konto", pill: "pill-neutral" },
  geplant: { label: "geplant", pill: "pill-neutral" },
  laeuft: { label: "wird verschickt", pill: "pill-neutral" },
  gesendet: { label: "verschickt", pill: "pill-ok" },
  fehler: { label: "nicht verschickt", pill: "pill-todo" },
  unklar: { label: "unklar", pill: "pill-todo" },
};

function missingText(count: number): string {
  return count === 1
    ? "Eine Seite der Mail ist nicht freigegeben."
    : `${count} Seiten der Mail sind nicht freigegeben.`;
}

/** Was vor dem Verschicken von Hand gesagt werden muss. */
function sendText(entry: Entry, mail: EntryMailState): string {
  const parts = [`Sie geht an ${entry.person_upn}.`];
  if (mail.missing > 0) {
    parts.push(`${missingText(mail.missing)} Die Mail geht dann ohne diesen Inhalt hinaus.`);
  }
  if (mail.state === "unklar") {
    parts.push("Kam die erste schon an, bekommt die Person sie doppelt.");
  }
  return parts.join(" ");
}

function stateText(entry: Entry, mail: EntryMailState): string {
  const at = mail.at ? formatDateTime(mail.at) : "";
  switch (mail.state) {
    case "ohne":
      return entry.state === "abgesagt"
        ? "Der Eintritt ist abgesagt, es geht keine Mail hinaus."
        : "Zur Vorlage gehörte beim Anlegen keine Mail.";
    case "wartet":
      return `Geht am ${formatDate(entry.first_day)} ab 7 Uhr von selbst hinaus, sobald das Konto bestätigt ist.`;
    case "geplant":
      return `Geht am ${formatDate(entry.first_day)} ab 7 Uhr von selbst an ${entry.person_upn}.`;
    case "laeuft":
      return "Die Mail wird gerade verschickt.";
    case "gesendet":
      return `Am ${at} an ${mail.to} verschickt.`;
    case "unklar":
      return `${mail.error || `Der Versand am ${at} brach mittendrin ab.`} Sieh nach, ob die Mail angekommen ist, bevor du sie noch einmal verschickst.`;
    case "fehler":
      return mail.retry_at
        ? `${mail.error} Nächster Versuch: ${formatDateTime(mail.retry_at)}.`
        : `${mail.error} Die Werkbank versucht es nicht mehr von selbst.`;
  }
}

function leadText(entry: Entry, mail: EntryMailState): string {
  if (mail.lead_state === "laeuft") {
    return "Die Info wird gerade verschickt.";
  }
  if (mail.lead_state === "unklar") {
    return "Der Versand brach mittendrin ab. Frag nach, ob die Info angekommen ist, bevor du sie noch einmal verschickst.";
  }
  if (mail.lead_state === "gesendet" && mail.lead_at) {
    return `Am ${formatDateTime(mail.lead_at)} verschickt.`;
  }
  if (!entry.lead_oid) {
    return "Am Eintritt steht keine Führungskraft.";
  }
  if (mail.lead_missing.length > 0) {
    return `Geht erst, wenn alles bereit ist. Es fehlt noch: ${mail.lead_missing.join(", ")}.`;
  }
  return "Alles ist bereit. Auf Wunsch schickst du der Führungskraft eine kurze Info.";
}

/** Mails eines Eintritts: die am ersten Tag und die Info an die Führungskraft. */
export function EntryMailSection({
  entry,
  mail,
  busy,
  run,
}: {
  entry: Entry;
  mail: EntryMailState;
  busy: boolean;
  run: Run;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const open = (load: () => Promise<Shown>) => {
    setLoading(true);
    setError(null);
    load()
      .then(setShown, (problem: unknown) =>
        setError(errorText(problem, "Die Mail konnte nicht geladen werden.")),
      )
      .finally(() => setLoading(false));
  };
  const openMail = () =>
    open(() =>
      fetchEntryMail(entry.id).then((result) => ({
        kind: "mail",
        sent: result.sent_text,
        preview: result.preview,
      })),
    );
  const openLead = () =>
    open(() => fetchLeadMail(entry.id).then((preview) => ({ kind: "info", preview })));
  const send = (action: (id: number) => Promise<unknown>, text: string) => {
    setShown(null);
    return run(() => action(entry.id).then(() => fetchEntry(entry.id)), text);
  };
  const hasMail = mail.state !== "ohne";
  return (
    <section className="exit-part" aria-labelledby="eintritt-mails">
      <div className="exit-part-head">
        <h3 id="eintritt-mails">
          Mails <InfoTip term="bestand.mail-erster-tag" />
        </h3>
      </div>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      <ul className="exit-list">
        <li>
          <div className="exit-device">
            <strong>Mail am ersten Tag</strong>
            <span className={`pill ${PILLS[mail.state].pill}`}>{PILLS[mail.state].label}</span>
          </div>
          <p className="small">{stateText(entry, mail)}</p>
          {mail.missing > 0 && (
            <p className="hint-box hint-warn">
              {missingText(mail.missing)} Von selbst geht sie so nicht hinaus. Gib die Seite in der
              Dokumentation frei oder verschick die Mail am ersten Tag von Hand ohne sie.
            </p>
          )}
          {(hasMail || mail.can_send) && (
            <div className="actions">
              {mail.can_send && (
                <ConfirmButton
                  className="button button-primary"
                  disabled={busy}
                  confirm={{
                    title: "Mail jetzt verschicken?",
                    text: sendText(entry, mail),
                    action: "Verschicken",
                  }}
                  onConfirm={() =>
                    send((id) => sendEntryMail(id, mail.missing > 0), "Die Mail ist verschickt.")
                  }
                >
                  Jetzt verschicken
                </ConfirmButton>
              )}
              {hasMail && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={loading}
                  onClick={openMail}
                >
                  {mail.state === "gesendet" ? "Text ansehen" : "Vorschau"}
                </button>
              )}
            </div>
          )}
        </li>
        <li>
          <div className="exit-device">
            <strong>Info an die Führungskraft</strong>
            {mail.lead_state === "gesendet" && <span className="pill pill-ok">verschickt</span>}
            {mail.lead_state === "unklar" && <span className="pill pill-todo">unklar</span>}
          </div>
          <p className="small">{leadText(entry, mail)}</p>
          {mail.can_send_lead && (
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || loading}
                onClick={openLead}
              >
                Info ansehen und verschicken
              </button>
            </div>
          )}
        </li>
      </ul>
      {shown?.kind === "mail" && (
        <MailWindow title="Mail am ersten Tag" onClose={() => setShown(null)}>
          {shown.preview ? (
            <MailView mail={shown.preview} title="Vorschau der Mail am ersten Tag" />
          ) : (
            <p className="mail-sent">{shown.sent}</p>
          )}
        </MailWindow>
      )}
      {shown?.kind === "info" && (
        <MailWindow
          title="Info an die Führungskraft"
          onClose={() => setShown(null)}
          action={
            <button
              type="button"
              className="button button-primary"
              disabled={busy || shown.preview.problem !== ""}
              onClick={() => void send(sendLeadMail, "Die Info ist verschickt.")}
            >
              An {entry.lead_name} verschicken
            </button>
          }
        >
          <MailView mail={shown.preview} title="Vorschau der Info an die Führungskraft" />
        </MailWindow>
      )}
    </section>
  );
}
