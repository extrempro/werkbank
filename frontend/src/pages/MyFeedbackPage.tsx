import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../api";
import { Feedback as Notice } from "../components/Feedback";
import { Field } from "../components/Field";
import { Loading } from "../components/Loading";
import {
  FEEDBACK_KIND_LABELS,
  FEEDBACK_STATUS,
  answerMyFeedback,
  feedbackClosed,
  fetchMyFeedback,
  type Feedback,
} from "../feedback";

function when(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "–"
    : `${date.toLocaleDateString("de-DE")}, ${date.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`;
}

/** Antworten unter einer offenen Rückmeldung; bei abgeschlossenen der Weg zu einer neuen. */
function AnswerForm({
  entry,
  onAnswered,
  onNew,
}: {
  entry: Feedback;
  onAnswered: (next: Feedback) => void;
  onNew: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "status" | "alert"; text: string } | null>(null);

  if (feedbackClosed(entry.status)) {
    return (
      <p className="small">
        Diese Rückmeldung ist abgeschlossen. Ist noch etwas offen? Gib eine neue Rückmeldung und
        nenn darin die Nummer <span className="mono">{entry.number}</span>.{" "}
        <button type="button" className="button button-secondary" onClick={onNew}>
          Neue Rückmeldung
        </button>
      </p>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) {
      setNotice({ kind: "alert", text: "Die Antwort ist leer." });
      return;
    }
    setBusy(true);
    answerMyFeedback(entry.id, text.trim()).then(
      (next) => {
        setBusy(false);
        setText("");
        setNotice({ kind: "status", text: "Deine Antwort ist gesendet. Die IT bekommt Bescheid." });
        onAnswered(next);
      },
      (problem: unknown) => {
        setBusy(false);
        setNotice({
          kind: "alert",
          text: errorText(problem, "Deine Antwort konnte nicht gesendet werden."),
        });
      },
    );
  };

  return (
    <form className="form-stack" onSubmit={onSubmit} noValidate>
      <Field
        label="Antworten"
        hint="Nur Text, höchstens 2000 Zeichen. Die IT sieht deine Antwort bei der Rückmeldung."
      >
        {(control) => (
          <textarea
            {...control}
            rows={3}
            maxLength={2000}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <div className="project-actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          {busy ? "Wird gesendet …" : "Antwort senden"}
        </button>
      </div>
      <Notice message={notice} onClose={() => setNotice(null)} />
    </form>
  );
}

/** Konto › Meine Rückmeldungen: eigene Fehler und Ideen mit Stand und Antworten. */
export function MyFeedbackPage({ onNew }: { onNew: () => void }) {
  const [entries, setEntries] = useState<Feedback[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchMyFeedback().then(
      (result) => active && setEntries(result),
      (problem: unknown) =>
        active &&
        setFailed(errorText(problem, "Deine Rückmeldungen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const replace = (next: Feedback) =>
    setEntries((current) => current?.map((row) => (row.id === next.id ? next : row)) ?? null);

  return (
    <div className="page">
      <header className="page-head project-head">
        <div>
          <p className="module-label">Konto</p>
          <h1>Meine Rückmeldungen</h1>
          <p className="page-sub">
            Was du gemeldet hast, mit Stand und Antworten der IT. Solange eine Rückmeldung offen
            ist, kannst du darauf antworten.
          </p>
        </div>
        <button type="button" className="button button-primary" onClick={onNew}>
          Neue Rückmeldung
        </button>
      </header>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!entries && !failed && <Loading page />}
      {entries && entries.length === 0 && (
        <p className="panel panel-empty">
          Du hast noch keine Rückmeldung gegeben. Den Knopf dafür findest du oben rechts.
        </p>
      )}
      {entries && entries.length > 0 && (
        <div className="form-stack">
          {entries.map((entry) => (
            <section key={entry.id} className="panel" aria-labelledby={`rm-${entry.id}`}>
              <div className="panel-head">
                <h2 id={`rm-${entry.id}`}>
                  <span className={`pill ${entry.kind === "fehler" ? "pill-todo" : "pill-info"}`}>
                    {FEEDBACK_KIND_LABELS[entry.kind]}
                  </span>{" "}
                  {entry.title}
                </h2>
                <span className={`pill ${FEEDBACK_STATUS[entry.status].pill}`}>
                  {FEEDBACK_STATUS[entry.status].label}
                </span>
              </div>
              <div className="detail-body form-stack">
                <p className="small">
                  <span className="mono">{entry.number}</span> · {when(entry.created_at)}
                  {entry.page ? ` · ${entry.page}` : ""}
                </p>
                <p className="pre-line">{entry.text}</p>
                {entry.reply_list.map((reply) => (
                  <div
                    key={reply.id}
                    className={`feedback-reply${reply.side === "person" ? " feedback-reply-own" : ""}`}
                  >
                    <p className="small">
                      <strong>
                        {reply.side === "person" ? "Deine Antwort" : "Antwort der IT"}
                      </strong>{" "}
                      · {when(reply.created_at)}
                    </p>
                    <p>{reply.text}</p>
                  </div>
                ))}
                <AnswerForm entry={entry} onAnswered={replace} onNew={onNew} />
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
