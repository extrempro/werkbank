import { BackLink } from "../../components/BackLink";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { PersonName } from "../../components/PersonName";
import { ApiError, errorText, formatDateTime } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { EmojiPicker } from "../../components/EmojiPicker";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { useModal } from "../../components/nav/useModal";
import { navigate } from "../../router";
import type { Editor } from "@tiptap/react";
import { PageApproval } from "../inventory/PageApproval";
import { DokuEditor } from "./DokuEditor";
import { ExportDialog } from "./ExportDialog";
import { DokuComments } from "./DokuComments";
import { clearRefCache } from "./DokuNodes";
import { refreshCommentMarks, type CommentMarksOptions, type MarkedThread } from "./commentMarks";
import { DokuMenuContent } from "./DokuMenu";
import { DokuToc } from "./DokuToc";
import { useCollapse } from "./SideBox";
import { MovePageDialog } from "./MovePageDialog";
import { usePageMove } from "./pageMove";
import { RightsDialog } from "./RightsDialog";
import { VersionsPanel } from "./VersionsPanel";
import { useLiveDoc, type LiveStatus } from "./useLiveDoc";
import {
  deletePage,
  DOKU_PATH,
  fetchPage,
  fetchVersion,
  lockPage,
  notifyTreeChanged,
  PAGES_MOVED,
  setPageIcon,
  pagePath,
  restoreVersion,
  savePage,
  type DokuPageData,
  type DokuThread,
  type Version,
  type VersionDetail,
} from "./api";
import { ReadingModeButton } from "../../components/ReadingMode";

/** Ab dieser Breite stehen Inhalt und Kommentare als Leiste rechts, darunter in einem Blatt. */
const WIDE_QUERY = "(min-width: 1101px)";
const SIDE_KEY = "werkbank-doku-seitenleiste";

function sideHiddenStored(): boolean {
  try {
    return window.localStorage.getItem(SIDE_KEY) === "aus";
  } catch {
    return false;
  }
}

/** Kommentar aus der Adresse (?kommentar=…), z. B. aus einer Benachrichtigung. */
function threadFromUrl(): string | null {
  const value = new URLSearchParams(window.location.search).get("kommentar");
  return value && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
}

/** Blatt mit Inhalt und Kommentaren auf Tablet und Handy. */
function SideSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="sheet doku-comment-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="sheet-head">
          <h2 className="sheet-title">{title}</h2>
          <button type="button" className="sheet-close" aria-label="Schließen" onClick={onClose}>
            <Icon name="schliessen" />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

/** Wartezeit nach der letzten Eingabe, bevor gespeichert wird. */
const SAVE_DELAY_MS = 1200;

type SaveState = "gespeichert" | "ungespeichert" | "speichert" | "fehler";

/** Was oben rechts steht: Verbindung der Live-Bearbeitung, sonst der Titel. */
function statusText(status: LiveStatus, synced: boolean, title: SaveState): string {
  if (status === "kein-zugriff") {
    return "Keine Verbindung: Zugriff verweigert";
  }
  if (status === "getrennt") {
    return "Verbindung unterbrochen – Änderungen werden nachgereicht";
  }
  if (status === "verbinden" || !synced) {
    return "Wird verbunden …";
  }
  if (title === "ungespeichert" || title === "speichert") {
    return "Titel wird gespeichert …";
  }
  if (title === "fehler") {
    return "Titel nicht gespeichert";
  }
  return "Live · wird automatisch gespeichert";
}

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : ""))
    .toUpperCase()
    .slice(0, 2);
}

/** Am Handy: Knopf „Seiten“, der das Doku-Menü als Blatt öffnet. */
export function PhonePages({ pageId }: { pageId: string | null }) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useModal(sheet, open, close);
  if (!phone) {
    return null;
  }
  const go = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    event.preventDefault();
    setOpen(false);
    navigate(path);
  };
  return (
    <>
      <button
        type="button"
        className="button button-secondary doku-phone-pages"
        onClick={() => setOpen(true)}
      >
        <Icon name="menue" />
        Seiten
      </button>
      {open && (
        <div
          className="sheet-backdrop"
          onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}
        >
          <div
            ref={sheet}
            className="sheet handbook-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="doku-seiten"
          >
            <div className="sheet-head">
              <h2 id="doku-seiten" className="sheet-title">
                Seiten
              </h2>
              <button type="button" className="sheet-close" aria-label="Schließen" onClick={close}>
                <Icon name="schliessen" />
              </button>
            </div>
            <div className="sheet-body handbook-menu">
              <DokuMenuContent
                pageId={pageId}
                adminOpen={false}
                onNavigate={go}
                onCreated={() => setOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Grund für das Wiederherstellen (freiwillig), im Bestätigungsdialog. */
function ReasonField({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <label className="doku-field">
      <span>Grund (freiwillig)</span>
      <input
        value={value}
        maxLength={200}
        onChange={(event) => {
          setValue(event.target.value);
          onChange(event.target.value);
        }}
      />
    </label>
  );
}

/**
 * Eine Seite: Titel und Inhalt bearbeiten (automatisch gespeichert), Rechte und Teilen,
 * Sperren, Versionen ansehen und wiederherstellen, verschieben, in den Papierkorb legen.
 */
export function DokuPageView({ pageId }: { pageId: string }) {
  const [page, setPage] = useState<DokuPageData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [titleState, setTitleState] = useState<SaveState>("gespeichert");
  const [session, setSession] = useState(0);
  const [viewing, setViewing] = useState<VersionDetail | null>(null);
  const [rightsOpen, setRightsOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const draft = useRef<string | null>(null);
  const revision = useRef(0);
  const timer = useRef<number | null>(null);
  const saving = useRef(false);
  const reason = useRef("");
  const pageTitle = useRef("");
  const wide = useMediaQuery(WIDE_QUERY);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [viewEditor, setViewEditor] = useState<Editor | null>(null);
  const [sideHidden, setSideHidden] = useState(sideHiddenStored);
  const tocBox = useCollapse("inhalt");
  const commentsBox = useCollapse("kommentare", threadFromUrl() !== null);
  const hideSide = (hidden: boolean) => {
    setSideHidden(hidden);
    try {
      window.localStorage.setItem(SIDE_KEY, hidden ? "aus" : "an");
    } catch {
      // ohne Speicher gilt die Wahl nur bis zum Neuladen
    }
  };
  const [threads, setThreads] = useState<DokuThread[]>([]);
  const [activeThread, setActiveThread] = useState<string | null>(threadFromUrl);
  const [sheetOpen, setSheetOpen] = useState(() => threadFromUrl() !== null);
  const marked = useRef<MarkedThread[]>([]);
  const selectRef = useRef<(id: string) => void>(() => undefined);
  // Feste Optionen für den Editor; die aktuellen Werte kommen über die Refs
  const [commentOptions] = useState<CommentMarksOptions>(() => ({
    threads: () => marked.current,
    onSelect: (id) => selectRef.current(id),
  }));
  const openComments = commentsBox.setOpen;
  useEffect(() => {
    selectRef.current = (id: string) => {
      setActiveThread(id);
      if (!window.matchMedia(WIDE_QUERY).matches) {
        setSheetOpen(true);
      } else {
        // Klick auf eine kommentierte Stelle: zugeklappte Kommentare aufklappen
        openComments(true);
      }
    };
  });
  useEffect(() => {
    marked.current = threads
      .filter((thread) => thread.anchor && !thread.resolved_at)
      .map((thread) => ({
        id: thread.id,
        anchor: thread.anchor as { from: string; to: string },
        active: thread.id === activeThread,
      }));
    refreshCommentMarks(editor);
  }, [threads, activeThread, editor]);
  useEffect(() => {
    clearRefCache();
  }, [pageId]);

  const apply = useCallback((data: DokuPageData, retitle: boolean) => {
    setPage(data);
    revision.current = data.revision;
    pageTitle.current = data.title;
    if (retitle) {
      setTitle(data.title);
      draft.current = null;
    }
  }, []);

  const flushRef = useRef<() => void>(() => undefined);
  const load = useCallback(() => {
    fetchPage(pageId).then(
      (data) => {
        // Ein getippter Titel, der noch nicht gespeichert ist, geht beim Neuladen nicht verloren
        const keep = draft.current !== null && data.role === "edit" && !data.locked;
        apply(data, !keep);
        if (keep) {
          flushRef.current();
        } else {
          setTitleState("gespeichert");
        }
        setFailed(null);
      },
      (problem: unknown) =>
        setFailed(
          problem instanceof ApiError && problem.status === 404
            ? "Diese Seite gibt es nicht oder du darfst sie nicht sehen."
            : errorText(problem, "Die Seite konnte nicht geladen werden."),
        ),
    );
  }, [pageId, apply]);

  useEffect(() => {
    load();
  }, [load]);

  // Hier oder im Seitenbaum verschoben: Pfad und Rechte neu holen, der Text bleibt, wie er ist
  useEffect(() => {
    const refresh = () => {
      fetchPage(pageId).then(
        (data) => apply(data, false),
        // Nur ohne Zugriff verschwindet die Seite; bei gestörter Verbindung bleibt sie stehen
        (problem: unknown) => {
          if (problem instanceof ApiError && (problem.status === 404 || problem.status === 403)) {
            load();
          }
        },
      );
    };
    window.addEventListener(PAGES_MOVED, refresh);
    return () => window.removeEventListener(PAGES_MOVED, refresh);
  }, [pageId, apply, load]);
  const moveButton = useRef<HTMLButtonElement>(null);
  const mover = usePageMove(setMessage, () => moveButton.current?.focus({ preventScroll: true }));

  // Der Server hat die Seite neu aufgebaut (Sperre, Rechte, Wiederherstellen): neu verbinden
  const reload = useCallback(() => {
    setSession((value) => value + 1);
    load();
  }, [load]);
  const { live, status, synced, ready, presence } = useLiveDoc(pageId, session, reload);

  // Titel: eigenes Speichern (der Inhalt läuft über die Live-Bearbeitung)
  const flushLater = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }
    timer.current = window.setTimeout(() => flushRef.current(), SAVE_DELAY_MS);
  }, []);
  const flush = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const next = draft.current;
    if (next === null || saving.current) {
      return;
    }
    saving.current = true;
    setTitleState("speichert");
    savePage(pageId, { title: next, revision: revision.current }).then(
      (data) => {
        saving.current = false;
        apply(data, false);
        if (draft.current === next) {
          draft.current = null;
          setTitleState("gespeichert");
        } else {
          flushLater();
        }
        notifyTreeChanged();
      },
      (problem: unknown) => {
        saving.current = false;
        setTitleState("fehler");
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Titel konnte nicht gespeichert werden."),
        });
      },
    );
  }, [pageId, apply, flushLater]);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  useEffect(() => () => flushRef.current(), []);

  const changeTitle = (value: string) => {
    setTitle(value);
    if (!value.trim()) {
      return;
    }
    draft.current = value;
    setTitleState("ungespeichert");
    flushLater();
  };

  const run = (action: Promise<DokuPageData>, ok: string, fail: string) =>
    action.then(
      (data) => {
        apply(data, true);
        notifyTreeChanged();
        setMessage({ kind: "status", text: ok });
      },
      (problem: unknown) => setMessage({ kind: "alert", text: errorText(problem, fail) }),
    );

  const changeIcon = (icon: string) =>
    setPageIcon(pageId, icon).then(
      (data) => {
        apply(data, false);
        notifyTreeChanged();
        setMessage({
          kind: "status",
          text: icon ? "Das Emoji wurde gespeichert." : "Das Emoji wurde entfernt.",
        });
      },
      (problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Das Emoji konnte nicht gespeichert werden."),
        }),
    );

  if (failed) {
    return (
      <div className="page page-wide">
        <BackLink to={DOKU_PATH}>Dokumentation</BackLink>
        <PhonePages pageId={pageId} />
        <p className="hint-box hint-bad" role="alert">
          {failed}
        </p>
      </div>
    );
  }
  if (!page) {
    return (
      <p className="page-message" role="status">
        Wird geladen …
      </p>
    );
  }

  const editable = page.role === "edit" && !page.locked && !page.archived && viewing === null;
  const commentsInSide = wide && !sideHidden && !viewing;
  const comments = (
    <DokuComments
      collapse={commentsInSide ? commentsBox : undefined}
      pageId={page.id}
      editor={viewing ? null : editor}
      canComment={!page.archived}
      activeId={activeThread}
      onActive={setActiveThread}
      onThreads={setThreads}
      onFeedback={setMessage}
    />
  );
  const canChange = page.role === "edit" && !page.archived;
  const viewVersion = (version: Version) => {
    flush();
    fetchVersion(page.id, version.id).then(setViewing, (problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Die Version konnte nicht geladen werden."),
      }),
    );
  };

  return (
    <div className="page page-wide doku-page">
      <PhonePages pageId={pageId} />
      <header className="doku-head">
        <div className="doku-head-text">
          <p className="module-label">Dokumentation · {page.space}</p>
          {page.path.length > 0 && (
            <nav aria-label="Pfad" className="loc-crumbs small">
              {page.path.map((crumb, index) => (
                <span key={crumb.id}>
                  {index > 0 && " › "}
                  <Link to={pagePath(crumb.id)}>
                    {crumb.icon && <span aria-hidden="true">{crumb.icon} </span>}
                    {crumb.title}
                  </Link>
                </span>
              ))}
            </nav>
          )}
          <h1 className="doku-title">
            {editable ? (
              <EmojiPicker
                value={page.icon}
                size="gross"
                label="Emoji der Seite ändern"
                onChange={changeIcon}
              />
            ) : (
              page.icon && (
                <span className="doku-title-emoji" aria-hidden="true">
                  {page.icon}
                </span>
              )
            )}
            {editable ? (
              <input
                aria-label="Titel der Seite"
                value={title}
                maxLength={200}
                onChange={(event) => changeTitle(event.target.value)}
              />
            ) : (
              (viewing?.title ?? page.title)
            )}
            {page.own_rights && (
              <span className="doku-title-mark" title="eigene Rechte">
                <Icon name="schloss" />
                <span className="visually-hidden">eigene Rechte</span>
              </span>
            )}
          </h1>
        </div>
        <div className="doku-head-actions">
          {!editable && <ReadingModeButton />}
          {presence.length > 0 && (
            <ul className="doku-presence" aria-label="Gerade auf der Seite">
              {presence.map((person) => (
                <li key={person.id} title={person.name} className="doku-presence-person">
                  <span aria-hidden="true">{initials(person.name)}</span>
                  <span className="visually-hidden">{person.name}</span>
                </li>
              ))}
            </ul>
          )}
          <span
            className={`doku-save${status === "live" && synced ? "" : " doku-save-fehler"}`}
            role="status"
          >
            {statusText(status, synced, titleState)}
          </span>
          <InfoTip term="doku.live" />
          {(!wide || sideHidden) && (
            <button
              type="button"
              className="button button-secondary"
              aria-expanded={wide ? false : sheetOpen}
              onClick={() => (wide ? hideSide(false) : setSheetOpen(true))}
            >
              {viewing
                ? "Inhalt"
                : `Inhalt und Kommentare · ${threads.filter((thread) => !thread.resolved_at).length}`}
            </button>
          )}
          <button
            type="button"
            className="button button-secondary"
            disabled={viewing !== null}
            onClick={() => {
              flush();
              setExportOpen(true);
            }}
          >
            <Icon name="herunterladen" />
            Exportieren
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              flush();
              setRightsOpen(true);
            }}
          >
            Rechte und Teilen
          </button>
          {canChange && (
            <button
              type="button"
              className="button button-secondary"
              disabled={viewing !== null}
              onClick={() => {
                flush();
                ask(
                  page.locked
                    ? {
                        title: "Seite entsperren?",
                        text: "Danach können alle mit Bearbeiten die Seite wieder ändern.",
                        action: "Entsperren",
                      }
                    : {
                        title: "Seite sperren?",
                        text: "Niemand kann den Inhalt ändern, bis jemand mit Bearbeiten die Seite entsperrt.",
                        action: "Sperren",
                      },
                  () =>
                    run(
                      lockPage(page.id, !page.locked),
                      page.locked ? "Die Seite ist entsperrt." : "Die Seite ist gesperrt.",
                      "Das hat nicht geklappt.",
                    ),
                );
              }}
            >
              <Icon name="schloss" />
              {page.locked ? "Entsperren" : "Sperren"}
            </button>
          )}
        </div>
      </header>

      {page.locked && (
        <div className="hint-box doku-banner" role="note">
          <Icon name="schloss" />
          <span>
            <strong>Gesperrt</strong> von{" "}
            <PersonName oid={page.locked_by_oid} name={page.locked_by_name} /> am{" "}
            {formatDateTime(page.locked_at)}. Niemand kann den Inhalt ändern.{" "}
            <InfoTip term="doku.sperren" />
          </span>
        </div>
      )}
      {!viewing && !page.archived && (
        <PageApproval
          key={page.id}
          pageId={page.id}
          version={page.updated_at}
          beforeOpen={flush}
          onFeedback={setMessage}
        />
      )}
      {page.archived && (
        <p className="hint-box doku-banner">
          Der Arbeitsbereich ist archiviert. Seiten lassen sich nur noch lesen.
        </p>
      )}
      {viewing && (
        <div className="hint-box doku-banner doku-version-banner" role="note">
          <span>
            <strong>Du siehst eine ältere Version:</strong> {formatDateTime(viewing.created_at)}
            {viewing.name ? ` · ${viewing.name}` : ""} · nur lesen
          </span>
          <span className="doku-actions">
            {canChange && !page.locked && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  reason.current = "";
                  ask(
                    {
                      title: "Version wiederherstellen?",
                      text: (
                        <>
                          <span>
                            Die Seite bekommt den Stand vom {formatDateTime(viewing.created_at)}.
                            Der jetzige Stand bleibt als Version erhalten.
                          </span>
                          <ReasonField onChange={(value) => (reason.current = value)} />
                        </>
                      ),
                      action: "Wiederherstellen",
                    },
                    () =>
                      run(
                        restoreVersion(page.id, viewing.id, reason.current.trim()),
                        "Die Version wurde wiederhergestellt.",
                        "Die Version konnte nicht wiederhergestellt werden.",
                      ).then(() => setViewing(null)),
                  );
                }}
              >
                Wiederherstellen
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setViewing(null)}
            >
              Zur aktuellen Fassung
            </button>
          </span>
        </div>
      )}

      <div className={wide && sideHidden ? "doku-layout doku-layout-full" : "doku-layout"}>
        <article className="panel doku-article" aria-label="Seiteninhalt">
          {!viewing && !(live && ready) && (
            <p className="doku-connecting" role="status">
              {status === "kein-zugriff"
                ? "Der Inhalt lässt sich gerade nicht laden."
                : "Wird verbunden …"}
            </p>
          )}
          {viewing ? (
            <DokuEditor
              key={`v${viewing.id}`}
              content={viewing.content}
              pageId={page.id}
              editable={false}
              label={`Version vom ${formatDateTime(viewing.created_at)}`}
              onReady={setViewEditor}
            />
          ) : (
            live &&
            ready && (
              <DokuEditor
                key={`${session}-${editable ? "schreiben" : "lesen"}`}
                live={live}
                pageId={page.id}
                editable={editable}
                label="Inhalt der Seite"
                comments={commentOptions}
                onReady={setEditor}
              />
            )
          )}
        </article>
        <aside
          className={wide && !sideHidden ? "doku-aside doku-aside-side" : "doku-aside"}
          aria-label="Zur Seite"
        >
          {wide && !sideHidden && (
            <DokuToc
              editor={viewing ? viewEditor : editor}
              onHide={() => hideSide(true)}
              collapse={tocBox}
            />
          )}
          {wide && !sideHidden && !viewing && <div className="doku-side-comments">{comments}</div>}
          <details className="panel doku-side-panel doku-page-more">
            <summary>Seite und Versionen</summary>
            <VersionsPanel
              pageId={page.id}
              revision={page.versions}
              canEdit={canChange}
              viewing={viewing?.id ?? null}
              onView={viewVersion}
              onFeedback={setMessage}
            />
            <section className="panel doku-side-panel" aria-labelledby="doku-seite-info">
              <h2 id="doku-seite-info">Seite</h2>
              <p className="small">
                Angelegt am {formatDateTime(page.created_at)}
                {page.created_by_name && (
                  <>
                    {" von "}
                    <PersonName oid={page.created_by_oid} name={page.created_by_name} />
                  </>
                )}
                . Zuletzt geändert am {formatDateTime(page.updated_at)}
                {page.updated_by_name && (
                  <>
                    {" von "}
                    <PersonName oid={page.updated_by_oid} name={page.updated_by_name} />
                  </>
                )}
                . {page.versions} Versionen.
              </p>
              {page.rights_from && page.rights_from.id !== page.id && (
                <p className="small">
                  Eigene Rechte von „
                  <Link to={pagePath(page.rights_from.id)}>{page.rights_from.title}</Link>“.
                </p>
              )}
              {canChange && !page.locked && (
                <button
                  ref={moveButton}
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    flush();
                    setMoveOpen(true);
                  }}
                >
                  <Icon name="pfeil-rechts" />
                  Verschieben
                </button>
              )}
              {canChange && !page.locked && (
                <button
                  type="button"
                  className="button button-secondary doku-danger"
                  onClick={() =>
                    ask(
                      {
                        title: "Seite in den Papierkorb legen?",
                        text: "Die Seite und alle Unterseiten verschwinden. Die Doku-Verwaltung kann sie 30 Tage lang wiederherstellen.",
                        action: "In den Papierkorb",
                        danger: true,
                      },
                      () =>
                        deletePage(page.id).then(
                          () => {
                            draft.current = null;
                            notifyTreeChanged();
                            navigate(DOKU_PATH);
                          },
                          (problem: unknown) =>
                            setMessage({
                              kind: "alert",
                              text: errorText(problem, "Die Seite konnte nicht gelöscht werden."),
                            }),
                        ),
                    )
                  }
                >
                  <Icon name="loeschen" />
                  In den Papierkorb
                </button>
              )}
            </section>
          </details>
        </aside>
      </div>
      {moveOpen && (
        <MovePageDialog
          page={page}
          onClose={() => setMoveOpen(false)}
          onSelect={(space, entry, place) => mover.move(space, entry, place)}
        />
      )}
      {mover.dialog}
      {exportOpen && (
        <ExportDialog
          pageId={page.id}
          title={page.title}
          space={page.space}
          onClose={() => setExportOpen(false)}
          onDone={() => {
            setExportOpen(false);
            setMessage({ kind: "status", text: "Die Datei wurde heruntergeladen." });
          }}
        />
      )}
      {rightsOpen && (
        <RightsDialog
          pageId={page.id}
          spaceId={page.space_id}
          space={page.space}
          onClose={() => setRightsOpen(false)}
          onFeedback={setMessage}
          onSaved={() => fetchPage(page.id).then((data) => apply(data, false), load)}
        />
      )}
      {!wide && sheetOpen && (
        <SideSheet
          title={viewing ? "Inhalt" : "Inhalt und Kommentare"}
          onClose={() => setSheetOpen(false)}
        >
          <DokuToc editor={viewing ? viewEditor : editor} onPicked={() => setSheetOpen(false)} />
          {!viewing && comments}
        </SideSheet>
      )}
      {/* Ohne Leiste und ohne Blatt: Kommentare trotzdem laden (Zahl im Knopf, Hervorhebungen) */}
      {(wide ? sideHidden : !sheetOpen) && !viewing && <div hidden>{comments}</div>}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
