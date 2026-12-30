import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { EntryFromTicket } from "./EntryFromTicket";
import {
  fetchTicketProcesses,
  newFromTicketPath,
  PROCESS_LABELS,
  processPath,
  type ProcessKind,
  type TicketProcesses,
} from "./ticketLinks";

const KINDS: ProcessKind[] = ["verleih", "ausgabe", "rueckgabe", "eintritt"];

/**
 * Am Ticket: verknüpfte Verleihe, Ausgaben, Rückgaben und Eintritte mit Stand (für alle, die das Ticket
 * sehen) und, mit Bearbeiten im IT-Bestand, Knöpfe zum Anlegen mit Ticket und Person.
 */
export function TicketProcessesPanel({ number, headingId }: { number: number; headingId: string }) {
  const [data, setData] = useState<TicketProcesses | null>(null);
  const [round, setRound] = useState(0);
  const [entry, setEntry] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchTicketProcesses(number).then(
      // Nur eine vollständige Antwort zeigen (Fehler oder andere Antworten: nichts)
      (result) => active && setData(Array.isArray(result?.processes) ? result : null),
      () => active && setData(null),
    );
    return () => {
      active = false;
    };
  }, [number, round]);

  const kinds = KINDS.filter((kind) =>
    kind === "eintritt" ? data?.can_create_entry : data?.can_create,
  );
  if (!data || (data.processes.length === 0 && kinds.length === 0)) {
    return null;
  }
  return (
    <section className="ticket-facts" aria-labelledby={headingId}>
      <h2 className="ticket-card-title" id={headingId}>
        Vorgänge im IT-Bestand
        <InfoTip term="tickets.bestand-vorgaenge" />
      </h2>
      <div className="ticket-fact">
        {data.processes.length === 0 && <p className="small">Noch kein Vorgang verknüpft.</p>}
        {data.processes.length > 0 && (
          <ul className="plain process-list">
            {data.processes.map((process) => (
              <li key={`${process.kind}-${process.id}`} className="process-card">
                <span className="process-card-head">
                  <span className="small">{process.kind_label}</span>
                  <span className={process.done ? "pill pill-ok" : "pill pill-info"}>
                    {process.state_label}
                  </span>
                </span>
                <Link to={processPath(process.kind, process.id)} className="mono">
                  {process.number}
                </Link>
                <span className="small">{process.detail}</span>
              </li>
            ))}
          </ul>
        )}
        {kinds.length > 0 && (
          <div className="process-create">
            {kinds.map((kind) => {
              const label = (
                <>
                  <Icon name="plus" small />
                  {PROCESS_LABELS[kind]} anlegen
                </>
              );
              // Der Eintritt ist ein Fenster: Es öffnet sich über dem Ticket
              return kind === "eintritt" ? (
                <button
                  key={kind}
                  type="button"
                  className="button button-secondary with-icon"
                  onClick={() => setEntry(true)}
                >
                  {label}
                </button>
              ) : (
                <Link
                  key={kind}
                  to={newFromTicketPath(kind, number, data.reporter_mail)}
                  className="button button-secondary with-icon"
                >
                  {label}
                </Link>
              );
            })}
          </div>
        )}
      </div>
      {entry && (
        <EntryFromTicket
          ticket={number}
          onFail={(text) => {
            setEntry(false);
            setMessage({ kind: "alert", text });
          }}
          onClose={() => setEntry(false)}
          onSaved={() => {
            setEntry(false);
            setRound((current) => current + 1);
            setMessage({
              kind: "status",
              text: "Eintritt angelegt und verknüpft. Die Bereiche sehen ihre Aufgaben jetzt.",
            });
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </section>
  );
}
