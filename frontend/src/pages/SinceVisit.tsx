import { CATCHUP_PATH, newsText, sinceText, type CatchupSummary } from "../catchup";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";

/** Startseite: was seit dem letzten Besuch passiert ist, je Bereich, mit Weg zu „Was ist passiert?“. */
export function SinceVisit({
  summary,
  now = new Date(),
}: {
  /** undefined: lädt noch, null: nicht abrufbar */
  summary: CatchupSummary | null | undefined;
  now?: Date;
}) {
  return (
    <section className="panel start-since" aria-labelledby="seit-besuch-titel">
      <div className="panel-head">
        <h2 id="seit-besuch-titel">
          Seit deinem letzten Besuch <InfoTip term="start.was_ist_passiert" />
          {summary && summary.total > 0 && (
            <span className="start-since-when"> · {sinceText(summary.since, now)}</span>
          )}
        </h2>
        <Link to={CATCHUP_PATH} className="small">
          Was ist passiert?
        </Link>
      </div>
      {summary === undefined && (
        // Ohne role="status": Die Aufgaben daneben melden das Laden schon.
        <p className="panel-empty">Wird geladen …</p>
      )}
      {summary === null && <p className="panel-empty">Konnte nicht geladen werden.</p>}
      {summary && summary.total === 0 && (
        <p className="panel-empty">Nichts Neues seit {sinceText(summary.since, now)}.</p>
      )}
      {summary && summary.total > 0 && (
        <ul className="start-since-list">
          {summary.modules.map((m) => (
            <li key={m.module}>
              <Link
                to={`${CATCHUP_PATH}?bereich=${encodeURIComponent(m.module)}`}
                className="start-since-link"
              >
                <span className="start-since-name">{m.module}</span>
                <span className="start-since-chips">
                  <span className="small">{newsText(m.total)}</span>
                  {m.needs_you > 0 && (
                    <span className="pill pill-info">{m.needs_you} für dich</span>
                  )}
                  {m.important > 0 && <span className="pill pill-todo">{m.important} wichtig</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
