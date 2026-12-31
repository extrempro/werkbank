import { useEffect, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { BackLink } from "../../components/BackLink";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { useLeaveGuard } from "../../components/LeaveGuard";
import { Link } from "../../components/Link";
import { FixedChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { ENTRY_TEMPLATES_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import { pagePath } from "../doku/api";
import {
  fetchMailSettings,
  PAGE_STATES,
  previewLeadText,
  saveMailSettings,
  type MailPage,
  type MailPreview,
  type MailSettings,
  type MailSettingsInput,
} from "./entryMailsApi";
import { MailView, MailWindow } from "./MailView";

const pick = ({ space_id, area_id, lead_subject, lead_body }: MailSettings): MailSettingsInput => ({
  space_id,
  area_id,
  lead_subject,
  lead_body,
});

/** Auswahl mit „keiner“; was eingestellt ist, bleibt wählbar, auch ohne eigenes Recht daran. */
function choices(
  rows: readonly { id: number; name: string }[],
  current: number | null,
  currentName: string,
  none: string,
): { value: string; label: string }[] {
  const known = rows.map((row) => ({ value: String(row.id), label: row.name }));
  const missing = current !== null && !rows.some((row) => row.id === current);
  return [
    { value: "", label: none },
    ...(missing ? [{ value: String(current), label: currentName }] : []),
    ...known,
  ];
}

/** IT-Bestand › Verwaltung › Mails für Eintritte: Quelle der Texte, Absender, Info. */
export function EntryMailsPage() {
  const [data, setData] = useState<MailSettings | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  useEffect(() => {
    let active = true;
    fetchMailSettings().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Einstellungen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="page page-wide">
      <BackLink to={ENTRY_TEMPLATES_PATH}>Vorlagen für Eintritte</BackLink>
      <header className="page-head">
        <p className="module-label">IT-Bestand</p>
        <h1>Mails für Eintritte</h1>
        <p className="page-sub">
          Woher die Texte kommen, wer sie verschickt und was die Führungskraft liest. Welche Seiten
          in der Mail stehen, legst du je Vorlage fest.
        </p>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          {failed}
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && (
        <>
          <SettingsForm data={data} onSaved={setData} onFeedback={setMessage} />
          <PageTable data={data} />
        </>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function SettingsForm({
  data,
  onSaved,
  onFeedback,
}: {
  data: MailSettings;
  onSaved: (data: MailSettings) => void;
  onFeedback: (message: FeedbackMessage) => void;
}) {
  const [draft, setDraft] = useState(pick(data));
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<MailPreview | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(data));
  const leaveDialog = useLeaveGuard(dirty);
  const change = (part: Partial<MailSettingsInput>) => setDraft({ ...draft, ...part });
  const fail = (problem: unknown, fallback: string) =>
    onFeedback({ kind: "alert", text: errorText(problem, fallback) });
  const save = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    saveMailSettings(draft)
      .then(
        (result) => {
          setLeaveGuard(null);
          setDraft(pick(result));
          onSaved(result);
          onFeedback({ kind: "status", text: "Gespeichert." });
        },
        (problem: unknown) => fail(problem, "Die Einstellungen konnten nicht gespeichert werden."),
      )
      .finally(() => setBusy(false));
  };
  const show = () => {
    setBusy(true);
    previewLeadText(draft.lead_subject, draft.lead_body)
      .then(setPreview, (problem: unknown) =>
        fail(problem, "Die Vorschau ließ sich nicht erzeugen."),
      )
      .finally(() => setBusy(false));
  };
  const chosen = data.areas.find((row) => row.id === draft.area_id);
  const saved = draft.area_id === data.area_id;
  const sender = chosen
    ? `${chosen.sender} <${chosen.mailbox}>`
    : saved && data.sender
      ? data.sender
      : "Allgemeiner Absender der Werkbank";
  const signature = chosen ? chosen.signature : saved ? data.signature : "";
  return (
    <form className="settings-form" onSubmit={save}>
      <section className="panel" aria-labelledby="mails-quelle">
        <div className="panel-head">
          <h2 id="mails-quelle">
            Texte und Absender <InfoTip term="bestand.mail-freigabe" />
          </h2>
        </div>
        <div className="mail-settings">
          <FixedChoice
            label="Arbeitsbereich der Dokumentation"
            value={draft.space_id === null ? "" : String(draft.space_id)}
            options={choices(data.spaces, data.space_id, data.space, "Keiner")}
            hint="Nur Seiten aus diesem Bereich lassen sich für Mails freigeben. Wechselst du ihn, fehlen die bisherigen Seiten in jeder Mail, die noch nicht verschickt ist."
            onChange={(value) => change({ space_id: value ? Number(value) : null })}
          />
          <FixedChoice
            label="Ticket-Bereich als Absender"
            value={draft.area_id === null ? "" : String(draft.area_id)}
            options={choices(
              data.areas,
              data.area_id,
              "Bisheriger Bereich",
              "Keiner, allgemeiner Absender",
            )}
            hint="Zur Wahl stehen Bereiche mit eigenem Postfach, in denen du Tickets bearbeiten darfst."
            onChange={(value) => change({ area_id: value ? Number(value) : null })}
          />
          <dl className="mail-head">
            <dt>Absender</dt>
            <dd>{sender}</dd>
            <dt>Signatur</dt>
            <dd className="mail-signature">{signature || "keine"}</dd>
            <dt>Antworten</dt>
            <dd>
              {draft.area_id === null
                ? "Ergeben kein Ticket"
                : "Werden ein Ticket in diesem Bereich"}
            </dd>
          </dl>
          {saved && data.problem && <p className="hint-box hint-warn">{data.problem}</p>}
          <p className="small">
            Logo, Akzentfarbe und Fußzeile kommen aus „Verwaltung › Allgemein“.
          </p>
        </div>
      </section>
      <section className="panel" aria-labelledby="mails-info">
        <div className="panel-head">
          <h2 id="mails-info">
            Info an die Führungskraft <InfoTip term="bestand.mail-fuehrungskraft" />
          </h2>
        </div>
        <div className="mail-settings">
          <Field label="Betreff" required>
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={150}
                autoComplete="off"
                value={draft.lead_subject}
                onChange={(event) => change({ lead_subject: event.target.value })}
              />
            )}
          </Field>
          <Field
            label="Text"
            required
            hint={`Platzhalter: ${data.placeholders.map((name) => `{${name}}`).join(", ")}`}
          >
            {(control) => (
              <textarea
                {...control}
                rows={8}
                maxLength={4000}
                value={draft.lead_body}
                onChange={(event) => change({ lead_body: event.target.value })}
              />
            )}
          </Field>
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={show}
            >
              Vorschau
            </button>
          </div>
        </div>
      </section>
      <div className="actions">
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || !dirty || !draft.lead_subject.trim() || !draft.lead_body.trim()}
        >
          Speichern
        </button>
      </div>
      {preview && (
        <MailWindow title="Info an die Führungskraft" onClose={() => setPreview(null)}>
          <MailView mail={preview} title="Vorschau der Info an die Führungskraft" />
        </MailWindow>
      )}
      {leaveDialog}
    </form>
  );
}

function PageTable({ data }: { data: MailSettings }) {
  if (data.space_id === null) {
    return null;
  }
  return (
    <section aria-labelledby="mails-seiten">
      <h2 id="mails-seiten">Seiten aus „{data.space}“</h2>
      {data.pages.length === 0 ? (
        <p className="panel panel-empty">
          Hier gibt es noch keine Seite, die du sehen darfst. Schreib die Anleitungen in der
          Dokumentation und gib sie dort frei.
        </p>
      ) : (
        <div
          className="table-wrap card-wrap table-sticky"
          role="region"
          aria-label="Liste der Seiten"
          tabIndex={0}
        >
          <table className="table-cards fg-table" aria-label="Seiten für Mails">
            <thead>
              <tr>
                <th scope="col">Seite</th>
                <th scope="col">Stand</th>
                <th scope="col">Vorlagen</th>
              </tr>
            </thead>
            <tbody>
              {data.pages.map((page) => (
                <PageRow key={page.id} page={page} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PageRow({ page }: { page: MailPage }) {
  return (
    <tr>
      <th scope="row">
        {page.readable ? (
          <Link to={pagePath(page.id)} className="row-title">
            {page.title}
          </Link>
        ) : (
          <span className="row-title">{page.title}</span>
        )}
      </th>
      <td data-label="Stand">
        <span className={`pill ${PAGE_STATES[page.state].pill}`}>
          {PAGE_STATES[page.state].label}
        </span>
        {page.approved_at && (
          <span className="fg-sub">
            Freigabe: {page.approved_by}, {formatDateTime(page.approved_at)}
          </span>
        )}
      </td>
      <td data-label="Vorlagen">{page.templates.join(", ") || "–"}</td>
    </tr>
  );
}
