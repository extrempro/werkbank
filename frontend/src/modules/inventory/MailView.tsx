import type { ReactNode } from "react";
import { HtmlPreview } from "../../components/HtmlPreview";
import { BlockDialog } from "../doku/BlockDialog";
import { MAIL_FRAME_URL, type MailPreview } from "./entryMailsApi";

/** Was vor dem Verschicken auffällt, in Worten. */
function hints(mail: MailPreview): string[] {
  const result: string[] = [];
  if (mail.missing > 0) {
    result.push(
      mail.missing === 1
        ? "Eine Seite fehlt in der Mail, weil sie nicht freigegeben ist."
        : `${mail.missing} Seiten fehlen in der Mail, weil sie nicht freigegeben sind.`,
    );
  }
  if (mail.long) {
    result.push(
      `Die Mail ist mit etwa ${mail.words} Wörtern lang. Kürze eine Seite oder häng sie als PDF an.`,
    );
  }
  return result;
}

/** Eine Mail, wie sie ankommt: Kopf, Inhalt, Anhänge und was vorher auffällt. */
export function MailView({ mail, title }: { mail: MailPreview; title: string }) {
  return (
    <div className="mail-view">
      {mail.problem && <p className="hint-box hint-warn">{mail.problem}</p>}
      {hints(mail).map((text) => (
        <p key={text} className="hint-box hint-warn">
          {text}
        </p>
      ))}
      <dl className="mail-head">
        <dt>Von</dt>
        <dd>{mail.sender}</dd>
        <dt>Betreff</dt>
        <dd>{mail.subject}</dd>
        {mail.files.length > 0 && (
          <>
            <dt>Anhang</dt>
            <dd>{mail.files.join(", ")}</dd>
          </>
        )}
      </dl>
      <HtmlPreview className="mail-frame" src={MAIL_FRAME_URL} title={title} html={mail.html} />
      {mail.left_out.length > 0 && (
        <div className="small">
          <p>Bleibt in der Mail draußen:</p>
          <ul>
            {mail.left_out.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Fenster zum Ansehen einer Mail, auf Wunsch mit dem Knopf zum Verschicken. */
export function MailWindow({
  title,
  action,
  onClose,
  children,
}: {
  title: string;
  action?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <BlockDialog label={title} size="export" onClose={onClose}>
      <div className="doku-picker">
        <h2 className="doku-picker-title">{title}</h2>
        {/* Der Rahmen scrollt, auch mit der Tastatur */}
        <div className="mail-window" role="group" aria-label="Inhalt der Mail" tabIndex={0}>
          {children}
        </div>
        <div className="doku-picker-actions">
          {action}
          <button type="button" className="button button-secondary" onClick={onClose}>
            Schließen
          </button>
        </div>
      </div>
    </BlockDialog>
  );
}
