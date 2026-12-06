import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { MailLink } from "../../components/MailLink";
import { PersonName } from "../../components/PersonName";
import {
  dismissSuggestion,
  fetchTicketSoftware,
  linkTicket,
  softwarePath,
  unlinkTicket,
  usageText,
  type TicketSoftware,
} from "./api";

type OnMessage = (message: { kind: "status" | "alert"; text: string }) => void;

function choiceLabel(name: string, component: string): string {
  return component ? `${name}: ${component}` : name;
}

/** Software am Ticket: verknüpfte Software, Vorschläge aus Name und Stichwörtern, von Hand. */
export function TicketSoftwarePanel({
  number,
  headingId,
  onMessage,
}: {
  number: number;
  headingId: string;
  onMessage: OnMessage;
}) {
  const [data, setData] = useState<TicketSoftware | null>(null);
  const [picking, setPicking] = useState("");

  useEffect(() => {
    let active = true;
    fetchTicketSoftware(number).then(
      // Nur eine vollständige Antwort zählt; alles andere wie „kein Zugang“ behandeln
      (result) =>
        active &&
        setData(Array.isArray(result?.linked) && Array.isArray(result.suggestions) ? result : null),
      () => active && setData(null),
    );
    return () => {
      active = false;
    };
  }, [number]);

  if (!data || (!data.can_edit && data.linked.length === 0)) {
    return null;
  }
  const run = (call: Promise<TicketSoftware>, text: string) =>
    call.then(
      (next) => {
        setData(next);
        onMessage({ kind: "status", text });
      },
      (problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Das ließ sich nicht speichern.") }),
    );
  const pick = () => {
    const [softwareId, componentId] = picking.split(":");
    if (!softwareId) {
      return;
    }
    void run(
      linkTicket(number, {
        software_id: Number(softwareId),
        component_id: componentId ? Number(componentId) : null,
      }),
      "Die Software ist verknüpft.",
    );
    setPicking("");
  };
  return (
    <section className="ticket-facts" aria-labelledby={headingId}>
      <h2 className="ticket-card-title" id={headingId}>
        Software
        <InfoTip term="software.ticket" />
      </h2>
      {data.suggestions.map((suggestion) => (
        <div key={suggestion.software_id} className="ticket-fact software-suggestion">
          <p className="small">Vorschlag</p>
          <p>
            Gehört das Ticket zu{" "}
            <strong>{choiceLabel(suggestion.name, suggestion.component_name)}</strong>?
          </p>
          <ul className="small">
            {suggestion.reasons.map((reason) => (
              <li key={`${reason.kind}-${reason.word}`}>
                „{reason.word}“ im Ticket ({reason.kind === "name" ? "Name" : "eigenes Stichwort"})
              </li>
            ))}
          </ul>
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() =>
                void run(
                  linkTicket(number, {
                    software_id: suggestion.software_id,
                    component_id: suggestion.component_id,
                  }),
                  "Die Software ist verknüpft.",
                )
              }
            >
              Verknüpfen
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                void run(
                  dismissSuggestion(number, suggestion.software_id),
                  "Der Vorschlag kommt für dieses Ticket nicht wieder.",
                )
              }
            >
              Passt nicht
            </button>
          </div>
        </div>
      ))}
      {data.linked.map((entry) => (
        <div key={entry.id} className="ticket-fact">
          <div className="software-linked-head">
            {data.can_read_software ? (
              <Link to={softwarePath(entry.software_id)}>
                <strong>{choiceLabel(entry.name, entry.component_name)}</strong>
              </Link>
            ) : (
              <strong>{choiceLabel(entry.name, entry.component_name)}</strong>
            )}
            {data.can_edit && (
              <ConfirmButton
                className="row-button"
                aria-label={`${entry.name} vom Ticket lösen`}
                title="Vom Ticket lösen"
                confirm={{
                  title: "Software vom Ticket lösen?",
                  text: `${entry.name} steht danach nicht mehr an diesem Ticket.`,
                  action: "Lösen",
                }}
                onConfirm={() =>
                  run(unlinkTicket(number, entry.software_id), "Die Software ist gelöst.")
                }
              >
                <Icon name="loeschen" />
              </ConfirmButton>
            )}
          </div>
          {entry.details && (
            <div className="small">
              <p>Lizenzen {usageText(entry.details.assigned, entry.details.quantity)}</p>
              {!entry.details.reporter_in_list && (
                <p>
                  <span className="pill pill-todo">Melder steht nicht in der Nutzerliste</span>
                </p>
              )}
              {entry.details.responsible.map((person) => (
                <p key={`${person.oid ?? ""}${person.name}`}>
                  Zuständig: <PersonName oid={person.oid} name={person.name} />
                  {person.role && ` (${person.role})`}
                </p>
              ))}
              {entry.details.support.map((contact) => (
                <p key={`${contact.name}${contact.email}`}>
                  {contact.partner ? `${contact.partner}: ` : ""}
                  {contact.name}
                  {contact.email && (
                    <>
                      {" · "}
                      <MailLink address={contact.email} />
                    </>
                  )}
                </p>
              ))}
            </div>
          )}
        </div>
      ))}
      {data.can_edit && data.choices.length > 0 && (
        <div className="ticket-fact software-pick">
          <label htmlFor={`${headingId}-wahl`} className="ticket-fact-label">
            Von Hand verknüpfen
          </label>
          <select
            id={`${headingId}-wahl`}
            className="field-control"
            value={picking}
            onChange={(event) => setPicking(event.target.value)}
          >
            <option value="">Software wählen</option>
            {data.choices.map((choice) => (
              <option
                key={`${choice.software_id}:${choice.component_id ?? ""}`}
                value={`${choice.software_id}:${choice.component_id ?? ""}`}
              >
                {choiceLabel(choice.name, choice.component_name)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button button-secondary"
            disabled={!picking}
            onClick={pick}
          >
            Verknüpfen
          </button>
        </div>
      )}
    </section>
  );
}
