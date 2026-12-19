import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import {
  dismissTicketSubject,
  fetchTicketResponsibilities,
  KIND_LABELS,
  linkTicketSubject,
  subjectPath,
  unlinkTicketSubject,
  type TicketResponsibilities,
} from "./api";
import { cellEntries } from "./people";

type OnMessage = (message: { kind: "status" | "alert"; text: string }) => void;

function valid(result: TicketResponsibilities | undefined): boolean {
  return (
    Array.isArray(result?.linked) &&
    Array.isArray(result.suggestions) &&
    Array.isArray(result.choices)
  );
}

/**
 * Laufwerke und Teams am Ticket (nur IT): verknüpfte mit ihren Zuständigen und Besitzern,
 * Vorschläge aus Name und Pfad, Auswahl von Hand. Software steht im Abschnitt „Software“.
 */
export function TicketResponsibilitiesPanel({
  number,
  headingId,
  onMessage,
}: {
  number: number;
  headingId: string;
  onMessage: OnMessage;
}) {
  const [data, setData] = useState<TicketResponsibilities | null>(null);
  const [picking, setPicking] = useState("");

  useEffect(() => {
    let active = true;
    fetchTicketResponsibilities(number).then(
      // Nur eine vollständige Antwort zählt; alles andere wie „kein Zugang“ behandeln
      (result) => active && setData(valid(result) ? result : null),
      () => active && setData(null),
    );
    return () => {
      active = false;
    };
  }, [number]);

  if (!data || (!data.can_edit && data.linked.length === 0)) {
    return null;
  }
  if (data.linked.length === 0 && data.suggestions.length === 0 && data.choices.length === 0) {
    return null;
  }
  const run = (call: Promise<TicketResponsibilities>, text: string) =>
    call.then(
      (next) => {
        setData(next);
        onMessage({ kind: "status", text });
      },
      (problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Das ließ sich nicht speichern.") }),
    );
  const pick = () => {
    if (!picking) {
      return;
    }
    void run(linkTicketSubject(number, Number(picking)), "Die Zuständigkeit ist verknüpft.");
    setPicking("");
  };
  return (
    <section className="ticket-facts" aria-labelledby={headingId}>
      <h2 className="ticket-card-title" id={headingId}>
        Laufwerke und Teams
        <InfoTip term="zustaendigkeiten.ticket" />
      </h2>
      {data.suggestions.map((suggestion) => (
        <div key={suggestion.subject_id} className="ticket-fact software-suggestion">
          <p className="small">Vorschlag</p>
          <p>
            Gehört das Ticket zu {suggestion.kind === "team" ? "dem Team" : "dem Laufwerk"}{" "}
            <strong>{suggestion.title}</strong>?
          </p>
          <ul className="small">
            {suggestion.reasons.map((reason) => (
              <li key={`${reason.kind}-${reason.word}`}>
                „{reason.word}“ im Ticket ({reason.kind === "pfad" ? "Pfad" : "Name"})
              </li>
            ))}
          </ul>
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() =>
                void run(
                  linkTicketSubject(number, suggestion.subject_id),
                  "Die Zuständigkeit ist verknüpft.",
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
                  dismissTicketSubject(number, suggestion.subject_id),
                  "Der Vorschlag kommt für dieses Ticket nicht wieder.",
                )
              }
            >
              Passt nicht
            </button>
          </div>
        </div>
      ))}
      {data.linked.map((entry) => {
        const people = cellEntries(entry.people, entry.owners);
        return (
          <div key={entry.subject_id} className="ticket-fact">
            <div className="software-linked-head">
              <span>
                <span className="pill pill-neutral">{KIND_LABELS[entry.kind]}</span>{" "}
                <Link to={subjectPath(entry.subject_id)}>
                  <strong>{entry.title}</strong>
                </Link>
              </span>
              {data.can_edit && (
                <ConfirmButton
                  className="row-button"
                  aria-label={`${entry.title} vom Ticket lösen`}
                  title="Vom Ticket lösen"
                  confirm={{
                    title: `${KIND_LABELS[entry.kind]} vom Ticket lösen?`,
                    text: `${entry.title} steht danach nicht mehr an diesem Ticket. Die Zuständigkeiten selbst bleiben.`,
                    action: "Lösen",
                  }}
                  onConfirm={() =>
                    run(
                      unlinkTicketSubject(number, entry.subject_id),
                      "Die Zuständigkeit ist gelöst.",
                    )
                  }
                >
                  <Icon name="loeschen" />
                </ConfirmButton>
              )}
            </div>
            <div className="small">
              {entry.kind === "laufwerk" && entry.detail && (
                <p className="zk-path">{entry.detail}</p>
              )}
              {people.length === 0 ? (
                <p className="budget-muted">Noch niemand zuständig</p>
              ) : (
                <ul className="zk-people" aria-label={`Zuständige für ${entry.title}`}>
                  {people.map((person) => (
                    <li key={person.key}>
                      <PersonName
                        oid={person.oid}
                        name={person.name}
                        label={person.label}
                        external={person.external}
                      />
                      <span
                        className={
                          person.owner ? "pill pill-info zk-role" : "pill pill-neutral zk-role"
                        }
                      >
                        {person.role}
                      </span>
                      {person.disabled && (
                        <span className="small budget-muted">Konto deaktiviert</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {entry.hints.map((hint) => (
                <p key={hint}>
                  <span className="pill pill-todo zk-hint">{hint}</span>
                </p>
              ))}
            </div>
          </div>
        );
      })}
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
            <option value="">Laufwerk oder Team wählen</option>
            {(["laufwerk", "team"] as const).map((kind) => {
              const options = data.choices.filter((choice) => choice.kind === kind);
              return options.length === 0 ? null : (
                <optgroup key={kind} label={kind === "team" ? "Teams" : "Laufwerke"}>
                  {options.map((choice) => (
                    <option key={choice.subject_id} value={String(choice.subject_id)}>
                      {choice.title}
                    </option>
                  ))}
                </optgroup>
              );
            })}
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
