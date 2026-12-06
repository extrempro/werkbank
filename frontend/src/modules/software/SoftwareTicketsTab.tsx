import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { Link } from "../../components/Link";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import {
  formatDay,
  projectPath,
  STATUS_LABELS as PROJECT_STATUS_LABELS,
  STATUS_PILLS as PROJECT_STATUS_PILLS,
  type ProjectStatus,
} from "../projects/api";
import {
  STATUS_LABELS as TICKET_STATUS_LABELS,
  ticketPath,
  type TicketStatus,
} from "../tickets/api";
import {
  fetchSoftwareProjects,
  fetchSoftwareTickets,
  PROJECT_LINK_LABELS,
  type Software,
  type SoftwareProject,
  type SoftwareTicket,
} from "./api";

function TicketsPanel({ softwareId }: { softwareId: number }) {
  const [data, setData] = useState<{ items: SoftwareTicket[]; hidden: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchSoftwareTickets(softwareId).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Tickets konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [softwareId]);
  return (
    <section className="panel project-full" aria-labelledby="sw-tickets">
      <div className="panel-head">
        <h2 id="sw-tickets">Tickets</h2>
      </div>
      {failed && (
        <p role="alert" className="hint-box hint-bad detail-body">
          {failed}
        </p>
      )}
      {data && data.items.length === 0 && data.hidden === 0 && (
        <p className="detail-body small">
          Noch keine Tickets verknüpft. Verknüpfen kannst du im Ticket im Abschnitt „Software“.
        </p>
      )}
      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">Tickets zur Software</caption>
            <thead>
              <tr>
                <th scope="col">Ticket</th>
                <th scope="col">Bestandteil</th>
                <th scope="col">Status</th>
                <th scope="col">Zuletzt geändert</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((ticket) => (
                <tr key={ticket.number}>
                  <td>
                    <Link to={ticketPath(ticket.number)}>
                      #{ticket.number} {ticket.subject}
                    </Link>
                  </td>
                  <td>{ticket.component_name || "–"}</td>
                  <td>
                    <span className={ticket.open ? "pill pill-todo" : "pill"}>
                      {TICKET_STATUS_LABELS[ticket.status as TicketStatus] ?? ticket.status}
                    </span>
                  </td>
                  <td>{formatDateTime(ticket.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.hidden > 0 && (
        <p className="detail-body small">
          {data.hidden === 1
            ? "Ein weiteres Ticket liegt in einem Bereich, den du nicht sehen darfst."
            : `${data.hidden} weitere Tickets liegen in Bereichen, die du nicht sehen darfst.`}
        </p>
      )}
    </section>
  );
}

function ProjectsPanel({ softwareId }: { softwareId: number }) {
  const [items, setItems] = useState<SoftwareProject[] | null>(null);
  useEffect(() => {
    let active = true;
    fetchSoftwareProjects(softwareId).then(
      (result) => active && setItems(result),
      () => active && setItems([]),
    );
    return () => {
      active = false;
    };
  }, [softwareId]);
  return (
    <section className="panel" aria-labelledby="sw-projekte">
      <div className="panel-head">
        <h2 id="sw-projekte">Projekte</h2>
      </div>
      {items && items.length === 0 && (
        <p className="detail-body small">
          Kein Projekt verknüpft, das du sehen darfst. Verknüpft wird im Projekt im Modul
          „Software“.
        </p>
      )}
      {items && items.length > 0 && (
        <ul className="detail-body software-project-list">
          {items.map((item) => (
            <li key={item.id}>
              <Link to={projectPath(item.project_id)}>{item.name}</Link>{" "}
              <span className="pill pill-info">{PROJECT_LINK_LABELS[item.kind]}</span>{" "}
              <span className={PROJECT_STATUS_PILLS[item.status as ProjectStatus] ?? "pill"}>
                {PROJECT_STATUS_LABELS[item.status as ProjectStatus] ?? item.status}
              </span>
              {(item.starts_on || item.ends_on) && (
                <span className="small">
                  {" "}
                  {item.starts_on ? formatDay(item.starts_on) : "…"} bis{" "}
                  {item.ends_on ? formatDay(item.ends_on) : "…"}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Reiter „Tickets & Projekte“ einer Software: Tickets, Projekte und Verweise aus der Doku. */
export function SoftwareTicketsTab({ software }: { software: Software }) {
  return (
    <div className="project-grid">
      <TicketsPanel softwareId={software.id} />
      <ProjectsPanel softwareId={software.id} />
      <DokuBacklinks kind="software" id={software.id} />
    </div>
  );
}
