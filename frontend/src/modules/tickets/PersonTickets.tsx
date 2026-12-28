import { useEffect, useState } from "react";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { TICKETS_MEMBER, TICKETS_SETTINGS } from "../../navigation";
import {
  DONE_STATUSES,
  STATUS_LABELS,
  ticketLabel,
  ticketPath,
  type TicketRef,
  type TicketRefs,
} from "./api";

const STEP = 10;
export const TICKETS_PANEL = "tickets-der-person";

/** Tickets sieht nur, wer im Ticketsystem Rechte hat; sonst fehlen Block und Zahl ganz. */
export function seesTickets(roles: readonly string[]): boolean {
  return roles.includes(TICKETS_MEMBER) || roles.includes(TICKETS_SETTINGS);
}

/**
 * Tickets zu einer Stelle oder einem Arbeitsplatz. `key` nennt, wovon sie abhängen (Seite und
 * Personen): Ändert er sich, wird neu geladen. `null` = nichts laden.
 */
export function usePersonTickets(
  key: string | null,
  load: () => Promise<TicketRefs>,
): TicketRefs | "laden" | "fehler" {
  const [state, setState] = useState<{ key: string; data: TicketRefs | "fehler" } | null>(null);
  useEffect(() => {
    if (key === null) {
      return;
    }
    let active = true;
    load().then(
      (data) => active && setState({ key, data }),
      () => active && setState({ key, data: "fehler" }),
    );
    return () => {
      active = false;
    };
    // `key` steht für alles, wovon `load` abhängt
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state && state.key === key ? state.data : "laden";
}

/** Kopf der Seite: Zahl der offenen Tickets, der Knopf führt zum Block */
export function OpenTickets({
  data,
  onJump,
}: {
  data: TicketRefs | "laden" | "fehler";
  onJump: () => void;
}) {
  if (data === "laden") {
    return <>…</>;
  }
  if (data === "fehler") {
    return <>nicht geladen</>;
  }
  return data.open > 0 ? (
    <button type="button" className="button button-ghost button-dense" onClick={onJump}>
      {data.open.toLocaleString("de")} offen
    </button>
  ) : (
    <>keine offenen</>
  );
}

function TicketRows({ rows, named }: { rows: readonly TicketRef[]; named: boolean }) {
  const paging = useShowMore(STEP, "");
  return (
    <>
      <ul className="asset-rows">
        {rows.slice(0, paging.limit).map((ticket) => (
          <li key={ticket.number}>
            <span className="asset-row-name">
              <Link to={ticketPath(ticket.number)}>{ticket.subject}</Link>
              <span className="fg-sub">
                {ticketLabel(ticket.number)}
                {named && ticket.person && (
                  <>
                    {" · "}
                    <PersonName name={ticket.person} oid={ticket.person_oid} />
                  </>
                )}
              </span>
            </span>
            <span className={`pill ${ticket.status === "new" ? "pill-info" : "pill-neutral"}`}>
              {STATUS_LABELS[ticket.status]}
            </span>
          </li>
        ))}
      </ul>
      <ShowMore
        shown={Math.min(paging.limit, rows.length)}
        total={rows.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </>
  );
}

/**
 * Tickets der Person an einer Stelle oder der Personen an einem Arbeitsplatz: steht immer da,
 * offene zuerst, erledigte eingeklappt. Fremde Bereiche erscheinen nur als Anzahl.
 */
export function PersonTickets({
  data,
  title,
  empty,
  named = false,
}: {
  data: TicketRefs | "laden" | "fehler";
  title: string;
  /** Steht da, wenn es gar keine Tickets gibt */
  empty: string;
  /** Mehrere Personen: je Ticket steht dabei, von wem es ist */
  named?: boolean;
}) {
  const [showDone, setShowDone] = useState(false);
  const refs = typeof data === "string" ? null : data;
  const items = refs?.items ?? [];
  const open = items.filter((ticket) => !DONE_STATUSES.includes(ticket.status));
  const done = items.filter((ticket) => DONE_STATUSES.includes(ticket.status));
  const cut = refs ? refs.total - items.length : 0;
  return (
    <section className="panel" aria-labelledby={TICKETS_PANEL}>
      <div className="panel-head">
        <h2 id={TICKETS_PANEL} tabIndex={-1}>
          {title}
        </h2>
      </div>
      {data === "laden" && (
        <p className="asset-note" role="status">
          Wird geladen …
        </p>
      )}
      {data === "fehler" && (
        <p className="asset-note" role="alert">
          Die Tickets konnten nicht geladen werden.
        </p>
      )}
      {refs && (
        <>
          {open.length > 0 ? (
            <TicketRows rows={open} named={named} />
          ) : (
            <p className="asset-note">
              {done.length > 0
                ? "Keine offenen Tickets."
                : refs.hidden > 0
                  ? "Keine Tickets in deinen Bereichen."
                  : empty}
            </p>
          )}
          {done.length > 0 && (
            <div className="asset-note">
              <button
                type="button"
                className="button button-ghost button-dense"
                aria-expanded={showDone}
                onClick={() => setShowDone(!showDone)}
              >
                {showDone
                  ? "Erledigte ausblenden"
                  : `${done.length === 1 ? "1 erledigtes" : `${done.length} erledigte`} zeigen`}
              </button>
            </div>
          )}
          {showDone && <TicketRows rows={done} named={named} />}
          {cut > 0 && (
            <p className="asset-note small">
              Hier stehen {items.length} von {refs.total}. Die übrigen findest du unter „Tickets“.
            </p>
          )}
          {refs.hidden > 0 && (
            <p className="asset-note small">
              {refs.hidden === 1
                ? "Ein weiteres Ticket liegt in einem Bereich, den du nicht siehst."
                : `${refs.hidden} weitere Tickets liegen in Bereichen, die du nicht siehst.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
