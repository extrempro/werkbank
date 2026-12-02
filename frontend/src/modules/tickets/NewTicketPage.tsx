import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { FormStep } from "../../components/FormStep";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ListChoice } from "../../components/ListChoice";
import { navigate } from "../../router";
import { fileSize } from "../budget/api";
import { useDebounced } from "../inventory/paged";
import {
  attachToOriginal,
  createTicket,
  fetchAreaCategories,
  fetchAssignable,
  fetchReporterOpen,
  PRIORITY_LABELS,
  searchReporters,
  STATUS_LABELS,
  uploadTicketFile,
  UPLOADS_MAX,
  type Category,
  type ReporterHit,
  type ReporterOpen,
  ticketPath,
  TICKETS_PATH,
  type Priority,
  type TicketAccess,
} from "./api";

/** Mailadressen aus einem Freitext (Komma, Semikolon, Zeilenumbruch). */
export function parseMails(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

type AssigneeChoice = "me" | "none" | "person";
type ChannelChoice = "phone" | "person" | "manual";

const CHANNELS: { value: ChannelChoice; label: string }[] = [
  { value: "phone", label: "Anruf" },
  { value: "person", label: "Persönlich" },
  { value: "manual", label: "Von Hand" },
];
const ASSIGNEES: { value: AssigneeChoice; label: string }[] = [
  { value: "me", label: "Ich" },
  { value: "none", label: "Niemand" },
  { value: "person", label: "Person …" },
];

/** Gültige Mailadresse für die Suche nach offenen Tickets (grob, der Server prüft genau). */
function looksLikeMail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Tickets › Neues Ticket (design.md „Masken und Suche“): in der Reihenfolge eines Anrufs.
 * Links „Wer meldet sich“ (Karte aus Entra, offene Tickets der Person) und „Worum es geht“
 * (mit Anhängen), rechts „Einordnen“ (Bereich, Kategorie, Priorität, Eingangsweg, Zuständig).
 * Am Handy steht alles untereinander. „Anlegen und nächstes“ leert die Maske für den nächsten
 * Anruf; Bereich und Eingangsweg bleiben.
 */
export function NewTicketPage({ access }: { access: TicketAccess }) {
  const areas = access.areas.filter((a) => a.role === "edit" || a.role === "admin");
  const [areaId, setAreaId] = useState<number | "">(areas.length === 1 ? (areas[0]?.id ?? "") : "");
  const [subject, setSubject] = useState("");
  const [reporterName, setReporterName] = useState("");
  const [reporterMail, setReporterMail] = useState("");
  // Gewählte Person aus Entra: als Karte statt der Felder
  const [person, setPerson] = useState<ReporterHit | null>(null);
  const [hits, setHits] = useState<{ query: string; items: ReporterHit[] } | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  const nameQuery = useDebounced(reporterName.trim());
  const [copyOpen, setCopyOpen] = useState(false);
  const [participants, setParticipants] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [channel, setChannel] = useState<ChannelChoice>("phone");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<AssigneeChoice>("me");
  const [assigneeOid, setAssigneeOid] = useState("");
  const [people, setPeople] = useState<{ oid: string; name: string; areas: number[] }[] | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [round, setRound] = useState(0);
  // Kategorien des gewählten Bereichs (mit dem Bereich, für den sie gelten)
  const [loaded, setLoaded] = useState<{ area: number; items: Category[] } | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const categories = loaded && loaded.area === areaId ? loaded.items : [];
  const mail = (person?.mail ?? reporterMail).trim();
  const openMail = useDebounced(looksLikeMail(mail) ? mail.toLowerCase() : "");
  const [open, setOpen] = useState<{ mail: string; result: ReporterOpen } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (areaId === "") {
      return;
    }
    let active = true;
    fetchAreaCategories(areaId).then(
      (items) => active && setLoaded({ area: areaId, items }),
      () => active && setLoaded({ area: areaId, items: [] }),
    );
    return () => {
      active = false;
    };
  }, [areaId]);

  useEffect(() => {
    if (person || nameQuery.length < 2) {
      return;
    }
    let active = true;
    searchReporters(nameQuery).then(
      (items) => {
        if (active) {
          setHits({ query: nameQuery, items });
          setSearchFailed(false);
        }
      },
      () => active && setSearchFailed(true),
    );
    return () => {
      active = false;
    };
  }, [nameQuery, person]);

  useEffect(() => {
    if (!openMail) {
      return;
    }
    let active = true;
    fetchReporterOpen(openMail).then(
      (result) => active && setOpen({ mail: openMail, result }),
      () => active && setOpen(null),
    );
    return () => {
      active = false;
    };
  }, [openMail, round]);

  useEffect(() => {
    if (assignee !== "person" || people !== null) {
      return;
    }
    let active = true;
    fetchAssignable().then(
      (items) => active && setPeople(items),
      () => active && setPeople([]),
    );
    return () => {
      active = false;
    };
  }, [assignee, people]);

  const suggestions = !person && hits && hits.query === reporterName.trim() ? hits.items : [];
  const openTickets = open && open.mail === openMail ? open.result : null;
  const areaPeople = (people ?? []).filter(
    (entry) => areaId !== "" && entry.areas.includes(areaId),
  );

  const pick = (hit: ReporterHit) => {
    setPerson(hit);
    setReporterName(hit.name);
    setReporterMail(hit.mail);
  };
  const unpick = () => {
    setPerson(null);
    setHits(null);
    window.setTimeout(() => nameRef.current?.focus(), 0);
  };

  if (areas.length === 0) {
    return (
      <div className="page">
        <p className="module-label">Tickets</p>
        <h1>Neues Ticket</h1>
        <p className="hint-box">
          Du bist in keinem Bereich Mitglied und kannst deshalb keine Tickets anlegen.
        </p>
      </div>
    );
  }

  // Geprüft wird beim Absenden, danach bei jeder Änderung.
  const problems: Problem[] = [];
  if (!reporterName.trim()) {
    problems.push({
      id: "ticket-melder",
      label: "Wer meldet sich",
      text: "Trag ein, wer sich gemeldet hat.",
    });
  }
  if (!subject.trim()) {
    problems.push({ id: "ticket-betreff", label: "Betreff", text: "Trag einen Betreff ein." });
  }
  if (!body.trim()) {
    problems.push({ id: "ticket-anliegen", label: "Anliegen", text: "Beschreib das Anliegen." });
  }
  if (areaId === "") {
    problems.push({ id: "ticket-bereich", label: "Bereich", text: "Wähle den Bereich." });
  }
  if (assignee === "person" && !assigneeOid) {
    problems.push({
      id: "ticket-zustaendig",
      label: "Zuständig",
      text: "Wähle die Person, die das Ticket bekommt.",
    });
  }
  const shown = tried ? problems : [];

  const addFiles = (picked: File[]) => {
    const room = UPLOADS_MAX - files.length;
    setFileError(picked.length > room ? `Höchstens ${UPLOADS_MAX} Anhänge.` : null);
    setFiles((current) => [...current, ...picked.slice(0, Math.max(room, 0))]);
  };

  const reset = () => {
    setSubject("");
    setReporterName("");
    setReporterMail("");
    setPerson(null);
    setHits(null);
    setParticipants("");
    setCopyOpen(false);
    setBody("");
    setFiles([]);
    setFileError(null);
    setCategoryId(null);
    setPriority("medium");
    setTried(false);
    setRound((current) => current + 1);
    window.setTimeout(() => nameRef.current?.focus(), 0);
  };

  /** Anhänge nach dem Anlegen hochladen und ans Anliegen hängen; liefert, was nicht ging. */
  const sendFiles = async (number: number): Promise<string[]> => {
    const failed: string[] = [];
    const ids: string[] = [];
    for (const file of files) {
      try {
        ids.push((await uploadTicketFile(number, file)).id);
      } catch {
        failed.push(file.name);
      }
    }
    if (ids.length > 0) {
      await attachToOriginal(number, ids).catch(() => failed.push(...files.map((f) => f.name)));
    }
    return failed;
  };

  const save = (next: boolean) => {
    setTried(true);
    if (problems.length > 0 || areaId === "") {
      return;
    }
    setBusy(true);
    createTicket({
      area_id: areaId,
      subject,
      reporter_name: reporterName,
      reporter_mail: mail || null,
      priority,
      channel,
      body,
      participants: parseMails(participants).map((entry) => ({ name: "", mail: entry })),
      assignee,
      assignee_oid: assignee === "person" ? assigneeOid : null,
      category_id: categories.some((c) => c.id === categoryId) ? categoryId : null,
    })
      .then(async (ticket) => {
        const failed = files.length > 0 ? await sendFiles(ticket.number) : [];
        const missing =
          failed.length > 0
            ? ` Diese Anhänge fehlen, füg sie im Ticket an: ${[...new Set(failed)].join(", ")}.`
            : "";
        if (next) {
          reset();
          setMessage({
            kind: failed.length > 0 ? "alert" : "status",
            text: `Ticket ${ticket.number} ist angelegt.${missing}`,
          });
          return;
        }
        if (failed.length > 0) {
          setMessage({ kind: "alert", text: `Ticket ${ticket.number} ist angelegt.${missing}` });
        }
        // Die Ticketseite selbst ist die Rückmeldung
        navigate(ticketPath(ticket.number));
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Das Ticket konnte nicht angelegt werden."),
        }),
      )
      .finally(() => setBusy(false));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save(false);
  };

  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <p className="module-label">Tickets</p>
          <h1>Neues Ticket</h1>
          <p className="page-sub">Für Anliegen, die per Telefon oder persönlich ankommen.</p>
        </div>
      </header>
      <form className="ticket-new" onSubmit={submit} noValidate>
        <div className="ticket-new-main">
          <div className="panel settings-form detail-body">
            <RequiredNote />
            <ErrorSummary problems={shown} />
            <FormStep number={1} title="Wer meldet sich">
              {person ? (
                <div className="ticket-reporter-card form-wide">
                  <PersonName
                    oid={person.oid || null}
                    name={person.name}
                    size="small"
                    link={false}
                  />
                  <span className="small ticket-reporter-facts">
                    {[person.job_title, person.detail, person.mail, person.phone]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <button type="button" className="button button-secondary" onClick={unpick}>
                    Ändern
                  </button>
                </div>
              ) : (
                <>
                  <div className="ticket-reporter">
                    <Field
                      label="Name oder Mailadresse"
                      id="ticket-melder"
                      required
                      error={problemFor(shown, "ticket-melder")}
                      hint={
                        searchFailed
                          ? "Die Suche in Entra ist gerade nicht verfügbar. Trag Name und Mailadresse selbst ein."
                          : "Ab zwei Buchstaben erscheinen Vorschläge aus Entra; du kannst den Namen auch frei eintragen."
                      }
                    >
                      {(control) => (
                        <input
                          {...control}
                          ref={nameRef}
                          maxLength={200}
                          autoComplete="off"
                          value={reporterName}
                          onChange={(event) => setReporterName(event.target.value)}
                        />
                      )}
                    </Field>
                    {suggestions.length > 0 && (
                      <ul className="ticket-pick-list" aria-label="Vorschläge aus Entra">
                        {suggestions.map((hit) => (
                          <li key={`${hit.mail}-${hit.name}`}>
                            <button
                              type="button"
                              className="button button-link"
                              onClick={() => pick(hit)}
                            >
                              {hit.name}
                            </button>
                            <span className="small">
                              {" "}
                              · {hit.mail}
                              {hit.detail && ` · ${hit.detail}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="visually-hidden" aria-live="polite">
                      {suggestions.length > 0 ? `${suggestions.length} Vorschläge aus Entra.` : ""}
                    </p>
                  </div>
                  <Field label="Mailadresse" hint="freiwillig, für Antworten per Mail">
                    {(control) => (
                      <input
                        {...control}
                        type="email"
                        maxLength={320}
                        autoComplete="off"
                        value={reporterMail}
                        onChange={(event) => setReporterMail(event.target.value)}
                      />
                    )}
                  </Field>
                </>
              )}
              {openTickets && openTickets.total > 0 && (
                <div className="hint-box hint-warn form-wide" role="status">
                  <p>
                    {openTickets.total === 1
                      ? "Es gibt schon ein offenes Ticket"
                      : `Es gibt schon ${openTickets.total} offene Tickets`}{" "}
                    von {reporterName.trim() || mail}. Prüf, ob es dasselbe Anliegen ist:
                  </p>
                  <ul className="plain">
                    {openTickets.tickets.map((ticket) => (
                      <li key={ticket.number}>
                        <Link to={ticketPath(ticket.number)}>
                          #{ticket.number} {ticket.subject}
                        </Link>{" "}
                        <span className="small">
                          · {ticket.area} · {STATUS_LABELS[ticket.status]}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {copyOpen ? (
                <Field
                  label="Beteiligte in Kopie"
                  hint="freiwillig, Mailadressen mit Komma getrennt"
                  wide
                >
                  {(control) => (
                    <input
                      {...control}
                      maxLength={2000}
                      autoComplete="off"
                      value={participants}
                      onChange={(event) => setParticipants(event.target.value)}
                    />
                  )}
                </Field>
              ) : (
                <p className="form-wide">
                  <button type="button" className="button-link" onClick={() => setCopyOpen(true)}>
                    + Beteiligte in Kopie
                  </button>
                </p>
              )}
            </FormStep>
            <FormStep number={2} title="Worum es geht">
              <Field
                label="Betreff"
                id="ticket-betreff"
                required
                wide
                error={problemFor(shown, "ticket-betreff")}
              >
                {(control) => (
                  <input
                    {...control}
                    maxLength={250}
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                  />
                )}
              </Field>
              <Field
                label="Anliegen"
                id="ticket-anliegen"
                required
                wide
                error={problemFor(shown, "ticket-anliegen")}
              >
                {(control) => (
                  <textarea
                    {...control}
                    rows={6}
                    maxLength={20000}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                  />
                )}
              </Field>
              <div className="form-wide">
                <FileDrop
                  label="Anhänge (freiwillig)"
                  hint={`Zum Beispiel ein Foto der Fehlermeldung; bis ${UPLOADS_MAX} Dateien, erlaubt sind die Dateitypen des Bereichs.`}
                  multiple
                  disabled={busy}
                  error={fileError}
                  onFiles={addFiles}
                />
                {files.length > 0 && (
                  <ul className="plain ticket-upload-list">
                    {files.map((file, index) => (
                      <li key={`${file.name}-${index}`} className="file-drop-card">
                        <span className="file-drop-name">
                          <strong>{file.name}</strong>
                          <span className="small">{fileSize(file.size)}</span>
                        </span>
                        <button
                          type="button"
                          className="button button-secondary"
                          aria-label={`${file.name} entfernen`}
                          disabled={busy}
                          onClick={() =>
                            setFiles((current) =>
                              current.filter((_, position) => position !== index),
                            )
                          }
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </FormStep>
          </div>
        </div>
        <aside className="panel settings-form detail-body ticket-new-side" aria-label="Einordnen">
          <FormStep number={3} title="Einordnen">
            <ListChoice
              label="Bereich"
              id="ticket-bereich"
              required
              unit="Bereiche"
              placeholder="Name des Bereichs …"
              options={areas.map((a) => ({ id: a.id, label: a.name }))}
              value={areaId === "" ? "" : String(areaId)}
              onChange={(next) => {
                setAreaId(next ? Number(next) : "");
                setCategoryId(null);
                setAssigneeOid("");
              }}
              error={problemFor(shown, "ticket-bereich")}
            />
            {categories.length > 0 && (
              <ListChoice
                label="Kategorie"
                none="Keine Kategorie"
                unit="Kategorien"
                placeholder="Name der Kategorie …"
                hint="Setzt die Priorität der Kategorie."
                options={categories.map((c) => ({
                  id: c.id,
                  label: c.name,
                  detail: `Priorität ${PRIORITY_LABELS[c.default_priority]}`,
                }))}
                value={categoryId === null ? "" : String(categoryId)}
                onChange={(next) => {
                  const id = next ? Number(next) : null;
                  setCategoryId(id);
                  const chosen = categories.find((c) => c.id === id);
                  if (chosen) {
                    setPriority(chosen.default_priority);
                  }
                }}
              />
            )}
            <Segmented
              label="Priorität"
              wide
              value={priority}
              options={(Object.keys(PRIORITY_LABELS) as Priority[]).map((p) => ({
                value: p,
                label: PRIORITY_LABELS[p],
              }))}
              onChange={setPriority}
            />
            <Segmented
              label="Eingangsweg"
              wide
              value={channel}
              options={CHANNELS}
              onChange={setChannel}
            />
            <Segmented
              label="Zuständig"
              id="ticket-zustaendig"
              wide
              value={assignee}
              options={ASSIGNEES}
              onChange={setAssignee}
              hint={
                assignee === "none"
                  ? "Ist der Bereich auf „reihum“ eingestellt, bekommt es die nächste Person."
                  : undefined
              }
            />
            {assignee === "person" && (
              <Field
                label="Person"
                required
                wide
                error={problemFor(shown, "ticket-zustaendig")}
                hint={areaId === "" ? "Wähle zuerst den Bereich." : undefined}
              >
                {(control) => (
                  <select
                    {...control}
                    value={assigneeOid}
                    onChange={(event) => setAssigneeOid(event.target.value)}
                  >
                    <option value="">bitte wählen</option>
                    {areaPeople.map((entry) => (
                      <option key={entry.oid} value={entry.oid}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </FormStep>
          <div className="form-actions ticket-new-actions">
            <button type="submit" className="button button-primary" disabled={busy}>
              {busy ? "Wird angelegt …" : "Ticket anlegen"}
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => save(true)}
            >
              Anlegen und nächstes
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => navigate(TICKETS_PATH)}
            >
              Abbrechen
            </button>
          </div>
        </aside>
      </form>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
