import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { ChoiceCards, Field } from "../../components/Field";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { formatEuro } from "../budget/api";
import { formatDay } from "../projects/api";
import {
  applyProposals,
  fetchProjectSoftware,
  fetchProposals,
  linkProject,
  PROJECT_LINK_LABELS,
  softwarePath,
  STATUS_LABELS,
  STATUS_PILLS,
  unlinkProject,
  usageText,
  type ProjectLinkKind,
  type ProjectSoftware,
  type Proposal,
} from "./api";
import { Dialog } from "./parts";

function LinkDialog({
  projectId,
  data,
  onClose,
  onSaved,
}: {
  projectId: number;
  data: ProjectSoftware;
  onClose: () => void;
  onSaved: (next: ProjectSoftware) => void;
}) {
  const [softwareId, setSoftwareId] = useState("");
  const [kind, setKind] = useState<ProjectLinkKind>("einfuehrung");
  const [replacedBy, setReplacedBy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!softwareId) {
      setError("Bitte wähle eine Software.");
      return;
    }
    setBusy(true);
    setError(null);
    linkProject(projectId, {
      software_id: Number(softwareId),
      kind,
      replaced_by_id: kind === "abloesung" && replacedBy ? Number(replacedBy) : null,
    })
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Software konnte nicht verknüpft werden."));
        setBusy(false);
      });
  };
  return (
    <Dialog id="projekt-software-titel" title="Software verknüpfen" onClose={onClose}>
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        <Field label="Software" required hint="Neue Software legst du im IT-Bestand an.">
          {(control) => (
            <select {...control} value={softwareId} onChange={(e) => setSoftwareId(e.target.value)}>
              <option value="">Bitte wählen</option>
              {data.choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name} ({STATUS_LABELS[choice.status]})
                </option>
              ))}
            </select>
          )}
        </Field>
        <ChoiceCards
          legend="Art der Verknüpfung"
          value={kind}
          options={[
            {
              value: "einfuehrung",
              label: "Einführung",
              hint: "Das Projekt führt die Software neu ein.",
            },
            { value: "abloesung", label: "Ablösung", hint: "Das Projekt löst die Software ab." },
            { value: "aenderung", label: "Änderung", hint: "Upgrade, Umzug, neue Anbindung o. Ä." },
          ]}
          onChange={setKind}
        />
        {kind === "abloesung" && (
          <Field label="Abgelöst durch" hint="freiwillig; für den Vorschlag beim Projektabschluss">
            {(control) => (
              <select
                {...control}
                value={replacedBy}
                onChange={(e) => setReplacedBy(e.target.value)}
              >
                <option value="">– später festlegen –</option>
                {data.choices
                  .filter((choice) => String(choice.id) !== softwareId)
                  .map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.name}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        )}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Verknüpfen
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ProposalsPanel({
  projectId,
  onApplied,
  setMessage,
}: {
  projectId: number;
  onApplied: () => void;
  setMessage: (message: FeedbackMessage) => void;
}) {
  const [data, setData] = useState<{ can_apply: boolean; items: Proposal[] } | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  useEffect(() => {
    let active = true;
    fetchProposals(projectId).then(
      (result) => {
        if (active) {
          setData(result);
          setChosen(result.items.map((item) => item.link_id));
        }
      },
      () => active && setData(null),
    );
    return () => {
      active = false;
    };
  }, [projectId]);
  if (!data || data.items.length === 0) {
    return null;
  }
  const text = (item: Proposal) =>
    item.action === "in_betrieb"
      ? `${item.name} in Betrieb nehmen`
      : `${item.name} außer Betrieb nehmen${item.replaced_by ? `, abgelöst durch ${item.replaced_by.name}` : ""}`;
  return (
    <section className="panel project-full" aria-labelledby="projekt-vorschlaege">
      <div className="panel-head">
        <h2 id="projekt-vorschlaege">
          Vorschläge zum Projektabschluss <InfoTip term="software.vorschlaege" />
        </h2>
      </div>
      <div className="detail-body settings-form">
        {data.can_apply ? (
          <>
            {data.items.map((item) => (
              <label key={item.link_id} className="check-label software-proposal">
                <input
                  type="checkbox"
                  className="check"
                  checked={chosen.includes(item.link_id)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, item.link_id]
                        : chosen.filter((id) => id !== item.link_id),
                    )
                  }
                />{" "}
                <span>
                  <strong>{text(item)}</strong>
                  {item.open_points.length > 0 && (
                    <ul className="small">
                      {item.open_points.map((point) => (
                        <li key={point}>{point}</li>
                      ))}
                    </ul>
                  )}
                </span>
              </label>
            ))}
            <p className="small">
              Nicht angehakte Vorschläge gelten als bewusst nicht übernommen. Die Werkbank kündigt
              nichts und ändert nichts in Entra.
            </p>
            <div className="form-actions">
              <ConfirmButton
                className="button button-primary"
                confirm={{
                  title: "Vorschläge übernehmen?",
                  text:
                    chosen.length === 0
                      ? "Keiner der Vorschläge wird übernommen; sie kommen nicht wieder."
                      : `${chosen.length} ${chosen.length === 1 ? "Vorschlag wird" : "Vorschläge werden"} übernommen, die übrigen nicht.`,
                  action: "Übernehmen",
                }}
                onConfirm={() =>
                  applyProposals(projectId, {
                    accept: chosen,
                    decline: data.items.map((i) => i.link_id).filter((id) => !chosen.includes(id)),
                  }).then(
                    (next) => {
                      setData(next);
                      onApplied();
                      setMessage({ kind: "status", text: "Die Vorschläge sind übernommen." });
                    },
                    (problem: unknown) =>
                      setMessage({
                        kind: "alert",
                        text: errorText(problem, "Das ließ sich nicht übernehmen."),
                      }),
                  )
                }
              >
                Übernehmen
              </ConfirmButton>
            </div>
          </>
        ) : (
          <div className="hint-box">
            <p>Zur Software gibt es Vorschläge:</p>
            <ul>
              {data.items.map((item) => (
                <li key={item.link_id}>{text(item)}</li>
              ))}
            </ul>
            <p className="small">
              Übernehmen dürfen Personen mit dem Recht „Software verwalten“; bei ihnen stehen die
              Vorschläge als Aufgabe auf der Startseite.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

/** Modul „Software“ im Projekt: verknüpfte Software mit Angaben aus dem IT-Bestand. */
export function ProjectSoftwareTab({ projectId, closed }: { projectId: number; closed: boolean }) {
  const [data, setData] = useState<ProjectSoftware | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  useEffect(() => {
    let active = true;
    fetchProjectSoftware(projectId).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Software konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [projectId, round]);

  return (
    <div className="project-grid">
      {failed && (
        <p role="alert" className="hint-box hint-bad project-full">
          {failed}
        </p>
      )}
      {closed && (
        <ProposalsPanel
          key={round}
          projectId={projectId}
          onApplied={() => setRound((value) => value + 1)}
          setMessage={setMessage}
        />
      )}
      {data && (
        <section className="panel project-full" aria-labelledby="projekt-software">
          <div className="panel-head">
            <h2 id="projekt-software">Software</h2>
            {data.can_edit && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setAdding(true)}
              >
                Software verknüpfen
              </button>
            )}
          </div>
          <p className="detail-body small">
            Software, die das Projekt einführt, ablöst oder ändert. Die Angaben kommen aus dem
            IT-Bestand.
          </p>
          {data.items.length === 0 ? (
            <p className="detail-body small">Noch keine Software verknüpft.</p>
          ) : (
            <ul className="software-project-cards">
              {data.items.map((item) => (
                <li key={item.id} className="panel software-project-card">
                  <div className="software-linked-head">
                    {data.can_read_software ? (
                      <Link to={softwarePath(item.software_id)}>
                        <strong>{item.name}</strong>
                      </Link>
                    ) : (
                      <strong>{item.name}</strong>
                    )}
                    <span className="pill pill-info">{PROJECT_LINK_LABELS[item.kind]}</span>
                    <span className={STATUS_PILLS[item.status]}>{STATUS_LABELS[item.status]}</span>
                    {data.can_edit && (
                      <ConfirmButton
                        className="button button-secondary"
                        confirm={{
                          title: `${item.name} vom Projekt lösen?`,
                          text: "Die Software steht danach nicht mehr im Projekt. Im IT-Bestand bleibt sie unverändert.",
                          action: "Lösen",
                        }}
                        onConfirm={() =>
                          unlinkProject(projectId, item.id).then(
                            (next) => {
                              setData(next);
                              setMessage({ kind: "status", text: "Die Software ist gelöst." });
                            },
                            (problem: unknown) =>
                              setMessage({
                                kind: "alert",
                                text: errorText(problem, "Konnte nicht gelöst werden."),
                              }),
                          )
                        }
                      >
                        Lösen
                      </ConfirmButton>
                    )}
                  </div>
                  {item.replaced_by && (
                    <p className="small">Abgelöst durch {item.replaced_by.name}</p>
                  )}
                  {item.details ? (
                    <dl className="facts">
                      {item.details.partner && (
                        <div>
                          <dt>Hersteller</dt>
                          <dd>{item.details.partner}</dd>
                        </div>
                      )}
                      <div>
                        <dt>Lizenzen</dt>
                        <dd>
                          {item.details.quotas.length === 0
                            ? "–"
                            : item.details.quotas
                                .map((q) => `${q.name}: ${usageText(q.assigned, q.quantity)}`)
                                .join(" · ")}
                        </dd>
                      </div>
                      {item.details.contract && (
                        <div>
                          <dt>Vertrag</dt>
                          <dd>
                            {item.details.contract.title}
                            {item.details.contract.term_end &&
                              ` · bis ${formatDay(item.details.contract.term_end)}`}
                            {item.details.contract.yearly_net_cents !== null &&
                              ` · ${formatEuro(item.details.contract.yearly_net_cents)} netto im Jahr`}
                          </dd>
                        </div>
                      )}
                      {item.details.contract?.notice_deadline && (
                        <div>
                          <dt>Kündigung bis</dt>
                          <dd>{formatDay(item.details.contract.notice_deadline)}</dd>
                        </div>
                      )}
                      {item.details.contacts.length > 0 && (
                        <div>
                          <dt>Ansprechpartner</dt>
                          <dd>
                            {item.details.contacts.map((contact) => (
                              <span key={contact.id} className="software-person">
                                {contact.kind === "extern" ? (
                                  `${contact.name}${contact.partner ? ` (${contact.partner})` : ""}`
                                ) : contact.name ? (
                                  <PersonName oid={contact.oid} name={contact.name} />
                                ) : (
                                  `${contact.position} (unbesetzt)`
                                )}
                              </span>
                            ))}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>Tickets</dt>
                        <dd>{item.details.open_tickets} offen</dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="small">
                      Weitere Angaben siehst du mit dem Recht „Software lesen“.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {adding && data && (
        <LinkDialog
          projectId={projectId}
          data={data}
          onClose={() => setAdding(false)}
          onSaved={(next) => {
            setData(next);
            setAdding(false);
            setMessage({ kind: "status", text: "Die Software ist verknüpft." });
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
