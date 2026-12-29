import { PersonName } from "../../components/PersonName";
import { formatDate, type HardwareEvent } from "./api";

/** Verlauf als Zeitleiste; Texte erzeugt die Werkbank, Darstellung nur als Text. */
export function EventList({ events }: { events: HardwareEvent[] }) {
  if (events.length === 0) {
    return <p className="empty">Noch keine Einträge.</p>;
  }
  return (
    <ol className="timeline">
      {events.map((event, index) => (
        <li key={`${event.occurred_at}-${index}`}>
          <div className="timeline-head">
            <strong>{formatDate(event.occurred_at)}</strong>
            <span className="small">
              {event.who_oid ? <PersonName oid={event.who_oid} name={event.who} /> : event.who}
            </span>
          </div>
          <span>{event.text}</span>
        </li>
      ))}
    </ol>
  );
}
