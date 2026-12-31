import { useCallback, useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { ticketPath } from "../tickets/api";
import {
  fetchProcessTickets,
  fetchTicketSuggestions,
  linkTicket,
  PROCESS_LABELS,
  solveTicket,
  unlinkTicket,
  type LinkedTicket,
  type ProcessKind,
  type ProcessTickets as ProcessTicketsData,
  ticketFromAddress,
  type TicketSuggestion,
} from "./ticketLinks";
import { searchPeople, type Person } from "./api";

/* Tickets an Verleih, Ausgabe, Rückgabe und Eintritt (spec.md, IT-Bestand „Tickets an Vorgängen“): Feld zum Wählen eines Tickets
   und der Abschnitt „Tickets“ im Detail eines Vorgangs. */

export interface TicketItem extends ComboItem {
  ticket: TicketSuggestion;
}

export function ticketItem(ticket: TicketSuggestion): TicketItem {
  return {
    id: ticket.number,
    label: `${ticket.label} ${ticket.subject}`,
    detail: [ticket.status_label, ticket.area, ticket.reporter_match ? "von dieser Person" : ""]
      .filter(Boolean)
      .join(" · "),
    ticket,
  };
}

/**
 * Ticket wählen (docs/design.md, „Masken und Suche“): ohne Eingabe die offenen Tickets der
 * Person (über ihre Mailadresse als Melder), sonst Suche nach Nummer oder Betreff. Es erscheinen
 * nur Tickets, die du sehen darfst.
 */
export function TicketPicker({
  value,
  onChange,
  mail,
  label = "Ticket",
  hint = "Freiwillig. Ohne Eingabe stehen die offenen Tickets der Person oben.",
  autoFocus = false,
  exclude = [],
}: {
  value: TicketItem | null;
  onChange: (next: TicketItem | null) => void;
  mail: string;
  label?: string;
  hint?: string;
  autoFocus?: boolean;
  /** schon verknüpfte Tickets */
  exclude?: readonly number[];
}) {
  const search = useCallback(
    (query: string) =>
      fetchTicketSuggestions(mail, query).then((tickets) => ({
        items: tickets.map(ticketItem),
        total: tickets.length,
      })),
    [mail],
  );
  return (
    <ComboField<TicketItem>
      label={label}
      hint={hint}
      value={value}
      onChange={onChange}
      search={search}
      autoFocus={autoFocus}
      exclude={exclude}
      placeholder="Nummer oder Betreff"
      nothingFound={(query) =>
        query.trim()
          ? "Kein Ticket gefunden, das du sehen darfst."
          : mail
            ? "Keine offenen Tickets dieser Person. Tippe Nummer oder Betreff."
            : "Tippe Nummer oder Betreff."
      }
    />
  );
}

/** Abschnitt „Tickets“ im Detail eines Vorgangs. `version` lädt neu, wenn sich der Vorgang
    geändert hat (z. B. zurück). */
export function ProcessTickets({
  kind,
  id,
  number,
  mail,
  canEdit,
  version = 0,
}: {
  kind: ProcessKind;
  id: number;
  number: string;
  mail: string;
  canEdit: boolean;
  version?: number;
}) {
  const [data, setData] = useState<ProcessTicketsData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<TicketItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, dialog] = useConfirm();
  const headingId = `tickets-${kind}-${id}`;

  useEffect(() => {
    let active = true;
    fetchProcessTickets(kind, id).then(
      (result) => {
        if (active) {
          // Nur eine vollständige Antwort zeigen
          setData(Array.isArray(result?.tickets) ? result : { tickets: [], done: false });
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Tickets konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [kind, id, version]);

  const fail = (problem: unknown, text: string) => {
    setMessage({ kind: "alert", text: errorText(problem, text) });
    setBusy(false);
  };

  const add = () => {
    if (!picked) {
      return;
    }
    setBusy(true);
    linkTicket(kind, id, picked.ticket.number).then(
      (next) => {
        setData(next);
        setAdding(false);
        setPicked(null);
        setBusy(false);
        setMessage({ kind: "status", text: `${picked.ticket.label} ist verknüpft.` });
      },
      (problem: unknown) => fail(problem, "Das Ticket konnte nicht verknüpft werden."),
    );
  };

  const remove = (ticket: LinkedTicket) =>
    ask(
      {
        title: `Verknüpfung mit ${ticket.label} lösen?`,
        text: `${PROCESS_LABELS[kind]} ${number} und das Ticket bleiben bestehen. Im Ticket steht danach eine interne Notiz.`,
        action: "Verknüpfung lösen",
      },
      () =>
        unlinkTicket(kind, id, ticket.number).then(
          (next) => {
            setData(next);
            setMessage({ kind: "status", text: `Die Verknüpfung mit ${ticket.label} ist gelöst.` });
          },
          (problem: unknown) => fail(problem, "Die Verknüpfung ließ sich nicht lösen."),
        ),
    );

  const solve = (ticket: LinkedTicket) =>
    ask(
      {
        title: `${ticket.label} als gelöst markieren?`,
        text: "Das Ticket steht danach auf „Gelöst“ und schließt sich nach einigen Tagen von selbst. Ist es im Bereich so eingestellt, bekommt der Melder wie sonst eine Mail.",
        action: "Als gelöst markieren",
      },
      () =>
        solveTicket(ticket)
          .then(() => fetchProcessTickets(kind, id))
          .then(
            (next) => {
              setData(next);
              setMessage({ kind: "status", text: `${ticket.label} ist gelöst.` });
            },
            (problem: unknown) => fail(problem, "Das Ticket ließ sich nicht ändern."),
          ),
    );

  const openTickets = data?.done
    ? data.tickets.filter((ticket) => ticket.open && ticket.can_edit)
    : [];

  return (
    <section className="panel" aria-labelledby={headingId}>
      <div className="panel-head">
        <h2 id={headingId}>
          Tickets <InfoTip term="bestand.vorgang-ticket" />
        </h2>
      </div>
      <div className="detail-body">
        <Feedback message={message} onClose={() => setMessage(null)} />
        {failed && <p className="hint-box hint-bad">{failed}</p>}
        {!data && !failed && <Loading />}
        {openTickets.map((ticket) => (
          <div key={ticket.number} className="hint-box hint-ok process-ticket-offer">
            <span>
              {PROCESS_LABELS[kind]} {number} ist fertig, {ticket.label} ist noch offen.
            </span>
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() => solve(ticket)}
            >
              Als gelöst markieren …
            </button>
          </div>
        ))}
        {data && data.tickets.length === 0 && <p className="empty">Noch kein Ticket verknüpft.</p>}
        {data && data.tickets.length > 0 && (
          <ul className="plain process-tickets">
            {data.tickets.map((ticket) => (
              <li key={ticket.number} className="process-ticket">
                <span className="process-ticket-head">
                  {ticket.readable ? (
                    <Link to={ticketPath(ticket.number)} className="mono">
                      {ticket.label}
                    </Link>
                  ) : (
                    <span className="mono">{ticket.label}</span>
                  )}
                  {ticket.readable ? (
                    <span>{ticket.subject}</span>
                  ) : (
                    <span className="small">kein Zugriff auf diesen Ticket-Bereich</span>
                  )}
                  {ticket.status_label && (
                    <span className={ticket.open ? "pill pill-info" : "pill pill-neutral"}>
                      {ticket.status_label}
                    </span>
                  )}
                </span>
                <span className="small process-ticket-meta">
                  verknüpft {formatDateTime(ticket.linked_at)}
                  {ticket.linked_by && (
                    <>
                      {" "}
                      von <PersonName oid={ticket.linked_by_oid} name={ticket.linked_by} />
                    </>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      className="button button-secondary button-dense"
                      disabled={busy}
                      onClick={() => remove(ticket)}
                    >
                      Lösen
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && data && !adding && (
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() => setAdding(true)}
          >
            <Icon name="plus" small />
            Ticket verknüpfen
          </button>
        )}
        {canEdit && adding && (
          <div className="form-stack">
            <TicketPicker
              value={picked}
              onChange={setPicked}
              mail={mail}
              exclude={data?.tickets.map((ticket) => ticket.number)}
              autoFocus
            />
            <div className="project-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={busy || !picked}
                onClick={add}
              >
                Verknüpfen
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  setAdding(false);
                  setPicked(null);
                }}
              >
                Abbrechen
              </button>
            </div>
          </div>
        )}
      </div>
      {dialog}
    </section>
  );
}

/**
 * Vorbelegung beim Anlegen aus einem Ticket (Adresse `?ticket=…&melder=…`): das Ticket und
 * die Person aus Entra, deren Anmeldename der Mailadresse des Melders entspricht.
 */
export function useTicketPrefill(from?: number): {
  ticket: TicketItem | null;
  setTicket: (next: TicketItem | null) => void;
  mail: string;
  person: Person | null;
} {
  const [address] = useState(() =>
    from === undefined ? ticketFromAddress() : { ticket: from, mail: "" },
  );
  const [ticket, setTicket] = useState<TicketItem | null>(null);
  const [person, setPerson] = useState<Person | null>(null);

  useEffect(() => {
    let active = true;
    if (address.ticket !== null) {
      const wanted = address.ticket;
      fetchTicketSuggestions("", String(wanted)).then(
        (found) => {
          const hit = found.find((entry) => entry.number === wanted);
          if (active && hit) {
            setTicket(ticketItem(hit));
          }
        },
        () => undefined,
      );
    }
    if (address.mail) {
      const mail = address.mail.toLowerCase();
      searchPeople(address.mail).then(
        (people) => {
          const match =
            people.find((entry) => entry.upn.toLowerCase() === mail) ??
            (people.length === 1 ? people[0] : undefined);
          if (active && match && match.enabled !== false) {
            setPerson(match);
          }
        },
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [address]);

  return { ticket, setTicket, mail: address.mail, person };
}

export type TicketFilter = "" | "mit" | "ohne";

/** Filter „Ticket“ für die Listen von Verleih, Ausgabe und Rückgabe (unter „Weitere Filter“). */
export function TicketFilterField({
  value,
  onChange,
}: {
  value: TicketFilter;
  onChange: (next: TicketFilter) => void;
}) {
  return (
    <label className="filter-field">
      Ticket
      <select value={value} onChange={(event) => onChange(event.target.value as TicketFilter)}>
        <option value="">alle</option>
        <option value="mit">mit Ticket</option>
        <option value="ohne">ohne Ticket</option>
      </select>
    </label>
  );
}

/** Ticketnummern in einer Listenzeile: die erste und „+ N“. */
export function TicketLabels({ tickets }: { tickets?: string[] }) {
  if (!tickets || tickets.length === 0) {
    return null;
  }
  return (
    <span className="small process-ticket-labels">
      Ticket {tickets[0]}
      {tickets.length > 1 && ` + ${tickets.length - 1}`}
    </span>
  );
}
