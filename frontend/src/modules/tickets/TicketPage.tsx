import { DeptTag } from "../../components/DeptTag";
import { BackLink } from "../../components/BackLink";
import { Loading } from "../../components/Loading";
import { TicketProcessesPanel } from "../inventory/TicketProcessesPanel";
import { IconButton } from "../../components/IconButton";
import { Field, RequiredNote } from "../../components/Field";
import { MailRecipients } from "../../components/MailRecipients";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { ApiError, errorText, formatDateTime } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FileDrop } from "../../components/FileDrop";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import {
  addNote,
  discardTicketFile,
  uploadTicketFile,
  UPLOADS_MAX,
  type Upload,
  changeDetails,
  changeTicket,
  CHANNEL_LABELS,
  fetchMergeCandidates,
  fetchTicket,
  forwardTicket,
  fetchTicketTemplates,
  fillTemplate,
  mergeTicket,
  clearHold,
  RETENTION_ACTION_LABELS,
  retentionText,
  setHold,
  ticketPath,
  moveTicket,
  PRIORITY_LABELS,
  SETTABLE_STATUSES,
  STATUS_LABELS,
  ticketLabel,
  TICKETS_PATH,
  sendReply,
  searchReporters,
  type Candidate,
  type ReporterInventory,
  type Entry,
  type StatusAfter,
  type Participant,
  type Priority,
  type Sla,
  type Template,
  type TemplatesForTicket,
  type Ticket,
  type TicketStatus,
  EMPTY_SOLUTION,
  type SolutionInput,
} from "./api";
import { ReadingModeButton } from "../../components/ReadingMode";
import { formatDate, hardwarePath, positionPath } from "../inventory/api";
import { fileSize } from "../budget/api";
import { parseMails } from "./NewTicketPage";
import { EntryContent } from "./AttachmentPreview";
import { PersonName } from "../../components/PersonName";
import { AchievementToast } from "./achievements/AchievementToast";
import { AreaTag } from "./AreaTag";
import { TicketSoftwarePanel } from "../software/TicketSoftwarePanel";
import { TicketResponsibilitiesPanel } from "../responsibilities/TicketResponsibilitiesPanel";
import { SolutionFields } from "./SolutionFields";
import { STATUS_PILLS } from "./TicketsPage";
import { ticketOpened } from "./ticketBar";
import { TICKET_ACCESS_CHANGED } from "./useTicketAccess";

/** So viele Einträge stehen nach der ursprünglichen Meldung, der Rest ist eingeklappt. */
export const RECENT_ENTRIES = 4;
/** Längere Nachrichten werden gekürzt. */
export const LONG_MESSAGE = 700;

type EntryFilter = "all" | "messages" | "internal";
const FILTER_LABELS: Record<EntryFilter, string> = {
  all: "Alles",
  messages: "Nur Nachrichten",
  internal: "Nur intern",
};

/** Kennzeichnung eines Eintrags (Text, nicht nur Farbe). */
export function entryMarker(entry: Entry, ticket: Ticket): string {
  if (entry.kind === "note") {
    return "Interne Notiz · nur für das Team";
  }
  if (entry.kind === "forward") {
    return "Weitergeleitet nach außen · der Melder sieht das nicht";
  }
  if (entry.kind === "reply") {
    return entry.recipients.includes(",")
      ? "Antwort an Melder und Beteiligte"
      : "Antwort an den Melder";
  }
  if (entry.kind === "inbound" && entry.original && ticket.channel === "phone") {
    return "Anruf erfasst";
  }
  if (entry.kind === "inbound" && entry.original && ticket.channel === "person") {
    return "Persönlich erfasst";
  }
  if (entry.origin === "participant") {
    return "Eingang von Beteiligten";
  }
  if (entry.origin === "external") {
    return "Antwort von extern";
  }
  return "Eingang vom Melder";
}

/** Von wem an wen ein Eintrag ging; bei Antworten der Melder als Empfänger, der Rest in Kopie. */
export function entryParties(
  entry: Entry,
  ticket: Ticket,
): { from: string; to: string[]; cc: string[] } {
  const reporter = ticket.reporter_name || ticket.reporter_mail || "Melder";
  const list = entry.recipients
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
  if (entry.kind === "inbound") {
    const from =
      entry.origin === "reporter" ? ticket.reporter_name || entry.author_name : entry.author_name;
    return { from: from || "Unbekannt", to: [ticket.area.name], cc: [] };
  }
  if (entry.kind === "note") {
    return { from: entry.author_name, to: [`Team ${ticket.area.name}`], cc: [] };
  }
  if (entry.kind === "forward") {
    return { from: entry.author_name, to: list.map((address) => `${address} (extern)`), cc: [] };
  }
  const mail = ticket.reporter_mail.toLowerCase();
  const isReporter = (address: string) => mail !== "" && address.toLowerCase() === mail;
  if (entry.recipients_cc !== null && entry.recipients_cc !== undefined) {
    // Seit 0.148: An und Cc getrennt gespeichert; der Melder steht mit Namen da
    const named = (address: string) => (isReporter(address) ? reporter : address);
    const cc = entry.recipients_cc
      .split(",")
      .map((address) => address.trim())
      .filter(Boolean);
    return {
      from: `${entry.author_name} (${ticket.area.name})`,
      to: list.length ? list.map(named) : [reporter],
      cc: cc.map(named),
    };
  }
  const to = list.some(isReporter) ? [reporter] : list.slice(0, 1);
  const cc = list.filter((address, index) =>
    list.some(isReporter) ? !isReporter(address) : index > 0,
  );
  return {
    from: `${entry.author_name} (${ticket.area.name})`,
    to: to.length ? to : [reporter],
    cc,
  };
}

function matches(entry: Entry, filter: EntryFilter): boolean {
  if (filter === "messages") {
    return entry.kind === "inbound" || entry.kind === "reply";
  }
  if (filter === "internal") {
    return entry.kind === "note" || entry.kind === "system" || entry.kind === "forward";
  }
  return true;
}

/** Verlauf: ursprüngliche Meldung oben, ältere eingeklappt, dann die letzten Einträge. */
export function splitEntries(
  entries: Entry[],
  showAll: boolean,
): { original: Entry | null; hidden: number; shown: Entry[] } {
  const original = entries.find((entry) => entry.original) ?? null;
  const rest = entries.filter((entry) => entry !== original);
  if (showAll || rest.length <= RECENT_ENTRIES) {
    return { original, hidden: 0, shown: rest };
  }
  return {
    original,
    hidden: rest.length - RECENT_ENTRIES,
    shown: rest.slice(-RECENT_ENTRIES),
  };
}

function EntryItem({
  entry,
  ticket,
  onForward,
}: {
  entry: Entry;
  ticket: Ticket;
  onForward: ((entry: Entry) => void) | null;
}) {
  const [full, setFull] = useState(false);
  if (entry.kind === "system") {
    return (
      <li className="ticket-entry ticket-entry-system">
        <span>{entry.body}</span>
        <span className="small">
          {entry.author_oid ? (
            <PersonName oid={entry.author_oid} name={entry.author_name} />
          ) : (
            entry.author_name
          )}{" "}
          · {formatDateTime(entry.created_at)}
        </span>
      </li>
    );
  }
  const long = entry.body.length > LONG_MESSAGE;
  const text = long && !full ? `${entry.body.slice(0, LONG_MESSAGE).trimEnd()} …` : entry.body;
  const marker = entryMarker(entry, ticket);
  const parties = entryParties(entry, ticket);
  return (
    <li
      className={`ticket-entry ticket-entry-${entry.kind}${entry.origin === "external" ? " ticket-entry-external" : ""}`}
    >
      <div className="ticket-entry-head">
        <span className="ticket-marker">
          {entry.kind === "note" && <Icon name="notiz" />}
          {entry.kind === "forward" && <Icon name="weiterleiten" />}
          {entry.kind === "reply" && (
            <Icon name={entry.recipients_cc ? "allen-antworten" : "antworten"} />
          )}
          {marker}
          {entry.from_number !== null && (
            <span className="small ticket-from"> · aus T-{entry.from_number}</span>
          )}
        </span>
        <span className="small">
          {formatDateTime(entry.created_at)}
          {entry.original && " · ursprüngliche Meldung"}
        </span>
      </div>
      <p className="ticket-parties">
        <span className="visually-hidden">Von </span>
        <span className="ticket-party ticket-party-from">
          <PersonName
            oid={entry.author_oid}
            name={entry.author_name || parties.from}
            label={parties.from}
            external={entry.kind === "inbound"}
          />
        </span>
        <span className="ticket-party-arrow">
          <Icon name="weiter" small />
        </span>
        <span className="visually-hidden"> an </span>
        {parties.to.map((name) => (
          <span key={name} className="ticket-party">
            {name}
          </span>
        ))}
        {parties.cc.length > 0 && (
          <span className="small ticket-party-cc">CC: {parties.cc.join(", ")}</span>
        )}
      </p>
      <EntryContent number={ticket.number} entry={entry} text={text}>
        {long && (
          <button
            type="button"
            className="button button-ghost button-dense"
            onClick={() => setFull(!full)}
          >
            {full ? "Nachricht kürzen" : "Ganze Nachricht anzeigen"}
          </button>
        )}
        {entry.quote && (
          <details className="ticket-quote">
            <summary>Zitat aus früheren Mails anzeigen</summary>
            <p className="ticket-entry-body">{entry.quote}</p>
          </details>
        )}
      </EntryContent>
      {onForward && (entry.kind === "inbound" || entry.kind === "reply") && (
        <button
          type="button"
          className="button button-secondary with-icon"
          onClick={() => onForward(entry)}
        >
          <Icon name="weiterleiten" />
          Weiterleiten
        </button>
      )}
    </li>
  );
}

function Timeline({
  ticket,
  onForward,
}: {
  ticket: Ticket;
  onForward: ((entry: Entry) => void) | null;
}) {
  const [filter, setFilter] = useState<EntryFilter>("all");
  const [showAll, setShowAll] = useState(false);
  const visible = ticket.entries.filter((entry) => matches(entry, filter) || entry.original);
  const { original, hidden, shown } = splitEntries(visible, showAll);
  const list = useRef<HTMLOListElement>(null);
  const scrolledFor = useRef<number | null>(null);
  // Beim Öffnen eines Tickets direkt zur letzten Mitteilung (nicht bei jedem Neuladen)
  useEffect(() => {
    if (scrolledFor.current === ticket.number || window.location.hash) {
      return;
    }
    scrolledFor.current = ticket.number;
    const messages = list.current?.querySelectorAll(".ticket-entry:not(.ticket-entry-system)");
    const last = messages?.[messages.length - 1];
    if (last && messages && messages.length > 1) {
      last.scrollIntoView?.({ block: "start" });
    }
  }, [ticket.number]);
  return (
    <section className="ticket-timeline" aria-labelledby="ticket-verlauf">
      <div className="ticket-timeline-head">
        <h2 id="ticket-verlauf">Verlauf</h2>
        <div className="chips" role="group" aria-label="Verlauf filtern">
          {(Object.keys(FILTER_LABELS) as EntryFilter[]).map((id) => (
            <button
              key={id}
              type="button"
              className="chip chip-filter"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {FILTER_LABELS[id]}
            </button>
          ))}
        </div>
      </div>
      <ol className="ticket-entries" ref={list}>
        {original && <EntryItem entry={original} ticket={ticket} onForward={onForward} />}
        {hidden > 0 && (
          <li className="ticket-entry-more">
            <button type="button" className="button" onClick={() => setShowAll(true)}>
              {hidden === 1 ? "1 älteren Eintrag anzeigen" : `${hidden} ältere Einträge anzeigen`}
            </button>
          </li>
        )}
        {shown.map((entry) => (
          <EntryItem key={entry.id} entry={entry} ticket={ticket} onForward={onForward} />
        ))}
      </ol>
    </section>
  );
}

type ComposerMode = "reply" | "all" | "note" | null;

const STATUS_AFTER_LABELS: Record<StatusAfter, string> = {
  "": "unverändert",
  waiting: "Wartet auf Rückmeldung",
  solved: "Gelöst",
};

/** Kürzel direkt vor der Schreibmarke, z. B. „/druck“ → „druck“ (sonst null). */
export function shortcutAt(text: string, caret: number): { start: number; word: string } | null {
  const match = /(^|\s)\/([\p{L}\p{N}_-]{0,30})$/u.exec(text.slice(0, caret));
  if (!match) {
    return null;
  }
  const word = match[2] ?? "";
  return { start: caret - word.length - 1, word };
}

/** Bausteine zum Kürzel: zuerst Treffer am Anfang, dann im Namen. Höchstens 8. */
export function matchTemplates(templates: Template[], word: string): Template[] {
  const q = word.toLowerCase();
  const starts = templates.filter((t) => t.shortcut.toLowerCase().startsWith(q));
  const rest = templates.filter(
    (t) => !starts.includes(t) && `${t.shortcut} ${t.name}`.toLowerCase().includes(q),
  );
  return [...starts, ...rest].slice(0, 8);
}

function Composer({
  ticket,
  onSaved,
  onMessage,
}: {
  ticket: Ticket;
  onSaved: (ticket: Ticket) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [mode, setMode] = useState<ComposerMode>(null);
  // Entwürfe bleiben beim Einklappen erhalten
  const [reply, setReply] = useState("");
  const [replyTemplates, setReplyTemplates] = useState<number[]>([]);
  const [noteTemplates, setNoteTemplates] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [statusAfter, setStatusAfter] = useState<StatusAfter>("");
  const [replySolution, setReplySolution] = useState<SolutionInput>(EMPTY_SOLUTION);
  // Empfänger wie im Mailprogramm; „Antworten“ und „Antworten an alle“ belegen sie vor
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [toMissing, setToMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  // Anhänge je Entwurf (hochgeladen, zugeordnet erst beim Senden)
  const [replyFiles, setReplyFiles] = useState<Upload[]>([]);
  const [noteFiles, setNoteFiles] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplatesForTicket | null>(null);
  const [slash, setSlash] = useState<{ start: number; word: string } | null>(null);
  const [active, setActive] = useState(0);
  const fieldId = useId();
  const afterId = useId();
  const listId = useId();

  useEffect(() => {
    if (mode === null || templates !== null) {
      return;
    }
    let alive = true;
    fetchTicketTemplates(ticket.number).then(
      (result) => alive && setTemplates(result),
      // Ohne Bausteine geht das Schreiben trotzdem
      () => alive && setTemplates({ templates: [], values: {}, signature: "" }),
    );
    return () => {
      alive = false;
    };
  }, [mode, templates, ticket.number]);

  const kindTemplates = (templates?.templates ?? []).filter(
    (t) => t.kind === (mode === "note" ? "note" : "reply"),
  );
  const suggestions = slash ? matchTemplates(kindTemplates, slash.word) : [];
  const showList = slash !== null && suggestions.length > 0;

  const track = (element: HTMLTextAreaElement) => {
    const next = shortcutAt(element.value, element.selectionStart);
    setSlash(next);
    if (next?.word !== slash?.word) {
      setActive(0);
    }
  };

  const insert = (template: Template, element: HTMLTextAreaElement | null) => {
    if (!slash) {
      return;
    }
    // Für den Erfolg „Wissensquelle“: welche Bausteine im Text stecken
    (mode === "note" ? setNoteTemplates : setReplyTemplates)((ids) =>
      ids.includes(template.id) ? ids : [...ids, template.id],
    );
    const current = mode === "note" ? note : reply;
    const text = fillTemplate(template.body, templates?.values ?? {});
    const end = slash.start + 1 + slash.word.length;
    const next = current.slice(0, slash.start) + text + current.slice(end);
    (mode === "note" ? setNote : setReply)(next);
    if (mode !== "note" && template.status_after) {
      setStatusAfter(template.status_after);
    }
    setSlash(null);
    if (element) {
      const caret = slash.start + text.length;
      window.requestAnimationFrame(() => {
        element.focus();
        element.setSelectionRange(caret, caret);
      });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!showList) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter" || event.key === "Tab") {
      const chosen = suggestions[active];
      if (chosen) {
        event.preventDefault();
        insert(chosen, event.currentTarget);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      setSlash(null);
    }
  };
  const reporter = ticket.reporter_name || ticket.reporter_mail || "Der Melder";
  const copies = ticket.participants.map((p) => p.mail.toLowerCase());
  const reporterMail = ticket.reporter_mail.toLowerCase();
  const contacts = [
    ...(reporterMail ? [{ name: ticket.reporter_name, mail: reporterMail }] : []),
    ...ticket.participants.filter((p) => p.mail.toLowerCase() !== reporterMail),
  ];
  const startReply = (next: "reply" | "all") => {
    setTo(reporterMail ? [reporterMail] : []);
    setCc(next === "all" ? copies.filter((mail) => mail !== reporterMail) : []);
    setToMissing(false);
    setMode(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = mode === "note" ? note : reply;
    if (!text.trim()) {
      return;
    }
    if (mode !== "note" && to.length === 0) {
      setToMissing(true);
      return;
    }
    setBusy(true);
    const request =
      mode === "note"
        ? addNote(
            ticket.number,
            text,
            noteTemplates,
            noteFiles.map((file) => file.id),
          )
        : sendReply(
            ticket.number,
            text,
            statusAfter,
            { to, cc },
            replySolution,
            replyTemplates,
            replyFiles.map((file) => file.id),
          );
    request
      .then((result) => {
        setFileError(null);
        if (mode !== "note") {
          setReplyFiles([]);
          setReplyTemplates([]);
          setReply("");
          setStatusAfter("");
          setReplySolution(EMPTY_SOLUTION);
        } else {
          setNoteFiles([]);
          setNoteTemplates([]);
          setNote("");
        }
        setMode(null);
        onSaved(result);
        onMessage({
          kind: "status",
          text:
            mode !== "note"
              ? `Die Antwort wurde an ${to.length + cc.length === 1 ? "1 Person" : `${to.length + cc.length} Personen`} gesendet.`
              : "Die interne Notiz wurde gespeichert.",
        });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(
            problem,
            mode !== "note"
              ? "Die Antwort konnte nicht gesendet werden."
              : "Die Notiz konnte nicht gespeichert werden.",
          ),
        }),
      )
      .finally(() => setBusy(false));
  };

  const files = mode === "note" ? noteFiles : replyFiles;
  const setFiles = mode === "note" ? setNoteFiles : setReplyFiles;
  const addFiles = (picked: File[]) => {
    const room = UPLOADS_MAX - files.length - uploading;
    if (picked.length > room) {
      setFileError(`Höchstens ${UPLOADS_MAX} Anhänge je Nachricht.`);
    } else {
      setFileError(null);
    }
    for (const file of picked.slice(0, Math.max(room, 0))) {
      setUploading((count) => count + 1);
      uploadTicketFile(ticket.number, file)
        .then((saved) => setFiles((current) => [...current, saved]))
        .catch((problem: unknown) =>
          setFileError(
            `${file.name}: ${errorText(problem, "Die Datei ließ sich nicht hochladen.")}`,
          ),
        )
        .finally(() => setUploading((count) => count - 1));
    }
  };
  const dropFile = (file: Upload) => {
    setFiles((current) => current.filter((entry) => entry.id !== file.id));
    discardTicketFile(ticket.number, file.id).catch(() => undefined);
  };

  if (!ticket.permissions.note) {
    return null;
  }
  if (mode === null) {
    return (
      <div className="ticket-composer">
        <div className="ticket-composer-buttons">
          {ticket.permissions.edit && (
            <button
              type="button"
              className="button ticket-reply-button"
              disabled={!ticket.can_reply}
              aria-describedby={ticket.can_reply ? undefined : `${fieldId}-hint`}
              onClick={() => startReply("reply")}
            >
              <Icon name="antworten" />
              Antworten
              {reply.trim() && <span className="small"> (Entwurf)</span>}
            </button>
          )}
          {ticket.permissions.edit && copies.length > 0 && (
            <button
              type="button"
              className="button ticket-reply-button ticket-reply-all"
              disabled={!ticket.can_reply}
              aria-describedby={ticket.can_reply ? undefined : `${fieldId}-hint`}
              onClick={() => startReply("all")}
              aria-label="Antworten an alle"
            >
              <Icon name="allen-antworten" />
              <span className="label-wide">Antworten an alle</span>
              <span className="label-narrow">An alle</span>
            </button>
          )}
          <button
            type="button"
            className="button ticket-note-button"
            onClick={() => setMode("note")}
            aria-label={note.trim() ? "Interne Notiz (Entwurf)" : "Interne Notiz"}
          >
            <Icon name="notiz" />
            <span className="label-wide">Interne Notiz</span>
            <span className="label-narrow">Notiz</span>
            {note.trim() && <span className="small"> (Entwurf)</span>}
          </button>
        </div>
        {ticket.permissions.edit && !ticket.can_reply && ticket.reply_hint && (
          <p className="small" id={`${fieldId}-hint`}>
            Antwort per Mail nicht möglich: {ticket.reply_hint}
          </p>
        )}
      </div>
    );
  }
  const isReply = mode === "reply" || mode === "all";
  return (
    <div className="ticket-composer">
      <form className={isReply ? "ticket-reply-form" : "ticket-note-form"} onSubmit={submit}>
        {isReply && (
          <div className="ticket-recipients">
            <MailRecipients
              label="An"
              required
              value={to}
              onChange={(next) => {
                setTo(next);
                setToMissing(false);
              }}
              contacts={contacts}
              search={searchReporters}
              error={toMissing ? "Trag mindestens eine Adresse bei „An“ ein." : null}
            />
            <MailRecipients
              label="Cc"
              value={cc}
              onChange={setCc}
              contacts={contacts}
              search={searchReporters}
              placeholder="Weitere Empfänger in Kopie"
            />
            <p className="small">
              Geht per E-Mail an{" "}
              {to.length + cc.length === 1 ? "1 Person" : `${to.length + cc.length} Personen`}. Neue
              Adressen werden Beteiligte des Tickets.
            </p>
          </div>
        )}
        <label htmlFor={fieldId} className="ticket-note-label">
          <Icon name={mode === "all" ? "allen-antworten" : isReply ? "antworten" : "notiz"} />
          {isReply ? "Text der Antwort" : "Interne Notiz"}
          {!isReply && <InfoTip term="tickets.notiz" />}
        </label>
        {!isReply && (
          <p className="small">{`${reporter} sieht diesen Text nicht und bekommt keine Mail.`}</p>
        )}
        <div className="ticket-template-anchor">
          <textarea
            id={fieldId}
            rows={5}
            value={isReply ? reply : note}
            maxLength={20000}
            aria-describedby={kindTemplates.length > 0 ? `${fieldId}-tpl` : undefined}
            aria-controls={showList ? listId : undefined}
            aria-autocomplete="list"
            onChange={(event) => {
              (isReply ? setReply : setNote)(event.target.value);
              track(event.target);
            }}
            onKeyDown={onKeyDown}
            onClick={(event) => track(event.currentTarget)}
            onBlur={() => window.setTimeout(() => setSlash(null), 150)}
          />
          {showList && (
            <ul
              id={listId}
              role="listbox"
              aria-label="Textbausteine"
              className="ticket-template-list"
            >
              {suggestions.map((t, index) => (
                <li
                  key={t.id}
                  id={`${listId}-${t.id}`}
                  role="option"
                  aria-selected={index === active}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    insert(t, document.getElementById(fieldId) as HTMLTextAreaElement | null);
                  }}
                >
                  <span className="mono">/{t.shortcut}</span> {t.name}
                  {t.status_after && (
                    <span className="small"> · danach {STATUS_AFTER_LABELS[t.status_after]}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="visually-hidden" aria-live="polite">
          {showList
            ? `${suggestions.length} Textbausteine passen. Pfeiltasten wählen, Eingabe übernimmt, Escape schließt.`
            : ""}
        </p>
        {kindTemplates.length > 0 && (
          <p className="small" id={`${fieldId}-tpl`}>
            Textbausteine: Schrägstrich und Kürzel tippen, zum Beispiel /
            {kindTemplates[0]?.shortcut}
            .
            <InfoTip term="tickets.textbausteine" />
          </p>
        )}
        <div className="ticket-uploads">
          <FileDrop
            label="Anhänge (freiwillig)"
            hint={
              isReply
                ? `Gehen mit der Mail raus; bis ${UPLOADS_MAX} Dateien, erlaubt sind die Dateitypen des Bereichs.`
                : `Bis ${UPLOADS_MAX} Dateien, erlaubt sind die Dateitypen des Bereichs.`
            }
            multiple
            disabled={busy}
            error={fileError}
            onFiles={addFiles}
          />
          {(files.length > 0 || uploading > 0) && (
            <ul className="plain ticket-upload-list">
              {files.map((file) => (
                <li key={file.id} className="file-drop-card">
                  <span className="file-drop-name">
                    <strong>{file.filename}</strong>
                    <span className="small">{fileSize(file.size)}</span>
                  </span>
                  <IconButton
                    icon="schliessen"
                    label={`${file.filename} entfernen`}
                    disabled={busy}
                    onClick={() => dropFile(file)}
                  />
                </li>
              ))}
              {uploading > 0 && (
                <li role="status" className="small">
                  {uploading === 1
                    ? "1 Datei wird hochgeladen …"
                    : `${uploading} Dateien werden hochgeladen …`}
                </li>
              )}
            </ul>
          )}
        </div>
        <div className="actions ticket-composer-actions">
          {isReply && (
            <label htmlFor={afterId} className="ticket-after">
              <span>Status danach</span>
              <select
                id={afterId}
                value={statusAfter}
                onChange={(event) => setStatusAfter(event.target.value as StatusAfter)}
              >
                {(Object.keys(STATUS_AFTER_LABELS) as StatusAfter[]).map((key) => (
                  <option key={key} value={key}>
                    {STATUS_AFTER_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isReply && statusAfter === "solved" && ticket.status !== "solved" && (
            <SolutionFields
              types={ticket.solution_types}
              value={replySolution}
              onChange={setReplySolution}
            />
          )}
          <button
            type="submit"
            className="button button-primary"
            disabled={busy || uploading > 0 || !(isReply ? reply : note).trim()}
          >
            {busy
              ? isReply
                ? "Wird gesendet …"
                : "Wird gespeichert …"
              : isReply
                ? "Senden"
                : "Interne Notiz speichern"}
          </button>
          <button type="button" className="button button-secondary" onClick={() => setMode(null)}>
            Einklappen
          </button>
        </div>
      </form>
    </div>
  );
}

function Participants({
  ticket,
  onSaved,
  onMessage,
}: {
  ticket: Ticket;
  onSaved: (ticket: Ticket) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [busy, setBusy] = useState(false);
  const save = (participants: Participant[], done: string) => {
    setBusy(true);
    changeDetails(ticket.number, {
      priority: ticket.priority,
      participants,
      category_id: ticket.category_id,
    })
      .then((result) => {
        onSaved(result);
        onMessage({ kind: "status", text: done });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Die Beteiligten konnten nicht gespeichert werden."),
        }),
      )
      .finally(() => setBusy(false));
  };
  return (
    <div className="ticket-fact">
      <span className="ticket-fact-label">
        Beteiligte
        <InfoTip term="tickets.beteiligte" />
      </span>
      {ticket.participants.length === 0 && <span>–</span>}
      <ul className="plain ticket-participants">
        {ticket.participants.map((p) => (
          <li key={p.mail}>
            <span>{p.name ? `${p.name} (${p.mail})` : p.mail}</span>
            {ticket.permissions.edit && (
              <button
                type="button"
                className="button button-secondary button-danger button-dense"
                disabled={busy}
                aria-label={`${p.mail} entfernen`}
                onClick={() =>
                  save(
                    ticket.participants.filter((other) => other.mail !== p.mail),
                    "Die Person wurde entfernt.",
                  )
                }
              >
                Entfernen
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Frist (nur bei Bereichen mit Fristen): fällig am, eingehalten, ruht. Text, nicht nur Farbe. */
function SlaFact({ sla }: { sla: Sla }) {
  const due = sla.solution_due ? new Date(sla.solution_due) : null;
  const overdue = due !== null && sla.solution_met === null && !sla.paused && due < new Date();
  let state = "";
  if (sla.paused) {
    state = "ruht (Wartet auf Rückmeldung)";
  } else if (sla.solution_met === true) {
    state = "eingehalten";
  } else if (sla.solution_met === false) {
    state = "nicht eingehalten";
  } else if (overdue) {
    state = "überschritten";
  }
  return (
    <div className="ticket-fact">
      <span className="ticket-fact-label">
        Frist
        <InfoTip term="tickets.frist" />
      </span>
      <span>
        Lösung bis {formatDateTime(sla.solution_due)}
        {state && (
          <span
            className={
              overdue || sla.solution_met === false ? "pill pill-bad" : "pill pill-neutral"
            }
          >
            {state}
          </span>
        )}
      </span>
      {sla.response_due && (
        <span className="small">
          Erste Reaktion bis {formatDateTime(sla.response_due)}
          {sla.response_met === true && " · eingehalten"}
          {sla.response_met === false && " · nicht eingehalten"}
        </span>
      )}
    </div>
  );
}

/** Übergabenotiz im Dialog „Verschieben“; landet als interne Notiz im Ticket. */
function MoveNote({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <Field
      label="Übergabenotiz (freiwillig)"
      hint="Steht danach als interne Notiz im Ticket, damit der neue Bereich weiß, worum es geht."
    >
      {(control) => (
        <textarea
          {...control}
          rows={3}
          maxLength={2000}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            onChange(event.target.value);
          }}
        />
      )}
    </Field>
  );
}

function Facts({
  ticket,
  onSaved,
  onMoved,
  onMessage,
}: {
  ticket: Ticket;
  onSaved: (ticket: Ticket) => void;
  onMoved: (visible: boolean, ticket: Ticket | null, areaName: string) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [ask, dialog] = useConfirm();
  const moveNoteRef = useRef("");
  const priorityId = useId();
  const categoryId = useId();
  const areaId = useId();
  const [target, setTarget] = useState("");

  const changeFacts = (priority: Priority, categoryId: number | null, what: string) => {
    changeDetails(ticket.number, {
      priority,
      participants: ticket.participants,
      category_id: categoryId,
    })
      .then((result) => {
        onSaved(result);
        onMessage({ kind: "status", text: `${what} wurde geändert.` });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, `${what} konnte nicht geändert werden.`),
        }),
      );
  };
  const changePriority = (priority: Priority) =>
    changeFacts(priority, ticket.category_id, "Die Priorität");

  const move = () => {
    const area = ticket.move_targets.find((a) => String(a.id) === target);
    if (!area) {
      return;
    }
    const losesAccess = area.role === null;
    moveNoteRef.current = "";
    ask(
      {
        title: `Ticket nach „${area.name}“ verschieben?`,
        text: (
          <>
            <p>
              {losesAccess
                ? `Du bist im Bereich „${area.name}“ nicht Mitglied. Nach dem Verschieben siehst du das Ticket nicht mehr.`
                : `Das Ticket gehört danach zum Bereich „${area.name}“. Die Zuständigkeit wird neu vergeben.`}
            </p>
            <MoveNote
              onChange={(value) => {
                moveNoteRef.current = value;
              }}
            />
          </>
        ),
        action: "Verschieben",
      },
      () =>
        moveTicket(ticket.number, area.id, moveNoteRef.current)
          .then((result) => onMoved(result.visible, result.ticket, area.name))
          .catch((problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Das Ticket konnte nicht verschoben werden."),
            }),
          ),
    );
  };

  return (
    <aside className="ticket-side" aria-label="Angaben zum Ticket">
      <FactsFrame summary={factsSummary(ticket)}>
        <div className="ticket-cards">
          <section className="ticket-facts" aria-labelledby={`${areaId}-ticket`}>
            <h2 className="ticket-card-title" id={`${areaId}-ticket`}>
              Ticket
            </h2>
            <div className="ticket-fact">
              <span className="ticket-fact-label">Bereich</span>
              <AreaTag name={ticket.area.name} color={ticket.area.color} />
              {ticket.permissions.move && ticket.move_targets.length > 0 && (
                <div className="ticket-move">
                  <label htmlFor={areaId} className="visually-hidden">
                    Verschieben nach
                  </label>
                  <select
                    id={areaId}
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                  >
                    <option value="">Verschieben nach …</option>
                    {ticket.move_targets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="button" disabled={!target} onClick={move}>
                    Verschieben
                  </button>
                </div>
              )}
            </div>
            <div className="ticket-fact">
              <label htmlFor={priorityId} className="ticket-fact-label">
                Priorität
              </label>
              {ticket.permissions.edit ? (
                <select
                  id={priorityId}
                  value={ticket.priority}
                  onChange={(event) => changePriority(event.target.value as Priority)}
                >
                  {(Object.keys(PRIORITY_LABELS) as Priority[]).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              ) : (
                <span id={priorityId}>{PRIORITY_LABELS[ticket.priority]}</span>
              )}
            </div>
            {(ticket.categories.length > 0 || ticket.category_id !== null) && (
              <div className="ticket-fact">
                <label htmlFor={categoryId} className="ticket-fact-label">
                  Kategorie
                </label>
                {ticket.permissions.edit ? (
                  <select
                    id={categoryId}
                    value={ticket.category_id ?? ""}
                    onChange={(event) =>
                      changeFacts(
                        ticket.priority,
                        event.target.value ? Number(event.target.value) : null,
                        "Die Kategorie",
                      )
                    }
                  >
                    <option value="">Keine</option>
                    {ticket.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span id={categoryId}>{ticket.category || "–"}</span>
                )}
              </div>
            )}
            {ticket.sla && <SlaFact sla={ticket.sla} />}
            {ticket.solution && (
              <div className="ticket-fact">
                <span className="ticket-fact-label">Lösung</span>
                <span>
                  {ticket.solution.type_name && <strong>{ticket.solution.type_name}</strong>}
                  {ticket.solution.type_name && ticket.solution.text && <br />}
                  {ticket.solution.text}
                  <span className="small ticket-solution-scope">
                    {ticket.solution.public ? "steht in der Mail an den Melder" : "nur intern"}
                  </span>
                </span>
              </div>
            )}
          </section>
          <section className="ticket-facts" aria-labelledby={`${areaId}-melder`}>
            <h2 className="ticket-card-title" id={`${areaId}-melder`}>
              Melder
            </h2>
            <div className="ticket-fact">
              <span>
                <strong>
                  <PersonName name={ticket.reporter_name || ticket.reporter_mail || "–"} external />
                </strong>
                {ticket.reporter_mail && (
                  <>
                    <br />
                    <span className="small">{ticket.reporter_mail}</span>
                  </>
                )}
              </span>
            </div>
            <Participants ticket={ticket} onSaved={onSaved} onMessage={onMessage} />
          </section>
          {ticket.reporter_inventory && (
            <section className="ticket-facts" aria-labelledby={`${areaId}-bestand`}>
              <h2 className="ticket-card-title" id={`${areaId}-bestand`}>
                Im IT-Bestand
                <InfoTip term="tickets.melder-bestand" />
              </h2>
              <ReporterInventorySection data={ticket.reporter_inventory} />
            </section>
          )}
          <TicketProcessesPanel
            key={`bestand-${ticket.number}`}
            number={ticket.number}
            headingId={`${areaId}-vorgaenge`}
          />
          <TicketSoftwarePanel
            key={ticket.number}
            number={ticket.number}
            headingId={`${areaId}-software`}
            onMessage={onMessage}
          />
          <TicketResponsibilitiesPanel
            key={`zk-${ticket.number}`}
            number={ticket.number}
            headingId={`${areaId}-zustaendigkeiten`}
            onMessage={onMessage}
          />
          {(ticket.retention.active || ticket.retention.hold_until !== null) && (
            <section className="ticket-facts" aria-labelledby={`${areaId}-aufbewahrung`}>
              <h2 className="ticket-card-title" id={`${areaId}-aufbewahrung`}>
                Aufbewahrung
                <InfoTip term="tickets.aufbewahrung" />
              </h2>
              <RetentionSection ticket={ticket} onSaved={onSaved} onMessage={onMessage} />
            </section>
          )}
        </div>
      </FactsFrame>
      <DokuBacklinks kind="ticket" id={ticket.number} />
      {dialog}
    </aside>
  );
}

/** Aufbewahrung am Ticket: Frist des Bereichs, Ausnahme setzen, bestätigen, aufheben. */
function RetentionSection({
  ticket,
  onSaved,
  onMessage,
}: {
  ticket: Ticket;
  onSaved: (ticket: Ticket) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [ask, dialog] = useConfirm();
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const r = ticket.retention;
  const held = r.hold_until !== null;
  const rule =
    r.active && r.action
      ? `${retentionText(r.months)} nach dem Schließen ${RETENTION_ACTION_LABELS[r.action]}`
      : "keine Frist im Bereich";

  const save = (event: FormEvent) => {
    event.preventDefault();
    setHold(ticket.number, reason)
      .then((result) => {
        onSaved(result);
        setEditing(false);
        onMessage({
          kind: "status",
          text: held
            ? "Die Ausnahme wurde für ein weiteres Jahr bestätigt."
            : "Die Ausnahme wurde gesetzt.",
        });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Die Ausnahme konnte nicht gespeichert werden."),
        }),
      );
  };

  const remove = () =>
    ask(
      {
        title: "Ausnahme aufheben?",
        text: r.active
          ? `Danach gilt wieder die Frist des Bereichs (${rule}). Ist sie schon abgelaufen, ist das Ticket beim nächsten Lauf dran.`
          : "Danach gilt wieder die Regel des Bereichs.",
        action: "Aufheben",
      },
      () =>
        clearHold(ticket.number)
          .then((result) => {
            onSaved(result);
            onMessage({ kind: "status", text: "Die Ausnahme wurde aufgehoben." });
          })
          .catch((problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Die Ausnahme konnte nicht aufgehoben werden."),
            }),
          ),
    );

  return (
    <div className="ticket-fact">
      <span className="small">{rule}</span>
      {held && (
        <span>
          Ausnahme bis {formatDateTime(r.hold_until)}
          <span className="small">
            {" "}
            · {r.hold_reason}
            {r.hold_by && (
              <>
                {" ("}
                <PersonName name={r.hold_by} />)
              </>
            )}
          </span>
        </span>
      )}
      {r.can_manage && !editing && (
        <div className="actions">
          <button
            type="button"
            className="button"
            onClick={() => {
              setReason(r.hold_reason);
              setEditing(true);
            }}
          >
            {held ? "Ausnahme bestätigen" : "Ausnahme setzen"}
          </button>
          {held && (
            <button type="button" className="button button-secondary" onClick={remove}>
              Aufheben
            </button>
          )}
        </div>
      )}
      {r.can_manage && editing && (
        <form className="ticket-template-form" onSubmit={save}>
          <RequiredNote />
          <Field
            label="Begründung"
            required
            hint="Gilt ein Jahr; danach muss sie bestätigt werden, sonst verfällt sie."
          >
            {(control) => (
              <textarea
                {...control}
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
          <div className="actions">
            <button type="submit" className="button button-primary" disabled={!reason.trim()}>
              {held ? "Ausnahme bestätigen" : "Ausnahme setzen"}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setEditing(false)}
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}
      {dialog}
    </div>
  );
}

/** Suche mit kurzer Verzögerung, damit nicht jeder Tastendruck eine Anfrage auslöst. */
function useSearch<T>(load: (q: string) => Promise<T[]>, active: boolean) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<T[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) {
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      load(query.trim()).then(
        (result) => {
          if (alive) {
            setItems(result);
            setFailed(false);
          }
        },
        () => alive && setFailed(true),
      );
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // load ändert sich mit dem Ticket; die Suche hängt nur an Text und Sichtbarkeit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, active]);
  return { query, setQuery, items, failed };
}

const NARROW = "(max-width: 1000px)";

/** Schmale Ansicht (Handy, Tablet hochkant): Angaben stehen dann unter dem Kopf. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (notify) => {
      if (typeof window.matchMedia !== "function") {
        return () => undefined;
      }
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches,
  );
}

/** Kurzfassung der Angaben für den eingeklappten Block, z. B. „IT · Mittel · Drucker“. */
export function factsSummary(ticket: Ticket): string {
  const parts = [ticket.area.name, PRIORITY_LABELS[ticket.priority]];
  if (ticket.category) {
    parts.push(ticket.category);
  }
  if (ticket.sla_overdue) {
    parts.push("Frist überschritten");
  }
  if (ticket.reporter_inventory?.positions[0]) {
    parts.push(ticket.reporter_inventory.positions[0].number);
  }
  return parts.join(" · ");
}

/** Auf dem Handy ein eingeklappter Block „Angaben“ mit Kurzfassung, sonst die Spalte rechts. */
function FactsFrame({ summary, children }: { summary: string; children: ReactNode }) {
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  if (!narrow) {
    return <>{children}</>;
  }
  return (
    <details
      className="ticket-facts-toggle"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span className="ticket-facts-title">Angaben</span> <span className="small">{summary}</span>
      </summary>
      {children}
    </details>
  );
}

/** Melder im IT-Bestand: Stellen, Arbeitsplätze, Geräte, offene Verleihe (nur lesen). */
function ReporterInventorySection({ data }: { data: ReporterInventory }) {
  const empty = data.positions.length === 0 && data.loans.length === 0;
  return (
    <div className="ticket-fact">
      <p className="small">Zugeordnet über die Mailadresse des Melders.</p>
      {empty && <p className="small">Keine Stelle im IT-Bestand gefunden.</p>}
      {data.positions.map((pos) => (
        <div key={pos.id} className="ticket-inventory-position">
          <Link to={positionPath(pos.id)}>
            <span className="mono">{pos.number}</span> {pos.name}
          </Link>
          {pos.department_ref && (
            <>
              {" "}
              <DeptTag department={pos.department_ref} small />
            </>
          )}
          {pos.workplaces.length > 0 && (
            <p className="small">
              Arbeitsplatz:{" "}
              {pos.workplaces
                .map((w) => (w.room ? `${w.number} (${w.room})` : w.number))
                .join(", ")}
            </p>
          )}
          {pos.devices.length > 0 ? (
            <ul className="ticket-pick-list">
              {pos.devices.map((d) => (
                <li key={d.id}>
                  <Link to={hardwarePath(d.id)}>{d.name}</Link>
                  <span className="small">
                    {" "}
                    · {d.kind}
                    {d.inventory_no && ` · ${d.inventory_no}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small">Keine Geräte an dieser Stelle.</p>
          )}
        </div>
      ))}
      {data.loans.length > 0 && (
        <div>
          <p className="small">Offene Verleihe:</p>
          <ul className="ticket-pick-list">
            {data.loans.map((loan) => (
              <li key={loan.id}>
                <span className="mono">{loan.number}</span>
                <span className="small">
                  {" "}
                  · {loan.items === 1 ? "1 Gerät" : `${loan.items} Geräte`} · bis{" "}
                  {formatDate(loan.due_on)}
                </span>
                {loan.overdue && <span className="pill pill-bad">überfällig</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** In ein anderes Ticket zusammenführen: Vorschläge, Suche, Bestätigung. */
function MergePanel({
  ticket,
  onSaved,
  onMessage,
  onClose,
}: {
  ticket: Ticket;
  onSaved: (ticket: Ticket) => void;
  onMessage: (message: FeedbackMessage) => void;
  onClose: () => void;
}) {
  const [ask, dialog] = useConfirm();
  const [notify, setNotify] = useState(true);
  const searchId = useId();
  const headingId = useId();
  const search = useSearch((q) => fetchMergeCandidates(ticket.number, q), true);

  const merge = (target: Candidate) =>
    ask(
      {
        title: `${ticketLabel(ticket.number)} in ${ticketLabel(target.number)} zusammenführen?`,
        text: `Der Verlauf wandert nach ${ticketLabel(target.number)} („${target.subject}“), dieses Ticket wird geschlossen. Das lässt sich nicht rückgängig machen.${notify ? " Der Melder bekommt eine Mail." : ""}`,
        action: "Zusammenführen",
      },
      () =>
        mergeTicket(ticket.number, target.number, notify)
          // Der Server liefert das Ziel; hier bleibt das alte Ticket mit Hinweis auf das Ziel.
          .then(() => fetchTicket(ticket.number))
          .then((result) => {
            onSaved(result);
            onClose();
            onMessage({
              kind: "status",
              text: `Das Ticket wurde in ${ticketLabel(target.number)} zusammengeführt.`,
            });
          })
          .catch((problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Die Tickets konnten nicht zusammengeführt werden."),
            }),
          ),
    );

  return (
    <section className="ticket-merge-panel" aria-labelledby={headingId}>
      <div className="ticket-merge-head">
        <h2 id={headingId}>Zusammenführen</h2>
        <button type="button" className="button button-secondary" onClick={onClose}>
          Abbrechen
        </button>
      </div>
      <div className="ticket-merge">
        <p className="small">
          Verlauf in ein anderes Ticket verschieben; dieses wird geschlossen.
          <InfoTip term="tickets.zusammenfuehren" />
        </p>
        <Field label="Ticketnummer oder Betreff" id={searchId}>
          {(control) => (
            <input
              {...control}
              type="search"
              autoFocus
              value={search.query}
              maxLength={200}
              onChange={(event) => search.setQuery(event.target.value)}
            />
          )}
        </Field>
        <p className="small">
          {search.query.trim() ? "Treffer" : "Vorschläge (gleicher Melder oder ähnlicher Betreff)"}
        </p>
        {search.failed && (
          <p className="small" role="alert">
            Die Suche hat nicht geklappt.
          </p>
        )}
        <ul className="ticket-pick-list" aria-live="polite">
          {search.items.map((c) => (
            <li key={c.number} className="ticket-pick-item">
              <span>
                <strong>{ticketLabel(c.number)}</strong> {c.subject}
                <span className="small">
                  {" "}
                  · {c.reporter_name} · {STATUS_LABELS[c.status]}
                </span>
              </span>
              <button
                type="button"
                className="button button-secondary button-dense"
                aria-label={`Zusammenführen mit ${ticketLabel(c.number)} ${c.subject}`}
                onClick={() => merge(c)}
              >
                Zusammenführen
              </button>
            </li>
          ))}
          {!search.failed && search.items.length === 0 && (
            <li className="small">Keine passenden Tickets.</li>
          )}
        </ul>
        <label className="check-label">
          <input
            type="checkbox"
            checked={notify}
            onChange={(event) => setNotify(event.target.checked)}
          />{" "}
          Melder benachrichtigen
        </label>
      </div>
      {dialog}
    </section>
  );
}

/** Weiterleiten aus dem Postfach des Bereichs; der Melder bekommt davon nichts mit. */
function ForwardPanel({
  ticket,
  source,
  onSaved,
  onMessage,
  onClose,
}: {
  ticket: Ticket;
  source: Entry | null;
  onSaved: (ticket: Ticket) => void;
  onMessage: (message: FeedbackMessage) => void;
  onClose: () => void;
}) {
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [withFiles, setWithFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const headingId = useId();
  const toId = useId();
  const textId = useId();
  const box = useRef<HTMLElement>(null);
  const entry = source ?? ticket.entries.find((e) => e.original) ?? null;
  const files = (entry?.attachments ?? []).filter((a) => !a.removed_reason && !a.original);
  const mails = parseMails(to);
  const what = source
    ? `Nachricht von ${source.author_name} (${formatDateTime(source.created_at)})`
    : "ursprüngliche Meldung";

  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [source]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    forwardTicket(ticket.number, {
      to: mails,
      text,
      entry_id: source ? source.id : null,
      attachments: withFiles,
    })
      .then((result) => {
        onSaved(result);
        onClose();
        onMessage({ kind: "status", text: `Weitergeleitet an ${mails.join(", ")}.` });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Die Weiterleitung konnte nicht gesendet werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section ref={box} className="ticket-merge-panel" aria-labelledby={headingId}>
      <div className="ticket-merge-head">
        <h2 id={headingId}>Weiterleiten: {what}</h2>
        <button type="button" className="button button-secondary" onClick={onClose}>
          Abbrechen
        </button>
      </div>
      <form className="ticket-merge" onSubmit={submit}>
        <RequiredNote />
        <Field label="An (Mailadressen, mit Komma getrennt)" id={toId} required>
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="email"
              autoComplete="off"
              required
              maxLength={2000}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          )}
        </Field>
        <Field label="Text dazu (freiwillig)" id={textId}>
          {(control) => (
            <textarea
              {...control}
              rows={3}
              maxLength={4000}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        {files.length > 0 && (
          <label className="check-label">
            <input
              type="checkbox"
              checked={withFiles}
              onChange={(event) => setWithFiles(event.target.checked)}
            />{" "}
            Anhänge mitsenden ({files.map((f) => f.filename).join(", ")})
          </label>
        )}
        <p className="small">
          Geht aus dem Postfach des Bereichs mit [#{ticketLabel(ticket.number)}] im Betreff.
          {ticket.reporter_name || "Der Melder"} bekommt davon nichts mit; im Verlauf steht ein
          interner Eintrag. Antworten landen in diesem Ticket.
        </p>
        <div className="actions">
          <button
            type="submit"
            className="button button-primary"
            disabled={busy || mails.length === 0}
          >
            {busy ? "Wird gesendet …" : "Weiterleiten"}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Zusammenfassung der noch nicht bestätigten Änderungen, z. B. „Status: A → B · Zuständig: C → D“. */
export function changeSummary(
  ticket: Ticket,
  status: TicketStatus,
  assignee: string | null,
  reminderAt = "",
): string {
  const parts: string[] = [];
  if (status !== ticket.status) {
    const when = status === "reminder" && reminderAt ? ` am ${formatDateTime(reminderAt)}` : "";
    parts.push(`Status: ${STATUS_LABELS[ticket.status]} → ${STATUS_LABELS[status]}${when}`);
  }
  if ((assignee ?? null) !== (ticket.assignee_oid ?? null)) {
    const name = (oid: string | null) =>
      oid === null ? "niemand" : (ticket.assignees.find((p) => p.oid === oid)?.name ?? "?");
    parts.push(`Zuständig: ${name(ticket.assignee_oid)} → ${name(assignee)}`);
  }
  return parts.join(" · ");
}

/** Liegt der Zeitpunkt in der Zukunft? (Leer zählt als nein.) */
export function inFuture(iso: string): boolean {
  return iso !== "" && new Date(iso).getTime() > Date.now();
}

/** Datum (JJJJ-MM-TT) und Uhrzeit (HH:MM) in Ortszeit als ISO-Zeitpunkt. */
export function reminderIso(date: string, time: string): string {
  const local = new Date(`${date}T${time || "08:00"}:00`);
  return Number.isNaN(local.getTime()) ? "" : local.toISOString();
}

export function TicketPage({ number }: { number: number }) {
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  // Noch nicht bestätigte Änderungen im Kopf (verfallen beim Wechsel des Tickets)
  const [status, setStatus] = useState<TicketStatus>("new");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [notifyAssignee, setNotifyAssignee] = useState(true);
  const [reminderDate, setReminderDate] = useState("");
  const [reminderTime, setReminderTime] = useState("08:00");
  const [reminderNote, setReminderNote] = useState("");
  const [solution, setSolution] = useState<SolutionInput>(EMPTY_SOLUTION);
  const [busy, setBusy] = useState(false);
  const statusId = useId();
  const reminderDateId = useId();
  const reminderTimeId = useId();
  const reminderNoteId = useId();
  const assigneeId = useId();
  const noteId = useId();
  const [merging, setMerging] = useState(false);
  // Weiterleiten: Eintrag (null = ursprüngliche Meldung); undefined = geschlossen
  const [forwarding, setForwarding] = useState<Entry | null | undefined>(undefined);
  // Eigene Objekt-ID kommt vom Server (für „Mir zuweisen“)
  const meOid = ticket?.me_oid || null;

  const accept = (next: Ticket) => {
    setTicket(next);
    setStatus(next.status);
    setAssignee(next.assignee_oid);
    setNote("");
    setNotifyAssignee(true);
    setReminderDate("");
    setReminderTime("08:00");
    setReminderNote("");
  };

  useEffect(() => {
    let active = true;
    fetchTicket(number).then(
      (result) => {
        if (active) {
          accept(result);
          // In die Leiste „Geöffnet“ (hinten, falls noch nicht drin)
          void ticketOpened(number);
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(
          problem instanceof ApiError && problem.status === 404
            ? "Dieses Ticket gibt es nicht, oder du hast keinen Zugriff auf seinen Bereich."
            : errorText(problem, "Das Ticket konnte nicht geladen werden."),
        ),
    );
    return () => {
      active = false;
    };
  }, [number]);

  const reminderAt = reminderDate ? reminderIso(reminderDate, reminderTime) : "";
  const summary = ticket ? changeSummary(ticket, status, assignee, reminderAt) : "";
  const handover =
    ticket !== null &&
    assignee !== null &&
    assignee !== ticket.assignee_oid &&
    ticket.assignee_oid !== null;
  // Jemand anderes bekommt das Ticket: auf Wunsch benachrichtigen
  const assigningOther =
    ticket !== null && assignee !== null && assignee !== ticket.assignee_oid && assignee !== meOid;
  const wantsReminder = ticket !== null && status === "reminder" && status !== ticket.status;
  const reminderMissing = wantsReminder && !inFuture(reminderAt);
  const wantsSolved = ticket !== null && status === "solved" && status !== ticket.status;

  const statusOptions = useMemo(() => {
    if (!ticket) {
      return [];
    }
    const list = [...SETTABLE_STATUSES];
    if (!list.includes(ticket.status)) {
      list.unshift(ticket.status);
    }
    return list;
  }, [ticket]);

  if (moved !== null) {
    return (
      <div className="page">
        <p className="hint-box" role="status">
          Das Ticket liegt jetzt im Bereich „{moved}“. Dort bist du nicht Mitglied, deshalb siehst
          du es nicht mehr.
        </p>
        <Link to={TICKETS_PATH}>Zu allen Tickets</Link>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="page">
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
        <Link to={TICKETS_PATH}>Zu allen Tickets</Link>
      </div>
    );
  }
  if (!ticket) {
    return <Loading page />;
  }

  const canEdit = ticket.permissions.edit && ticket.status !== "merged";
  // Wer darf die Zuständigkeit ändern? Bereichsverwaltung immer; sonst bei einem freien
  // oder dem eigenen Ticket, dann an jede Person des Bereichs (der Server prüft das noch einmal).
  const mayChooseAssignee =
    canEdit &&
    (ticket.permissions.assign_any ||
      ticket.assignee_oid === null ||
      (meOid !== null && ticket.assignee_oid === meOid));
  const assigneeChoices = mayChooseAssignee
    ? ticket.assignees
    : ticket.assignees.filter((p) => p.oid === meOid);

  const confirm = () => {
    setBusy(true);
    changeTicket(ticket.number, {
      expected_status: ticket.status,
      expected_assignee_oid: ticket.assignee_oid,
      status: status !== ticket.status ? status : null,
      change_assignee: assignee !== ticket.assignee_oid,
      assignee_oid: assignee,
      handover_note: handover ? note : "",
      notify_assignee: assigningOther && notifyAssignee,
      reminder_at: wantsReminder ? reminderAt : null,
      reminder_note: wantsReminder ? reminderNote.trim() : "",
      solution: wantsSolved ? { ...solution, text: solution.text.trim() } : null,
    })
      .then((result) => {
        accept(result);
        setMessage({ kind: "status", text: "Die Änderung wurde gespeichert." });
        window.dispatchEvent(new Event(TICKET_ACCESS_CHANGED));
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Änderung konnte nicht gespeichert werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="ticket-page">
      <AchievementToast trigger={ticket.updated_at} />
      <header className="ticket-head">
        <div className="ticket-head-row">
          <BackLink compact toOrigin to={TICKETS_PATH}>
            Alle Tickets
          </BackLink>
          <h1 className="ticket-title" data-herkunft={`Ticket ${ticketLabel(ticket.number)}`}>
            <span className="mono">{ticketLabel(ticket.number)}</span>{" "}
            <span className="ticket-subject" title={ticket.subject}>
              {ticket.subject}
            </span>
          </h1>
          <span className={STATUS_PILLS[ticket.status]}>{STATUS_LABELS[ticket.status]}</span>
          <ReadingModeButton />
        </div>
        <div className="ticket-head-row ticket-head-fields">
          <label htmlFor={statusId} className="ticket-head-field">
            <span>Status</span>
            <select
              id={statusId}
              value={status}
              disabled={!canEdit || busy}
              onChange={(event) => setStatus(event.target.value as TicketStatus)}
            >
              {statusOptions.map((s) => (
                <option key={s} value={s} disabled={!SETTABLE_STATUSES.includes(s)}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={assigneeId} className="ticket-head-field">
            <span>Zuständig</span>
            <select
              id={assigneeId}
              value={assignee ?? ""}
              disabled={!mayChooseAssignee || busy}
              onChange={(event) => setAssignee(event.target.value || null)}
            >
              <option value="">Niemand</option>
              {assigneeChoices.map((p) => (
                <option key={p.oid} value={p.oid}>
                  {p.name}
                </option>
              ))}
              {assignee !== null && !assigneeChoices.some((p) => p.oid === assignee) && (
                <option value={assignee}>{ticket.assignee_name}</option>
              )}
            </select>
          </label>
          {canEdit && meOid !== null && ticket.assignee_oid === null && assignee !== meOid && (
            <button type="button" className="button" onClick={() => setAssignee(meOid)}>
              Mir zuweisen
            </button>
          )}
          {ticket.assignee_oid !== null && (
            <PersonName
              className="ticket-head-person"
              oid={ticket.assignee_oid}
              name={ticket.assignee_name || "Unbekannt"}
            />
          )}
          {canEdit && (
            <button
              type="button"
              className="button button-secondary"
              aria-expanded={merging}
              onClick={() => setMerging((value) => !value)}
            >
              Zusammenführen
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className="button button-secondary"
              aria-expanded={forwarding !== undefined}
              onClick={() => setForwarding(forwarding === undefined ? null : undefined)}
            >
              <Icon name="weiterleiten" />
              Weiterleiten
            </button>
          )}
          <p className="ticket-head-meta small">
            {ticket.reporter_name}
            {ticket.reporter_mail && ` (${ticket.reporter_mail})`} ·{" "}
            {CHANNEL_LABELS[ticket.channel]} · {formatDateTime(ticket.created_at)}
          </p>
        </div>
        {merging && canEdit && (
          <MergePanel
            ticket={ticket}
            onSaved={accept}
            onMessage={setMessage}
            onClose={() => setMerging(false)}
          />
        )}
        {forwarding !== undefined && canEdit && (
          <ForwardPanel
            key={forwarding?.id ?? "original"}
            ticket={ticket}
            source={forwarding}
            onSaved={accept}
            onMessage={setMessage}
            onClose={() => setForwarding(undefined)}
          />
        )}
        {ticket.anonymized_at !== null && (
          <p className="hint-box" role="note">
            Dieses Ticket wurde am {formatDateTime(ticket.anonymized_at)} nach der
            Aufbewahrungsfrist anonymisiert. Melder, Texte und Anhänge sind gelöscht.
          </p>
        )}
        {ticket.merged_into !== null && (
          <p className="hint-box" role="note">
            Zusammengeführt in{" "}
            <Link to={ticketPath(ticket.merged_into)}>{ticketLabel(ticket.merged_into)}</Link>. Neue
            Nachrichten landen dort.
          </p>
        )}
        {ticket.status === "reminder" && ticket.reminder_at && !summary && (
          <p className="small ticket-reminder-info">
            Erinnerung am {formatDateTime(ticket.reminder_at)}
            {ticket.reminder_note && ` · ${ticket.reminder_note}`}
          </p>
        )}
        {summary && (
          <div className="ticket-pending" role="status">
            <p>
              <strong>Noch nicht gespeichert:</strong> {summary}
            </p>
            {wantsReminder && (
              <div className="ticket-reminder">
                <div className="ticket-reminder-row">
                  <Field
                    label="Erinnern am"
                    id={reminderDateId}
                    required
                    info={<InfoTip term="tickets.erinnerung" />}
                    error={reminderMissing ? "Wähle einen Zeitpunkt in der Zukunft." : null}
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="date"
                        value={reminderDate}
                        onChange={(event) => setReminderDate(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Uhrzeit" id={reminderTimeId}>
                    {(control) => (
                      <input
                        {...control}
                        type="time"
                        value={reminderTime}
                        onChange={(event) => setReminderTime(event.target.value || "08:00")}
                      />
                    )}
                  </Field>
                </div>
                <Field label="Stichwort (freiwillig)" id={reminderNoteId}>
                  {(control) => (
                    <input
                      {...control}
                      type="text"
                      maxLength={200}
                      value={reminderNote}
                      onChange={(event) => setReminderNote(event.target.value)}
                    />
                  )}
                </Field>
              </div>
            )}
            {wantsSolved && (
              <SolutionFields
                types={ticket.solution_types}
                value={solution}
                onChange={setSolution}
              />
            )}
            {assigningOther && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={notifyAssignee}
                  onChange={(event) => setNotifyAssignee(event.target.checked)}
                />{" "}
                Person benachrichtigen
              </label>
            )}
            {handover && (
              <div className="ticket-handover">
                <Field label="Übergabenotiz (freiwillig, wird interne Notiz)" id={noteId}>
                  {(control) => (
                    <textarea
                      {...control}
                      rows={2}
                      value={note}
                      maxLength={20000}
                      onChange={(event) => setNote(event.target.value)}
                    />
                  )}
                </Field>
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                className="button button-primary"
                disabled={busy || reminderMissing}
                onClick={confirm}
              >
                {busy ? "Wird gespeichert …" : "Bestätigen"}
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => {
                  setStatus(ticket.status);
                  setAssignee(ticket.assignee_oid);
                  setNote("");
                  setReminderDate("");
                  setReminderNote("");
                  setSolution(EMPTY_SOLUTION);
                }}
              >
                Verwerfen
              </button>
            </div>
          </div>
        )}
      </header>
      <div className="ticket-layout">
        <div className="ticket-main">
          <Timeline ticket={ticket} onForward={canEdit ? (entry) => setForwarding(entry) : null} />
          <Composer ticket={ticket} onSaved={accept} onMessage={setMessage} />
        </div>
        <Facts
          ticket={ticket}
          onSaved={accept}
          onMessage={setMessage}
          onMoved={(visible, next, areaName) => {
            if (visible && next) {
              accept(next);
              setMessage({
                kind: "status",
                text: `Das Ticket liegt jetzt im Bereich „${areaName}“.`,
              });
            } else {
              setMoved(areaName);
            }
            window.dispatchEvent(new Event(TICKET_ACCESS_CHANGED));
          }}
        />
      </div>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
