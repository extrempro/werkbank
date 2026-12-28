import { PersonName } from "./PersonName";
import { ShowMore, useShowMore } from "./ShowMore";

export interface HistoryEvent {
  occurred_at: string;
  who: string;
  /** Objekt-ID der Person; leer bei Einträgen der Werkbank */
  who_oid?: string | null;
  text: string;
}

const ZONE = "Europe/Berlin";
const SHOWN = 20;

function dayOf(at: string): string {
  return new Date(at).toLocaleDateString("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: ZONE,
  });
}

function timeOf(at: string): string {
  return new Date(at).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: ZONE,
  });
}

export interface HistoryLine {
  title: string;
  before?: string;
  after?: string;
}

/** Angaben, mit denen der Server eine Änderung beginnt; ein „; “ davor trennt zwei Änderungen */
const FIELDS =
  /^(Bezeichnung|Art|Modell|Hersteller und Modell|Seriennummer|Hostname|Anschaffung|Angeschafft am|Standort|Raum|Zuordnung|Typ|Zweck|Abteilung|Ausstattung|Vorlage): |^(Notiz|Beschäftigungsgruppe) geändert$|^Stelle (entfernt|hinzugefügt)/;

/**
 * „Geändert: Hostname: a → b; Standort: c → d“ wird zu einer Zeile je Änderung. Andere Texte
 * bleiben unverändert stehen, damit nichts verloren geht.
 */
export function historyLines(text: string): HistoryLine[] {
  const changed = /^Geändert: (.*)$/s.exec(text);
  if (!changed) {
    return [{ title: text }];
  }
  const parts: string[] = [];
  for (const part of (changed[1] ?? "").split("; ")) {
    // Ein Semikolon in einem Wert (z. B. in der Notiz) beginnt keine neue Änderung
    if (parts.length > 0 && !FIELDS.test(part)) {
      parts[parts.length - 1] += `; ${part}`;
    } else {
      parts.push(part);
    }
  }
  return parts.map((part) => {
    const change = /^([^:]+): (.*?) → (.*)$/s.exec(part);
    return change ? { title: change[1]!, before: change[2]!, after: change[3]! } : { title: part };
  });
}

/** Verlauf nach Tagen (design.md, „Verlauf“): Uhrzeit, Person, je Änderung vorher und nachher. */
export function DayHistory({ events: every }: { events: readonly HistoryEvent[] }) {
  const paging = useShowMore(SHOWN, "");
  if (every.length === 0) {
    return <p className="empty">Noch keine Einträge.</p>;
  }
  const events = every.slice(0, paging.limit);
  const days = [...new Set(events.map((entry) => dayOf(entry.occurred_at)))];
  return (
    <div className="day-history">
      {days.map((day) => (
        <section key={day}>
          <h2>{day}</h2>
          <ol>
            {events
              .filter((entry) => dayOf(entry.occurred_at) === day)
              .map((entry, index) => (
                <li key={`${entry.occurred_at}-${index}`}>
                  <div className="day-history-who">
                    <time dateTime={entry.occurred_at}>{timeOf(entry.occurred_at)}</time>
                    {entry.who_oid ? (
                      <PersonName oid={entry.who_oid} name={entry.who} />
                    ) : (
                      <span>{entry.who}</span>
                    )}
                  </div>
                  <ul>
                    {historyLines(entry.text).map((line, at) => (
                      <li key={at}>
                        {line.before === undefined ? (
                          <span>{line.title}</span>
                        ) : (
                          <>
                            <strong>{line.title}</strong>
                            <span className="day-history-change">
                              <del>
                                <span className="visually-hidden">vorher </span>
                                {line.before}
                              </del>
                              <ins>
                                <span className="visually-hidden">jetzt </span>
                                {line.after}
                              </ins>
                            </span>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
          </ol>
        </section>
      ))}
      <ShowMore
        shown={events.length}
        total={every.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </div>
  );
}
