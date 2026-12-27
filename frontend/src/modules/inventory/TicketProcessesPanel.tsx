import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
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
  }, [number]);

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
            {kinds.map((kind) => (
              <Link
                key={kind}
                to={newFromTicketPath(kind, number, data.reporter_mail)}
                className="button button-secondary with-icon"
              >
                <Icon name="plus" small />
                {PROCESS_LABELS[kind]} anlegen
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
