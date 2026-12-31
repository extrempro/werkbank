import { useState } from "react";
import {
  CATCHUP_PATH,
  markCatchupSeen,
  sinceText,
  type CatchupHighlight,
  type CatchupSummary,
} from "../catchup";
import { AreaIcon } from "../components/AreaIcon";
import { Feedback, type FeedbackMessage } from "../components/Feedback";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { Loading } from "../components/Loading";
import { safeLink } from "../notifications";

const entries = (count: number): string => (count === 1 ? "1 Eintrag" : `${count} Einträge`);

function HighlightRow({ item, now }: { item: CatchupHighlight; now: Date }) {
  const forYou = item.level === "braucht_dich";
  return (
    <li>
      <AreaIcon link={safeLink(item.link)} />
      <span className="task-text">
        <Link to={safeLink(item.link)} className="task-title">
          {item.title}
        </Link>
        <span className="small">
          {item.module} · {sinceText(item.at, now)}
        </span>
      </span>
      <span className={forYou ? "pill pill-info" : "pill pill-todo"}>
        {forYou ? "für dich" : "wichtig"}
      </span>
    </li>
  );
}

/** Was nicht einzeln dasteht: weitere wichtige Einträge und alles „Zur Info“. */
function Rest({ summary }: { summary: CatchupSummary }) {
  const urgent = summary.needs_you + summary.important;
  const more = urgent - summary.highlights.length;
  const info = summary.total - urgent;
  return (
    <>
      {more > 0 && (
        <p className="start-news-rest">
          <strong>{more === 1 ? "1 weiterer Eintrag" : `${more} weitere Einträge`}</strong>
          <span className="small">Für dich oder wichtig</span>
        </p>
      )}
      {info > 0 && (
        <p className="start-news-rest">
          <strong>{entries(info)} zur Info</strong>
          <span className="small">{summary.info_modules.join(", ")}</span>
        </p>
      )}
    </>
  );
}

/** Startseite: was seit dem letzten Besuch passiert ist, das Wichtigste im Klartext. */
export function StartNews({
  summary,
  now,
  onSeen,
}: {
  /** undefined: lädt noch, null: nicht abrufbar */
  summary: CatchupSummary | null | undefined;
  now: Date;
  /** „Alles gesehen“ ist gespeichert, der neue Stand gilt ab diesem Zeitpunkt. */
  onSeen: (since: string) => void;
}) {
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const markSeen = () => {
    markCatchupSeen().then(
      ({ since }) => {
        setMessage({ kind: "status", text: "Alles gesehen. Neues zählt ab jetzt." });
        onSeen(since);
        // Der Knopf verschwindet mit den Einträgen
        document.getElementById("neu-titel")?.focus();
      },
      () => setMessage({ kind: "alert", text: "Konnte nicht gespeichert werden." }),
    );
  };
  const total = summary?.total ?? 0;
  return (
    <section className="panel start-news" aria-labelledby="neu-titel">
      <div className="panel-head">
        <h2 id="neu-titel" tabIndex={-1}>
          {summary ? `Neu seit ${sinceText(summary.since, now)}` : "Neu seit deinem Besuch"}{" "}
          <InfoTip term="start.was_ist_passiert" />
        </h2>
      </div>
      {summary === undefined && (
        // Ohne role="status": Die Aufgaben daneben melden das Laden schon.
        <Loading silent />
      )}
      {summary === null && <p className="panel-empty">Konnte nicht geladen werden.</p>}
      {summary && total === 0 && <p className="panel-empty">Nichts Neues.</p>}
      {summary && total > 0 && (
        <>
          {summary.highlights.length > 0 && (
            <ul className="start-rows">
              {summary.highlights.map((item) => (
                <HighlightRow key={`${item.link}-${item.at}-${item.title}`} item={item} now={now} />
              ))}
            </ul>
          )}
          <Rest summary={summary} />
        </>
      )}
      <div className="actions start-news-actions">
        <Link to={CATCHUP_PATH} className="button button-secondary">
          {total > 1 ? `Alle ${total} ansehen` : "Was ist passiert?"}
        </Link>
        {total > 0 && (
          <button type="button" className="button button-ghost" onClick={markSeen}>
            Alles gesehen
          </button>
        )}
      </div>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </section>
  );
}
