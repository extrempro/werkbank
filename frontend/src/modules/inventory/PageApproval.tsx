import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { FormDialog } from "../../components/FormDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import {
  approvePage,
  fetchApprovalPreview,
  fetchPageApproval,
  withdrawPage,
  type ApprovalPreview,
  type PageApproval as Approval,
} from "./entryMailsApi";
import { MailView } from "./MailView";
import { Loading } from "../../components/Loading";

function stateText(data: Approval): string {
  if (data.state === "offen") {
    return "Nicht für Mails freigegeben. In die Mail am ersten Tag kommt die Seite erst danach.";
  }
  const day = data.approved_at ? formatDateTime(data.approved_at) : "";
  const used =
    data.templates.length > 0
      ? `Steht in: ${data.templates.join(", ")}.`
      : "Steht in keiner Vorlage.";
  return data.state === "geaendert"
    ? `Seit der Freigabe geändert. Mails zeigen weiter den Stand vom ${day}. ${used}`
    : `Für Mails freigegeben am ${day} von ${data.approved_by}. ${used}`;
}

/**
 * Kasten über einer Doku-Seite, die in Mails an neue Personen stehen kann: Stand, Freigeben
 * und Zurückziehen. Auf allen anderen Seiten bleibt er weg.
 */
export function PageApproval({
  pageId,
  version,
  beforeOpen,
  onFeedback,
}: {
  pageId: string;
  /** Ändert sich mit dem Inhalt der Seite, damit der Stand stimmt */
  version: string;
  /** Offene Eingaben speichern, bevor das Fenster den Stand zeigt */
  beforeOpen: () => void;
  onFeedback: (message: FeedbackMessage) => void;
}) {
  const [data, setData] = useState<Approval | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    // Ohne Antwort fehlt nur dieser Kasten, die Seite selbst geht weiter
    fetchPageApproval(pageId).then(
      (result) => active && setData(result),
      () => active && setData(null),
    );
    return () => {
      active = false;
    };
  }, [pageId, version]);
  if (!data?.in_mails) {
    return null;
  }
  const withdraw = () =>
    withdrawPage(pageId).then(
      (result) => {
        setData(result);
        onFeedback({ kind: "status", text: "Die Freigabe ist zurückgezogen." });
      },
      (problem: unknown) =>
        onFeedback({
          kind: "alert",
          text: errorText(problem, "Die Freigabe ließ sich nicht zurückziehen."),
        }),
    );
  return (
    <section
      className="hint-box doku-banner doku-version-banner"
      aria-label="Freigabe für Mails an neue Personen"
    >
      <span>
        {stateText(data)}{" "}
        {!data.can_approve &&
          "Freigeben darf, wer die Seite und die Vorlagen für Eintritte bearbeiten darf. "}
        <InfoTip term="bestand.mail-freigabe" />
      </span>
      {data.can_approve && (
        <span className="doku-actions">
          {data.state !== "frei" && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                beforeOpen();
                setOpen(true);
              }}
            >
              {data.state === "geaendert" ? "Änderungen prüfen" : "Für Mails freigeben"}
            </button>
          )}
          {data.state !== "offen" && (
            <ConfirmButton
              className="button button-secondary"
              confirm={{
                title: "Freigabe zurückziehen?",
                text:
                  data.templates.length > 0
                    ? `Die Seite fehlt danach in jeder Mail, die noch nicht verschickt ist: ${data.templates.join(", ")}. Die Seite selbst bleibt.`
                    : "Sie steht in keiner Vorlage, es ändert sich keine Mail. Die Seite selbst bleibt.",
                action: "Zurückziehen",
              }}
              onConfirm={withdraw}
            >
              Freigabe zurückziehen
            </ConfirmButton>
          )}
        </span>
      )}
      {open && (
        <ApprovalDialog
          pageId={pageId}
          approval={data}
          onClose={() => setOpen(false)}
          onApproved={(result) => {
            setOpen(false);
            setData(result);
            onFeedback({
              kind: "status",
              text: "Freigegeben. Neue Mails zeigen diesen Stand.",
            });
          }}
        />
      )}
    </section>
  );
}

function Changes({ data, first }: { data: ApprovalPreview; first: boolean }) {
  if (first) {
    return <p>Die Seite war noch nie freigegeben.</p>;
  }
  if (data.changes.length === 0) {
    return (
      <p>Am Text hat sich seit der Freigabe nichts geändert, nur an Bildern oder am Aussehen.</p>
    );
  }
  return (
    <section aria-labelledby="freigabe-aenderungen">
      <h3 id="freigabe-aenderungen">Geändert seit der Freigabe</h3>
      <ul className="mail-changes">
        {data.changes.map((change, index) => (
          <li key={index} className={`mail-change-${change.kind}`}>
            <strong>{change.kind === "weg" ? "Weg" : "Neu"}</strong> {change.text}
          </li>
        ))}
      </ul>
      {data.more_changes && <p className="small">Es gibt noch mehr Änderungen.</p>}
    </section>
  );
}

/** Zeigt genau den Stand, der freigegeben wird, und was sich seit der letzten Freigabe tat. */
function ApprovalDialog({
  pageId,
  approval,
  onClose,
  onApproved,
}: {
  pageId: string;
  approval: Approval;
  onClose: () => void;
  onApproved: (result: Approval) => void;
}) {
  const [data, setData] = useState<ApprovalPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    fetchApprovalPreview(pageId).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setError(errorText(problem, "Die Vorschau ließ sich nicht erzeugen.")),
    );
    return () => {
      active = false;
    };
  }, [pageId, round]);
  const save = () => {
    if (!data) {
      return;
    }
    setBusy(true);
    setError(null);
    approvePage(pageId, data.revision)
      .then(onApproved, (problem: unknown) => {
        setError(errorText(problem, "Die Seite ließ sich nicht freigeben."));
        // Hat inzwischen jemand weitergeschrieben, zeigt das Fenster gleich den neuen Stand
        setData(null);
        setRound(round + 1);
      })
      .finally(() => setBusy(false));
  };
  return (
    <FormDialog
      title="Für Mails freigeben"
      sub="Freigegeben wird genau dieser Stand. Spätere Änderungen an der Seite ändern keine Mail."
      wide
      dirty={false}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || !data || data.secret}
        >
          Freigeben
        </button>
      }
    >
      {!data && (error && round === 0 ? <p role="status">Keine Vorschau.</p> : <Loading />)}
      {data && (
        <div className="mail-editor">
          <div className="mail-editor-form">
            {data.secret && (
              <p className="hint-box hint-bad" role="alert">
                Auf der Seite stehen anscheinend Zugangsdaten. So lässt sie sich nicht freigeben.
                Gib sie persönlich weiter.
              </p>
            )}
            {data.unknown.length > 0 && (
              <p className="hint-box hint-warn">
                Diese Platzhalter füllt die Werkbank nicht, sie stehen so in der Mail:{" "}
                {data.unknown.map((name) => `{${name}}`).join(", ")}
              </p>
            )}
            <Changes data={data} first={approval.state === "offen"} />
            {data.links.length > 0 && (
              <section aria-labelledby="freigabe-links">
                <h3 id="freigabe-links">Dahin führen die Links</h3>
                <ul className="mail-changes">
                  {data.links.map((link) => (
                    <li key={`${link.text} ${link.url}`}>
                      {link.text === link.url ? link.url : `${link.text}: ${link.url}`}
                    </li>
                  ))}
                </ul>
                {data.more_links && (
                  <p className="small">Es gibt noch mehr Links. Prüfe sie auf der Seite.</p>
                )}
              </section>
            )}
            <p>
              {approval.templates.length > 0
                ? `Gilt sofort für neue und laufende Eintritte mit: ${approval.templates.join(", ")}. Verschickte Mails bleiben, wie sie sind.`
                : "Danach kannst du die Seite in Vorlagen für Eintritte aufnehmen."}
            </p>
            <p className="hint-box">
              Den freigegebenen Text sehen auch Personen, die Eintritte oder ihre Vorlagen sehen,
              aber diese Seite nicht öffnen dürfen.
            </p>
          </div>
          <MailView mail={data.preview} title="Vorschau der Mail mit dieser Seite" />
        </div>
      )}
    </FormDialog>
  );
}
