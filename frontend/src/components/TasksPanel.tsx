import { useRef, type MouseEvent } from "react";
import type { Task } from "../api";
import { navigate } from "../router";
import { Icon } from "./Icon";
import { isPlainClick } from "./Link";
import { Loading } from "./Loading";
import { useModal } from "./nav/useModal";
import { TaskGroups } from "./TaskList";
import { usePopover } from "./usePopover";

const START = "/";

function TaskContent({
  tasks,
  onPick,
}: {
  tasks: Task[] | null;
  onPick: (event: MouseEvent<HTMLAnchorElement>, link: string) => void;
}) {
  if (tasks === null) {
    return <Loading className="loading-inset" />;
  }
  if (tasks.length === 0) {
    return <p className="bell-empty">Gerade gibt es nichts zu tun.</p>;
  }
  return (
    <div className="tasks-panel-body">
      <TaskGroups tasks={tasks} onPick={onPick} />
    </div>
  );
}

/** Wechsel zu einer Aufgabe: Fenster zu, dann zur Seite, Fokus in den Inhalt. */
function goTo(event: MouseEvent<HTMLAnchorElement>, link: string, close: () => void) {
  if (!isPlainClick(event)) {
    return;
  }
  event.preventDefault();
  close();
  navigate(link);
  document.getElementById("inhalt")?.focus();
}

/** Aufgaben in der Kopfzeile (PC und Tablet): Knopf mit Zahl, Fenster rechts oben wie die Glocke. */
export function TasksButton({ tasks }: { tasks: Task[] | null }) {
  const { open, setOpen, panelId, headingId, wrap, button } = usePopover();
  const count = (tasks ?? []).reduce((sum, task) => sum + task.count, 0);
  const close = () => setOpen(false);
  return (
    <div className="bell" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="header-tasks"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={
          count > 0 ? `Meine Aufgaben: ${count > 99 ? "99+" : count} offen` : "Meine Aufgaben"
        }
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="aufgaben" />
        {count > 0 && (
          <span className="header-tasks-count" aria-hidden="true">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      <div
        id={panelId}
        className="bell-panel tasks-panel"
        role="region"
        aria-labelledby={headingId}
        hidden={!open}
      >
        <div className="bell-head">
          <h2 id={headingId}>Meine Aufgaben</h2>
        </div>
        {open && <TaskContent tasks={tasks} onPick={(event, link) => goTo(event, link, close)} />}
        <div className="bell-foot">
          <a className="bell-all" href={START} onClick={(event) => goTo(event, START, close)}>
            Alle Aufgaben auf der Startseite
          </a>
        </div>
      </div>
    </div>
  );
}

/** Aufgaben am Handy: Blatt von unten, geöffnet über „Aufgaben“ in der Leiste unten. */
export function TasksSheet({ tasks, onClose }: { tasks: Task[] | null; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null);
  useModal(sheet, true, onClose);
  const pick = (event: MouseEvent<HTMLAnchorElement>, link: string) => {
    if (!isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    onClose();
    window.setTimeout(() => {
      navigate(link);
      document.getElementById("inhalt")?.focus();
    }, 0);
  };
  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={sheet}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aufgaben-blatt-titel"
      >
        <div className="sheet-head">
          <span />
          <button
            type="button"
            className="sheet-close"
            aria-label="Aufgaben schließen"
            onClick={onClose}
          >
            <Icon name="schliessen" />
          </button>
        </div>
        <h2 id="aufgaben-blatt-titel" className="sheet-title" tabIndex={-1}>
          Meine Aufgaben
        </h2>
        <div className="sheet-body">
          <TaskContent tasks={tasks} onPick={pick} />
          <p>
            <a href={START} onClick={(event) => pick(event, START)}>
              Alle Aufgaben auf der Startseite
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
